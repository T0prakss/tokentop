import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Monitor } from '../src/monitor.js';
import { buildReport } from '../src/report.js';

const SID = '11111111-2222-3333-4444-555555555555';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokentop-'));
  const proj = path.join(dir, 'projects', 'C--work-myapp');
  fs.mkdirSync(proj, { recursive: true });
  const file = path.join(proj, `${SID}.jsonl`);
  return { dir, file, env: { CLAUDE_CONFIG_DIR: dir } };
}

const ts = (s) => new Date(Date.now() - s * 1000).toISOString();
const line = (o) => JSON.stringify(o) + '\n';
const base = (o) => ({ sessionId: SID, cwd: '/work/myapp', gitBranch: 'main', ...o });

const user = (uuid, text, s) => line(base({ type: 'user', uuid, timestamp: ts(s), message: { role: 'user', content: text } }));
const assistant = (uuid, id, content, usage, s) =>
  line(base({ type: 'assistant', uuid, timestamp: ts(s), message: { id, model: 'claude-opus-5-5', role: 'assistant', content, usage } }));

test('end to end: parse, dedupe streaming updates, count tools, tail appends', () => {
  const { file, env } = fixture();
  fs.writeFileSync(
    file,
    user('u1', 'fix the login bug', 60) +
      user('u0', '<command-caveat>ignored</command-caveat>', 59) +
      // Same message logged twice (one line per content block) with the same usage.
      assistant('a1', 'msg_1', [{ type: 'thinking', thinking: '' }], { input_tokens: 10, output_tokens: 100 }, 50) +
      assistant('a2', 'msg_1', [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }], { input_tokens: 10, output_tokens: 100 }, 50) +
      line({ type: 'ai-title', aiTitle: 'Login bug', sessionId: SID }),
  );

  const m = new Monitor({ env, days: 0 });
  m.poll({ rescanMs: 0 });
  const s = m.store.sessions.get(SID);
  assert.equal(s.project, 'myapp');
  assert.equal(s.title, 'Login bug');
  assert.equal(s.prompts, 1, 'meta/caveat prompts are skipped');
  assert.equal(s.turns, 1, 'one message id = one turn');
  assert.equal(s.tok.output, 100, 'usage is not double counted');
  assert.equal(s.tools.get('Bash'), 1);
  assert.equal(s.events.find((e) => e.type === 'tool').detail, 'npm test');
  const c1 = s.cost;
  assert.ok(Math.abs(c1 - (10 * 4 + 100 * 20) / 1e6) < 1e-12);

  // Append: a partial line first, then the rest — must be read exactly once.
  const next = assistant('a3', 'msg_2', [{ type: 'text', text: 'Done.' }], { input_tokens: 5, output_tokens: 1000 }, 1);
  fs.appendFileSync(file, next.slice(0, 40));
  m.poll();
  assert.equal(s.turns, 1, 'partial line is buffered');
  fs.appendFileSync(file, next.slice(40));
  m.poll();
  assert.equal(s.turns, 2);
  assert.equal(s.tok.output, 1100);

  // A later, larger usage for the same message replaces the earlier one.
  fs.appendFileSync(file, assistant('a4', 'msg_2', [], { input_tokens: 5, output_tokens: 1500 }, 0));
  m.poll();
  assert.equal(s.turns, 2);
  assert.equal(s.tok.output, 1600);
});

test('reconciles with the agent-reported totals without double counting', () => {
  const { file, env } = fixture();
  fs.writeFileSync(
    file,
    assistant('a1', 'msg_1', [], { input_tokens: 0, output_tokens: 1000 }, 30) + // $0.02
      line({
        type: 'cost-state',
        sessionId: SID,
        modelUsage: {
          'claude-opus-5-5': { inputTokens: 0, outputTokens: 1500, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.03 },
          'claude-haiku-5-5': { inputTokens: 1000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.0001 },
        },
      }),
  );
  const m = new Monitor({ env, days: 0 });
  m.poll({ rescanMs: 0 });
  const s = m.store.sessions.get(SID);
  assert.ok(Math.abs(s.cost - 0.0301) < 1e-9, `cost ${s.cost}`);
  assert.equal(s.turns, 1, 'reconciliation adds no turns');
  assert.equal(s.tok.output, 1500);

  // A second, identical cost-state adds nothing.
  fs.appendFileSync(file, fs.readFileSync(file, 'utf8').split('\n')[1] + '\n');
  m.poll();
  assert.ok(Math.abs(s.cost - 0.0301) < 1e-9);

  const r = buildReport(m.store, 1);
  assert.ok(Math.abs(r.total.cost - 0.0301) < 1e-9);
  assert.deepEqual(Object.keys(r.models), ['claude-opus-5-5', 'claude-haiku-5-5']);
  assert.deepEqual(Object.keys(r.projects), ['myapp']);
});

test('ignores corrupt lines and files older than the window', () => {
  const { file, env } = fixture();
  fs.writeFileSync(file, '{not json\n' + assistant('a1', 'msg_1', [], { output_tokens: 1 }, 5));
  const old = new Date(Date.now() - 90 * 86400_000);
  fs.utimesSync(file, old, old);
  const m = new Monitor({ env, days: 30 });
  m.poll({ rescanMs: 0 });
  assert.equal(m.store.sessions.size, 0);
  const all = new Monitor({ env, days: 0 });
  all.poll({ rescanMs: 0 });
  assert.equal(all.store.sessions.get(SID).turns, 1);
});
