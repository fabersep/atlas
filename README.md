# FaberSEP Atlas

[![npm](https://img.shields.io/npm/v/@fabersep/atlas.svg)](https://www.npmjs.com/package/@fabersep/atlas)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Tests](https://github.com/fabersep/atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/fabersep/atlas/actions/workflows/ci.yml)

**Keep your AI coding assistant's context small, fast, and accurate.** FaberSEP Atlas gives it a local structural map of your codebase (**Code Discovery**) and keeps long test, build, and CLI logs out of the chat (**Output Hygiene**) — it runs on your machine, sends your code nowhere and calls no model.

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="Without Atlas an assistant needs many search and read steps to answer a code question; with Atlas one call returns the whole call chain." width="920">
</p>

---

## The problem

Two everyday habits quietly fill up your assistant's context window and drive up cost:

1. **Blind code search.** You ask *"When a user changes their password, where do their other sessions get logged out?"* Your assistant greps, reads five full files, misses the event handler in another folder, and carries all those files in every remaining turn.
2. **Verbose command output.** A passing test suite prints 800 lines, a failing build dumps thousands of cascading errors, or a CLI query (`gh`, `curl`, `kubectl`) returns 50 KB of JSON. Once that lands in the chat, every next turn pays a re-read tax and compaction hits early.

---

## Two parts, one tool

### 1. Code Discovery — find code in one step

Atlas parses your repository locally with Tree-sitter and keeps an incremental map under `.faber-atlas/`: files, symbols, signatures, call graphs, HTTP routes, events (`@OnEvent`), background jobs (`@OnJob`), and C# MediatR handlers.

Your assistant queries the map through MCP (`investigate`, `search`, `map`, `flow`, `impact`, `brief`, `neighborhood`, `hubs`, `health`) instead of reading whole files:

```text
AuthController.changePassword (src/controllers/auth.controller.ts:121) [POST /change-password]
  ──calls──▶ AuthService.changePassword (src/services/auth.service.ts:169)
    ──calls──▶ UserRepository.update (src/repositories/user.repository.ts:195)
    ──emits──▶ event:AuthChangePassword
      ──handles──▶ SessionService.onAuthChangePassword (src/services/session.service.ts:91)
        ──calls──▶ SessionRepository.invalidateAll (src/repositories/session.repository.ts:104)
```

`faber-atlas init` also wires lightweight non-blocking enrich hooks (Claude Code `Grep` enrich, Antigravity `PreInvocation`) and an optional cheap **Scout** subagent (`haiku` / `flash`) so exploratory lookups stay out of your main model's context. See [How it works](docs/how-it-works.md#part-1--code-discovery) and the [Scout guide](docs/scout-guide.md).

### 2. Output Hygiene — keep noisy logs out of the chat

Output Hygiene is a deterministic, lossless 3-layer CLI workflow (never an MCP tool):

1. **Prevent noise (`atlas-quiet-tests`):** a one-time skill that proposes quieter agent-only test flags without touching your normal human test scripts.
2. **Offload cleanly (`faber-atlas hygiene run -- <cmd>`):** small output (`<= 40` lines and `<= 4 KB`) prints unchanged; passing test/lint/build checks collapse to one `PASS` line; large failures and CLI queries print a compact content-aware **Preview Card** while the full redacted output is saved to `.faber-atlas/logs/`.
3. **Diagnose on demand (`atlas-log-scout`):** when a large failure or multi-job CI log needs deeper triage, a cheap read-only subagent groups root causes and returns a `<= 200`-word summary with exact line pointers.

```text
PASS | exit=0 | 482 lines (31.4 KB) | 4.2s | npm test | log: .faber-atlas/logs/20261215T090000123Z-4210-1-npm-test.log
```

See the [Output Hygiene guide](docs/output-hygiene-guide.md) for Preview Card formats, configuration, and the opt-in Claude Code auto-wrap hook (`faber-atlas init --output-hook`).

---

## Get started

**Before you install:** `init` changes the settings of the AI tools you select, for all your projects, and Atlas keeps an index of your code inside each project. [Trust, privacy and cost](docs/trust-privacy-cost.md) explains who can read what, what it costs and what stays after removal.

You need **Node.js 20+**.

```bash
npm install -g @fabersep/atlas
faber-atlas init      # add --preview to inspect changes first
faber-atlas doctor    # verify setup inside any project
```

`init` runs **once per computer** and wires Claude Code, Antigravity, Cursor, and Claude Desktop (with `.bak` backups and clean `faber-atlas init --undo`). Open a **new chat** in your AI tool and ask normally — Atlas builds the project map lazily on first use (or run `faber-atlas scan .` right away).

---

## Measured on real projects

### Key takeaway: big savings on multi-turn sessions and multi-layer repos

Across real repositories ([Immich](https://github.com/immich-app/immich), [Outline](https://github.com/outline/outline), and production Flutter/TypeScript apps), counting **total** session tokens, cost, and wall time:

- **Claude Code (`Sonnet` + Atlas enrich):** `-45%` tool calls (`9 → 1` file reads), `-19%` cost, and `-21%` wall time on 6 consecutive navigation questions (`6/6` correct).
- **Antigravity (`PreInvocation` enrich):** `-21%` to `-46%` total tokens across multi-turn trace, impact, and edit-plan sessions (and `3/4 → 4/4` accuracy on Flutter/Dart).
- **Claude Code + `Haiku` Scout:** `-37%` total cost (`-45%` on code questions, `-81%` main-model turns), at `~2×` wall time while the main model waits. Use Scout when cost matters more than speed; skip it for small single-file edits.
- **Indexing speed:** 83% smaller than the source it describes; 1.3 s initial scan and 55 ms incremental update on an 848-file full-stack app.

See every table, setup, and raw run link in **[Benchmarks](docs/benchmarks.md)**, or run `faber-atlas stats` on your own repo.

---

## Everyday commands

| You want to | Run |
| :--- | :--- |
| Connect your AI tools (once per machine) | `faber-atlas init` *(or `--preview` / `--undo`)* |
| Check setup, index health, and Output Hygiene | `faber-atlas doctor` |
| Run a noisy command without flooding chat | `faber-atlas hygiene run -- <command> [args...]` |
| Build or refresh a project's code map | `faber-atlas scan .` |
| Pick or change the Scout model / effort | `faber-atlas scout` |
| Inspect local savings (`--share` for a card) | `faber-atlas stats` |

**Updating:**

```bash
npm install -g @fabersep/atlas@latest
faber-atlas init
faber-atlas doctor
```

Restart your AI tool or open a new chat so it picks up the updated MCP server, hooks, and skills.

---

## Why you can trust it

- **100% local, zero LLM calls.** No account, no telemetry, and Atlas itself makes no network calls, and starting it makes no request: the AI tools run the global `faber-atlas` command, not `npx` ([details](docs/trust-privacy-cost.md#1-does-my-code-leave-my-machine)). Same code always produces the same map.
- **Zero data loss & streaming secret redaction.** Offloaded logs stay in full on disk (up to 10 MB per run), with known secret patterns redacted in flight before write.
- **Clean repositories & safe undo.** Only `.faber-atlas/` (self-gitignored) is created per project; every edited user config gets a `.bak` backup and `faber-atlas init --undo` removes only what Atlas added.
- **Languages:** TypeScript, JavaScript (including React), Dart/Flutter, C#/.NET (`.csproj`, `.sln`), Python (including FastAPI, Flask and Celery), JSON, and YAML, plus the rule and scenario IDs in Markdown specs. Adding a language is one folder — see [Contributing](CONTRIBUTING.md).
- **Works with:** Claude Code, Antigravity, Cursor, Codex, and Claude Desktop.

---

## Learn more

- **[How it works](docs/how-it-works.md):** step-by-step walkthrough of Code Discovery, Output Hygiene, file locations, privacy, and common questions.
- **[Trust, privacy and cost](docs/trust-privacy-cost.md):** what Atlas stores, who can read it, what it costs, and what stays after removal.
- **[Output Hygiene guide](docs/output-hygiene-guide.md):** 3-layer workflow, Preview Cards, `.faber-atlas.json` config, and opt-in auto-wrap hook.
- **[Scout guide](docs/scout-guide.md):** choosing Scout models and effort tiers, and when to use or skip Scout.
- **[Benchmarks](docs/benchmarks.md):** full tables, methodology, and raw result links across Claude Code and Antigravity.
- **[CLI, MCP and library reference](docs/cli-reference.md):** every command, flag, MCP tool, `init` target path, manual setup, and programmatic API.
- **[Feature specs](docs/features/README.md):** [Master PRD](docs/master-prd.md), [architecture](docs/architecture.md), [Roadmap](ROADMAP.md), [Contributing](CONTRIBUTING.md), and [Changelog](CHANGELOG.md).

Works well with **[FaberSEP Spec](https://github.com/fabersep/spec)** (one-page specs and cross-model reviews) and **[FaberSEP Memory](https://github.com/fabersep/memory)** (one human-approved memory across all your AI tools). Part of [FaberSEP](https://github.com/fabersep), Apache-2.0.

## License

[Apache-2.0](LICENSE)
