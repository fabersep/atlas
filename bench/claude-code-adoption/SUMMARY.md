# Does Atlas pay off in Claude Code? Review and measurements, 2026-11-28

Written at the end of a Claude Code session (Brain card #404) so another session can check the work. Short version: **in Claude Code, Atlas did not lower the cost of answering code questions in any setup measured.** Its best setup cut tool calls and tokens read, but cost stayed flat. The README's headline numbers count only the main model and leave out the Scout's own cost.

## 1. What this session changed

| PR | What | State |
| :--- | :--- | :--- |
| [#1](https://github.com/fabersep/atlas/pull/1) | Review fixes: unparseable configs are no longer overwritten, `.bak` keeps file permissions, the index ignores itself in git, `doctor` warns instead of failing before the first scan, unknown tool names are not logged, `--version`, CHANGELOG, macOS CI, story-first README | merged, in npm 0.1.0 |
| [#2](https://github.com/fabersep/atlas/pull/2) | One-time `init` for every project: one global entry per tool with no `--root`; the server finds the project (client `roots/list`, else the git root above its start folder) and refuses the home folder and `/`; Scout moved to `~/.claude/agents` and `~/.gemini/GEMINI.md` | merged, in npm 0.1.0 |
| [#3](https://github.com/fabersep/atlas/pull/3) | Every MCP tool takes an optional `root`, because the Antigravity app starts MCP servers in `/`; the server asks for roots again; stderr diagnostics; version 0.1.1 | merged, **not published** |
| [#4](https://github.com/fabersep/atlas/pull/4) | `init` adds an Atlas block to `~/.claude/CLAUDE.md` and `mcp__faber-atlas` to `permissions.allow` | merged, **not published** |
| [#5](https://github.com/fabersep/atlas/pull/5) | Session-start hook that shows the zoom 0 map (Claude Code and Antigravity), MCP `instructions`, `alwaysLoad` on `map`/`flow`/`impact` | **draft, owner said do not merge** |

npm: `@fabersep/atlas@0.1.0` was published 2026-11-28 10:25 UTC from main after #2. `main` is 0.1.1 (#3, #4). The owner's Mac ran `init` with 0.1.0.

## 2. The README benchmark, re-read

`bench/results/immich-server-7b27863-phase1-scout/SUMMARY.md` (Antigravity, primary `gemini-4-hydrogen-low`, Scout `gemini-3.8-flash-low`, 4 tasks, the Scout was told to use Atlas and given the zoom 0 map):

| | Primary alone | Primary + Scout: primary | Primary + Scout: Scout | Primary + Scout: total |
| :--- | ---: | ---: | ---: | ---: |
| Tokens | 119,415 | 76,946 | 174,773 | **251,719 (+111%)** |
| Cache reads | 297,227 | 66,634 | 809,141 | **875,775 (+195%)** |
| Time | 61.8 s | 33.9 s | 143.9 s | **177.8 s (+188%)** |
| Correct | 3/4 | 4/4 | | 4/4 |

The README's "-36% tokens, -49% time" is the primary column only. In total the guided runs used about twice the tokens and three times the time. They save money only if the Scout model costs well under half the primary per token, and the gain in correctness rests on one task. The README (rewritten in #1) still shows the primary-only numbers; that needs fixing whatever is decided.

## 3. Measurements in Claude Code

All runs were fresh `claude -p` sessions (Claude Code 2.1.330) with the owner's real user settings, no "Atlas" in the prompt, Atlas tools pre-allowed (`--allowedTools ... mcp__faber-atlas`), one run per cell. Correctness was graded by keywords checked against the code (`analyze.py`, `KEYS`).

### 3a. Small repository (a copy of this repo, ~5k lines of TypeScript), Sonnet, default effort

| Setup | Questions | Runs that used an Atlas tool |
| :--- | :---: | :---: |
| Atlas installed, no instruction | 4 | 0 |
| + 3-line instruction block | 4 | 2 |
| + stronger block (mentions ToolSearch) | 6 | 2 |
| + session-start map, MCP instructions, alwaysLoad | 6 | 2 (cost $1.20 vs $0.76 with the block only) |

Why 0 without help: Claude Code shows MCP tools by name only until the model loads them (ToolSearch), and the `atlas-scout` agent was not delegated to in any run of this session.

### 3b. Large repository: Immich `server/` (HEAD `24f3407`, 778 files), low effort

Setups: **A** no Atlas; **B** Atlas MCP + instruction block (= main / #4); **C** B + session-start map hook + MCP instructions + alwaysLoad (= #5).

| Model | Setup | Correct | Runs using Atlas | Tool calls | Input tokens | Cost | Time |
| :--- | :--- | :---: | :---: | ---: | ---: | ---: | ---: |
| Sonnet | A | 6/6 | 0 | 20 | 701 k | $0.53 | 59 s |
| Sonnet | B | 6/6 | 0 | 18 | 667 k | $0.51 | 59 s |
| Sonnet | C | 6/6 | 2 | 13 | 588 k | $0.54 | 59 s |
| Haiku | A | 5/6 | 0 | 38 | 1.34 M | $0.05 | 92 s |
| Haiku | B | 6/6 | 5 | 45 | 1.51 M | $0.05 | 90 s |
| Haiku | C | 6/6 | 4 | 35 | 1.17 M | $0.05 | 86 s |

Reading: C reads fewer tokens and makes fewer calls, but cost and time do not move (the injected map and always-loaded schemas are written to the prompt cache in every session). Haiku's one miss without Atlas (q3, storage path) is a single question in a single run.

A first large run was **discarded**: the shell loop fed `questions.tsv` into `claude`'s stdin, and `claude -p` appends piped stdin to the prompt, so sessions answered several questions at once. `run.sh` now uses `< /dev/null`; the clean run had no cross-question leaks.

## 4. What this does not show yet

- Repeat runs (n = 1 per cell; differences of a few tool calls are noise-sized).
- Edit tasks (all large-repo questions were questions, not changes) and longer sessions where the map is reused across many turns.
- Cost per correct answer with a Sonnet main model that delegates to a Haiku Scout on purpose. The owner suggested "Sonnet low + Haiku low"; both were measured as main models, the delegation pair was not, since Claude Code never delegated on its own.
- Antigravity: only checked that `~/.gemini/config/hooks.json` SessionStart hooks run and the model sees the text (temporary probe, removed). No Antigravity cost measurement.

## 5. Re-running

```bash
# 1. Large repo: sparse clone of the Immich server
git clone --depth 1 --filter=blob:none --sparse https://github.com/immich-app/immich.git "$WORK/immich"
git -C "$WORK/immich" sparse-checkout set server
# 2. Two Atlas builds: main (setup B) and the #5 branch (setup C), each with npm ci && npm run build
# 3. Run 36 sessions (6 questions x A/B/C x sonnet/haiku, low effort) and print the table
WORK=... BLOCK_CLI=.../main/dist/src/cli.js HOOK_CLI=.../hook/dist/src/cli.js bench/claude-code-adoption/run.sh
```

Files: `questions.tsv` (the 6 questions), `block.md` (the instruction block, as in `~/.claude/CLAUDE.md`), `run.sh`, `analyze.py` (table and keyword grading, writes `answers.md` next to `out/`), `count-small.py` (tool counts for the small-repo runs). Session outputs hold code from the measured repository and are not committed.
