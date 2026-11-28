# Decisions — Atlas benchmark suite v1 (Phase 1, 3 rounds, VERDICT DONE)

| ID | Decision |
|---|---|
| D-1 | Fresh, versioned suite; old `bench/results/*` stay as history, never compared. |
| D-2 | Projects are open-source repos pinned to a commit SHA; one TS now, one Flutter after the first project's results are read. 1 repetition per task × arm. |
| D-3 | Arms (main `sonnet` low, fresh `claude -p` session each): A alone; D + Haiku-low Explore (Grep/Glob/Read); B + Atlas MCP via `init --no-hooks --no-scout`; C full `init` (MCP + hooks + Haiku-low atlas-scout). C−B reports hooks + Scout together; no 5th arm in v1. |
| D-4 (F-1, F-10) | Every arm runs in a throwaway HOME. `init` of the local build runs only for B and C; the harness rewrites only `npx -y @fabersep/atlas` to the local CLI. D gets a hand-built routing block + explore agent file derived from the same clause (F-5). `--setting-sources user,project`; B/C without `--strict-mcp-config`, A/D with an empty strict config. Fail fast when the session's init event shows Atlas missing in B/C or present in A/D. Agent tool disallowed in A and B. |
| D-5 (F-2) | Each run keeps the full stream-json transcript and a manifest: atlas SHA, Claude Code version, resolved model IDs, project SHA, suite version, hashes of the rendered rules / agent / settings files. |
| D-6 (F-3) | Reset keeps `.faber-atlas` explicitly; pre-run check that the index exists and was built at the pinned project SHA. |
| D-7 (F-7) | Deterministic scoring, no LLM judge in v1: required paths / symbols / fact patterns; cited-path existence rate; routing accuracy; harness-side typecheck for edits. |
| D-8 (F-8) | Primary metrics: score, cache-neutral USD, turns, wall time. Real USD with per-model input / cache-write / cache-read / output reported. n=1 deltas labelled directional. No forced waits between runs. |
| D-9 (F-11, A3) | Categories: a named file/symbol, b semantic "what happens when", c impact of a named symbol, d small edit, e vague bug report. Expected routing: delegate b, e; none a, d; direct impact or delegation c. Diagnostics on every run: Agent offered, hook text injected before turn 1 (tokens), ToolSearch for Atlas, first 5 tool calls. |
| D-10 (A4) | Answer keys written from pinned source with Grep/Read only (never Atlas), second pass by a different model, committed before any run; runner refuses tasks without a key. 2 tasks per category → 10 tasks, 40 runs per project. |
| D-11 (F-9) | Suite version `<major>.<minor>`: major when an existing task, key, SHA or arm changes; minor when a project is added. |
| D-12 (A6) | Product fix first: `init --no-scout` writes the rules block without the Scout sentence (with test). |

## Owner questions
- OQ-1 (F-6): TS repo — held-out repo for v1 with Outline 227f85c as dev set (recommended), or Outline in v1.
- OQ-2 (F-9): Flutter repo — Immich `mobile/` or LocalSend (AppFlowy avoided: Rust core).
- OQ-3: resolved by owner ("2 - ok"): 4 arms.
- OQ-4: server toolchain for typecheck — author checks and fixes the server (server-first); not an owner question.
- OQ-5: A6 is a bug fix; author decides (reversible).

## Stalemates
None.
