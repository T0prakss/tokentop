// Claude Code writes one JSONL transcript per session under <config>/projects/<project>/.
// This module finds those files, tails them incrementally and turns records into store events.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function claudeRoots(env = process.env) {
  const bases = env.CLAUDE_CONFIG_DIR
    ? env.CLAUDE_CONFIG_DIR.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
    : [path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.config', 'claude')];
  return bases.map((b) => path.join(b, 'projects')).filter((p) => isDir(p));
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

const SKIP_DIRS = new Set(['tool-results', 'memory', 'node_modules']);

export function findTranscripts(roots, maxDepth = 4) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.has(e.name)) walk(p, depth + 1);
      } else if (e.name.endsWith('.jsonl')) out.push(p);
    }
  };
  for (const r of roots) walk(r, 0);
  return out;
}

/** Reads only the bytes appended since the last poll. Safe across UTF-8 chunk boundaries. */
export class Tailer {
  constructor() {
    this.files = new Map(); // path -> { offset, rest: Buffer }
  }

  /** Calls onLine(text, filePath) for each new complete line. Returns bytes read. */
  poll(paths, onLine, { sinceMs = 0 } = {}) {
    let total = 0;
    for (const p of paths) {
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        continue;
      }
      let state = this.files.get(p);
      if (!state) {
        if (st.mtimeMs < sinceMs) continue;
        state = { offset: 0, rest: Buffer.alloc(0) };
        this.files.set(p, state);
      }
      if (st.size < state.offset) state = { offset: 0, rest: Buffer.alloc(0) }; // truncated/rotated
      if (st.size === state.offset) continue;
      this.files.set(p, state);
      total += this.#read(p, state, st.size, onLine);
    }
    return total;
  }

  #read(p, state, size, onLine) {
    let fd;
    try {
      fd = fs.openSync(p, 'r');
    } catch {
      return 0;
    }
    const CHUNK = 4 * 1024 * 1024;
    let read = 0;
    try {
      while (state.offset < size) {
        const len = Math.min(CHUNK, size - state.offset);
        const buf = Buffer.allocUnsafe(len);
        const n = fs.readSync(fd, buf, 0, len, state.offset);
        if (n <= 0) break;
        state.offset += n;
        read += n;
        const data = state.rest.length ? Buffer.concat([state.rest, buf.subarray(0, n)]) : buf.subarray(0, n);
        const nl = data.lastIndexOf(10);
        if (nl === -1) {
          state.rest = Buffer.from(data);
          continue;
        }
        state.rest = Buffer.from(data.subarray(nl + 1));
        for (const line of data.subarray(0, nl).toString('utf8').split('\n')) {
          if (line.length > 1) onLine(line, p);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
    return read;
  }
}

const str = (v) => (typeof v === 'string' ? v : '');

/** One-line human summary of a tool call's input. */
export function describeToolInput(name, input) {
  if (!input || typeof input !== 'object') return '';
  const pick =
    input.command ?? input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ??
    input.url ?? input.query ?? input.description ?? input.prompt ?? input.skill ?? '';
  let s = typeof pick === 'string' ? pick : JSON.stringify(pick);
  if (!s) {
    const first = Object.values(input).find((v) => typeof v === 'string');
    s = first || '';
  }
  return s.replace(/\s+/g, ' ').trim();
}

function isRealPrompt(rec) {
  if (rec.isMeta || rec.isCompactSummary) return null;
  const c = rec.message?.content;
  let text = '';
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b?.type === 'tool_result')) return null;
    text = c.filter((b) => b?.type === 'text').map((b) => b.text).join(' ');
  }
  text = text.trim();
  if (!text || text.startsWith('<')) return null; // command caveats, system reminders, etc.
  return text.replace(/\s+/g, ' ');
}

/**
 * Turns one raw JSONL line into a normalized event (or null).
 * Event shapes are documented in store.js.
 */
export function parseClaudeLine(line, filePath) {
  let rec;
  try {
    rec = JSON.parse(line);
  } catch {
    return null;
  }
  if (!rec || typeof rec !== 'object') return null;
  const sessionId = rec.sessionId || path.basename(filePath, '.jsonl');
  const base = {
    source: 'claude',
    sessionId,
    uuid: rec.uuid,
    ts: rec.timestamp ? Date.parse(rec.timestamp) : undefined,
    cwd: str(rec.cwd) || undefined,
    branch: str(rec.gitBranch) || undefined,
    sidechain: !!rec.isSidechain,
  };

  switch (rec.type) {
    case 'assistant': {
      const m = rec.message;
      if (!m || m.model === '<synthetic>') return { ...base, kind: 'meta' };
      const blocks = Array.isArray(m.content) ? m.content : [];
      const tools = [];
      let text = '';
      for (const b of blocks) {
        if (b?.type === 'tool_use') tools.push({ name: str(b.name), detail: describeToolInput(b.name, b.input) });
        else if (b?.type === 'text' && b.text) text += b.text;
      }
      return {
        ...base,
        kind: 'assistant',
        messageId: m.id || rec.requestId || rec.uuid,
        model: m.model,
        usage: m.usage || null,
        tools,
        text: text.replace(/\s+/g, ' ').trim(),
      };
    }
    case 'user': {
      const prompt = isRealPrompt(rec);
      return prompt ? { ...base, kind: 'prompt', text: prompt } : { ...base, kind: 'meta' };
    }
    case 'cost-state':
      // Claude Code's own running totals. They include billed requests that never become
      // transcript records (interrupted streams, title generation, ...).
      if (!rec.modelUsage || typeof rec.modelUsage !== 'object') return null;
      return {
        ...base,
        kind: 'reconcile',
        models: Object.entries(rec.modelUsage).map(([model, u]) => ({
          model,
          cost: Number(u.costUSD) || 0,
          tok: {
            input: u.inputTokens || 0,
            output: u.outputTokens || 0,
            cacheRead: u.cacheReadInputTokens || 0,
            cacheWrite: u.cacheCreationInputTokens || 0,
          },
        })),
      };
    case 'ai-title':
    case 'summary': {
      const title = str(rec.aiTitle) || str(rec.summary);
      return title ? { ...base, kind: 'title', text: title } : null;
    }
    default:
      return base.ts || base.cwd ? { ...base, kind: 'meta' } : null;
  }
}
