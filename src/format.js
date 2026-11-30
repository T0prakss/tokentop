const useColor =
  !!process.env.FORCE_COLOR || (!process.env.NO_COLOR && process.env.TERM !== 'dumb' && !!process.stdout.isTTY);

const wrap = (open, close) => (s) => (useColor ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  inverse: wrap(7, 27),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  blue: wrap(34, 39),
  magenta: wrap(35, 39),
  cyan: wrap(36, 39),
  gray: wrap(90, 39),
};

export function fmtCost(n) {
  if (!n || n < 0.005) return '$0.00';
  if (n < 1000) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

export function fmtTok(n) {
  if (!n) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}K`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
  return `${(n / 1e9).toFixed(1)}B`;
}

export function fmtAgo(ts, now = Date.now()) {
  if (!ts) return '-';
  const s = Math.max(0, (now - ts) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function fmtDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function fmtClock(ts) {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':');
}

const BARS = '▁▂▃▄▅▆▇█';
export function sparkline(values) {
  const max = Math.max(...values, 0);
  return values
    .map((v) => (v <= 0 || max <= 0 ? ' ' : BARS[Math.min(7, Math.floor((v / max) * 7.999))]))
    .join('');
}

export function bar(frac, width) {
  const n = Math.max(0, Math.min(width, Math.round(frac * width)));
  return '█'.repeat(n) + ' '.repeat(width - n);
}

// --- terminal width aware string helpers ---------------------------------

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

function charWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (cp >= 0x300 && cp <= 0x36f) return 0; // combining marks
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
    return 2;
  return 1;
}

export function width(s) {
  let w = 0;
  for (const ch of String(s).replace(ANSI, '')) w += charWidth(ch.codePointAt(0));
  return w;
}

/** Truncate (with …) or pad to exactly `w` columns. ANSI codes are preserved. */
export function fit(s, w, align = 'left') {
  s = String(s ?? '');
  if (w <= 0) return '';
  const vis = width(s);
  if (vis <= w) {
    const pad = ' '.repeat(w - vis);
    return align === 'right' ? pad + s : s + pad;
  }
  let out = '';
  let cur = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\x1b') {
      const m = s.slice(i).match(/^\x1b\[[0-9;?]*[A-Za-z]/);
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const ch = String.fromCodePoint(s.codePointAt(i));
    const cw = charWidth(ch.codePointAt(0));
    if (cur + cw > w - 1) break;
    out += ch;
    cur += cw;
    i += ch.length;
  }
  return out + '…' + ' '.repeat(Math.max(0, w - cur - 1)) + (useColor && /\x1b/.test(out) ? '\x1b[0m' : '');
}
