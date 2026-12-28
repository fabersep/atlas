# Changelog

All notable changes to `@fabersep/atlas`. Versions follow [Semantic Versioning](https://semver.org/).

## [0.4.4](https://github.com/fabersep/atlas/compare/v0.4.3...v0.4.4) (2026-12-28)


### Bug Fixes

* tell Codex users how to make Atlas work ([#69](https://github.com/fabersep/atlas/issues/69)) ([94f0f99](https://github.com/fabersep/atlas/commit/94f0f9911491bbbc00ba722fab93cacd0fb08975))

## [0.4.3](https://github.com/fabersep/atlas/compare/v0.4.2...v0.4.3) (2026-12-28)


### Bug Fixes

* show file reads unchanged in hygiene run ([#66](https://github.com/fabersep/atlas/issues/66)) ([f793751](https://github.com/fabersep/atlas/commit/f793751386a773d64e352c2d4662686d76075bfb))

## [0.4.2](https://github.com/fabersep/atlas/compare/v0.4.1...v0.4.2) (2026-12-28)


### Bug Fixes

* scan web, public and other code folders ([#64](https://github.com/fabersep/atlas/issues/64)) ([ffb260a](https://github.com/fabersep/atlas/commit/ffb260a0b5253ba1b73a0697fc21a93e1de31e6d))

## [0.4.1](https://github.com/fabersep/atlas/compare/v0.4.0...v0.4.1) (2026-12-28)


### Bug Fixes

* link calls through a re-export to the right file ([#62](https://github.com/fabersep/atlas/issues/62)) ([6512dd0](https://github.com/fabersep/atlas/commit/6512dd0c5619f2994a9f42cf0c30e44bbf445b93))

## [0.4.0](https://github.com/fabersep/atlas/compare/v0.3.6...v0.4.0) (2026-12-28)


### Features

* doctor reports instructions of an older version ([#60](https://github.com/fabersep/atlas/issues/60)) ([9182231](https://github.com/fabersep/atlas/commit/9182231e5324a09e0eb562cbb314727c883a079e))


### Bug Fixes

* keep the chosen Scout model when init runs again ([#58](https://github.com/fabersep/atlas/issues/58)) ([22a774e](https://github.com/fabersep/atlas/commit/22a774ec652b4447a7ac6638303e6263383e7212))

## [0.3.6](https://github.com/fabersep/atlas/compare/v0.3.5...v0.3.6) (2026-12-28)


### Bug Fixes

* stop rewriting commands in Antigravity ([#55](https://github.com/fabersep/atlas/issues/55)) ([a2721d9](https://github.com/fabersep/atlas/commit/a2721d9555e51959b8a5d430c97d21db5079a183))

## [0.3.5](https://github.com/fabersep/atlas/compare/v0.3.4...v0.3.5) (2026-12-25)


### Bug Fixes

* find the right code when the query is a whole question ([#50](https://github.com/fabersep/atlas/issues/50)) ([c5f9d74](https://github.com/fabersep/atlas/commit/c5f9d744c1102fe392e9a45640c224432cbb8201))

## [0.3.4](https://github.com/fabersep/atlas/compare/v0.3.3...v0.3.4) (2026-12-25)


### Bug Fixes

* show the failed tests in the preview of a failing run ([#48](https://github.com/fabersep/atlas/issues/48)) ([dd8517b](https://github.com/fabersep/atlas/commit/dd8517b3fc7959892ac45c5b69442a68dc7d4678))

## [0.3.3](https://github.com/fabersep/atlas/compare/v0.3.2...v0.3.3) (2026-12-25)


### Bug Fixes

* add Atlas matches to the searches agents really write ([17cc752](https://github.com/fabersep/atlas/commit/17cc752a125a7a043be28b3394bf9e0f7bf14c36))
* find callers through typed parameters and keep MCP answers short ([7aac02a](https://github.com/fabersep/atlas/commit/7aac02aad94ac47f0de26c740158e0db12bdefb2))
* keep wrong callers, foreign projects and double scans out of answers ([d08ac01](https://github.com/fabersep/atlas/commit/d08ac01804fb0c365b55b2195e7cb62bb084e676))
* make the search hook, impact and answer sizes work on real projects ([2f38ad6](https://github.com/fabersep/atlas/commit/2f38ad630b39ab275633ce81e7ffec73e2a66089))

## [0.3.2](https://github.com/fabersep/atlas/compare/v0.3.1...v0.3.2) (2026-12-24)


### Bug Fixes

* show the real number of MCP tools in stats ([a528037](https://github.com/fabersep/atlas/commit/a528037632a8ef0c4a29ceffbf6f3bb930cd9266))

## [0.3.1](https://github.com/fabersep/atlas/compare/v0.3.0...v0.3.1) (2026-12-24)


### Bug Fixes

* keep dotted imports and named imports apart when picking call targets ([0d0b86f](https://github.com/fabersep/atlas/commit/0d0b86f4171b75a64000ec6de4766ec0b792024b))
* keep links to the project's own packages and imported modules ([0d71e9e](https://github.com/fabersep/atlas/commit/0d71e9eeab2f961a1f7968d6dbeed108afcc5bc8))
* match Atlas hook commands at the start of the line and fix doctor paths with spaces ([8e58eb1](https://github.com/fabersep/atlas/commit/8e58eb1b2ab3240ecfd5324e41361b031c0e4ad7))
* resolve aliases to files whose names hold dollar signs ([bf29861](https://github.com/fabersep/atlas/commit/bf29861be128b7e0ca34f483197cd07f5eec5c75))
* start Atlas in desktop apps without node on their PATH ([ee0fe39](https://github.com/fabersep/atlas/commit/ee0fe39add6ac48dd41785d41a16683f93116850))
* start Atlas with the global command instead of npx ([94dc179](https://github.com/fabersep/atlas/commit/94dc1796b79f4aeff645c5bed80c3bb6ebc0edb3))
* start Atlas with the global command instead of npx ([9a47bc0](https://github.com/fabersep/atlas/commit/9a47bc03585feba983dd4aef4c917eb392d4d410))
* stop hooks from approving commands and searches ([58c6bcc](https://github.com/fabersep/atlas/commit/58c6bccc7c04dce07ca724eaebefcc4908096ea7))
* stop hooks from approving commands and searches ([7323759](https://github.com/fabersep/atlas/commit/732375963eccd6da32d582512ab1c62558b0d009))
* use the resolved import to pick call targets ([8ad1fff](https://github.com/fabersep/atlas/commit/8ad1fff601bdb19a325a438b44655d028bc5f63a))
* use the resolved import to pick call targets ([4652b8b](https://github.com/fabersep/atlas/commit/4652b8b6d83577f1b39fe0fcba3701a32ccf3760))

## [0.3.0](https://github.com/fabersep/atlas/compare/v0.2.0...v0.3.0) (2026-12-22)


### Features

* enrich shell searches with Atlas matches and set up Codex ([3cc72ae](https://github.com/fabersep/atlas/commit/3cc72aed4927703398d9bd0b5e37d4289ee854ef))
* enrich shell searches with Atlas matches and set up Codex ([c50ae8b](https://github.com/fabersep/atlas/commit/c50ae8b06ebe99e15e9d31a90b5f8268abb7cdff))
* **hygiene:** add Antigravity PreToolUse hook and turn-start reminders ([705f32b](https://github.com/fabersep/atlas/commit/705f32b8f10c03121c58e88c9115f3e31e883fdf))
* **hygiene:** add Antigravity PreToolUse hook and turn-start reminders ([5ecf0a5](https://github.com/fabersep/atlas/commit/5ecf0a5564978cbbc81930a0fb437223089219b1))
* link specs to code and tests in search and investigate ([4826f1b](https://github.com/fabersep/atlas/commit/4826f1bfdf3618b0d449174281dfec974e35bc79))
* link specs to code and tests in search and investigate ([1305cfa](https://github.com/fabersep/atlas/commit/1305cfaadc0e6e50759313c2007fca80d0e5da58))
* **pack:** add the Python pack ([7d198b0](https://github.com/fabersep/atlas/commit/7d198b06813c942d22235ee4515a2c4709da1728))
* **pack:** add the Python pack ([52e8646](https://github.com/fabersep/atlas/commit/52e864689b70ededef2030928a23a05bbe77a017))


### Bug Fixes

* announce every cut and missing file, and harden index recovery ([da2b260](https://github.com/fabersep/atlas/commit/da2b26077332dd4f3ee320ed64fd47e4effa0668))
* count excerpts past the budget without reading their files ([1341b7a](https://github.com/fabersep/atlas/commit/1341b7a292d389af0fd62c43dcae55a179036abd))
* **hooks:** keep first scans and full rescans out of the prompt and search hooks ([d49f94e](https://github.com/fabersep/atlas/commit/d49f94e198bc6d983822ad3b9759b4ed9186446e))
* **init:** keep Codex config untouched and start the search hook only for searches ([a70475b](https://github.com/fabersep/atlas/commit/a70475be8d7e81ddedf45ca1a2554e58436f78f9))
* **init:** keep edited Scouts, rules files and Antigravity hooks safe ([81b98cb](https://github.com/fabersep/atlas/commit/81b98cb8e6b91a679c049aed2db0a0caf68af6b9))
* **init:** make setup and undo safe for the user's own files ([111852e](https://github.com/fabersep/atlas/commit/111852e4b0990142f40be5fed36605172610d824))
* **init:** make setup and undo safe for the user's own files ([13091b1](https://github.com/fabersep/atlas/commit/13091b14fa7973dd0cf6ee94f8e80b9807cf7a9e))
* keep answers within budget and recover from broken files and indexes ([3e5446f](https://github.com/fabersep/atlas/commit/3e5446fec0d3168f0664c58cbe4615af5f861869))
* keep answers within budget and recover from broken files and indexes ([e354401](https://github.com/fabersep/atlas/commit/e35440127b8b070463e4fcce509e4d96d1cf50e3))
* **pack:** correct wrong and missing links in the Python pack ([4ca5ea2](https://github.com/fabersep/atlas/commit/4ca5ea298e53383b3f2843c452061b389ff77a43))
* read spec references and paths more exactly ([b12a34f](https://github.com/fabersep/atlas/commit/b12a34f48ce944cc19de4b7be1d5e3d88953b3c3))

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
