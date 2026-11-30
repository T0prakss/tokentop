// Renders the --demo dashboard to SVG for the README:  FORCE_COLOR=1 node scripts/screenshot.mjs
import fs from 'node:fs';
import { DemoMonitor } from '../src/demo.js';
import { TUI } from '../src/tui.js';
import { width } from '../src/format.js';

const COLS = 118;
const ROWS = 20;
const DETAIL_ROWS = 30;
const CW = 8.4;
const LH = 19;
const PAD = 16;
const BAR = 30;

const PALETTE = {
  fg: '#d4d4d8', bg: '#0f1117', dim: '#71717a', gray: '#6b7280', sel: '#262a35',
  31: '#f87171', 32: '#4ade80', 33: '#facc15', 34: '#60a5fa', 35: '#c084fc', 36: '#22d3ee', 90: '#6b7280',
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function toSvg(frame, ROWS) {
  const lines = frame.replace(/^\x1b\[H/, '').replace(/\x1b\[J$/, '').split('\r\n');
  const W = Math.ceil(COLS * CW + PAD * 2);
  const H = BAR + ROWS * LH + PAD * 2;
  const parts = [];
  lines.forEach((line, row) => {
    const st = { fg: null, bold: false, dim: false, inv: false, bg: null };
    let col = 0;
    const y = BAR + PAD + row * LH;
    for (const tok of line.split(/(\x1b\[[0-9;]*m)/)) {
      const m = tok.match(/^\x1b\[([0-9;]*)m$/);
      if (m) {
        const codes = m[1].split(';').map(Number);
        for (let i = 0; i < codes.length; i++) {
          const k = codes[i];
          if (k === 0) Object.assign(st, { fg: null, bold: false, dim: false, inv: false, bg: null });
          else if (k === 1) st.bold = true;
          else if (k === 2) st.dim = true;
          else if (k === 22) st.bold = st.dim = false;
          else if (k === 7) st.inv = true;
          else if (k === 27) st.inv = false;
          else if (k === 39) st.fg = null;
          else if (k === 49) st.bg = null;
          else if (k === 48) (st.bg = PALETTE.sel), (i += 2);
          else if (PALETTE[k]) st.fg = PALETTE[k];
        }
        continue;
      }
      if (!tok) continue;
      const w = width(tok);
      const x = PAD + col * CW;
      let fg = st.fg || (st.dim ? PALETTE.dim : PALETTE.fg);
      let bg = st.bg;
      if (st.inv) [fg, bg] = [PALETTE.bg, st.fg || PALETTE.fg];
      if (bg) parts.push(`<rect x="${x.toFixed(1)}" y="${y - 14}" width="${(w * CW).toFixed(1)}" height="${LH}" fill="${bg}"/>`);
      // Place every word at its exact column so alignment never depends on the font.
      let wc = col;
      for (const word of tok.split(/( +)/)) {
        const ww = width(word);
        if (word.trim()) {
          const wx = PAD + wc * CW;
          const block = /^[█▁▂▃▄▅▆▇─]+$/.test(word);
          parts.push(
            `<text x="${wx.toFixed(1)}" y="${y}" fill="${fg}"${st.bold ? ' font-weight="700"' : ''}${block ? ` textLength="${(ww * CW).toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(word)}</text>`,
          );
        }
        wc += ww;
      }
      col += w;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" rx="10" fill="${PALETTE.bg}"/>
<rect width="${W}" height="${BAR}" rx="10" fill="#1c1f29"/><rect y="${BAR - 10}" width="${W}" height="10" fill="#1c1f29"/>
<circle cx="18" cy="15" r="6" fill="#ff5f57"/><circle cx="38" cy="15" r="6" fill="#febc2e"/><circle cx="58" cy="15" r="6" fill="#28c840"/>
<text x="${W / 2}" y="20" fill="#9ca3af" text-anchor="middle" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="13">npx tokentop</text>
<g font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace" font-size="14" xml:space="preserve">
${parts.join('\n')}
</g>
</svg>
`;
}

let frame = '';
const out = { columns: COLS + 1, rows: ROWS, write: (s) => (frame = s), on() {} };
const demo = new DemoMonitor();
demo.poll();
const tui = new TUI(demo, { version: '0.1.0', out });

fs.mkdirSync('docs', { recursive: true });
tui.render(true);
fs.writeFileSync('docs/dashboard.svg', toSvg(frame, ROWS));
tui.view = 'detail';
out.rows = DETAIL_ROWS;
tui.render(true);
fs.writeFileSync('docs/detail.svg', toSvg(frame, DETAIL_ROWS));
console.log('wrote docs/dashboard.svg, docs/detail.svg');
