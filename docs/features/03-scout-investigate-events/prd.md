# Feature 03: Scout Tightening, One-Call `investigate`, Event-Listener Indexing, and Claude Code `UserPromptSubmit` Hook

## Context & Problem

The 2026-11-28 Claude Code Scout benchmark (48 runs across Outline and a private Flutter+TypeScript app) showed that delegating exploration to a Haiku Scout cut cost by 37% overall (-45% on code questions) but increased wall-clock time by +98%, and exposed four concrete gaps:

1. **Unbounded sequential Scout loops & broad routing:** `atlas-scout` had no turn cap, no parallel-batching instruction, no output length cap, and no `Grep`/`Glob` fallback for literal strings or dynamic wiring. Meanwhile, the main model spawned the Scout even for named symbols or small edits, adding latency and cost.
2. **Too many round trips per question:** Answering a multi-hop question required 10–30 sequential `search`/`flow`/`impact`/`brief`/`Read` calls. A single deterministic context-pack tool can return search hits, flow/impact chains, budgeted source excerpts, and related tests in one call.
3. **Dynamic event-listener gaps in TypeScript:** Event listeners declared via class property arrays (`static applicableEvents = ["users.suspend", ...]`) or `switch (event.name) { case "users.suspend": ... }` were not indexed as `event:` entrypoints, so `search`, `flow`, and `impact` missed them.
4. **Prompt-time enrichment parity for Claude Code:** Antigravity has a `PreInvocation` enrich hook (`pre-invoke`), while Claude Code only had a `PreToolUse` Grep hook (`pre-grep`). Direct main-model use in Claude Code stays a supported mode, so prompt-time enrichment via `UserPromptSubmit` (`pre-prompt`) provides structural context before the first tool call.

## Requirements

- **FR-01 — Tightened Scout protocol & routing:**
  - `atlas-scout` (`~/.claude/agents/atlas-scout.md`) includes `mcp__faber-atlas__investigate`, `Grep`, and `Glob` in its `tools:` list.
  - Scout instructions enforce parallel batching per turn, a target of at most 4 tool-calling turns (hard stop at 5), `Grep`/`Glob` fallback for literal strings / config keys / dynamic wiring, and a final report <= 400 words with verified `file:line` pointers, chains, affected tests, and a 1-line `Coverage` note.
  - Main-model rules (`renderClaudeRulesBlock` and `renderAntigravityScoutBlock`) route to the Scout only for open-ended, multi-file, cross-layer exploration with unknown entry points, and skip it for a named file/symbol, literal text, a local edit, or already-loaded context.
  - Claude Code `init` defaults keep `pre-grep` and main-model Atlas rules intact.
- **FR-02 — One-call context pack (`investigate`):**
  - New deterministic MCP tool `investigate` (marked `anthropic/alwaysLoad: true`) and CLI command `faber-atlas investigate <query> [--budget <tokens>] [--folder <dir>] [--limit <n>] [--depth <n>] [--include-tests] [--out <dir>] [--root <folder>] [--fresh] [--json]`.
  - The whole rendered response stays within the token budget (clamped 400..16000, default 3000) for the CLI and MCP, also when a file has one very long line (long lines are cut); when something is left out to fit, the response says so.
  - Returns in one call: (1) top structural `search` hits, (2) non-trivial `flow` and `impact` trees for top callable hits, (3) line-numbered source excerpts within the token budget (default 3000 tokens), and (4) related test file paths.
  - Zero network, zero telemetry, zero LLM calls; metrics log only tool name, duration, token count, and ok flag.
- **FR-03 — TypeScript event-listener indexing (pack-isolated):**
  - Inside `packs/typescript/`, extract `event:<name>` entrypoints from:
    - Class fields `applicableEvents` / `events` (static or instance) initialized to string literal arrays (or `as const` / `Set`).
    - `switch` statements on event names/types (e.g., `switch (event.name) { case "users.suspend": ... }`).
  - Attach class-level `applicableEvents` entrypoints to the class's event handler method (`onEvent`, `handle`, `handleEvent`, `process`, `run`, `execute`) when present, and to the class itself so `search`, `flow`, and `impact` connect emitters to listeners.
  - Preserve lowercase dot-namespaced event keys (`users.suspend` vs `documents.suspend`) in `flow.ts` key normalization while still stripping PascalCase/UPPER enum prefixes (`EventName.OrderPlaced` -> `orderplaced`).
- **FR-04 — Claude Code `UserPromptSubmit` enrich hook (`pre-prompt`):**
  - New CLI command `faber-atlas pre-prompt` reads Claude Code `UserPromptSubmit` hook JSON on stdin, extracts keywords, queries the local Atlas index, and returns `{ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } }` (or `{}` on miss / outside project / error). Never throws or blocks. It adds no routing text: the per-prompt sentence that told the agent to delegate to the Scout is gone (`03/AC-11`), so the prompt hook behaves the same with or without the Scout installed.
  - `faber-atlas init` for `claude-code` installs `UserPromptSubmit` (started as `faber-atlas pre-prompt`, never through `npx`: `02/AC-36`; an `npx` entry of an earlier build is replaced: `02/AC-38`) alongside `PreToolUse` (`pre-grep`, see `02/AC-32`) in `~/.claude/settings.json` idempotently, respects `--no-hooks`, and `init --undo` removes only Atlas's hooks while preserving user hooks.
- **FR-06 — Trustworthy answers (partial files, coverage line):** A file with a syntax error is kept as `partial` (its recovered declarations outside the broken part stay in the map). When a `search`, `flow`, `impact` or `investigate` answer finds nothing or may be incomplete because files are not parsed (parse failure or too large) or partial, the answer adds one line naming a few of them with the count (`Coverage is partial: ...`).
