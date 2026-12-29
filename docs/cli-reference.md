# FaberSEP Atlas — CLI, MCP & Library Reference

Complete technical reference for `@fabersep/atlas` (`faber-atlas`). For an overview of how Code Discovery and Output Hygiene work, see [README.md](../README.md), [How It Works](how-it-works.md), [Output Hygiene Guide](output-hygiene-guide.md), and [Scout Guide](scout-guide.md).

---

## CLI Commands

All query commands read artifacts from `--out` (default `./.faber-atlas`) without re-parsing, unless `--fresh` is passed (which runs a millisecond incremental scan first).

### Setup & Diagnostics

```bash
# Auto-detect engines, wire MCP + default Scout (with .bak backups)
faber-atlas init [--root <dir>] [--engine <name>]... [--scout-model <m>] [--scout-effort <low|medium|high>] [--no-scout] [--no-rules] [--no-allow] [--no-hooks] [--output-hook] [--agents-md] [--details] [--yes] [--json]
faber-atlas init --preview          # what would change, without writing (--details lists every change)
faber-atlas init --undo             # cleanly remove Atlas MCP, Scout & managed blocks

# Inspect or change Scout model & effort
faber-atlas scout [--root <dir>] [--engine <claude-code|antigravity>] [--model <name>] [--effort <low|medium|high>] [--discover] [--json]

# Read-only health check (Node >= 20, index schema/freshness, parse errors, .gitignore, metrics, Output Hygiene)
faber-atlas doctor [<folder>] [--out <dir>] [--json]

# Privacy-first local stats (zero telemetry, zero paths/code)
faber-atlas stats [--out <dir>] [--days <30>] [--json]
faber-atlas stats --share           # anonymized Markdown benchmark card
```

### Output Hygiene (CLI only, never an MCP tool)

```bash
# Run a command without a shell (stdin closed) and keep large output out of the agent's context
faber-atlas hygiene run [--mode auto|check|general] [--no-redact] [--max-lines <40>] [--max-bytes <4096>] [--max-read-bytes <30000>] \
  [--preview-head <5>] [--preview-tail <5>] [--preview-line-chars <200>] [--max-logs <20>] \
  [--max-total-mb <20>] [--max-capture-mb <min(10, max-total-mb)>] -- <command> [args...]
```

- **Small output** (at most `max_lines` lines and `max_bytes` bytes): printed as is, ANSI codes stripped and secrets redacted, nothing written to disk. A file read (`cat`, `head`, `tail`, `nl`, `sed`) is printed this way up to `max_read_bytes` bytes, or `max_bytes` when that is larger, whatever its number of lines.
- **Large output:** saved to `<git root>/.faber-atlas/logs/<UTC time>-<pid>-<seq>-<slug>.<log|json|md|png|...>` (the folder ignores itself in git). A check command (built-in list such as `npm test`, `vitest`, `pytest`, `cargo test`, `go test`, `flutter test`, or your `check_commands`, or `--mode check`) that exits `0` prints one line: `PASS | exit=0 | <lines> | <size> | <time> | <command> | log: <path>`. Everything else prints a Preview Card: a header (`OUTPUT OFFLOADED`, `FAIL (OFFLOADED)` or `INTERRUPTED`, exit code, content kind, size, redaction count, `TRUNCATED_AT_CAPTURE_CAP`, saved path) and a body that fits the content: head and tail lines (plus up to 10 matching error lines on failure), a JSON shape and sample, NDJSON record count and first record, a Markdown outline, or a binary file type.
- **Exit codes:** the command's own (`128 + signal` when it is killed or interrupted), `2` for a usage or config error, `127` when the command cannot be found.
- **Config:** flags > repo-root `.faber-atlas.json` > `$FABER_USER_HOME/.faber/atlas/config.json` (else `~/.faber/atlas/config.json`) > defaults. Keys: `max_lines`, `max_bytes`, `max_read_bytes`, `preview_head`, `preview_tail`, `preview_line_chars`, `max_logs`, `max_total_mb`, `max_capture_mb`, `redact_secrets`, `check_commands`. `check_commands` entries extend the built-in list; `"!name"` removes a built-in entry.

```json
{ "max_lines": 60, "check_commands": ["my-verify", "make e2e"] }
```

`faber-atlas hygiene hook` is the opt-in Claude Code `PreToolUse` hook for Bash that `init --output-hook` installs: it wraps a single plain command in `faber-atlas hygiene run --` and leaves commands with env prefixes, `cd` chains, pipes, redirects, subshells, interactive tools or an existing wrapper untouched. The wrapped command needs `faber-atlas` on your `PATH` (`npm install -g @fabersep/atlas`).

### Scanning & Structural Queries

```bash
# Incremental Tree-sitter scan (parses only modified files unless --full)
faber-atlas scan <folder> [--out <dir>] [--exclude <path>]... [--full] [--json]

# Fast structural search across symbols, files, routes, events, and jobs
faber-atlas search <query> [--folder <dir>] [--limit <12>] [--include-tests] [--fresh] [--json]
# A rule or scenario ID gives its spec line, the files it names and the tests that name it
faber-atlas search "05 AC-07"    # or 05/AC-07; AC-07 alone lists every feature that declares it

# Layered zoom map (0: folders + roles, 1: files + top-level symbols, 2: method-level)
faber-atlas map [<subfolder or file>] [--zoom 0|1|2] [--include-tests] [--fields] [--full] [--depth <n>] [--folders] [--fresh]

# Compact declaration skeletons / folded JSON & YAML shapes / Markdown heading outlines
faber-atlas brief <file>... [--fresh]

# Target files + importers/imports (and second ring within --budget)
faber-atlas neighborhood <file>... [--budget <tokens>] [--contents [--root <dir>]] [--list] [--fresh] [--json]

# Read an enclosing declaration or line range with leading docstrings and line numbers
faber-atlas read <file:line|file:start-end|file#Symbol|file:Symbol|Class.method> [--max-lines <200>] [--fresh] [--json]

# Downstream execution flow & upstream impact (calls, implements, events, jobs, MediatR, or git diff)
faber-atlas flow <symbol> [--depth <4>] [--include-tests] [--fresh] [--json]
faber-atlas impact <symbol> [--depth <4>] [--include-tests] [--fresh] [--json]
faber-atlas impact --diff [--base <ref>] [--depth <4>] [--fresh] [--json]

# Most central files (in-degree, out-degree, centrality score, PageRank)
faber-atlas hubs [--top <10>] [--fresh] [--json]
```

### Code Health & CI Gate

```bash
faber-atlas health <folder> \
  --max-file-lines 300 --max-function-lines 25 --hard-function-lines 40 \
  --max-nesting-depth 4 --min-duplicate-lines 6 [--out <dir>] [--json] > after.json

faber-atlas health-compare before.json after.json [--json]
```

Every limit flag is required (Atlas never assumes hidden defaults). `health-compare` reports only regressions introduced between two snapshots.

---

## Where `init` writes

`init` runs once per computer. Nothing is written into your projects.

| Tool | MCP entry | Scout & Hooks |
| :--- | :--- | :--- |
| Claude Code | `~/.claude.json`, top-level `mcpServers` | `~/.claude/agents/atlas-scout.md`; also an Atlas block in `~/.claude/CLAUDE.md` (`--no-rules` skips it), `mcp__faber-atlas` in `permissions.allow` (`--no-allow` skips it), a `UserPromptSubmit` hook (`faber-atlas pre-prompt`), and a `PreToolUse` enrich hook (`faber-atlas pre-grep`) for the Grep tool and for `grep`/`rg` shell commands (`--no-hooks` skips both) in `~/.claude/settings.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` | a block in `~/.gemini/GEMINI.md`, and a `PreInvocation` enrich hook (`faber-atlas pre-invoke`, `--no-hooks` skips it) under `"faber-atlas"` in `~/.gemini/config/hooks.json` |
| Cursor | `~/.cursor/mcp.json` | (none: the main model uses the tools; `init` prints the Output Hygiene rule to paste into Cursor Settings > Rules) |
| Claude Desktop | `claude_desktop_config.json`, with `--root <folder>` | (none) |
| Codex | By hand: `init` prints the `codex mcp add` command, the TOML entry, and how to make Codex use Atlas by itself (`init --agents-md` in each project) | (none) |

Output Hygiene adds, for Claude Code: an Output Hygiene block in `~/.claude/CLAUDE.md` (`--no-rules` skips it), the read-only `~/.claude/agents/atlas-log-scout.md` agent (with the Scout's model and effort; `--no-scout` skips it), the `~/.claude/skills/atlas-quiet-tests/SKILL.md` skill, and with `--output-hook` only, a `PreToolUse` `Bash` hook (`faber-atlas hygiene hook`) in `~/.claude/settings.json`. For Antigravity: an Output Hygiene block (with the `atlas-log-scout` subagent and the quiet-tests steps) in `~/.gemini/GEMINI.md`. For Cursor and Codex, `init` prints the rule to add by hand. `init --undo` removes all of them.

The entries carry no project path. The server works out which project to map each time a tool starts it: the workspace the tool reports (MCP `roots/list`), otherwise the git root above the folder the tool started in. It refuses to map your whole home folder. A tool that starts the server outside the project (the Antigravity app starts it in `/`) names the project per call: every MCP tool takes an optional `root` (absolute path), and the Scout instructions tell the agent to pass it. The server logs its start folder and the client's roots to stderr (the tool's MCP log). Claude Desktop has no project folder, so its entry is pinned with `--root`: the folder you give, else the project it already maps, else the current folder. The home folder is refused there too.

Every edited file gets a `<file>.faber-atlas.bak` copy the first time (same permissions as the original). A config file with comments or broken JSON is never rewritten; init prints the entry to add by hand instead. `faber-atlas init --undo` removes only Atlas's entries and files; your own files and hook commands stay. Init output never shows other values from these files. The index lives in `<project>/.faber-atlas/`, which ignores itself in git.

## Manual MCP Setup Snippets

If you prefer configuring MCP manually instead of running `faber-atlas init` (assumes `npm install -g @fabersep/atlas`; `init` itself needs that global command and stops with a clear message when it is missing):

**Claude Code**
```bash
claude mcp add --scope user faber-atlas -- faber-atlas mcp
```

**Antigravity (`agy`)**
```bash
agy mcp add faber-atlas -- faber-atlas mcp
```

**Cursor (`.cursor/mcp.json`) / Claude Desktop (`claude_desktop_config.json`)**
```json
{
  "mcpServers": {
    "faber-atlas": {
      "command": "faber-atlas",
      "args": ["mcp", "--root", "/absolute/path/to/project"]
    }
  }
}
```

### Exposed MCP Tools (`faber-atlas mcp`)

Six core tools carry `anthropic/alwaysLoad` (`investigate`, `search`, `map`, `flow`, `impact`, `read`); four secondary tools (`brief`, `neighborhood`, `hubs`, `health`) load on demand.

| Tool | Loaded | Purpose |
| :--- | :---: | :--- |
| `investigate` | always | One-call structural entry: matching symbols, call/event/job chains, code excerpts, tests, and spec lines |
| `search` | always | Hybrid full-text BM25F + structural search across symbols, files, routes, events, jobs, or spec IDs |
| `read` | always | Read a complete enclosing declaration (`file:line`, `file:start-end`, `file#Symbol`, `file:Symbol`, or `Class.method`) with line numbers and leading comments |
| `map` | always | Layered structural map (`zoom`: `0`, `1`, `2`; optional `folder`, `includeTests`, `fields`, `full`, `depth`) |
| `flow` | always | Downstream call, `implements`, `@OnEvent`, `@OnJob`, and MediatR execution tree |
| `impact` | always | Upstream callers, entrypoints, tests, and possible callers for a symbol, or git-diff blast radius (`diff=true`, optional `base`) |
| `brief` | deferred | Declaration skeletons (without bodies) and AST signals for named files |
| `neighborhood` | deferred | Surrounding importers/imports within an optional token `budget` |
| `hubs` | deferred | Top files by centrality score and PageRank (`top`: `1..100`) |
| `health` | deferred | File/function line limits, nesting depth, duplicates, and import cycles |

---

## Outputs & Schemas (`.faber-atlas/`)

| File | Contents | Schema |
| :--- | :--- | :--- |
| `ast_code_map.json` | Files, nested symbols, resolved imports, calls, AST signals, skeletons, token estimates, audit | `schema/ast_code_map.schema.json` |
| `topology.json` | Nodes, edges (`imports`, `defines`, `extends`, `implements`), centrality, PageRank, clusters, cycles | `schema/topology.schema.json` |
| `TopologyFULL.txt` | Full folder tree with public declarations | text |
| `project_structure.md` | Public declarations as Markdown | text |
| `search_index.json` | Compact pre-inverted BM25F full-text postings sidecar (lazy-loaded on search) | internal (v4) |
| `refs_index.json` | Compact inverted symbol/type/JSX/test occurrences sidecar (lazy-loaded on impact) | internal (v1) |
| `search_index.meta.json` | `<200`-byte freshness stamp tying sidecars to `ast_code_map.json` | internal |
| `metrics.jsonl` | Strictly numeric/enum local scan & MCP counters (10 MB / 90-day auto-rotation) | JSONL |

---

## Programmatic Library API

```ts
import {
  scan, renderMap, search, investigate, readTarget,
  flow, impact, diffImpact, renderFlow,
  neighborhood, hubs, health, compareHealth,
  planOrApplyInit, setScoutConfig, readCurrentScoutConfigs,
  computeStats, formatShareCard, runDoctor,
  MCP_TOOLS, McpHandler, serveMcp, PACKS,
} from '@fabersep/atlas';

const { map, topology } = await scan({ root: 'path/to/project', packs: PACKS });
console.log(renderMap(map, { zoom: 1 }));
console.log(renderFlow(flow(map, 'OrderController.create', { depth: 4 })));
```
