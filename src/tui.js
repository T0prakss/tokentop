import { c, fit, fmtAgo, fmtClock, fmtCost, fmtDuration, fmtTok, sparkline, bar, width } from './format.js';
import { shortModel } from './pricing.js';
import { dayKey } from './store.js';

const LIVE_MS = 2 * 60_000;
const IDLE_MS = 30 * 60_000;
const SORTS = ['recent', 'cost', 'tokens'];

const totalTok = (t) => t.input + t.output + t.cacheRead + t.cacheWrite;

function status(s, now) {
  const age = now - s.lastTs;
  if (age < LIVE_MS) return { key: 'live', text: c.green('● live') };
  if (age < IDLE_MS) return { key: 'idle', text: c.yellow('● idle') };
  return { key: 'done', text: c.gray('○ done') };
}

function mainModel(s) {
  let best = '';
  let max = -1;
  for (const [m, v] of s.models) if (v.cost > max) [best, max] = [m, v.cost];
  return best ? shortModel(best) : '-';
}

export class TUI {
  constructor(monitor, { version = '', refreshMs = 1000, out = process.stdout, inp = process.stdin } = {}) {
    this.m = monitor;
    this.store = monitor.store;
    this.version = version;
    this.refreshMs = refreshMs;
    this.out = out;
    this.inp = inp;
    this.view = 'list';
    this.sort = 'recent';
    this.liveOnly = false;
    this.selId = null;
    this.scroll = 0;
    this.detailScroll = 0;
    this.lastVersion = -1;
    this.lastSecond = -1;
  }

  start() {
    this.out.write('\x1b[?1049h\x1b[?25l');
    const restore = () => this.out.write('\x1b[?25h\x1b[?1049l');
    process.on('exit', restore);
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
    process.on('uncaughtException', (e) => {
      restore();
      console.error(e);
      process.exit(1);
    });

    if (this.inp.isTTY) this.inp.setRawMode(true);
    this.inp.resume();
    this.inp.on('data', (d) => this.onKey(d.toString()));
    this.out.on('resize', () => this.render(true));

    this.m.poll({ rescanMs: 0 });
    this.render(true);
    this.timer = setInterval(() => {
      this.m.poll();
      this.render();
    }, this.refreshMs);
  }

  stop() {
    clearInterval(this.timer);
    process.exit(0);
  }

  sessions(now = Date.now()) {
    let list = this.store.list();
    if (this.liveOnly) list = list.filter((s) => now - s.lastTs < IDLE_MS);
    const by = {
      recent: (a, b) => b.lastTs - a.lastTs,
      cost: (a, b) => b.cost - a.cost,
      tokens: (a, b) => totalTok(b.tok) - totalTok(a.tok),
    }[this.sort];
    return list.sort(by);
  }

  onKey(k) {
    const list = this.sessions();
    let i = Math.max(0, list.findIndex((s) => s.id === this.selId));
    const page = Math.max(1, this.bodyRows() - 1);
    switch (k) {
      case 'q':
      case '\x03':
        return this.stop();
      case '\x1b[A':
      case 'k':
        if (this.view === 'detail') this.detailScroll = Math.max(0, this.detailScroll - 1);
        else i--;
        break;
      case '\x1b[B':
      case 'j':
        if (this.view === 'detail') this.detailScroll++;
        else i++;
        break;
      case '\x1b[5~':
        if (this.view === 'detail') this.detailScroll = Math.max(0, this.detailScroll - page);
        else i -= page;
        break;
      case '\x1b[6~':
        if (this.view === 'detail') this.detailScroll += page;
        else i += page;
        break;
      case 'g':
      case '\x1b[H':
        i = 0;
        this.detailScroll = 0;
        break;
      case 'G':
      case '\x1b[F':
        i = list.length - 1;
        break;
      case '\r':
      case '\n':
      case '\x1b[C':
        if (list.length) {
          this.view = 'detail';
          this.detailScroll = 0;
        }
        break;
      case '\x1b':
      case '\x1b[D':
      case '\x7f':
      case 'b':
        this.view = 'list';
        break;
      case 's':
        this.sort = SORTS[(SORTS.indexOf(this.sort) + 1) % SORTS.length];
        i = 0;
        break;
      case 'l':
        this.liveOnly = !this.liveOnly;
        i = 0;
        break;
      default:
        return;
    }
    const after = this.sessions();
    i = Math.max(0, Math.min(after.length - 1, i));
    this.selId = after[i]?.id ?? null;
    this.render(true);
  }

  rows() {
    return this.out.rows || 30;
  }
  cols() {
    return Math.max(40, (this.out.columns || 100) - 1); // keep last column free: avoids auto-wrap
  }
  bodyRows() {
    return Math.max(3, this.rows() - 7);
  }

  render(force = false) {
    const now = Date.now();
    const sec = Math.floor(now / 1000);
    if (!force && this.store.version === this.lastVersion && sec === this.lastSecond) return;
    this.lastVersion = this.store.version;
    this.lastSecond = sec;

    const W = this.cols();
    const H = this.rows();
    const lines = [...this.header(W, now)];
    lines.push(...(this.view === 'detail' ? this.detail(W, H - lines.length - 1, now) : this.list(W, H - lines.length - 1, now)));
    while (lines.length < H - 1) lines.push('');
    lines.length = H - 1;
    lines.push(this.footer(W));
    this.out.write('\x1b[H' + lines.map((l) => fit(l, W)).join('\r\n') + '\x1b[J'); // \r: raw mode disables output post-processing on Unix
  }

  header(W, now) {
    const st = this.store;
    const list = st.list();
    const live = list.filter((s) => now - s.lastTs < LIVE_MS).length;
    const today = st.days.get(dayKey(now));
    const week = st.daysBack(7, now).reduce((a, [, d]) => a + (d?.cost || 0), 0);
    const hour = st.costSince(now - 3600_000);

    const left = `${c.inverse(c.bold(' tokentop '))} ${c.dim('v' + this.version)}`;
    const right = `${live ? c.green(`● ${live} live`) : c.gray('○ 0 live')} ${c.dim('·')} ${list.length} sessions ${c.dim('·')} ${fmtClock(now)} `;
    const l1 = left + ' '.repeat(Math.max(1, W - width(left) - width(right))) + right;

    const l2 =
      ` ${c.dim('Today')} ${c.bold(fmtCost(today?.cost))}   ${c.dim('Last hour')} ${c.bold(fmtCost(hour))}` +
      `   ${c.dim('7 days')} ${c.bold(fmtCost(week))}   ${c.dim('Today tokens')} ${fmtTok(today ? totalTok(today.tok) : 0)}` +
      (today ? c.dim(` (${fmtTok(today.tok.output)} out)`) : '');

    const sw = Math.max(10, Math.min(60, W - 30));
    const series = st.minuteSeries(sw, now);
    const l3 = ` ${c.dim('Burn')}  ${c.cyan(sparkline(series))}${c.dim('│')} ${c.dim(`last ${sw}m · now`)} ${c.bold(fmtCost(hour) + '/h')}`;
    return [l1, l2, l3, c.dim('─'.repeat(W))];
  }

  list(W, H, now) {
    const list = this.sessions(now);
    if (!list.length) {
      const roots = this.m.roots;
      return [
        '',
        roots.length
          ? c.dim(`  No sessions in the last ${this.m.sinceMs ? Math.round((now - this.m.sinceMs) / 86400000) : '∞'} days. Start an agent and it will appear here.`)
          : c.yellow('  No Claude Code logs found. Looked in ~/.claude/projects (set CLAUDE_CONFIG_DIR to override).'),
        this.liveOnly ? c.dim('  (live filter on — press l to show all)') : '',
      ];
    }
    let i = list.findIndex((s) => s.id === this.selId);
    if (i < 0) {
      i = 0;
      this.selId = list[0].id;
    }

    const narrow = W < 100;
    const cols = [
      ['', 2],
      ['STATUS', 7],
      ['PROJECT', 16],
      ['SESSION', 0],
      ...(narrow ? [] : [['MODEL', 11], ['TURNS', 6, 'right']]),
      ['TOKENS', 8, 'right'],
      ['COST', 10, 'right'],
      ['LAST', 6, 'right'],
    ];
    const fixed = cols.reduce((a, [, w]) => a + w + 1, 0);
    cols[3][1] = Math.max(10, W - fixed);

    const row = (vals) => cols.map(([, w, al], k) => fit(vals[k], w, al)).join(' ');
    const out = [c.dim(row(cols.map(([h]) => h)))];

    const rows = H - 1;
    if (i < this.scroll) this.scroll = i;
    if (i >= this.scroll + rows) this.scroll = i - rows + 1;
    this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, list.length - rows)));

    for (const s of list.slice(this.scroll, this.scroll + rows)) {
      const sel = s.id === this.selId;
      const vals = [
        sel ? c.cyan('▶') : ' ',
        status(s, now).text,
        c.bold(s.project || '?'),
        s.label,
        ...(narrow ? [] : [mainModel(s), String(s.turns)]),
        fmtTok(totalTok(s.tok)),
        s.cost >= 10 ? c.yellow(fmtCost(s.cost)) : fmtCost(s.cost),
        fmtAgo(s.lastTs, now),
      ];
      const line = row(vals);
      out.push(sel ? `\x1b[48;5;236m${line}\x1b[49m` : line);
    }
    return out;
  }

  detail(W, H, now) {
    const s = this.store.sessions.get(this.selId);
    if (!s) {
      this.view = 'list';
      return this.list(W, H, now);
    }
    const out = [];
    const st = status(s, now);
    out.push(` ${c.bold(s.project || '?')} ${c.dim('·')} ${s.label}`);
    out.push(
      ` ${st.text}   ${c.dim('branch')} ${s.branch || '-'}   ${c.dim('cwd')} ${s.cwd || '-'}   ${c.dim('id')} ${c.gray(s.id.slice(0, 8))}`,
    );
    const hourBurn = s.costSince(now - 3600_000);
    out.push(
      ` ${c.dim('Cost')} ${c.bold(fmtCost(s.cost))}   ${c.dim('Turns')} ${s.turns}   ${c.dim('Prompts')} ${s.prompts}` +
        `   ${c.dim('Duration')} ${fmtDuration(s.lastTs - s.firstTs)}   ${c.dim('Last hour')} ${fmtCost(hourBurn)}`,
    );
    out.push(
      ` ${c.dim('Tokens')} in ${fmtTok(s.tok.input)} · out ${fmtTok(s.tok.output)} · cache write ${fmtTok(s.tok.cacheWrite)}` +
        ` · cache read ${fmtTok(s.tok.cacheRead)}   ${c.dim('Cache hit')} ${c.green(Math.round(s.cacheHitRate * 100) + '%')}`,
    );
    const sw = Math.max(10, Math.min(60, W - 30));
    out.push(` ${c.dim('Burn')}  ${c.cyan(sparkline(this.store.minuteSeries(sw, now, [s])))}${c.dim('│ last ' + sw + 'm')}`);
    if (s.unknownModels.size) out.push(c.yellow(` ! No price for: ${[...s.unknownModels].join(', ')} (counted as $0)`));
    out.push('');

    // Models | Tools side by side
    const half = Math.floor((W - 2) / 2);
    const models = [...s.models].filter(([, v]) => v.turns > 0).sort((a, b) => b[1].cost - a[1].cost);
    const tools = [...s.tools].sort((a, b) => b[1] - a[1]);
    const maxTool = tools[0]?.[1] || 1;
    const left = [c.dim('MODELS')].concat(
      models.map(([m, v]) => `${fit(shortModel(m), 12)} ${fit(fmtCost(v.cost), 9, 'right')} ${c.dim(v.turns + ' turns')}`),
    );
    const bw = Math.max(5, half - 28);
    const right = [c.dim('TOOLS')].concat(
      tools.slice(0, 8).map(([n, k]) => `${fit(n, 18)} ${fit(String(k), 5, 'right')} ${c.magenta(bar(k / maxTool, bw))}`),
    );
    const sideRows = Math.min(Math.max(left.length, right.length), 9);
    for (let r = 0; r < sideRows; r++) out.push(' ' + fit(left[r] || '', half) + ' ' + (right[r] || ''));
    out.push('');

    out.push(c.dim(' ACTIVITY (newest first)'));
    const evs = s.events.slice().reverse();
    const room = Math.max(1, H - out.length);
    this.detailScroll = Math.min(this.detailScroll, Math.max(0, evs.length - room));
    for (const e of evs.slice(this.detailScroll, this.detailScroll + room)) {
      const time = c.gray(e.ts ? fmtClock(e.ts) : '--:--:--');
      const tag =
        e.type === 'tool' ? c.magenta(fit(e.name, 14)) : e.type === 'prompt' ? c.cyan(fit('› you', 14)) : c.blue(fit('claude', 14));
      out.push(` ${time}  ${tag} ${e.type === 'text' ? c.dim(e.detail) : e.detail}`);
    }
    return out;
  }

  footer(W) {
    const keys =
      this.view === 'detail'
        ? '↑↓ scroll  esc back  q quit'
        : `↑↓ select  enter details  s sort: ${this.sort}  l live only: ${this.liveOnly ? 'on' : 'off'}  q quit`;
    return c.inverse(fit(' ' + keys, W));
  }
}
