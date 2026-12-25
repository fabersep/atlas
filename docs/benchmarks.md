# FaberSEP Atlas — Benchmarks

All measurements below were run on real open-source and production repositories. Every table in sections 1 to 5 counts **total** tokens, wall time, and accuracy across the full session — including any Scout subagent costs.

How Atlas is benchmarked, and what a result may be used for, is fixed in the [benchmark spec](features/04-bench-suite/prd.md). The sections below come from the studies it lists as closed.

**Key takeaway:** Atlas delivers the largest token and cost savings on **multi-turn sessions and multi-layer codebases**, where structural lookup (`search`, `flow`, `impact`) and enrich hooks replace repeated `Grep` + full-file `Read` loops. In Claude Code, adding a cheap Scout subagent lowered total cost by `17%` (n8n) and `37%` (Outline and a private app), at the trade-off of `1.4×` to `2×` the wall time while the main model waits. All numbers come from the versions named in each section, from one or two runs of small, now closed studies; on n8n a cheap subagent without Atlas saved almost as much (section 4). On tiny repos or single-file edits, plain `Grep` is already fast and gains are smaller.

---

## 1. Claude Code (`Sonnet`, low effort) — Multi-turn navigation

**Repo:** [Immich](https://github.com/immich-app/immich) `server/` (778 TypeScript files) · **Workload:** 6 consecutive code-navigation questions in one session (`--resume`).

| Metric | Baseline (`Grep` + `Read`) | With Atlas (`search` + `PreToolUse` enrich) | Change |
| :--- | ---: | ---: | ---: |
| Tool calls (file reads) | 20 (9 reads) | **11 (1 read)** | **-45%** |
| Total input tokens | 697k | **594k** | **-15%** |
| Output tokens | 6,463 | **4,492** | **-30%** |
| Cache-neutral cost | $0.31 | **$0.25** | **-19%** |
| Wall time | 47 s | **37 s** | **-21%** |
| Correct | 6 / 6 | **6 / 6** | — |

---

## 2. Antigravity (`PreInvocation` enrich hook) — Multi-turn trace, impact & edit plans

**Workload:** 4 consecutive trace, impact, and edit-plan tasks in one conversation across two production apps.

| Project | Model | Baseline total tokens | With Atlas enrich | Change | Correct |
| :--- | :--- | ---: | ---: | ---: | :---: |
| Flutter/Dart app (288 files) | `gemini-3.8-flash-low` | 3.86M | **2.10M** | **-46%** | 4/4 → 4/4 |
| Flutter/Dart app (288 files) | `gemini-4-hydrogen-low` | 743k | **488k** | **-34%** (-13% time) | **3/4 → 4/4** |
| TypeScript API (157 files) | `gemini-4-hydrogen-low` | 1.09M | **859k** | **-21%** | 4/4 → 4/4 |

---

## 3. Claude Code Scout (`Sonnet` low + `Haiku` low Scout) — Cost vs. wall time

Measured 2026-11-28 on [Outline](https://github.com/outline/outline) (`227f85c`, 2,662 files) and a private Flutter + TypeScript app (992 files). Each repo had 3 trace/impact questions and 1 edit, each run twice in every arm (48 fresh `claude -p` sessions). Totals include every model, Scout included.

| Metric | Sonnet low alone (`Grep` + `Read`) | + Atlas (MCP, Grep hook, rules) | + Atlas + Haiku low Scout | Scout vs. alone |
| :--- | ---: | ---: | ---: | ---: |
| Total cost (Scout included) | $2.14 | $2.28 | **$1.34** | **-37%** (questions **-45%**, edits +20%) |
| Wall time | **467 s** | 422 s | 926 s | +98% |
| Main-model turns | 193 | 167 | **37** | **-81%** |
| Correct | 16 / 16 | 14 / 16 | 15 / 16 | — |

- **Cheaper on questions:** Sonnet reads one compact Scout report instead of searching for 8–20 turns; Haiku's share of the bill is 12%.
- **Slower wall time:** Haiku executes its tool calls sequentially while Sonnet waits, roughly doubling wall time.
- **Edits:** small edits do not benefit from a Scout; use Scout when cost on exploration matters more than latency.
- **Full setup & per-run table:** [Outline Claude Scout summary](../bench/results/outline-227f85c-claude-scout/SUMMARY.md).

---

## 4. Suite 1.0 — Claude Code (`Sonnet` + `Haiku` Scout) on n8n

Measured 2026-11-29 on [n8n](https://github.com/n8n-io/n8n) (`62bb4c7`) · **Workload:** 10 fresh-session tasks across 5 categories, 1 run per task and setup; setup C was run twice.

| Setup | Paths | Symbols | Facts | Edits | Real cost | Main-model turns | Wall time |
| :--- | ---: | ---: | ---: | :---: | ---: | ---: | ---: |
| **A** (Sonnet alone) | 23/24 | 25/30 | 28/28 | 2/2 | $1.21 | 75 | **195 s** |
| **B** (Atlas MCP, no hooks, no Scout) | 22/24 | 27/30 | 28/28 | 2/2 | $1.25 | 69 | 218 s |
| **D** (Sonnet + Haiku Explore, no Atlas) | 21/24 | 24/30 | 27/28 | 2/2 | $1.04 | 38 | 262 s |
| **C** (full `init` with the Scout, 2 runs) | 21–22/24 | **28/30** | 27–28/28 | 2/2 | **$1.00–$1.01** | **32** | 270–287 s |

- **Cost:** 17% lower than Sonnet alone and 3–4% lower than Sonnet with its own Haiku explorer.
- **Time:** about 1.4 times as long as Sonnet alone.
- **Atlas without the Scout** cost 4% more than Sonnet alone in these single-question sessions.
- **Every run and per-task detail:** [n8n summary](../bench/results/suite-1-n8n-scout/SUMMARY.md).

---

## 5. Suite 1.1 — Antigravity (`gemini-4-hydrogen-low`) on Immich Mobile

**Repo:** [Immich](https://github.com/immich-app/immich) `v3.4.2` (`mobile/` Flutter/Dart) · **Workload:** 10 fresh-session tasks across 5 categories (directional, 1 run per task; Setups B and D pending).

| Setup | Subagent model | Paths | Symbols | Facts | Edits (`flutter analyze`) | Routing | Main tok | Sub tok | Total tok | Wall time |
| :--- | :--- | ---: | ---: | ---: | :---: | :---: | ---: | ---: | ---: | ---: |
| **A** (Main model alone) | — | 18/20 | 37/40 | 29/33 | 2/2 passed | — | 272.3k | — | **272.3k** | **234 s** |
| **C** (`+ Atlas + flash_lite` Scout) | `gemini-3.5-flash-lite` | 18/20 | 36/40 | 29/33 | 2/2 passed | 10/10 | **235.3k** | 127.3k | 362.6k | 254 s |

When the main model is already lightweight (`gemini-4-hydrogen-low`), delegating to a subagent lowers main-model context (`-14%`) while adding subagent tokens (`127.3k` on `gemini-3.5-flash-lite`). On Antigravity builds where `Model: "flash"` resolves to `gemini-4-hydrogen-tiered-high`, accuracy rises (`20/20` paths, `38/40` symbols, `30/33` facts) at higher subagent token cost (`248.4k`) and wall time (`392 s`).

Suite harness: [bench/suite/README.md](../bench/suite/README.md).

---

## 6. Indexing Speed, Map Compression & `immich-server` Primary-Context Isolation

- **Scan speed & compression:** On an 848-file full-stack app (Flutter client + TypeScript API + React admin), the map is **83% smaller** than the source code it describes; the initial scan takes **1.3 s** and an incremental update after a file edit takes **55 ms** (Apple M4 Pro).
- **`immich-server` (`7b27863`, 775 files, 7,593 declarations):**
  - Layered map sizes: `--zoom 0` = 171 tokens (18 lines), `--zoom 1` = 9,930 tokens (`controllers + services + repositories` = 3,095 tokens), `--zoom 2` = 17,725 tokens.
  - Zero-LLM AST signals: 531 entrypoints, 221 thrown exceptions, 7 role tags.
  - Primary model (`gemini-4-hydrogen-low`) + Scout (`gemini-3.8-flash-low`) across 4 tasks: primary tokens **119,415 → 76,757 (-35.7%)**, primary latency **61.8 s → 31.5 s (-49.0%)**, accuracy **3/4 → 4/4**.
  - Raw tables: [Phase 1 summary](../bench/results/immich-server-7b27863-phase1-scout/SUMMARY.md) · [Phase 2 summary](../bench/results/immich-server-7b27863-phase2-flow-scout/SUMMARY.md).

---

## 7. Output Hygiene (log saver)

Measured 2026-12-25 on this repository (315 tests, `node --test`, Node.js 22), one run each, no model involved. The passing run used 0.3.3; the failing runs used the build that adds `05/AC-47`. The errors were put in on purpose. The last column is what `faber-atlas hygiene run` prints to the assistant; the full output is saved on disk.

| Run | Full output | Shown to the assistant |
| :--- | ---: | ---: |
| `npm test`, all tests pass | 1,596 lines, 64.0 KB | **1 line, 0.2 KB** |
| `npm test`, 10 of 315 tests fail | 1,748 lines, 70.3 KB | **31 lines, 1.1 KB** |
| `tsc` with 26 KB of type errors | 242 lines, 25.9 KB | **31 lines, 3.5 KB** |

- **Limit:** the preview shows the first 10 matching error lines, here 2 of the 10 failed tests. The assistant reads the rest from the saved log, which costs tokens again.
- **Small output gains nothing:** up to 40 lines and 4 KB it is printed unchanged.
- This is the size of one command's output, not the cost of a whole session.

To measure compression, scan latency, and Output Hygiene savings on your own repository, run:

```bash
faber-atlas stats
```
