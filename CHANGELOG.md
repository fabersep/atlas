# Changelog

All notable changes to `@fabersep/atlas`. Versions follow [Semantic Versioning](https://semver.org/).

## [0.3.0](https://github.com/fabersep/atlas/compare/v0.2.0...v0.3.0) (2026-12-16)


### Features

* **hygiene:** add Antigravity PreToolUse hook and turn-start reminders ([705f32b](https://github.com/fabersep/atlas/commit/705f32b8f10c03121c58e88c9115f3e31e883fdf))
* **hygiene:** add Antigravity PreToolUse hook and turn-start reminders ([5ecf0a5](https://github.com/fabersep/atlas/commit/5ecf0a5564978cbbc81930a0fb437223089219b1))

## [0.2.0](https://github.com/fabersep/atlas/compare/v0.1.1...v0.2.0) (2026-12-15)


### Features

* **hygiene:** implement 3-layer command, test, and CI output hygiene ([c52bfc8](https://github.com/fabersep/atlas/commit/c52bfc84d6b7281c397e520755e65a4786bc9084))
* **hygiene:** implement 3-layer command, test, and CI output hygiene ([79b6485](https://github.com/fabersep/atlas/commit/79b6485a0265193d744d0777475a1b79df693761))


### Bug Fixes

* enforce Atlas-first code discovery and restrict full-file reads ([a187264](https://github.com/fabersep/atlas/commit/a1872649b8cb8536e7545f2223624085fcf08895))
* enforce Atlas-first code discovery and restrict full-file reads ([b495ec3](https://github.com/fabersep/atlas/commit/b495ec34220133cbdf513daaf6a9c065844a705f))
* **hygiene:** address PR review security, streaming, and init findings ([89f5cf2](https://github.com/fabersep/atlas/commit/89f5cf2c7ab4e4808d2280bb96688981cb0b7eca))
* preserve Scout skip exceptions, local-lookup hook clause, and Setup D formatting ([e12713f](https://github.com/fabersep/atlas/commit/e12713f4601da718fc03779c764bed9a8910bf13))

## 0.1.1 (2026-11-29)

### Added
- Structural `search` query (`faber-atlas search <query>` and MCP tool `search`) that locates symbols, files, HTTP routes, events, and jobs with signatures and call/event/job links in a single step.
- MCP `initialize` `instructions` and `anthropic/alwaysLoad` on `search`, `map`, `flow`, and `impact` so Claude Code keeps core Atlas tools loaded without a `ToolSearch` turn.
- Non-blocking Claude Code `PreToolUse` hook (`faber-atlas pre-grep`) installed by `init` (`--no-hooks` skips it, `--undo` removes it): whenever the model calls `Grep` on code, Atlas attaches matching structural symbols and call/event/job links as `additionalContext` without denying `Grep`. In a 6-question multi-turn Immich benchmark (Sonnet low), `search` + `enrich` raised Atlas adoption to 5–6/6 while cutting total tool calls by 45% (Reads 9→1), input tokens by 15%, output tokens by 30%, and latency by 21%.
- Non-blocking Antigravity `PreInvocation` hook (`faber-atlas pre-invoke`) installed by `init` into `~/.gemini/config/hooks.json` (`--no-hooks` skips it, `--undo` removes only Atlas's hook): injects Atlas structural matches once per new user prompt via `injectSteps`. Measured on a 288-file Flutter/Dart app (`-46%` total tokens on `gemini-3.8-flash-low`, `-34%` total tokens and `3/4 → 4/4` accuracy on `gemini-4-hydrogen-low`) and a 157-file TypeScript API (`-21%` total tokens on `gemini-4-hydrogen-low`).

### Changed
- `README.md` benchmark section now reports full multi-turn totals (Claude Code and Antigravity) instead of primary-model-only Scout numbers, and documents `search` and the automatic enrich hooks.

- Claude Code Scout benchmark (`bench/run-claude-scout.py`, `bench/results/outline-227f85c-claude-scout/`): 48 fresh sessions on Outline and a private Flutter + TypeScript app. Sonnet low with a Haiku low Scout cost 37% less than Sonnet alone (45% less on questions) but took about twice as long; the README and the Scout guide say so.

### Fixed
- The Claude Code Scout (`~/.claude/agents/atlas-scout.md`) now has the `search` tool and starts with it; before, it could not use Atlas's one-step search.
- The Antigravity app starts MCP servers in `/`, where Atlas refused to work. Every MCP tool now takes an optional `root` (the project's absolute path), the refusal tells the agent to call again with it, the Antigravity Scout block says to always pass it, and the server asks the client for its workspace roots again when the first answer had none. Start folder and roots are logged to stderr.
- Claude Code almost never used Atlas on its own (0 of 4 measured questions): it shows MCP tools by name only. `init` now adds a short Atlas block to `~/.claude/CLAUDE.md` (when to use it, how to load its tools; 2 of 4 and 2 of 6 with it) and allows Atlas's read-only tools in `~/.claude/settings.json`, so they run without a prompt. `--no-rules` and `--no-allow` skip either. For Antigravity, `init` says to choose "Always allow" at the first prompt.
- After this update, run `npx @fabersep/atlas@latest init` once more so the new instructions and the permission rule are added.

## 0.1.0 (2026-11-28)

First release of FaberSEP Atlas, the successor of the private `code-intelligence` 0.8.0.

### Included
- Incremental Tree-sitter scanner with six language packs (TypeScript/JavaScript, Dart, C#, MSBuild, JSON, YAML), versioned JSON schemas and the `scan`, `map --zoom 0|1|2`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health` and `health-compare` commands.
- A stdio MCP server (`faber-atlas mcp`, 7 tools) that refreshes the index before each call.
- `faber-atlas init` for Claude Code, Antigravity, Cursor and Claude Desktop, with a default read-only Scout (Claude Code: `haiku`, `low` effort; Antigravity: `flash`), `--preview` and `--undo`; `faber-atlas scout` to change the Scout's model.
- `faber-atlas doctor`, and local-only `faber-atlas stats` / `stats --share` (no telemetry).

### Fixed before release (review of 2026-11-28)
- `init` wrote the MCP server into Claude Code's and Cursor's global settings with `--root` set to the project it ran in, so running it in a second project silently pointed every project at the second one. Entries no longer carry a project path (see "one-time setup" below).
- A settings file with comments or broken JSON was replaced by a file holding only Atlas's entry. It is now left untouched, and `init` prints the entry to add by hand.
- The `.bak` backup of `~/.claude.json` was readable by other users of the machine; it now keeps the original file's permissions.
- The `.faber-atlas/` index showed up in `git status`; it now ignores itself.
- `doctor` reported a failure right after a correct setup, because the index is only built on the first MCP call. A missing index is now a warning with a hint; an unreadable one is still a failure.
- The local metrics log stored any tool name an MCP client sent; unknown names are now logged as `unknown`.

### Changed (one-time setup)
- `init` runs once per computer instead of once per project. Each tool gets one global entry with no project pinned; the MCP server maps the project the tool has open (the workspace it reports through MCP `roots/list`, else the git root above the folder it started in) and refuses to map the whole home folder. The Scout moved to the user's folders (`~/.claude/agents/atlas-scout.md`, a block in `~/.gemini/GEMINI.md`), so `init` writes nothing into projects unless `--agents-md` is given. Per-project entries from the previous build are removed. Backups are named `<file>.faber-atlas.bak`.

### Added
- `faber-atlas --version`, this changelog, and a macOS job in CI.

### Changed
- The README is a plain-language, story-first introduction; commands and setup details are in `docs/cli-reference.md`.
