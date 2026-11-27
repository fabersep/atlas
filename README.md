# FaberSEP Atlas (`@fabersep/atlas`)

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![TypeScript: Strict](https://img.shields.io/badge/TypeScript-strict-3178c6.svg?logo=typescript&logoColor=white)](tsconfig.json)
[![Tests](https://github.com/fabersep/atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/fabersep/atlas/actions/workflows/ci.yml)
[![Node: >=20](https://img.shields.io/badge/node-%3E%3D20-339933.svg?logo=node.js&logoColor=white)](package.json)

**Stop burning expensive primary-model tokens on grep loops.**

**FaberSEP Atlas** pairs your primary AI coding model with a **fast, cheap, read-only Scout** backed by a deterministic Tree-sitter codebase map, execution flow graph, and impact tree — **100% local, zero telemetry, zero embeddings, zero LLM indexing cost.**

---

## How Atlas + Scout Works

Without Atlas, your expensive primary model spends 10+ turns grepping, reading full files, and polluting its context window — often missing async event handlers or hallucinating helper methods.

With Atlas, your primary model delegates code discovery to a **cheap read-only Scout** (e.g., `haiku` in Claude Code, `flash` in Antigravity). The Scout queries Atlas over MCP in milliseconds and hands back only verified `file:line` pointers, call chains, and affected tests.

```mermaid
flowchart LR
    U["You: normal prompt"] --> P["Primary Model<br/>(Opus / Sonnet / Neon)"]
    P -->|"1. Delegate discovery"| S["Cheap Read-Only Scout<br/>(Haiku / Flash — low effort)"]
    S <-->|"2. map(zoom 0/1) → flow / impact → brief"| A["FaberSEP Atlas MCP<br/>(Local Tree-sitter · 11–55 ms fresh)"]
    S -->|"3. Exact file:line + call chain + tests"| P
    P -->|"4. Clean, accurate edit"| C["Codebase"]
```

---

## Measured Results

### 1. Scout Benchmark on `immich-server` (775 files, 7,593 declarations)

Plain-language Q&A and edit tasks on `immich-app/immich` `server/`, comparing primary model alone vs. primary model + cheap Scout using Atlas:

| Metric | Primary Alone | Primary + Atlas Scout | Impact |
| :--- | ---: | ---: | ---: |
| **Primary model tokens** | 119,415 | **76,757** | **-35.7%** |
| **Primary model latency** | 61.8 s | **31.5 s** | **-49.0%** |
| **Task accuracy** | 3 / 4 | **4 / 4** | **Zero hallucinations** |
| **Layered map size (`zoom 0`)** | — | **171 tokens** | 18 lines for 775 files |

> On the edit task (`album-limit`), the primary model alone hallucinated a non-existent `album.assetCount` property. The Atlas Scout traced the real `albumRepository.getMetadataForIds([album.id])` call and located the exact spec mocks that needed updating.

### 2. Real Multi-Tier Production App (848 files, Apple M4 Pro)

| Tier | Files | Source Tokens | Skeleton Tokens | Saved | First Scan | Incremental Rescan |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flutter (Dart) + API (TS) + Admin (React) | **848** | 881,244 | **148,620** | **83%** | **1.3 s** | **55 ms** |

---

## 30-Second Setup (One Command)

Run this in your project root:

```bash
npx @fabersep/atlas init
```

That's it. `init` detects your installed coding tools, wires the `faber-atlas` MCP server (with `.bak` backups on existing configs), and installs a ready-to-use **Scout** using stable, future-proof tier aliases:

| Environment | What `init` Configures | Default Scout Model | Default Effort |
| :--- | :--- | :--- | :--- |
| **Claude Code** | MCP (`~/.claude.json`) + `.claude/agents/atlas-scout.md` | `haiku` | `low` |
| **Antigravity** | MCP (`~/.gemini/config/mcp_config.json`) + Scout block in `AGENTS.md` | `flash` | n/a (tier alias) |
| **Cursor / Claude Desktop** | MCP (`mcp.json` / `claude_desktop_config.json`) | Direct MCP (primary model) | — |

Want to inspect changes first, or undo cleanly?

```bash
npx @fabersep/atlas init --preview   # dry-run diff, writes nothing
npx @fabersep/atlas init --undo      # cleanly removes only Atlas entries
```

### Pick or Change Your Scout Model Anytime

```bash
npx @fabersep/atlas scout
```

Run interactively to pick from your environment's supported tiers (or enter a custom model), or set directly:

```bash
npx @fabersep/atlas scout --engine claude-code --model haiku --effort low
npx @fabersep/atlas scout --engine antigravity --model flash
```

> **Why `low` effort by default?** The Scout's job is fast structural lookup — not deep architectural reasoning. `low` delivered 4/4 accuracy while cutting primary latency in half. Raise to `--effort medium` anytime if needed. See [Scout Guide](docs/scout-guide.md) for details.

---

## What Happens When You Ask a Normal Question

You don't need to memorize CLI commands or write special prompts. Just ask your agent normally:

> **You:** *"When a user changes their password, where do active sessions get invalidated?"*

Behind the scenes, **Atlas Scout** calls `flow("AuthController.changePassword")` via MCP and gets the entire execution chain — including inherited services, database boundaries, and async `@OnEvent` bridges — in **one call**:

```text
AuthController.changePassword (src/controllers/auth.controller.ts:121) [POST /change-password]
  ──calls──▶ AuthService.changePassword (src/services/auth.service.ts:169) [throws: BadRequestException]
    ──calls──▶ UserRepository.getForChangePassword (src/repositories/user.repository.ts:124)
      ──calls──▶ this.db.selectFrom() [db]
    ──calls──▶ AuthService.validateSecret (src/services/auth.service.ts:602)
    ──calls──▶ UserRepository.update (src/repositories/user.repository.ts:195)
      ──calls──▶ this.db.updateTable() [db]
    ──emits──▶ event:AuthChangePassword
      ──handles──▶ SessionService.onAuthChangePassword (src/services/session.service.ts:91) [event:AuthChangePassword]
        ──calls──▶ SessionRepository.invalidateAll (src/repositories/session.repository.ts:104)
```

Your primary model receives the exact `file:line` pointer (`session.service.ts:91` → `session.repository.ts:104`) on turn 1 — zero grep loops, zero wasted context.

And before a refactor, `impact("AlbumRepository.delete")` traces the reverse direction — every caller and HTTP/event/job entrypoint that can reach that method.

---

## Measure Your Own Repo (100% Local, Zero Telemetry)

Atlas never sends data anywhere. Local counters live strictly in `.faber-atlas/metrics.jsonl` with **zero repository names, file paths, symbol names, or code**.

```bash
npx @fabersep/atlas stats --share   # generates a strictly anonymized Markdown benchmark card
npx @fabersep/atlas doctor          # read-only setup & freshness check
```

---

## Supported Languages

| Language Pack | Extensions | Highlights |
| :--- | :--- | :--- |
| **TypeScript / JS** | `.ts .tsx .mts .cts .js .jsx .mjs .cjs` | `tsconfig` paths, JSX/TSX, AST entrypoints/throws/roles, `flow`/`impact`, `@OnEvent` & `@OnJob` bridges |
| **Dart / Flutter** | `.dart` | Dart 3 (records, patterns, class modifiers), `package:` resolution, Flutter lifecycle markers, `flow`/`impact` |
| **C# / .NET** | `.cs` | Classes/records/interfaces/structs, `using` resolution, AST signals, `flow`/`impact`, MediatR handlers |
| **MSBuild** | `.csproj .props .targets .sln .slnx` | NuGet packages & project-reference graph edges |
| **JSON / YAML** | `.json .yaml .yml` | JSONC, `package.json` & `pubspec.yaml` dependency audit, compact shape folding for huge data files |

Adding a new language pack takes one folder under `packs/<lang>/` — see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Deep Dive & Documentation

- **[Scout Guide & Benchmarks](docs/scout-guide.md)** — Scout architecture, per-engine model/effort selection, and full `immich-server` benchmark breakdowns
- **[CLI, MCP & Library Reference](docs/cli-reference.md)** — Every command (`scan`, `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, `health`, `health-compare`, `doctor`, `stats`), manual MCP snippets, and programmatic API
- **[Master PRD](docs/master-prd.md)** & **[Architecture Guide](docs/architecture.md)** — Product requirements, module boundaries, and invariants
- **[Roadmap](ROADMAP.md)** — Upcoming language packs (Python, Go, Rust) and future phases

Part of the **FaberSEP** open-source engineering suite: [fabersep.com](https://fabersep.com) · [fabersep.dev](https://fabersep.dev) · [`@fabersep/spec`](https://github.com/fabersep/spec) · [`@fabersep/memory`](https://github.com/fabersep/memory)

Licensed under the [Apache License 2.0](LICENSE).
