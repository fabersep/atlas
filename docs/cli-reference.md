# FaberSEP Atlas — CLI, MCP & Library Reference

Complete technical reference for `@fabersep/atlas` (`faber-atlas`). For the high-level Scout workflow, see [README.md](../README.md) and [Scout Guide](scout-guide.md).

---

## CLI Commands

All query commands read artifacts from `--out` (default `./.faber-atlas`) without re-parsing, unless `--fresh` is passed (which runs a millisecond incremental scan first).

### Setup & Diagnostics

```bash
# Auto-detect engines, wire MCP + default Scout (with .bak backups)
faber-atlas init [--root <dir>] [--engine <name>]... [--scout-model <m>] [--scout-effort <low|medium|high>] [--no-scout] [--no-rules] [--no-allow] [--no-hooks] [--agents-md]
faber-atlas init --preview          # dry-run diff without writing
faber-atlas init --undo             # cleanly remove Atlas MCP, Scout & managed blocks

# Inspect or change Scout model & effort
faber-atlas scout [--root <dir>] [--engine <claude-code|antigravity>] [--model <name>] [--effort <low|medium|high>] [--discover] [--json]

# Read-only health check (Node >= 20, index schema/freshness, parse errors, .gitignore, metrics)
faber-atlas doctor [<folder>] [--out <dir>] [--json]

# Privacy-first local stats (zero telemetry, zero paths/code)
faber-atlas stats [--out <dir>] [--days <30>] [--json]
faber-atlas stats --share           # anonymized Markdown benchmark card
```

### Scanning & Structural Queries

```bash
# Incremental Tree-sitter scan (parses only modified files unless --full)
faber-atlas scan <folder> [--out <dir>] [--exclude <path>]... [--full] [--json]

# Fast structural search across symbols, files, routes, events, and jobs
faber-atlas search <query> [--folder <dir>] [--limit <12>] [--include-tests] [--fresh] [--json]

# Layered zoom map (0: folders + roles, 1: files + top-level symbols, 2: method-level)
faber-atlas map [<subfolder or file>] [--zoom 0|1|2] [--include-tests] [--fields] [--full] [--depth <n>] [--folders] [--fresh]

# Compact declaration skeletons / folded JSON & YAML shapes
faber-atlas brief <file>... [--fresh]

# Target files + importers/imports (and second ring within --budget)
faber-atlas neighborhood <file>... [--budget <tokens>] [--contents [--root <dir>]] [--list] [--fresh] [--json]

# Downstream execution flow & upstream impact (calls, implements, events, jobs, MediatR)
faber-atlas flow <symbol> [--depth <4>] [--include-tests] [--fresh] [--json]
faber-atlas impact <symbol> [--depth <4>] [--include-tests] [--fresh] [--json]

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
| Claude Code | `~/.claude.json`, top-level `mcpServers` | `~/.claude/agents/atlas-scout.md`; also an Atlas block in `~/.claude/CLAUDE.md` (`--no-rules` skips it), `mcp__faber-atlas` in `permissions.allow` (`--no-allow` skips it), and a `PreToolUse` `Grep` enrich hook (`faber-atlas pre-grep`, `--no-hooks` skips it) in `~/.claude/settings.json` |
| Antigravity | `~/.gemini/config/mcp_config.json` | a block in `~/.gemini/GEMINI.md`, and a `PreInvocation` enrich hook (`faber-atlas pre-invoke`, `--no-hooks` skips it) under `"faber-atlas"` in `~/.gemini/config/hooks.json` |
| Cursor | `~/.cursor/mcp.json` | (none: the main model uses the tools) |
| Claude Desktop (`--engine claude-desktop`) | `claude_desktop_config.json`, with `--root <folder>` | (none) |

The entries carry no project path. The server works out which project to map each time a tool starts it: the workspace the tool reports (MCP `roots/list`), otherwise the git root above the folder the tool started in. It refuses to map your whole home folder. A tool that starts the server outside the project (the Antigravity app starts it in `/`) names the project per call: every MCP tool takes an optional `root` (absolute path), and the Scout instructions tell the agent to pass it. The server logs its start folder and the client's roots to stderr (the tool's MCP log). Claude Desktop has no project folder, so its entry is pinned with `--root`.

Every edited file gets a `<file>.faber-atlas.bak` copy the first time (same permissions as the original). A config file with comments or broken JSON is never rewritten; init prints the entry to add by hand instead. `faber-atlas init --undo` removes only Atlas's entries. The index lives in `<project>/.faber-atlas/`, which ignores itself in git.

## Manual MCP Setup Snippets

If you prefer configuring MCP manually instead of running `faber-atlas init`:

**Claude Code**
```bash
claude mcp add --scope user faber-atlas -- npx -y @fabersep/atlas mcp
```

**Antigravity (`agy`)**
```bash
agy mcp add faber-atlas -- npx -y @fabersep/atlas mcp
```

**Cursor (`.cursor/mcp.json`) / Claude Desktop (`claude_desktop_config.json`)**
```json
{
  "mcpServers": {
    "faber-atlas": {
      "command": "npx",
      "args": ["-y", "@fabersep/atlas", "mcp", "--root", "/absolute/path/to/project"]
    }
  }
}
```

### Exposed MCP Tools (`faber-atlas mcp`)

| Tool | Purpose |
| :--- | :--- |
| `search` | Fast structural search across symbols, files, HTTP routes, events, and jobs (with signatures & call/event/job links) |
| `map` | Layered structural map (`zoom`: `0`, `1`, `2`; optional `folder`, `includeTests`, `fields`, `full`, `depth`) |
| `brief` | Declaration skeletons (without bodies) and AST signals for named files |
| `neighborhood` | Surrounding importers/imports within an optional token `budget` |
| `flow` | Downstream call, `implements`, `@OnEvent`, `@OnJob`, and MediatR execution tree |
| `impact` | Upstream callers and entrypoints reaching a symbol |
| `hubs` | Top files by centrality score and PageRank |
| `health` | File/function line limits, nesting depth, duplicates, and import cycles |

---

## Outputs & Schemas (`.faber-atlas/`)

| File | Contents | Schema |
| :--- | :--- | :--- |
| `ast_code_map.json` | Files, nested symbols, resolved imports, calls, AST signals, skeletons, token estimates, audit | `schema/ast_code_map.schema.json` |
| `topology.json` | Nodes, edges (`imports`, `defines`, `extends`, `implements`), centrality, PageRank, clusters, cycles | `schema/topology.schema.json` |
| `TopologyFULL.txt` | Full folder tree with public declarations | text |
| `project_structure.md` | Public declarations as Markdown | text |
| `metrics.jsonl` | Strictly numeric/enum local scan & MCP counters (10 MB / 90-day auto-rotation) | JSONL |

---

## Programmatic Library API

```ts
import {
  scan, renderMap, flow, impact, renderFlow,
  neighborhood, hubs, health, compareHealth,
  planOrApplyInit, setScoutConfig, readCurrentScoutConfigs,
  computeStats, formatShareCard, runDoctor,
  McpHandler, serveMcp, PACKS,
} from '@fabersep/atlas';

const { map, topology } = await scan({ root: 'path/to/project', packs: PACKS });
console.log(renderMap(map, { zoom: 1 }));
console.log(renderFlow(flow(map, 'OrderController.create', { depth: 4 })));
```
