# n8n `62bb4c7` Benchmark — Suite 1.0 Scout Routing & Reliability

Measured 2026-11-29 with Claude Code `2.1.330` (`claude-sonnet-5-5` main, `claude-haiku-5-5` subagents) on [n8n](https://github.com/n8n-io/n8n) `n8n@2.49.8` (`62bb4c7aeb`) using `bench/suite/suite.py` (10 tasks across categories `a`–`e`: simple lookup, multi-file "what happens when", named-symbol impact, small edit + typecheck, and vague bug report).

Raw transcripts and per-run JSON files stay local (ignored via `.gitignore`).

---

## Progression Summary

| Run / Setup | Atlas commit | Routing | Paths | Symbols | Facts | Cited valid | Edits / Typecheck | Neutral `$` | Real `$` | Main turns | Wall s |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| **A** Sonnet alone (baseline) | `cf3e01f` | - | 23/24 | 25/30 | 28/28 | 57/58 | 2/2 | `$2.592` | `$1.207` | 75 | 195s |
| **B** Atlas MCP (`--no-hooks --no-scout`) | `cf3e01f` | - | 22/24 | 27/30 | 28/28 | 58/59 | 2/2 | `$2.707` | `$1.253` | 69 | 218s |
| **D** Sonnet + Haiku Explore (no Atlas) | `cf3e01f` | 10/10 | 21/24 | 24/30 | 27/28 | 69/71 | 2/2 | `$2.000` | `$1.043` | 38 | 262s |
| **C** Full init (before PR #9) | `cf3e01f` | 4/10 | 23/24 | 28/30 | 28/28 | 49/50 | 2/2 | `$2.965` | `$1.363` | 66 | 221s |
| **C** Full init (routing order fix) | `69be66d` | 8/10 | 24/24 | 26/30 | 28/28 | 55/55 | 2/2 | `$2.234` | `$1.191` | 42 | 257s |
| **C** Full init — Rep 1 (PR #9 final) | `0c10eb0` | **10/10** | 22/24 | **28/30** | 27/28 | **70/70** | 2/2 | **`$1.997`** | **`$1.000`** | **32** | 270s |
| **C** Full init — Rep 2 (`main`) | `c7f9232` | **10/10** | 21/24 | **28/30** | **28/28** | **68/68** | 2/2 | **`$1.997`** | **`$1.011`** | **32** | 287s |

---

## Root Causes Identified & Fixed in PR #9

1. **`UserPromptSubmit` fired on internal `<task-notification>` messages** (`src/context/pre-prompt.ts`): after `atlas-scout` completed, Claude Code emitted a `<task-notification>` payload that triggered `pre-prompt` a second time, injecting ~4.7 KB (~1,200 tokens) of unrelated search hits. Fixed by ignoring system XML prefixes (`<task-notification`, `<system-reminder`, `<command-message`, `<local-command`).
2. **Dumping raw search hits into Main when Scout was installed** (`src/context/pre-prompt.ts`): attaching 3.5–6 KB of keyword hits before turn 1 tempted Main to skip `atlas-scout` and added 1,100–1,500 wasted tokens on simple `a`/`d` tasks. When `atlas-scout.md` is installed, `pre-prompt` now emits only a compact routing line (~55 tokens; hook total dropped from 1,105–5,289 tokens down to 225–227 tokens per task).
3. **Noisy `PreToolUse:Grep` hook on broad regexes** (`src/context/pre-grep.ts`): multi-alternation regexes (`a|b|c|...`) inside both Main and Scout injected 2–8 KB per `Grep` call. Fixed by skipping broad regex patterns (2+ pipes or >60 chars), skipping low-signal high-volume matches (>200 matches with top score <150), and capping at 4 hits.
4. **God-function domination in `search()`** (`src/queries/search.ts`): very large functions with hundreds of callees (such as n8n's 4,088-line `useCanvasOperations`) matched almost every multi-word query via their callee list and outranked exact identifier matches. Fixed by rewarding exact identifier words inside multi-word queries and scaling down generic call-list weight on large functions.
5. **Main re-grepping Scout's verified pointers** (`src/init/init.ts`): updated the rules block so Main answers read-only questions directly from the Scout's verified `file:line` report instead of running redundant verification `Grep` turns.

---

## Per-Task Detail (`main` `c7f9232`, Rep 2)

| Task | Cat | Paths | Symbols | Facts | Cited | Routing | Delegated to | Atlas calls (main) | Hook tok | Neutral `$` | Real `$` | Turns | Wall s |
|---|---|--:|--:|--:|--:|---|---|--:|--:|--:|--:|--:|--:|
| `a-webhook-sanitizer` | a | 1/1 | 5/5 | 4/4 | 1/1 | ok | - | 0 | 225 | 0.116 | 0.081 | 2 | 9.9 |
| `a-instance-base-url` | a | 1/1 | 4/4 | 5/5 | 1/1 | ok | - | 0 | 225 | 0.166 | 0.081 | 3 | 10.3 |
| `b-execution-pruning` | b | 3/5 | 5/5 | 6/6 | 15/15 | ok | `atlas-scout` | 0 | 227 | 0.221 | 0.116 | 1 | 54.8 |
| `b-error-workflow` | b | 3/3 | 2/2 | 4/4 | 8/8 | ok | `atlas-scout` | 0 | 227 | 0.197 | 0.107 | 1 | 42.1 |
| `c-static-error-workflow-id` | c | 5/5 | 2/3 | - | 10/10 | ok | - | 1 | 225 | 0.196 | 0.117 | 7 | 23.7 |
| `c-error-workflow-context` | c | 4/4 | 2/2 | 2/2 | 11/11 | ok | - | 1 | 225 | 0.205 | 0.125 | 7 | 29.8 |
| `d-policy-refusal-log` | d | - | - | - | 1/1 | ok | - | 0 | 225 | 0.225 | 0.089 | 4 | 9.1 |
| `d-concurrency-limit` | d | - | - | - | 1/1 | ok | - | 0 | 225 | 0.275 | 0.089 | 5 | 10.9 |
| `e-wait-multi-main` | e | 2/2 | 3/4 | 4/4 | 8/8 | ok | `atlas-scout` | 0 | 227 | 0.192 | 0.100 | 1 | 39.9 |
| `e-concurrency-queued` | e | 2/3 | 5/5 | 3/3 | 12/12 | ok | `atlas-scout` | 0 | 227 | 0.203 | 0.107 | 1 | 56.4 |

### Key Takeaways (20/20 Across Rep 1 & Rep 2)

- **100% routing reliability (20/20):** `b`/`e` (8/8) delegated to `atlas-scout` and finished in **1 main turn** each; `c` (4/4) called `mcp__faber-atlas__impact`; `a`/`d` (8/8) had zero false delegations.
- **Cost & turns:** Real cost `$1.000–$1.011` (-17% vs A `$1.207`, -20% vs B `$1.253`, -3–4% vs D `$1.043`); neutral cost `$1.997` in both reps (vs A `$2.592`, D `$2.000`); main turns `32` (vs A `75`, D `38`).
- **Accuracy:** `28/30` symbols in both reps (+4 over D's `24/30`), `138/138` (100%) valid `file:line` citations, `4/4` edit + typecheck passes.
