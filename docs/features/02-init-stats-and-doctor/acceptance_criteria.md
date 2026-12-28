---
id: atlas.feature.02_init_stats_and_doctor.bdd
type: acceptance_criteria
status: in_review
last_updated: 2026-12-28
---

# Feature 02: Acceptance Criteria (BDD)

## Multi-Agent Init & Scout (FR-01, FR-01b)

### 02/AC-01: Init preview inspects changes without modifying files
- **GIVEN** a project directory and a user home directory containing existing agent configuration files
- **WHEN** the user runs `faber-atlas init --preview`
- **THEN** the command prints a preview of planned MCP and Scout configuration changes and leaves all files on disk unmodified.

### 02/AC-02: Init applies once for every project, with backup, other servers kept, and the default Scout
- **GIVEN** an agent MCP configuration file that already defines another MCP server
- **WHEN** the user runs `faber-atlas init --engine claude-code`
- **THEN** the existing server entry is preserved, a `.faber-atlas.bak` backup is created, one global `faber-atlas` entry is added with no project pinned (`faber-atlas mcp`), the default read-only Scout is created in `~/.claude/agents/atlas-scout.md` with `haiku` and `low` effort, and nothing is written into the current folder.

### 02/AC-03: Managed blocks are idempotent and preserve custom rules
- **GIVEN** an Antigravity global rules file (`~/.gemini/GEMINI.md`) and a project `AGENTS.md`, both with custom rules
- **WHEN** the user runs `faber-atlas init --engine antigravity --agents-md` twice
- **THEN** the custom rules are preserved intact, the global rules file has exactly one Scout block (`flash`), and `AGENTS.md` has exactly one navigation block and no Scout block.

### 02/AC-04: Init undo removes only Atlas MCP, Scout, and managed blocks
- **GIVEN** an environment previously configured with `faber-atlas init --agents-md`
- **WHEN** the user runs `faber-atlas init --undo --agents-md`
- **THEN** the `faber-atlas` MCP server entry, the Scout subagent file, the Scout block in the global rules and the navigation block are removed while all other servers and user instructions remain intact.

### 02/AC-11: Scout command updates model and effort per environment
- **GIVEN** a project directory
- **WHEN** the user runs `faber-atlas scout --engine claude-code --model sonnet --effort medium` and `faber-atlas scout --engine antigravity --model flash_lite`
- **THEN** each environment's Scout configuration is updated cleanly and reported accurately by `faber-atlas scout`.

### 02/AC-12: One init serves every project
- **GIVEN** a user who ran `faber-atlas init` once (possibly with per-project entries left by an earlier build in `projects[<root>].mcpServers` of `~/.claude.json`)
- **WHEN** they run `faber-atlas init` again in another folder
- **THEN** nothing changes: Claude Code, Cursor and Antigravity each have one global `faber-atlas` entry with no `--root`, the old per-project entries are gone and other per-project servers are kept
- **AND** for Claude Desktop, which has no project folder, the entry keeps `--root` and init says which project it now maps and which it mapped before.

### 02/AC-13: A config that is not plain JSON is left untouched
- **GIVEN** an MCP config file with comments or broken JSON
- **WHEN** the user runs `faber-atlas init` for that tool
- **THEN** the file and its other servers are left exactly as they were, no backup is written, and init prints the `faber-atlas` entry to add by hand.

### 02/AC-14: The backup has its own name and keeps the original permissions
- **GIVEN** a private config file (mode `0600`, as `~/.claude.json`) and a `.bak` another tool left next to it
- **WHEN** init backs it up before its first edit
- **THEN** the backup is `<file>.faber-atlas.bak` with the same mode, and the other tool's `.bak` is left as it was.

### 02/AC-18: The MCP server maps the project the tool has open
- **GIVEN** a global `faber-atlas` entry with no `--root`
- **WHEN** an AI tool starts the server in a project (or in a subfolder of it) and calls a tool
- **THEN** Atlas maps the nearest folder with `.git` at or above the client's workspace root (reported through MCP `roots/list`), or at or above the start folder when the client reports none (that folder itself when there is no `.git`), and writes the index to that project's `.faber-atlas/`.

### 02/AC-19: The server never maps the whole home folder
- **GIVEN** an AI tool started in the user's home folder (or the file system root) outside any project
- **WHEN** it calls an Atlas tool
- **THEN** the call returns an error that tells the agent to call again with `root` set to the project's absolute path (or to open a project folder, or pass `--root`), and no index is written.

### 02/AC-20: A call can name its project when the server starts outside it
- **GIVEN** a client that starts the server in `/` (as the Antigravity app does)
- **WHEN** an agent calls a tool with `root` set to an absolute folder inside a project
- **THEN** Atlas maps the git root at or above that folder and writes the index there; a relative path, a missing folder, the home folder or `/` is refused
- **AND** when the client can list workspace roots but its first answer gave no project, the server asks again before the next call and uses the answer.

### 02/AC-17: The CLI prints its version
- **GIVEN** an installed `faber-atlas`
- **WHEN** the user runs `faber-atlas --version`
- **THEN** it prints the version from `package.json` and exits `0`.

## Read-Only Doctor (FR-02)

### 02/AC-05: Doctor reports PASS on a healthy, freshly scanned repository
- **GIVEN** a scanned repository whose `.faber-atlas/` folder is ignored in `.gitignore` and has no stale or broken files
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** all checks report `PASS`, exit code is `0`, and no files are modified.

### 02/AC-06: Doctor WARNs when the index is not built yet or stale, FAILs when it is unreadable
- **GIVEN** a repository with no index yet (as right after init), or a modified source file after a scan, or an index folder from an older build (another schema version, no `.gitignore` of its own and no entry in the repository's `.gitignore`)
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** a missing index is a `WARN` that says it is built on the first MCP call or by `faber-atlas scan .` (exit code `0`), a stale file or an index folder that git does not ignore is a `WARN`, an unreadable index is a `FAIL` with exit code `1`, and no file is changed.

### 02/AC-15: The index folder ignores itself
- **GIVEN** a git repository without a `.gitignore` entry for `.faber-atlas/`
- **WHEN** it is scanned (by `faber-atlas scan` or the MCP server)
- **THEN** `.faber-atlas/.gitignore` holds `*`, the index never shows in `git status`, and doctor's `gitignore-hygiene` check passes.

## Privacy-First Metrics Log (FR-03)

### 02/AC-07: Scan and MCP calls record numeric-only local metrics
- **GIVEN** a repository scanned with Atlas and queried via the MCP server
- **WHEN** `.faber-atlas/metrics.jsonl` is inspected
- **THEN** it contains both `scan` and `mcp_call` records with numeric counts, token estimates, and durations, and contains zero file paths, repository names, or symbol names.

### 02/AC-08: Metrics log rotates when exceeding retention limits
- **GIVEN** a `metrics.jsonl` containing entries older than 90 days
- **WHEN** a new metric event is recorded
- **THEN** entries older than 90 days are pruned while recent entries are preserved.

### 02/AC-16: A tool name Atlas does not know is logged as "unknown"
- **GIVEN** an MCP client that calls a tool name Atlas does not offer (any text, such as a project or customer name)
- **WHEN** the call fails and its metric is recorded
- **THEN** `metrics.jsonl` records the tool as `unknown` and never the text the client sent.

## Local Stats & Shareable Benchmark Card (FR-04, FR-05)

### 02/AC-09: Stats reports compression, zoom sizes, and runtime metrics
- **GIVEN** a scanned repository with recorded scan and MCP metrics
- **WHEN** the user runs `faber-atlas stats --json`
- **THEN** the output includes file/declaration counts, raw vs skeleton token reduction percentage, zoom 0/1/2 token sizes, MCP schema footprint, and scan/MCP call statistics.

### 02/AC-10: Shareable benchmark card contains strictly anonymized aggregate numbers
- **GIVEN** a scanned repository with distinctive directory, file, and symbol names
- **WHEN** the user runs `faber-atlas stats --share`
- **THEN** the generated Markdown card includes aggregate compression, zoom, and latency metrics and contains none of the repository's name, paths, or symbol identifiers.

## Getting agents to use Atlas (FR-01)

### 02/AC-21: Claude Code gets an Atlas block in its global instructions
- **GIVEN** a `~/.claude/CLAUDE.md` with the user's own rules
- **WHEN** the user runs `faber-atlas init --engine claude-code` (twice)
- **THEN** the file keeps the user's rules and has exactly one `faber-atlas-rules` block that says to use the Atlas tools before Grep or reading files, how to load them with ToolSearch, and when to delegate to `atlas-scout`
- **AND** `init --undo` restores the file as it was, and `--no-rules` leaves it untouched.

### 02/AC-22: Atlas's read-only tools run without a permission prompt in Claude Code
- **GIVEN** a `~/.claude/settings.json` with other settings and permission rules
- **WHEN** the user runs `faber-atlas init --engine claude-code` (twice)
- **THEN** `permissions.allow` holds `mcp__faber-atlas` once, every other setting and rule is kept, `init --undo` removes only that rule, and `--no-allow` leaves the file untouched
- **AND** for Antigravity, whose permission file is not documented, init says to choose "Always allow" at the first prompt.

### 02/AC-23: The MCP server exposes structural `search`, sends instructions, and marks core tools `alwaysLoad`
- **GIVEN** an MCP client initializing `faber-atlas mcp`
- **WHEN** the client sends `initialize` and `tools/list`, then calls `search`
- **THEN** `initialize` returns non-empty `instructions`, `tools/list` includes `search` and marks `search`, `map`, `flow`, and `impact` with `_meta["anthropic/alwaysLoad"]: true`, and `search` returns ranked structural matches (file, line range, signature, entrypoints, call/event/job links).

### 02/AC-24: `PreToolUse` Grep enrich hook attaches Atlas structural matches without blocking Grep
> Installation and the shell-command case are extended by `02/AC-32`; the hook also runs for `grep`/`rg` shell commands.
- **GIVEN** a scanned git project and a Claude Code `PreToolUse` hook payload for `Grep`
- **WHEN** `faber-atlas pre-grep` runs on a code search pattern matching symbols in the index
- **THEN** it returns `additionalContext` only (no `permissionDecision`, so Claude Code still asks as it would without the hook) listing matching Atlas symbols and a `flow`/`impact` hint; non-code files, other tools (except the shell searches of `02/AC-32`), misses, and folders outside a project return `{}` without throwing
- **AND** `faber-atlas init --engine claude-code` installs the `PreToolUse` hook once in `~/.claude/settings.json` alongside existing hooks, `--no-hooks` skips it, and `init --undo` removes only Atlas's hook.

### 02/AC-25: Antigravity `PreInvocation` enrich hook injects Atlas matches once per new prompt
- **GIVEN** a scanned git project and an Antigravity `PreInvocation` hook payload with `conversationId`, `workspacePaths`, and `lastUserInput`
- **WHEN** `faber-atlas pre-invoke` runs on a new user prompt matching symbols in the index
- **THEN** it returns `injectSteps` with a `systemMessage` containing Atlas structural matches and the project `root`, skips duplicate re-invocations of the same `conversationId` + prompt, fires again when `lastUserInput` changes, and returns `{}` on misses or outside a project
- **AND** `faber-atlas init --engine antigravity` installs `"faber-atlas"` under `~/.gemini/config/hooks.json` idempotently alongside other hooks, `--no-hooks` skips it, and `init --undo` removes only `"faber-atlas"`.

## Safe setup (FR-01)

### 02/AC-26: The home folder is never mapped, also when it is configured
- **GIVEN** `--root` set to the home folder (directly or through a link) or the file system root
- **WHEN** an agent calls a tool on that server, or the user runs `faber-atlas init --engine claude-desktop` for that folder
- **THEN** the call returns an error that says to set `--root` to a project folder and writes no index, and init leaves the Claude Desktop config as it was and says how to name a project
- **AND** running init again without `--root` keeps the project Claude Desktop already maps.

### 02/AC-27: Undo keeps everything the user wrote
- **GIVEN** a user's own `~/.claude/agents/atlas-scout.md`, and user commands added to the hook groups Atlas created
- **WHEN** the user runs `faber-atlas init --undo`, with or without an earlier setup, once or twice
- **THEN** the user's file has its original content, their commands stay in their groups, and only Atlas's own files, commands and entries are gone
- **AND** a backup that only holds an older Atlas file is removed instead of restored, and `faber-atlas scout` backs up a user's own Scout file before replacing it.

### 02/AC-28: Setup and undo cover the same tools
- **GIVEN** a machine where only Claude Desktop is installed
- **WHEN** the user runs `faber-atlas init` in a project and later `faber-atlas init --undo`, both without `--engine`
- **THEN** both act on Claude Desktop, and no other tool's files are created.

### 02/AC-29: Setup output never shows the user's config values
- **GIVEN** config, settings and rules files that hold private values, some written as one-line JSON
- **WHEN** the user runs init or undo, with or without `--preview`, in the default, `--details` or `--json` format
- **THEN** none of those values appears in the output, the default output has one line per tool, and `--details` names every Atlas entry that changes.

### 02/AC-30: Help and mistyped options write nothing
- **GIVEN** a user home with agent configuration files
- **WHEN** the user runs a command with `--help` or `-h`, or runs `init` or `scout` with an unknown option, an unknown tool or a missing value
- **THEN** help prints the usage with exit code `0`, the mistakes are named with exit code `2`, and no file changes.

### 02/AC-31: The user picks from the detected tools
- **GIVEN** `faber-atlas init` in a terminal on a machine with detected tools
- **WHEN** the picker opens
- **THEN** it lists only those tools, all selected; arrows move, Space toggles, Enter applies to the selected ones, and `q`, Esc or Ctrl+C cancels without writing.

## Search hook for shell commands, fresh index and Codex (FR-01)

### 02/AC-32: The search hook also enriches the `grep` and `rg` searches in shell commands
- **GIVEN** a scanned git project and a Claude Code `PreToolUse` payload for `Bash` whose command runs `grep`, `egrep`, `fgrep` or `rg` anywhere in it: alone, after `cd x &&`, `;` or a line break, in a loop, or after a here-document or a command substitution
- **WHEN** `faber-atlas pre-grep --tool <grep|rg>` runs on it and the pattern names symbols in the index
- **THEN** it returns one `additionalContext` with short matches for the names in all those searches (up to 8 names and 6 matches), and never a `permissionDecision` or `updatedInput`, so the command is neither allowed, changed nor delayed beyond the lookup
- **AND** each alternative of a pattern (`a\|b`, `a|b`, several `-e`) is looked up on its own; a name written like code (`getUser`, `user_id`) also matches as part of a longer name, an ordinary word only as the exact name of a type, function or method
- **AND** the project is the one the search looks in: `cd` and path operands count, also with a variable the command itself set to plain text (`W=/repo; cd $W`, not `W=/repo cmd` or an argument that looks like it); matches from another project than the session's name its folder
- **AND** it returns `{}` for a `grep` behind a pipe (it filters another command's output), `-v`, a pattern from a file or an unset variable, a file listing such as `rg --files`, a long option it does not know, other commands, documents, data and logs as the only targets, `node_modules`, misses and folders outside a project
- **AND** the output hook of `05/FR-07`, which also matches `Bash`, and this hook both act on one command without clashing: one only rewrites it, the other only adds context.

### 02/AC-41: Setup installs one search handler per tool, and a command is answered once
- **GIVEN** a home folder with Claude Code, with or without an older Atlas search hook
- **WHEN** the user runs `faber-atlas init --engine claude-code`
- **THEN** the hook is installed for `Grep` (`faber-atlas pre-grep`), and for `Bash` with `faber-atlas pre-grep --tool grep` under `if: Bash(grep *)` and `--tool rg` under `if: Bash(rg *)`; each handler answers only for its own tool, because Claude Code starts all of them for a command that contains `$`
- **AND** an older entry without `--tool` stays silent on a command with `$` or a backtick until init replaces it
- **AND** outdated or doubled Atlas entries are replaced, other commands in their groups stay, `init --preview --details` shows the hook as updated, `init --undo` removes only Atlas's commands, and `doctor` reports `PASS` when the hook is current or not installed (`--no-hooks` is a valid choice), and `WARN` with the fix when it is outdated or doubled.

### 02/AC-33: The search hook answers from a fresh index, or says the index may be old
- **GIVEN** a project whose index is older than its files
- **WHEN** the search hook runs
- **THEN** with up to 40 changed files it rescans incrementally and answers from the result; the rescan stops before the next file once 6 s have passed and then writes nothing; with more changed files, or after such a stop, it answers from the stored index and adds a line saying the index may be old and how many files changed
- **AND** an index written by another Atlas version is not refreshed file by file; it answers as in the last case above.

### 02/AC-42: The hooks start a missing or outdated index in the background
- **GIVEN** a git project without a readable index, with an index of another Atlas version, or with one the search hook could not refresh in time (`02/AC-33`)
- **WHEN** the search hook or Claude Code's prompt hook (`03/AC-08`) runs
- **THEN** it answers at once, without matches when there is no index, and starts one full scan in the background that the next searches use
- **AND** no second scan of the project starts within 5 minutes, also when several hooks run at the same time, and a folder without `.git`, the home folder and a linked index folder are never scanned this way
- **AND** in a project the session only searched (through `cd` or a path) the hook reads an existing index, writes nothing and starts no scan
- **AND** a prompt without keywords only checks that an index exists, because reading the one of a large project takes long
- **AND** Antigravity's prompt hook scans a missing index itself for up to 6 s and hands a larger project to the background scan.

### 02/AC-34: Codex setup prints exact steps and never edits its config
- **GIVEN** a `~/.codex/config.toml` with any content
- **WHEN** the user runs `faber-atlas init --engine codex`, then `--undo`
- **THEN** the file is not changed, no output shows any value from it, setup prints `codex mcp add faber-atlas -- faber-atlas mcp` and the same entry as TOML, and undo prints `codex mcp remove faber-atlas`.

### 02/AC-35: The search hook never approves a search
- **GIVEN** a scanned git project and a `PreToolUse` payload for the `Grep` tool or for a plain `grep`/`rg` shell command, with a pattern that has matches
- **WHEN** `faber-atlas pre-grep` answers
- **THEN** the output holds `additionalContext` and no `permissionDecision` and no `updatedInput`, so the AI tool's own permission rules decide whether the search runs.

### 02/AC-43: Running init again keeps the chosen Scout model and effort
- **GIVEN** a home folder where init ran and the user then chose another Scout model and effort, for Claude Code and for Antigravity
- **WHEN** the user runs `faber-atlas init` again without Scout options, also after an upgrade that changes the text of the Scout files
- **THEN** each Scout file and block gets the current text and keeps its own model and effort; a choice made for one tool never reaches the other
- **AND** `--scout-model` and `--scout-effort` still replace them, and a Scout file that Atlas did not write gives no settings.

## Start through the global command (FR-01, FR-02)

### 02/AC-36: Every entry and hook starts Atlas through the global command, never `npx`
- **GIVEN** the global `faber-atlas` command on the `PATH` and a home folder with Claude Code, Antigravity, Cursor and Claude Desktop
- **WHEN** the user runs `faber-atlas init`, also with `--output-hook`
- **THEN** the MCP entry of Claude Code runs `faber-atlas` with the argument `mcp`, and so do the hook commands in its settings (`faber-atlas pre-grep`, `faber-atlas pre-prompt`, `faber-atlas hygiene hook`)
- **AND** the entries and hooks of the desktop apps (Cursor, Antigravity, Claude Desktop) use the absolute path of the command, because such an app can have a different `PATH` (for example with nvm); a path with spaces is quoted in a hook command and still recognised as Atlas's
- **AND** no file init writes mentions `npx`, a second run changes nothing, and starting the server through a local registry proxy makes no request to it.

### 02/AC-37: Without the global command, setup stops and changes nothing
- **GIVEN** a `PATH` without `faber-atlas`, or with a copy only inside npx's cache (init started with `npx`)
- **WHEN** the user runs `faber-atlas init` (also with `--preview`)
- **THEN** no file changes, the output says to run `npm install -g @fabersep/atlas` first, and the exit code is `1`
- **AND** `faber-atlas init --undo` still works, because it only removes entries.

### 02/AC-38: Running init again replaces the `npx` entries without duplicates; undo handles both kinds
- **GIVEN** a home folder set up by 0.3.0, where every MCP entry and hook runs `npx -y @fabersep/atlas ...`, next to the user's own hooks, some in the same group as an Atlas hook
- **WHEN** the user runs `faber-atlas init`
- **THEN** each Atlas entry and hook is replaced by the new form, none is doubled, an installed `hygiene hook` of Claude Code stays installed in the new form (the one in Antigravity is removed, `05/AC-48`), the user's own hooks and servers stay, and a second run changes nothing; `init --preview --details` shows an upgraded hook as updated
- **AND** `faber-atlas init --undo` removes Atlas's entries and hooks of both kinds, on a home folder that was never upgraded as well, and keeps the user's own
- **AND** a command that only looks like Atlas's (`my-faber-atlas pre-grep`, `faber-atlas pre-grepper`) is never taken for it.

### 02/AC-39: Doctor reports a start command that cannot start
- **GIVEN** MCP entries and hooks written by init or by an earlier build
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** the `start-command` check is `PASS` when the programs the tools start exist, `FAIL` when an absolute path no longer exists (naming it and saying to reinstall and run `init`), and `WARN` when an entry still uses `npx` or the bare command is not on the `PATH`.

### 02/AC-40: A desktop app starts Atlas without Node on its `PATH`
- **GIVEN** a global `faber-atlas` installed by npm (a script that looks up `node` on the `PATH`), and a desktop app whose `PATH` has no Node or an older one
- **WHEN** the user runs `faber-atlas init` for Cursor, Antigravity or Claude Desktop, and the app starts the MCP entry or a hook
- **THEN** the entry runs the absolute path of the Node that ran init with the command's absolute path as its first argument, hook commands start with the same two paths, and Atlas starts
- **AND** the Node path is the one on the `PATH` when it leads to the same Node, so it survives a Homebrew upgrade
- **AND** a command that is not a Node script is started by its absolute path alone; an entry with only the command's path is replaced without a duplicate, a second run changes nothing, undo removes the entries and hooks, and doctor reports `FAIL` when the Node path or the command's path no longer exists.

### 02/AC-44: Doctor reports instructions of an older version
- **GIVEN** rules blocks, Scout files and the skill that init wrote into the home folder for Claude Code or Antigravity
- **WHEN** the user runs `faber-atlas doctor`
- **THEN** the `installed-instructions` check is `WARN` when the text of one of them is not the one this version writes, or a block is there twice; one message names each tool concerned and says to run `faber-atlas init` with the options used before, and the check is `PASS` after that
- **AND** it stays `PASS` for a chosen Scout model or effort, for a setup without the Scout, for Windows line endings, for a piece that is not installed, and for a file that Atlas did not write
- **AND** it does not report hooks, MCP entries or a project's `AGENTS.md`, and never changes a file.

### 02/AC-45: Codex setup says how Codex starts to use Atlas and how to turn its question off
- **GIVEN** a home folder with a `~/.codex` folder
- **WHEN** the user runs `faber-atlas init --engine codex`
- **THEN** after the entry, the output names `faber-atlas init --agents-md`, to run in each project, as the way to make Codex use Atlas by itself
- **AND** it names `default_tools_approval_mode = "approve"` as optional and says that Atlas can then read other projects on the computer, and write its index there, without a question
- **AND** the TOML entry to copy does not hold that setting.
