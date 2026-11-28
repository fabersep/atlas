# Changelog

All notable changes to `@fabersep/atlas`. Versions follow [Semantic Versioning](https://semver.org/).

## 0.1.1 (unreleased)

### Fixed
- The Antigravity app starts MCP servers in `/`, where Atlas refused to work. Every MCP tool now takes an optional `root` (the project's absolute path), the refusal tells the agent to call again with it, the Antigravity Scout block says to always pass it, and the server asks the client for its workspace roots again when the first answer had none. Start folder and roots are logged to stderr.
- Claude Code almost never used Atlas on its own (0 of 4 measured questions): it shows MCP tools by name only. `init` now adds a short Atlas block to `~/.claude/CLAUDE.md` (when to use it, how to load its tools; 2 of 4 and 2 of 6 with it) and allows Atlas's read-only tools in `~/.claude/settings.json`, so they run without a prompt. `--no-rules` and `--no-allow` skip either. For Antigravity, `init` says to choose "Always allow" at the first prompt.
- The MCP server sends usage `instructions` and keeps `map`, `flow` and `impact` loaded in Claude Code. `init` adds a session-start hook to Claude Code and Antigravity (`faber-atlas context`) that shows the project's zoom 0 map at the start of each session; in Antigravity it also gives the project path. `--no-hooks` skips it. On the Immich server it cut Sonnet's tool calls by 35% and input tokens by 16% at the same cost and accuracy, and brought Haiku from 5/6 to 6/6 correct (see the Scout guide).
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
