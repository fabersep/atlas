# How FaberSEP Atlas Works

FaberSEP Atlas keeps your AI coding assistant's context window small and accurate through two independent, local-only subsystems:

1. **Code Discovery** — maps your codebase structure so the assistant finds symbols, call chains, events, jobs, and impact in one step instead of reading dozens of files.
2. **Output Hygiene** — keeps long test, build, CI, and CLI outputs out of the chat while saving the full redacted log on disk.

Both run locally on your machine with **zero network calls, zero telemetry, and zero LLM calls** inside Atlas itself.

---

## Part 1 — Code Discovery

### 1. Deterministic Tree-sitter scan

When your assistant queries a project for the first time (or when you run `faber-atlas scan .`), Atlas parses the repository using Tree-sitter language packs and writes a compact index under `<project>/.faber-atlas/`:

- Every file, class, function, method, and signature (without bodies)
- Resolved imports and dependency topology (centrality, PageRank, import cycles)
- Execution links: direct calls, interface implementations, HTTP routes, event emitters/listeners (`@OnEvent`), background jobs (`@OnJob`), and C# MediatR handlers
- Zero-LLM AST signals: entrypoints, thrown exceptions, and role tags (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`)

On subsequent queries, Atlas performs an incremental scan that re-parses only modified files in milliseconds.

### 2. Layered MCP queries

Atlas runs as a local stdio MCP server (`faber-atlas mcp`) exposing 9 read-only tools:

| Tool | What it answers |
| :--- | :--- |
| `investigate` | One-call structural entry: matching symbols + key call/event/job links |
| `search` | Symbols, files, HTTP routes, events, and jobs with line numbers and signatures; a spec ID such as `05 AC-07` gives its spec line, files and tests |
| `map` | Layered zoom map (`zoom=0` folders & roles, `zoom=1` files & top-level symbols, `zoom=2` methods) |
| `brief` | Declaration skeletons (without bodies), folded JSON/YAML shapes, or Markdown heading outlines for named files |
| `neighborhood` | Surrounding importers and imports within a token budget |
| `flow` | Downstream call, `implements`, event, job, and MediatR execution tree |
| `impact` | Upstream callers, entrypoints, and tests reaching a symbol |
| `hubs` | Most central files by centrality score and PageRank |
| `health` | File/function line limits, nesting depth, duplicates, and import cycles |

Instead of running 10 greps and reading 5 full files, the assistant queries the map first and opens only the exact lines it needs to edit.

### 3. Automatic non-blocking enrich hooks

`faber-atlas init` wires lightweight, non-blocking hooks so Atlas helps even when you do not ask for it explicitly:

- **Claude Code (`PreToolUse` on `Grep` and on `grep`/`rg` in `Bash`):** when the assistant runs `Grep` on code, or a shell command that searches with `grep` / `rg`, `faber-atlas pre-grep` attaches matching structural symbols and call/event/job links alongside the result. It refreshes a stale index first when that is quick, otherwise it says the index may be old; a missing or outdated index is built in the background for the next search; it never allows, changes or blocks the command.
- **Claude Code (`UserPromptSubmit`):** `faber-atlas pre-prompt` adds up to 6 structural matches for the words in your prompt. It sends no Scout reminder; the rules in `~/.claude/CLAUDE.md` cover that.
- **Antigravity (`PreInvocation`):** `faber-atlas pre-invoke` adds one line that points to the Scout, or up to 8 structural matches when the Scout is not installed, before the first tool call.

Nothing is blocked; if Atlas has no match or the index is not built yet, the assistant proceeds normally.

### 4. Optional Scout isolation

For multi-file trace or exploration questions, Atlas can configure a cheap, read-only **Scout** subagent (`haiku` in Claude Code, `flash` in Antigravity). Your primary model delegates code discovery to the Scout and receives only a short report with verified `file:line` pointers, call chains, and affected tests. See the [Scout Guide](scout-guide.md) for model choices and trade-offs.

---

## Part 2 — Output Hygiene

Even with a clean code map, a single verbose test suite, failing build, or CLI query (`gh`, `curl`, `kubectl`, `docker logs`) can dump thousands of lines into the chat. Output Hygiene stops that with a **3-layer lossless workflow** (CLI only — never an MCP tool):

### Layer 1 — Prevention (`atlas-quiet-tests`)

The cheapest output is noise never printed in the first place. The `atlas-quiet-tests` skill inspects your project's test and CI setup and proposes quieter agent-only flags (for example `vitest run --reporter=dot`, `pytest -q --tb=short`, `flutter test --reporter failures-only`) without changing your normal human test commands.

### Layer 2 — Deterministic wrapper (`faber-atlas hygiene run`)

When your assistant runs a potentially noisy command as `faber-atlas hygiene run -- <command> [args...]`:

- **Small output** (`<= 40` lines and `<= 4 KB`, or a file read such as `cat` or `sed -n` of up to 30,000 bytes): printed directly (ANSI stripped, secrets redacted), zero disk writes.
- **Large passing check command** (exit `0` on test/lint/build commands): full redacted log saved to `<git root>/.faber-atlas/logs/`, only a **1-line `PASS` summary** printed to chat.
- **Large failure or general query**: full redacted log saved to `.faber-atlas/logs/`, and a compact **content-aware Preview Card** printed to chat (error lines + tail for failures; head/tail for text; top-level shape + sample for JSON/NDJSON; heading outline for Markdown; file type + size for binaries).

Commands run directly without a shell (no shell injection), secrets are redacted as bytes stream to disk, and the wrapped command's real exit code is always preserved.

### Layer 3 — On-demand diagnosis (`atlas-log-scout`)

When a large failure log or multi-job CI log has hundreds of cascading errors that a single grep does not settle, the assistant delegates the saved log file path to **`atlas-log-scout`** — a cheap, read-only subagent that groups failures by root cause and returns a `<= 200`-word summary with source and log line pointers.

See the [Output Hygiene Guide](output-hygiene-guide.md) for examples, configuration, per-tool setup, and the opt-in Claude Code Bash auto-wrap hook (`faber-atlas init --output-hook`).

---

## Where files live

`faber-atlas init` runs **once per computer** and writes only into your user-level AI tool configuration (never into your repositories):

- **User-level config:** MCP server entry, managed instruction block, optional Scout / Log Scout agents, `atlas-quiet-tests` skill, and hooks. See the exact per-tool file table in [CLI & MCP Reference](cli-reference.md#where-init-writes).
- **Per-project `.faber-atlas/` folder:** created lazily inside each project you open. Holds the code map (`ast_code_map.json`, `topology.json`), offloaded Output Hygiene logs (`logs/`), and strictly numeric local counters (`metrics.jsonl`). It contains its own `.gitignore` (`*`), so git ignores it automatically.
- **Home-directory guard:** Atlas refuses to map your home directory or create `~/.faber-atlas/` when opened outside a project.

---

## Privacy, backups, and undo

- **Atlas sends your code nowhere.** No account, no remote server, no telemetry, and no LLM calls inside Atlas. Your assistant sends Atlas's answers to its own provider. Starting Atlas makes no request: the tools run the global `faber-atlas` command. See [Trust, privacy and cost](trust-privacy-cost.md).
- **Zero PII in stats:** `faber-atlas stats` and `faber-atlas stats --share` read only numeric/enum counters from `metrics.jsonl` — never file paths, symbol names, code snippets, or command arguments.
- **Safe setup & clean removal:** every config file `init` edits gets a `<file>.faber-atlas.bak` backup on first write. Files with comments or invalid JSON are never overwritten. `faber-atlas init --undo` removes only what Atlas added.

---

## Common questions

**Will it ask for permission every time?**
In Claude Code, no: `init` adds Atlas's read-only MCP tools to `permissions.allow` (`--no-allow` skips this). In Antigravity, choose "Always allow" the first time it asks.

**How much context overhead does Atlas add?**
Atlas's MCP tool descriptions and instructions add an estimated 1,870 tokens to a chat, in tools that load them all at the start; the rules `init` installs come on top ([details](trust-privacy-cost.md#5-what-does-it-cost)). Output Hygiene is CLI-only and adds zero MCP tool definitions.

**I work on several projects. Do I run `init` in each one?**
No. One `faber-atlas init` covers every project on your machine. Each time you open a project, Atlas detects the workspace (via MCP `roots/list`, git root, or the per-call `root` argument) and stores that project's map and logs inside its own `.faber-atlas/` folder. (Claude Desktop has no project folder, so pass `--engine claude-desktop --root <folder>`.)

**Can I set up Atlas without installing it globally?**
`faber-atlas init` needs the global command (`npm install -g @fabersep/atlas`): the entries and hooks it writes run `faber-atlas`, never `npx`, which would ask the npm registry for the current version at each start. If the command is missing, init changes nothing and tells you to install it. (`npx @fabersep/atlas <command>` still works for a one-off run of any other command.) Desktop apps such as Cursor, Antigravity and Claude Desktop can have a different `PATH`, so their entries hold the absolute paths of Node and the command; `faber-atlas doctor` tells you when one of them no longer exists, for example after you switch Node versions. Run `faber-atlas init` again to write the new one.

**How do I see what Atlas saves me?**
Run `faber-atlas stats` inside a project. Add `--share` for an anonymized Markdown card with numbers only.

**How do I remove it completely?**
Run `faber-atlas init --undo`, uninstall with `npm uninstall -g @fabersep/atlas`, and delete `.faber-atlas/` folders in your projects if desired.
