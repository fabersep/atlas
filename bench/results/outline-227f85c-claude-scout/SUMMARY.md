# Claude Code Scout benchmark: Sonnet alone vs Sonnet + Atlas vs Sonnet + Atlas + Haiku Scout

Measured 2026-11-28 with Claude Code 2.1.330, Atlas built from this branch.

## Setup

- **Repos:** [Outline](https://github.com/outline/outline) at `227f85c` (2,662 files, 14,424 declarations, whole repo scanned) and a private Flutter + TypeScript app (992 files, 11,905 declarations). Only the Outline runs are published here; the private app's numbers appear in the totals.
- **Tasks:** 4 per repo: 3 trace or impact questions and 1 edit (`../../claude-scout-tasks.json` has the Outline ones). Each task ran twice in every arm, which makes 48 runs. The arm order rotates per task.
- **Every run is a fresh `claude -p` session** (`--no-session-persistence`, `--setting-sources project`, `--strict-mcp-config`, `Bash`/`WebFetch`/`WebSearch` off, edits allowed). All numbers are the whole run: every model, the Scout included.
- **Arms:**
  - `A-alone`: Sonnet 5.5 at `low` effort with Grep, Glob and Read. No Atlas, no subagents.
  - `B-atlas`: A plus the Atlas MCP server, the `PreToolUse` Grep enrich hook and the rules block `init` writes. No subagents.
  - `C-scout`: B plus the `atlas-scout` agent (Haiku 5.5, `low` effort, Atlas tools and Read only) and one line telling Sonnet to hand the exploration to it first.
- **Runner:** `bench/run-claude-scout.py` writes one `claude -p` JSON per run (git ignores them, as for the other benchmarks). **Tables:** `bench/summarize-claude-scout.py <dir> [scores.json]`, where `scores.json` maps a run name to 1 (correct) or 0.
- **Cost** is `total_cost_usd` as Claude Code reports it, at list price with real prompt caching. **Time** is wall clock, because `duration_ms` leaves out a Scout running in the background.
- **Correct** means every key point of a hand-checked answer key is present. For edits, the diff does what was asked.

## Results (both repos, 16 runs per arm)

| | A: Sonnet alone | B: + Atlas | C: + Atlas + Haiku Scout | C vs A |
| :--- | ---: | ---: | ---: | ---: |
| Cost | $2.14 | $2.28 | **$1.34** | **-37%** |
| Questions only (12 runs) | $1.89 | $2.01 | **$1.04** | **-45%** |
| Edits only (4 runs) | $0.25 | $0.27 | $0.30 | +20% |
| Wall time | **467 s** | 422 s | 926 s | **+98%** |
| Questions only | 418 s | 368 s | 854 s | +104% |
| Main-model turns | 193 | 167 | **37** | -81% |
| Scout used | - | - | 14 of 16 | |
| Correct | 16/16 | 14/16 | 15/16 | |

In arm C, Sonnet cost $1.18 and the Haiku Scout $0.16.

| Repo | Arm | Cost $ | Time s | Correct |
| :--- | :--- | ---: | ---: | ---: |
| Outline | A | 0.89 | 219 | 8/8 |
| Outline | B | 1.06 | 199 | 8/8 |
| Outline | C | **0.68** | 477 | 7/8 |
| Private app | A | 1.25 | 248 | 8/8 |
| Private app | B | 1.22 | 223 | 6/8 |
| Private app | C | **0.66** | 449 | 8/8 |

## What it shows

- **The Scout cuts cost.** On questions, Sonnet reads the Scout's report in one or two turns instead of 8 to 20 turns of search and read, so the total bill falls 45%. Haiku's own share is small: 12% of arm C.
- **The Scout does not save time; it takes about twice as long.** Haiku makes many tool calls one after another while Sonnet waits. Atlas alone (B) was 10% faster than A, but 7% more expensive.
- **Edits gain nothing.** On a small edit, Sonnet usually skips the Scout or finishes quickly anyway, so edits cost the same or slightly more.
- **Accuracy holds.** The one C miss (Outline `suspend`, run 2) left out one of four event processors. Its Scout has no Grep, and Atlas search did not surface it. The two B misses left out a collection that account deletion keeps behind.
- **All six Outline edits** counted inside `ctx.state.transaction`, which the route never sets (the middleware sets `ctx.transaction`). This is the same in all three arms, so it does not change the comparison.

The Outline per-run table below is `bench/summarize-claude-scout.py` output (Neutral $ prices every input token at the base input price, so prompt caching does not decide the comparison).

## Outline runs

| Run | Cost $ | Neutral $ | Time s | Turns | Scout | Correct |
|---|--:|--:|--:|--:|--:|--:|
| outline/apikey-limit/A-alone/1 | 0.069 | 0.368 | 15 | 9 | 0 | 1 |
| outline/apikey-limit/B-atlas/1 | 0.074 | 0.337 | 16 | 8 | 0 | 1 |
| outline/apikey-limit/C-scout/1 | 0.074 | 0.356 | 14 | 7 | 0 | 1 |
| outline/apikey-limit/A-alone/2 | 0.055 | 0.301 | 13 | 6 | 0 | 1 |
| outline/apikey-limit/B-atlas/2 | 0.071 | 0.337 | 15 | 7 | 0 | 1 |
| outline/apikey-limit/C-scout/2 | 0.082 | 0.435 | 15 | 8 | 0 | 1 |
| outline/matchevent-impact/A-alone/1 | 0.054 | 0.189 | 15 | 5 | 0 | 1 |
| outline/matchevent-impact/B-atlas/1 | 0.050 | 0.137 | 12 | 2 | 0 | 1 |
| outline/matchevent-impact/C-scout/1 | 0.078 | 0.306 | 41 | 2 | 1 | 1 |
| outline/matchevent-impact/A-alone/2 | 0.047 | 0.186 | 12 | 3 | 0 | 1 |
| outline/matchevent-impact/B-atlas/2 | 0.048 | 0.136 | 11 | 2 | 0 | 1 |
| outline/matchevent-impact/C-scout/2 | 0.075 | 0.305 | 39 | 2 | 1 | 1 |
| outline/suspend/A-alone/1 | 0.193 | 0.656 | 51 | 25 | 0 | 1 |
| outline/suspend/B-atlas/1 | 0.327 | 0.706 | 46 | 21 | 0 | 1 |
| outline/suspend/C-scout/1 | 0.113 | 0.369 | 156 | 1 | 1 | 1 |
| outline/suspend/A-alone/2 | 0.183 | 0.657 | 50 | 26 | 0 | 1 |
| outline/suspend/B-atlas/2 | 0.228 | 0.692 | 45 | 22 | 0 | 1 |
| outline/suspend/C-scout/2 | 0.098 | 0.380 | 100 | 2 | 1 | 0 |
| outline/webhook-fail/A-alone/1 | 0.163 | 0.763 | 35 | 14 | 0 | 1 |
| outline/webhook-fail/B-atlas/1 | 0.132 | 0.401 | 25 | 10 | 0 | 1 |
| outline/webhook-fail/C-scout/1 | 0.076 | 0.242 | 45 | 1 | 1 | 1 |
| outline/webhook-fail/A-alone/2 | 0.130 | 0.441 | 29 | 12 | 0 | 1 |
| outline/webhook-fail/B-atlas/2 | 0.134 | 0.406 | 29 | 11 | 0 | 1 |
| outline/webhook-fail/C-scout/2 | 0.085 | 0.258 | 67 | 1 | 1 | 1 |
