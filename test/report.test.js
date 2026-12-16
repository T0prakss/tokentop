import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../src/cli.js';
import { printCsv } from '../src/report.js';

function csv(report, by) {
  let text = '';
  printCsv(report, by, { write: (s) => { text += s; } });
  return text;
}

test('daily CSV keeps raw numbers, cache column order and zero-usage days', () => {
  const daily = [
    { date: '2026-02-01', cost: 0.000003, turns: 2, input: 10001, output: 222, cacheRead: 340, cacheWrite: 12 },
    { date: '2026-02-02', cost: 0, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  ];
  assert.equal(csv({ daily }), 'date,cost,turns,input,output,cache_write,cache_read\n' +
    '2026-02-01,0.000003,2,10001,222,12,340\n2026-02-02,0,0,0,0,0,0\n');
});

test('CSV tables quote names, include every row and omit session titles', () => {
  assert.equal(csv({ projects: { 'a,"b"\nc': 3 } }, 'project'), 'project,cost\n"a,""b""\nc",3\n');
  const models = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['model-' + i, 15 - i]));
  assert.equal(csv({ models }, 'model').trim().split('\n').length, 13);
  const sessions = [{ id: 's1', project: 'app', title: 'private', cost: 1, turns: 2, start: 'a', end: 'b' }];
  assert.equal(csv({ sessions }, 'session'), 'session,project,cost,turns,start,end\ns1,app,1,2,a,b\n');
});

test('report --csv runs through the CLI against an isolated project directory', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tokentop-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'projects'));
  const record = {
    sessionId: 's1', cwd: '/work/app', timestamp: new Date().toISOString(), type: 'assistant',
    message: { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 20, output_tokens: 40 } },
  };
  writeFileSync(join(dir, 'projects', 's1.jsonl'), JSON.stringify(record) + '\n');
  const bin = fileURLToPath(new URL('../bin/tokentop.js', import.meta.url));
  const run = (...args) => execFileSync(process.execPath, [bin, 'report', '--days', '2', ...args], {
    encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
  });
  const report = JSON.parse(run('--json'));
  assert.equal(report.total.turns, 1);
  const rows = run('--csv').trim().split('\n');
  assert.equal(rows.length, 3);
  assert.ok(rows.some((line) => line.endsWith(',' + report.total.cost + ',1,20,40,0,0')));
  assert.equal(run('--csv', '--by', 'project'), 'project,cost\napp,' + report.total.cost + '\n');
  assert.equal(run('--csv', '--by=model'), 'model,cost\nclaude-opus-5-5,' + report.total.cost + '\n');
});

test('CSV flags reject conflicting formats, unknown tables and other commands', () => {
  assert.throws(() => parseArgs(['report', '--csv', '--json']), /either/);
  assert.throws(() => parseArgs(['report', '--by', 'day']), /requires --csv/);
  assert.throws(() => parseArgs(['report', '--csv', '--by=bad']), /--by must/);
  assert.throws(() => parseArgs(['status', '--csv']), /requires report/);
});
