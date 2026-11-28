# Outline `227f85c` Benchmark — Q-B (A/D/C) & Active Scout vs Explore

Measured 2026-11-28 with Claude Code on [Outline](https://github.com/outline/outline) at `227f85c` (2,662 files, 14,424 declarations, whole repo scanned) using Atlas built from `claude/antigravity-pre-invoke-and-readme` (`b12af4c`: `investigate` context pack, TS event-listener indexing including `perform` handlers, compact entrypoint rendering, `UserPromptSubmit` `pre-prompt` hook, `PreToolUse` `pre-grep` hook, and tightened Haiku Scout).

This follows the earlier 48-run study (`../outline-227f85c-claude-scout/SUMMARY.md`) and directly tests:
1. **Q-B (24 runs, $2.57 total, 0 errors):** `A-alone` vs `D-explore` (Haiku Explore without Atlas) vs `C-scout` (Atlas + `pre-prompt` + `pre-grep` + defensive routing rules).
2. **Active Scout vs Explore (4 runs, $0.45 total, 0 errors):** `C-scout-active` (tightened Haiku Scout + `investigate` + `Grep`/`Glob` fallback, 4–5 turn budget) vs `D-explore-active` (Atlas-less Haiku Explore with the same 4–5 turn budget) on `suspend` and `webhook-fail`.

---

## Part 1: 24-Run Q-B Benchmark (`A-alone` vs `D-explore` vs `C-scout`)

4 Outline tasks (`apikey-limit`, `matchevent-impact`, `suspend`, `webhook-fail`) × 2 repetitions = 8 runs per arm.

### Arm Totals

| Arm | Runs | Cost $ | Cache-neutral $ | Input tok | Output tok | Time s | Turns | Scout used | `suspend` processors |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| `A-alone` (Sonnet 5.5 low) | 8 | $0.81 | $2.71 | 1,220,713 | 26,842 | 185 | 115 | 0/8 | 4/4, 4/4 |
| `D-explore` (Haiku Explore, no Atlas) | 8 | $0.86 | $2.97 | 1,367,102 | 23,842 | 170 | 101 | 0/8 | 4/4, 4/4 |
| `C-scout` (Atlas + `pre-prompt` + `pre-grep` + rules) | 8 | $0.90 | **$2.67** | 1,226,116 | **21,510** | **157 (-15%)** | **81 (-30%)** | **0/8** | 4/4, 4/4 |

### Key Findings (Part 1)

1. **`pre-prompt` (`UserPromptSubmit`) + `pre-grep` + event indexing alone improved speed and turns:**
   - `C-scout` reduced main-model turns by **30%** (115 → 81), wall time by **15%** (185s → 157s), and output tokens by **20%** (26.8k → 21.5k), while finding **4/4** `users.suspend` processors in both runs.
   - Real cost was $0.09 higher than `A-alone` ($0.90 vs $0.81) solely due to cold-start cache-write overhead of loading the 9 MCP tool schemas in single-turn fresh sessions; cache-neutral cost was lower in `C-scout` ($2.67 vs $2.71).
2. **Defensive routing + `pre-prompt` prevented self-delegation (0/8 Scout, 0/8 Explore, 0 MCP calls):**
   - Because `renderClaudeRulesBlock()` said *"Delegate ... only for open-ended ...; skip it for ..."* and `pre-prompt` injected entry points before turn 1, Sonnet treated entry points as already known and skipped both `atlas-scout` and `explore`.
   - Part 1 therefore measured the hook + event-indexing effect in isolation, motivating Part 2 and the subsequent routing-rule update in `src/init/init.ts`.
3. **Edit task (`apikey-limit`):** All 6 runs edited `server/routes/api/apiKeys/apiKeys.ts` to add the 25-key limit in 11–12s (6–8 turns), and as in the prior study all 6 used `ctx.state.transaction`.

### Per-Run Table (Part 1)

| Run | Cost $ | Neutral $ | Time s | Turns | Scout |
|---|--:|--:|--:|--:|--:|
| `outline/apikey-limit/A-alone/1` | 0.069 | 0.215 | 12 | 8 | 0 |
| `outline/apikey-limit/C-scout/1` | 0.093 | 0.341 | 12 | 8 | 0 |
| `outline/apikey-limit/D-explore/1` | 0.071 | 0.236 | 11 | 7 | 0 |
| `outline/apikey-limit/A-alone/2` | 0.032 | 0.212 | 11 | 7 | 0 |
| `outline/apikey-limit/C-scout/2` | 0.035 | 0.222 | 11 | 6 | 0 |
| `outline/apikey-limit/D-explore/2` | 0.032 | 0.233 | 11 | 7 | 0 |
| `outline/matchevent-impact/A-alone/1` | 0.070 | 0.179 | 13 | 6 | 0 |
| `outline/matchevent-impact/C-scout/1` | 0.074 | 0.117 | 11 | 2 | 0 |
| `outline/matchevent-impact/D-explore/1` | 0.074 | 0.151 | 13 | 6 | 0 |
| `outline/matchevent-impact/A-alone/2` | 0.034 | 0.139 | 14 | 6 | 0 |
| `outline/matchevent-impact/C-scout/2` | 0.036 | 0.173 | 11 | 3 | 0 |
| `outline/matchevent-impact/D-explore/2` | 0.045 | 0.205 | 14 | 8 | 0 |
| `outline/suspend/A-alone/1` | 0.235 | 0.763 | 47 | 34 | 0 |
| `outline/suspend/C-scout/1` | 0.246 | 0.535 | 35 | 20 | 0 |
| `outline/suspend/D-explore/1` | 0.192 | 0.654 | 39 | 25 | 0 |
| `outline/suspend/A-alone/2` | 0.143 | 0.497 | 38 | 26 | 0 |
| `outline/suspend/C-scout/2` | 0.187 | 0.653 | 38 | 24 | 0 |
| `outline/suspend/D-explore/2` | 0.171 | 0.524 | 30 | 21 | 0 |
| `outline/webhook-fail/A-alone/1` | 0.125 | 0.311 | 24 | 13 | 0 |
| `outline/webhook-fail/C-scout/1` | 0.138 | 0.285 | 20 | 9 | 0 |
| `outline/webhook-fail/D-explore/1` | 0.152 | 0.461 | 26 | 13 | 0 |
| `outline/webhook-fail/A-alone/2` | 0.101 | 0.394 | 26 | 15 | 0 |
| `outline/webhook-fail/C-scout/2` | 0.091 | 0.341 | 19 | 9 | 0 |
| `outline/webhook-fail/D-explore/2` | 0.126 | 0.508 | 27 | 14 | 0 |

---

## Part 2: 4-Run Active Scout vs Atlas-less Explore (`suspend` + `webhook-fail`)

Delegation explicitly triggered on both multi-file trace questions so `C-scout-active` (Haiku Scout + `investigate` + `Grep`/`Glob` fallback, 4–5 turn cap) and `D-explore-active` (Haiku Explore without Atlas, same 4–5 turn cap) ran head-to-head against the Part 1 `A-alone` averages.

### Side-by-Side Comparison

| Arm | `suspend` | `webhook-fail` | Total Cost $ | Cache-neutral $ | Total Time s | Main Turns | `suspend` processors |
|---|---|---|--:|--:|--:|--:|--:|
| `A-alone` *(Part 1 avg)* | $0.189 · 42.5s · 30 turns | $0.113 · 24.9s · 14 turns | $0.302 | $0.983 | 67.4s | 44 | 4/4 |
| `D-explore-active` *(Haiku Explore, no Atlas)* | $0.102 · 42.6s · 1 turn | $0.117 · 38.7s · 5 turns | **$0.219** | $0.494 | 81.3s | 6 | 4/4 |
| `C-scout-active` *(Atlas + `investigate` + Scout)* | $0.129 · **40.5s** · 3 turns | **$0.103** · **29.5s** · **1 turn** | $0.232 | **$0.479** | **70.0s** | **4** | **4/4** |

### Per-Run Breakdown (Part 2)

| Run | Total $ | Sonnet $ | Haiku $ | Neutral $ | Time s | Turns | Scout |
|---|--:|--:|--:|--:|--:|--:|--:|
| `outline/suspend/C-scout-active/1` | 0.1294 | 0.1213 | 0.0081 | 0.276 | 40.5 | 3 | 1 |
| `outline/suspend/D-explore-active/1` | 0.1024 | 0.0943 | 0.0081 | 0.189 | 42.6 | 1 | 1 |
| `outline/webhook-fail/C-scout-active/1` | 0.1035 | 0.0976 | 0.0059 | 0.203 | 29.5 | 1 | 1 |
| `outline/webhook-fail/D-explore-active/1` | 0.1172 | 0.1105 | 0.0066 | 0.305 | 38.7 | 5 | 1 |

### Key Findings (Part 2)

1. **The +98% latency regression is eliminated:** Earlier Scout runs took **156s** on `suspend` (10–30 sequential tool calls). With the 4–5 turn cap + `investigate`, `suspend` dropped to **40.5s** (**3.8× faster**, faster than `A-alone` at 42.5s). Combined wall time matched `A-alone` (70.0s vs 67.4s) and beat Atlas-less `D-explore-active` by **11.3s (-14%)**.
2. **One-shot `investigate` worked as designed:** Across both tasks, Atlas recorded exactly **2 MCP calls** (`investigate`: 2 — 1 call per question). Haiku cost was **$0.0059–$0.0081** per task.
3. **Cost:** `C-scout-active` was **23% cheaper than `A-alone`** ($0.232 vs $0.302) and virtually tied with `D-explore-active` ($0.232 vs $0.219; the $0.013 gap is single-session cold-start MCP schema cache-write overhead, while cache-neutral cost favored `C-scout-active` at $0.479 vs $0.494).
4. **Routing rule follow-up:** Updated `renderClaudeRulesBlock()` in `src/init/init.ts` so multi-file trace/flow questions proactively delegate to `atlas-scout` first while still skipping it for named files/symbols, literal searches, local edits, or already-loaded context.
