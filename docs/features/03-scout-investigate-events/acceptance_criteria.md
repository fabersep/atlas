# Feature 03 — Acceptance Criteria (BDD)

## FR-01: Tightened Scout Protocol & Routing

- **03/AC-01:** `renderClaudeScoutAgent` includes `mcp__faber-atlas__investigate`, `Grep`, and `Glob` in its `tools:` frontmatter, requires parallel batching per turn, targets <= 4 turns (hard stop at 5), specifies `Grep`/`Glob` as fallback, and caps the final report at 400 words with a 1-line `Coverage` note.
- **03/AC-02:** `renderClaudeRulesBlock` and `renderAntigravityScoutBlock` route to the Scout only for open-ended, multi-file, cross-layer exploration with unknown entry points, and explicitly skip it for a named file/symbol, literal text, a local edit, or already-loaded context.

## FR-02: One-Call Context Pack (`investigate`)

- **03/AC-03:** `investigate(map, root, query, { budget })` returns structural search hits, non-empty `flow`/`impact` chains for top hits, line-numbered source excerpts respecting `budget`, and related test files.
- **03/AC-04:** `investigate` is exposed as an MCP tool (with `anthropic/alwaysLoad: true` and `root` parameter) and CLI command `faber-atlas investigate <query>` (supporting text and `--json`), and logs privacy-safe metrics (`tool: "investigate"`).

## FR-03: TypeScript Event-Listener Indexing

- **03/AC-05:** A TypeScript class with `static applicableEvents = ["users.demote", "users.suspend"]` and an `onEvent` / `handle` / `process` method gets `event:users.demote` and `event:users.suspend` entrypoints, appears in `search(map, "users.suspend")`, and connects in `flow` / `impact` from an emitter (`emit("users.suspend")` or `Event.create({ name: "users.suspend" })`).
- **03/AC-06:** A TypeScript method containing `switch (event.name) { case "users.suspend": ... }` gets `event:users.suspend` entrypoints and connects in `search`, `flow`, and `impact`.
- **03/AC-07:** Lowercase dot-namespaced events (`users.suspend` vs `documents.suspend`) do not collide in `flow`/`impact`, while PascalCase enum prefixes (`JobName.SendReceipt` vs `SendReceipt`) still match.

## FR-04: Claude Code `UserPromptSubmit` Enrich Hook (`pre-prompt`)

- **03/AC-08:** `prePromptEnrich` extracts keywords from Claude Code `UserPromptSubmit` stdin JSON (`{ prompt, cwd }`), returns `hookSpecificOutput` with `hookEventName: "UserPromptSubmit"` and `additionalContext` on hit, and returns `{}` on empty prompt, miss, or outside-project `cwd` (home folder or `/`).
- **03/AC-09:** `faber-atlas init` installs `UserPromptSubmit` (`faber-atlas pre-prompt`, see `02/AC-36`) alongside `PreToolUse` (`pre-grep`) in `~/.claude/settings.json` idempotently, replaces the `npx` form of an earlier build without leaving a duplicate (`02/AC-38`), preserves existing user hooks, respects `--no-hooks`, and `init --undo` removes only Atlas hooks.

## FR-05: Scout routing comes first (suite 1.0 finding, 2026-11-29)

- **03/AC-10:** With the Scout installed, the Claude Code rules block puts the paragraph that delegates multi-file trace/flow and open-ended exploration to `atlas-scout` before the Atlas tool list, tells the main model to answer directly from the Scout's verified `file:line` report, and says to call `impact` directly (before Grep) when the user names a symbol and asks what changing it breaks; with `--no-scout` the block has no such paragraph.
- **03/AC-11:** `prePromptEnrich` never tells the agent to delegate to `atlas-scout`, whether or not `~/.claude/agents/atlas-scout.md` exists (so setup with `--no-scout` leaves no such routing behind): the same prompt gives the same search-match context in both cases, with the Output Hygiene reminder when its rules are installed, and `{}` for internal system notifications such as `<task-notification>`. The Scout paragraph in the Claude Code rules block (`03/AC-10`) is unchanged.

## FR-06: Trustworthy answers

- **03/AC-12:** The rendered `investigate` response (API, CLI and MCP) is at most `budget` tokens at the minimum (400) and default (3000) budgets, also when a source file has one very long line; when parts were left out to fit, the response says what was cut, including chains and excerpts that never fit.
- **03/AC-13:** `search`, `flow`, `impact` and `investigate` add one `Coverage is partial: ...` line naming up to three unparsed (parse failure or too large) and partial files with their count when such files exist, also when nothing matches (for `flow` and `impact`, as part of the unknown-symbol error); no line appears when every file was read in full.
- **03/AC-14:** A file with a syntax error keeps the declarations outside the broken part and is marked `partial` with its first error (`failed` lists only files without declarations); `doctor` warns about both kinds; a truncated or invalid `ast_code_map.json` (also valid JSON with a damaged file entry) is rebuilt by the next scan, and outputs are written through a temporary file and a rename.
