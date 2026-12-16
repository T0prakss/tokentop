import { readFileSync } from 'node:fs';
import { Monitor } from './monitor.js';
import { TUI } from './tui.js';
import { DemoMonitor } from './demo.js';
import { buildReport, printReport, printCsv } from './report.js';
import { fmtCost } from './format.js';
import { dayKey } from './store.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `tokentop ${pkg.version} — htop for your AI coding agents

Usage
  tokentop                 live dashboard of every agent session
  tokentop report          daily / model / project cost report
  tokentop status          one-line summary (for shell prompts & status lines)

Options
  -d, --days <n>     how many days of history to load (default 30, 0 = all)
  --json             machine-readable output (report, status)
  --csv              export a report as comma-separated values
  --by <table>       CSV table: day (default), model, project or session
  --interval <ms>    dashboard refresh interval (default 1000)
  --demo             try the dashboard with simulated sessions
  -v, --version      print version
  -h, --help         show this help

Environment
  CLAUDE_CONFIG_DIR  Claude Code config dir(s), comma separated (default ~/.claude)
  NO_COLOR           disable colors

Keys (dashboard)
  ↑/↓ j/k  select    enter  details    esc  back
  s  cycle sort       l  live only       q  quit
`;

export function parseArgs(argv) {
  const opts = { cmd: 'top', days: undefined, json: false, interval: 1000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '-h' || a === '--help') opts.cmd = 'help';
    else if (a === '-v' || a === '--version') opts.cmd = 'version';
    else if (a === '-d' || a === '--days') opts.days = Number(next());
    else if (a.startsWith('--days=')) opts.days = Number(a.slice(7));
    else if (a === '--json') opts.json = true;
    else if (a === '--csv') opts.csv = true;
    else if (a === '--by') opts.by = next();
    else if (a.startsWith('--by=')) opts.by = a.slice(5);
    else if (a === '--demo') opts.demo = true;
    else if (a === '--interval') opts.interval = Math.max(200, Number(next()) || 1000);
    else if (['report', 'status', 'top'].includes(a)) opts.cmd = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (opts.days !== undefined && !(opts.days >= 0)) throw new Error('--days must be a number >= 0');
  if (opts.csv && opts.json) throw new Error('choose either --csv or --json');
  if (opts.csv && !['report', 'help', 'version'].includes(opts.cmd)) throw new Error('--csv requires report');
  if (opts.by !== undefined) {
    if (!opts.csv) throw new Error('--by requires --csv');
    if (!['day', 'model', 'project', 'session'].includes(opts.by)) throw new Error('--by must be day, model, project or session');
  }
  return opts;
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    console.error(`tokentop: ${e.message}\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }

  if (opts.cmd === 'help') return void process.stdout.write(HELP);
  if (opts.cmd === 'version') return void console.log(pkg.version);

  if (opts.cmd === 'status') {
    const m = new Monitor({ days: 1 });
    m.poll({ rescanMs: 0 });
    const now = Date.now();
    const today = m.store.days.get(dayKey(now))?.cost || 0;
    const hour = m.store.costSince(now - 3600_000);
    const live = m.store.list().filter((s) => now - s.lastTs < 120_000).length;
    if (opts.json) console.log(JSON.stringify({ today, lastHour: hour, live }));
    else console.log(`${fmtCost(today)} today · ${fmtCost(hour)}/h · ${live} live`);
    return;
  }

  if (opts.cmd === 'report' || (!process.stdout.isTTY && !opts.demo)) {
    const days = opts.days ?? 7;
    const m = new Monitor({ days: days || 0 });
    m.poll({ rescanMs: 0 });
    if (!m.roots.length) {
      console.error('tokentop: no Claude Code logs found in ~/.claude/projects (set CLAUDE_CONFIG_DIR).');
      process.exitCode = 1;
      return;
    }
    const span = days || Math.max(1, m.store.days.size && daysSinceOldest(m.store));
    const r = buildReport(m.store, span);
    if (opts.json) console.log(JSON.stringify(r, null, 2));
    else if (opts.csv) printCsv(r, opts.by);
    else printReport(r);
    return;
  }

  const m = opts.demo ? new DemoMonitor() : new Monitor({ days: opts.days ?? 30 });
  new TUI(m, { version: pkg.version, refreshMs: opts.interval }).start();
}

function daysSinceOldest(store) {
  const oldest = [...store.days.keys()].sort()[0];
  return Math.ceil((Date.now() - new Date(oldest + 'T00:00:00').getTime()) / 86_400_000) + 1;
}
