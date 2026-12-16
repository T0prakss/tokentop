<div align="center">

# tokentop

**`htop` for your AI coding agents.**
Live tokens, cost and tool calls for every Claude Code session on your machine — in one terminal screen.

```sh
npx tokentop
```

Zero dependencies · 100% local · works with logs you already have

<img src="docs/dashboard.svg" alt="tokentop dashboard" width="100%">

</div>

---

Your agent spent $40 while you were getting coffee. Which session? Which loop? How fast is it burning right now?
Claude Code already writes everything it does to `~/.claude/projects`. **tokentop** reads those logs and shows you, live:

- **Every session at a glance**: live, idle or done, plus project, model, turns, tokens, cost and last activity
- **Burn rate**: a per-minute cost sparkline and $/hour across all sessions
- **Session drill-down**: the cost split per model, cache hit rate, the tools it uses most, and a live activity feed (every `Bash`, `Edit` and `Read` it runs)
- **Reports**: daily / per-model / per-project / top-session breakdowns, with `--json` for scripts
- **Status line**: a one-liner (`$12.40 today · $3.10/h · 2 live`) for your shell prompt or Claude Code's status line

## Install

```sh
npx tokentop            # run without installing
npm install -g tokentop # or install globally
```

Requires Node.js 18+. Works on macOS, Linux and Windows.

No logs yet? See it in action with simulated sessions:

```sh
npx tokentop --demo
```

## Usage

```text
tokentop                 live dashboard of every agent session
tokentop report          daily / model / project cost report
tokentop status          one-line summary (for shell prompts & status lines)

  -d, --days <n>     how many days of history to load (default 30, 0 = all)
  --json             machine-readable output (report, status)
  --csv              export a report as comma-separated values
  --by <table>       CSV table: day (default), model, project or session
  --interval <ms>    dashboard refresh interval (default 1000)
  --demo             try the dashboard with simulated sessions
```

**Dashboard keys:** `↑/↓` or `j/k` select · `enter` details · `esc` back · `s` cycle sort (recent / cost / tokens) · `l` live sessions only · `q` quit

<img src="docs/detail.svg" alt="tokentop session detail" width="100%">

### Reports

```text
$ tokentop report --days 7
DATE               COST   TURNS     INPUT    OUTPUT  CACHE WRITE  CACHE READ
2026-11-24       $12.40     124       426      214K         308K         44M
...
TOTAL            $81.20     902      2.1K      1.4M         3.9M        210M

BY MODEL
opus-5.5                     $72.10  ██████████████████   89%
sonnet-5.5                    $9.10  ██                   11%
```

Use `tokentop report --json` for the full report or export one table to a spreadsheet:

```sh
tokentop report --days 7 --csv > daily.csv
tokentop report --csv --by project > projects.csv
```

The daily CSV includes zero-usage days and uses raw numbers: `date,cost,turns,input,output,cache_write,cache_read`. Use `--by model` or `--by project` for costs by name. `--by session` exports IDs, projects, costs, turns and timestamps without prompt text or titles.

### In Claude Code's status line

Add this to `~/.claude/settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "tokentop status" }
}
```

## How accurate is it?

tokentop prices every API response from its `usage` block (input, output, 5-minute and 1-hour cache writes, cache reads, fast mode, web searches) using Anthropic's list prices in [`src/pricing.js`](src/pricing.js).

Some billed requests never show up as transcript lines, such as interrupted streams and title generation. To cover them, tokentop reconciles each session with the running totals Claude Code itself records, and adds only the missing difference. On the author's machine, **37 of 37 sessions matched Claude Code's own cost to the cent**.

For comparison, adding up only the transcript lines undercounts. On the same 35 sessions:

| | Total | vs. Claude Code's own total | Sessions exact to the cent |
| --- | --- | --- | --- |
| Claude Code (`cost-state`) | $274.86 | (reference) | (reference) |
| **tokentop** | **$274.86** | **0.00%** | **35 / 35** |
| ccusage 20.1.2 | $266.55 | −3.03% (worst session −13.7%) | 2 / 35 |

ccusage is a great tool, and this isn't a knock on it. It counts exactly what's in the transcripts; the gap comes from billed requests that never get a transcript line. You can reproduce this on your own logs: `tokentop report --json` vs `npx ccusage session --json`.

These are API list prices. On a Pro/Max subscription they tell you what the same usage would cost on the API, not what you pay.

## Privacy

Everything runs locally. tokentop only **reads** files under `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`). It makes no network requests and sends no telemetry.

## Roadmap

- [ ] More agents: Codex CLI, Gemini CLI, Aider, OpenCode. **Adding one is a single file**, see below
- [ ] Budgets and alerts (`--budget 20/day`, desktop notification)
- [x] CSV export
- [ ] Per-subagent breakdown

## Contributing

PRs are very welcome. The code is small and dependency-free:

| File | What it does |
| --- | --- |
| `src/sources/claude.js` | finds and tails Claude Code transcripts, parses records into events |
| `src/store.js` | aggregates events into sessions, days, models, projects |
| `src/pricing.js` | model price table (the only file to touch when prices change) |
| `src/tui.js` | the dashboard |
| `src/report.js` | `tokentop report` |

**Adding an agent:** write `src/sources/<agent>.js` exporting `getRoots`, `find` and `parse` (return the event shapes listed at the top of `store.js`), then register it in `src/monitor.js`. Please include a small anonymized log fixture in `test/`.

```sh
npm test                                   # node:test, no deps
node bin/tokentop.js --demo                # run locally
FORCE_COLOR=1 node scripts/screenshot.mjs  # regenerate README screenshots
```

## License

MIT
