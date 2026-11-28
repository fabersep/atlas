# Round 2 — rulings

| ID | Ruling | Reason / change |
|---|---|---|
| F-1 | ACCEPT | Arms B/C/D run in a throwaway HOME; `faber-atlas init` (local build) installs rules, agent file and hooks; harness rewrites only `npx -y @fabersep/atlas` to `node <local dist/src/cli.js>`; `--setting-sources user,project`. |
| F-2 | ACCEPT | `stream-json --verbose` transcript per run + manifest (atlas_sha, claude_version, resolved model IDs, project_sha, suite_version, SHA-256 of rendered CLAUDE.md / agent file / settings). Parser extracts tool sequence, hook injections, per-model tokens. |
| F-3 | PARTIAL | Claim wrong: `scan` writes `.faber-atlas/.gitignore` containing `*` (`src/outputs.ts:24-29`), so `git clean -fd` keeps the index. We still add `-e .faber-atlas` and a pre-run check that the index exists and matches project_sha. |
| F-4 | PARTIAL | B gets the MCP-only subset of the rules block. No 5th arm in v1 (owner wants a lean start); report states C−B = hooks + Scout together. |
| F-5 | ACCEPT | D's rule is generated from the same routing clause (agent name swapped, Atlas tool sentences removed). |
| F-6 | OWNER | Author recommends a held-out TS repo for v1 and Outline 227f85c as dev set. |
| F-7 | ACCEPT | Deterministic scoring, no LLM judge in v1: required paths/symbols/fact regexes, cited-path existence, routing accuracy, harness-side typecheck for edits. |
| F-8 | ACCEPT | Cache-neutral USD, turns, wall time and score are primary; real USD with per-model input/cache-write/cache-read/output reported; n=1 deltas flagged directional. |
| F-9 | PARTIAL | Versioning `<major>.<minor>` accepted. Flutter repo choice goes to owner. |

Owner answers so far (verbatim): none new this round.

Author additions for you to check:
- A1. Arm A also runs in a throwaway HOME with no init (so the owner's own `~/.claude` never leaks into any arm). Agent/Task tools disallowed in A and B.
- A2. Arm order is rotated per task (as today) and every run is a fresh session; to stop cross-run cache reuse distorting real USD we additionally wait > 5 min between runs of the same arm? We think this is too slow (40 runs) and rely on cache-neutral cost instead. Contest if you disagree.
- A3. "Why no delegation" report per run in categories b/c/e: was Agent offered, did any hook inject text before turn 1 (and how many tokens), did the model call ToolSearch for faber-atlas, first 5 tool calls. Category a/d: delegation counts as a routing error.
- A4. Answer keys are written from the pinned source before any arm runs, by the author (Claude) with a second pass by a different model, committed with the suite version; the runner refuses to run a task whose key is missing.
- A5. Per project v1: 5 categories × 2 tasks = 10 tasks × 4 arms = 40 runs.

Reply only on rulings you contest and on new BLOCKER or MAJOR items. Mark accepted IDs CLOSED. Do not reopen OWNER items. New MINOR items only in round 1 of a phase. Before outputting DONE with no findings, confirm you checked edge cases, failure modes, the project entry file (AGENTS.md / CLAUDE.md), and owner constraints. Same answer format; final line `VERDICT: CONTINUE | DONE`.
