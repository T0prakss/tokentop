// In-memory aggregation of agent sessions. Sources push normalized events:
//   { kind: 'assistant', sessionId, messageId, ts, model, usage, tools:[{name,detail}], text }
//   { kind: 'prompt' | 'title', sessionId, ts, text }
//   { kind: 'meta', sessionId, ts, cwd, branch }
// Streaming responses are logged several times with the same messageId; we keep the
// latest usage per message and apply only the difference, so totals never double count.
import path from 'node:path';
import { costOf } from './pricing.js';

const MAX_EVENTS = 400;
const MINUTE = 60_000;

const emptyTok = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

function addTok(t, u, sign) {
  t.input += sign * u.input;
  t.output += sign * u.output;
  t.cacheRead += sign * u.cacheRead;
  t.cacheWrite += sign * u.cacheWrite;
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export class Session {
  constructor(id, source) {
    this.id = id;
    this.source = source;
    this.cwd = '';
    this.project = '';
    this.branch = '';
    this.title = '';
    this.lastPrompt = '';
    this.firstTs = 0;
    this.lastTs = 0;
    this.cost = 0;
    this.tok = emptyTok();
    this.turns = 0;
    this.prompts = 0;
    this.models = new Map(); // model -> { cost, turns }
    this.tools = new Map(); // name -> count
    this.minutes = new Map(); // minute index -> cost
    this.events = [];
    this.unknownModels = new Set();
  }

  touch(ts) {
    if (!ts || Number.isNaN(ts)) return;
    if (!this.firstTs || ts < this.firstTs) this.firstTs = ts;
    if (ts > this.lastTs) this.lastTs = ts;
  }

  pushEvent(ev) {
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  get label() {
    return this.title || this.lastPrompt || '(no prompt yet)';
  }

  get cacheHitRate() {
    const denom = this.tok.input + this.tok.cacheRead + this.tok.cacheWrite;
    return denom ? this.tok.cacheRead / denom : 0;
  }

  costSince(ts) {
    const from = Math.floor(ts / MINUTE);
    let c = 0;
    for (const [m, v] of this.minutes) if (m >= from) c += v;
    return c;
  }
}

export class Store {
  constructor() {
    this.sessions = new Map();
    this.messages = new Map(); // messageId -> { sessionId, ts, model, cost, tok }
    this.seenUuids = new Set();
    this.days = new Map(); // YYYY-MM-DD -> { cost, tok, models: Map, projects: Map }
    this.version = 0; // bumps on every change, lets the UI skip redundant renders
  }

  session(id, source) {
    let s = this.sessions.get(id);
    if (!s) {
      s = new Session(id, source);
      this.sessions.set(id, s);
    }
    return s;
  }

  ingest(ev) {
    if (!ev) return;
    // Identical records (same uuid) show up when sessions are resumed or forked.
    if (ev.uuid && ev.kind !== 'assistant') {
      if (this.seenUuids.has(ev.uuid)) return;
      this.seenUuids.add(ev.uuid);
    }
    const s = this.session(ev.sessionId, ev.source);
    s.touch(ev.ts);
    if (ev.cwd && !s.cwd) {
      s.cwd = ev.cwd;
      s.project = path.basename(ev.cwd.replace(/[\\/]+$/, '')) || ev.cwd;
    }
    if (ev.branch) s.branch = ev.branch;
    this.version++;

    switch (ev.kind) {
      case 'assistant':
        return this.#assistant(s, ev);
      case 'prompt':
        s.prompts++;
        s.lastPrompt = ev.text;
        s.pushEvent({ ts: ev.ts, type: 'prompt', name: 'you', detail: ev.text });
        return;
      case 'title':
        s.title = ev.text;
        return;
      case 'reconcile':
        return this.#reconcile(s, ev);
    }
  }

  // Tops a session up to the agent's own reported totals. Only the missing difference is
  // added (as a synthetic, zero-turn entry at the current time), so live counting continues.
  #reconcile(s, ev) {
    for (const r of ev.models) {
      const mm = s.models.get(r.model) || { cost: 0, turns: 0, tok: emptyTok() };
      const delta = {
        input: Math.max(0, r.tok.input - mm.tok.input),
        output: Math.max(0, r.tok.output - mm.tok.output),
        cacheRead: Math.max(0, r.tok.cacheRead - mm.tok.cacheRead),
        cacheWrite: Math.max(0, r.tok.cacheWrite - mm.tok.cacheWrite),
      };
      const cost = r.cost - mm.cost;
      if (cost < 0.00001 && !Object.values(delta).some((v) => v > 0)) continue;
      this.#apply(s, { sessionId: s.id, ts: s.lastTs || Date.now(), model: r.model, cost: Math.max(0, cost), tok: delta, synthetic: true }, +1);
    }
  }

  #assistant(s, ev) {
    const firstSighting = ev.uuid ? !this.seenUuids.has(ev.uuid) : true;
    if (ev.uuid) this.seenUuids.add(ev.uuid);

    if (firstSighting) {
      for (const t of ev.tools) {
        s.tools.set(t.name, (s.tools.get(t.name) || 0) + 1);
        s.pushEvent({ ts: ev.ts, type: 'tool', name: t.name, detail: t.detail });
      }
      if (ev.text) s.pushEvent({ ts: ev.ts, type: 'text', name: 'claude', detail: ev.text });
    }

    if (!ev.usage) return;
    const prev = this.messages.get(ev.messageId);
    if (prev && prev.sessionId !== s.id) return; // copied into a resumed session — counted already

    const u = ev.usage;
    const { cost, known } = costOf(ev.model, u);
    if (!known) s.unknownModels.add(ev.model);
    const next = {
      sessionId: s.id,
      ts: prev?.ts || ev.ts || Date.now(),
      model: ev.model,
      cost,
      tok: {
        input: u.input_tokens || 0,
        output: u.output_tokens || 0,
        cacheRead: u.cache_read_input_tokens || 0,
        cacheWrite: u.cache_creation_input_tokens || 0,
      },
    };
    if (prev) this.#apply(s, prev, -1);
    else s.turns++;
    this.#apply(s, next, +1);
    this.messages.set(ev.messageId, next);
  }

  #apply(s, m, sign) {
    s.cost += sign * m.cost;
    addTok(s.tok, m.tok, sign);
    const mm = s.models.get(m.model) || { cost: 0, turns: 0, tok: emptyTok() };
    mm.cost += sign * m.cost;
    if (!m.synthetic) mm.turns += sign;
    addTok(mm.tok, m.tok, sign);
    s.models.set(m.model, mm);

    const minute = Math.floor(m.ts / MINUTE);
    s.minutes.set(minute, (s.minutes.get(minute) || 0) + sign * m.cost);

    const dk = dayKey(m.ts);
    let d = this.days.get(dk);
    if (!d) {
      d = { cost: 0, tok: emptyTok(), turns: 0, models: new Map(), projects: new Map() };
      this.days.set(dk, d);
    }
    d.cost += sign * m.cost;
    if (!m.synthetic) d.turns += sign;
    addTok(d.tok, m.tok, sign);
    d.models.set(m.model, (d.models.get(m.model) || 0) + sign * m.cost);
    const proj = s.project || '(unknown)';
    d.projects.set(proj, (d.projects.get(proj) || 0) + sign * m.cost);
  }

  /** Cost per minute for the last `n` minutes across all sessions (oldest first). */
  minuteSeries(n, now = Date.now(), sessions = this.sessions.values()) {
    const end = Math.floor(now / MINUTE);
    const out = new Array(n).fill(0);
    for (const s of sessions) {
      for (const [m, v] of s.minutes) {
        const i = n - 1 - (end - m);
        if (i >= 0 && i < n) out[i] += v;
      }
    }
    return out;
  }

  costSince(ts) {
    let c = 0;
    for (const s of this.sessions.values()) c += s.costSince(ts);
    return c;
  }

  daysBack(n, now = Date.now()) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const k = dayKey(d.getTime());
      out.push([k, this.days.get(k)]);
    }
    return out;
  }

  /** Sessions with at least one priced or logged turn. */
  list() {
    return [...this.sessions.values()].filter((s) => s.turns > 0 || s.prompts > 0);
  }
}
