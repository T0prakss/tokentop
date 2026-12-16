import { c, fit, fmtCost, fmtTok, bar } from './format.js';
import { shortModel } from './pricing.js';

const sumMap = (into, from) => {
  for (const [k, v] of from) into.set(k, (into.get(k) || 0) + v);
};

export function buildReport(store, days, now = Date.now()) {
  const rows = store.daysBack(days, now);
  const models = new Map();
  const projects = new Map();
  const total = { cost: 0, turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const daily = rows.map(([date, d]) => {
    const r = {
      date,
      cost: d?.cost || 0,
      turns: d?.turns || 0,
      input: d?.tok.input || 0,
      output: d?.tok.output || 0,
      cacheRead: d?.tok.cacheRead || 0,
      cacheWrite: d?.tok.cacheWrite || 0,
    };
    for (const k of Object.keys(total)) total[k] += r[k];
    if (d) {
      sumMap(models, d.models);
      sumMap(projects, d.projects);
    }
    return r;
  });
  const from = rows[0][0];
  const sessions = store
    .list()
    .filter((s) => s.cost > 0 && s.lastTs >= new Date(from + 'T00:00:00').getTime())
    .sort((a, b) => b.cost - a.cost)
    .map((s) => ({
      id: s.id,
      project: s.project,
      title: s.label,
      cost: s.cost,
      turns: s.turns,
      start: new Date(s.firstTs).toISOString(),
      end: new Date(s.lastTs).toISOString(),
    }));
  const sorted = (m) =>
    Object.fromEntries([...m].filter(([, v]) => v > 0.000001).sort((a, b) => b[1] - a[1]));
  return { from, to: rows.at(-1)[0], total, daily, models: sorted(models), projects: sorted(projects), sessions };
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

export function printCsv(r, by = 'day', out = process.stdout) {
  const row = (...values) => out.write(values.map(csvCell).join(',') + '\n');
  if (by === 'model' || by === 'project') {
    row(by, 'cost');
    for (const [name, cost] of Object.entries(by === 'model' ? r.models : r.projects)) row(name, cost);
  } else if (by === 'session') {
    row('session', 'project', 'cost', 'turns', 'start', 'end');
    for (const s of r.sessions) row(s.id, s.project, s.cost, s.turns, s.start, s.end);
  } else {
    row('date', 'cost', 'turns', 'input', 'output', 'cache_write', 'cache_read');
    for (const d of r.daily) row(d.date, d.cost, d.turns, d.input, d.output, d.cacheWrite, d.cacheRead);
  }
}

export function printReport(r, out = process.stdout) {
  const w = (s = '') => out.write(s + '\n');
  w(`${c.bold('tokentop report')} ${c.dim(`· ${r.from} → ${r.to}`)}`);
  w();
  const head = ['DATE', 'COST', 'TURNS', 'INPUT', 'OUTPUT', 'CACHE WRITE', 'CACHE READ'];
  const widths = [12, 10, 7, 9, 9, 12, 11];
  const row = (v) => v.map((x, i) => fit(x, widths[i], i ? 'right' : 'left')).join(' ');
  w(c.dim(row(head)));
  for (const d of r.daily) {
    const vals = [d.date, fmtCost(d.cost), String(d.turns), fmtTok(d.input), fmtTok(d.output), fmtTok(d.cacheWrite), fmtTok(d.cacheRead)];
    w(d.cost ? row(vals) : c.dim(row(vals)));
  }
  const t = r.total;
  w(c.bold(row(['TOTAL', fmtCost(t.cost), String(t.turns), fmtTok(t.input), fmtTok(t.output), fmtTok(t.cacheWrite), fmtTok(t.cacheRead)])));

  const section = (title, obj, label = (k) => k, limit = 10) => {
    const entries = Object.entries(obj).slice(0, limit);
    if (!entries.length) return;
    w();
    w(c.dim(title));
    for (const [k, v] of entries) {
      const frac = t.cost ? v / t.cost : 0;
      w(`${fit(label(k), 24)} ${fit(fmtCost(v), 10, 'right')}  ${c.cyan(bar(frac, 20))} ${c.dim(Math.round(frac * 100) + '%')}`);
    }
  };
  section('BY MODEL', r.models, shortModel);
  section('BY PROJECT', r.projects);
  if (r.sessions.length) {
    w();
    w(c.dim('TOP SESSIONS'));
    for (const s of r.sessions.slice(0, 10)) {
      w(`${fit(fmtCost(s.cost), 10, 'right')}  ${fit(s.project || '?', 16)} ${fit(s.title, 60)}`);
    }
  }
}
