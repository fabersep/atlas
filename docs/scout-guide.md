# FaberSEP Atlas — Scout Guide & Benchmarks

Atlas is designed around **Scout Isolation**: keeping exploratory code navigation out of your expensive primary model's context window by delegating it to a fast, cheap, read-only Scout subagent backed by Atlas MCP tools.

---

## Why Use a Scout?

1. **Lower cost:** Exploration reads happen on a cheap model (`haiku`, `flash`, `flash_lite`) instead of Opus/Sonnet/Neon/Pro.
2. **Cleaner primary context:** Your primary model never ingests 15 intermediate grep outputs or 2,000-line files; it receives only verified `file:line` pointers, flow trees, and affected test files.
3. **Higher edit accuracy:** Deterministic `flow` and `impact` graphs catch async event handlers (`@OnEvent`), job queues (`@OnJob`), C# MediatR handlers, and existing test mocks that text search frequently misses.

---

## Automatic Setup & Model Selection

When you run `npx @fabersep/atlas init`, Atlas automatically sets up both the MCP server and a default Scout for supported environments using **stable tier aliases** (so model version upgrades never break your config):

| Environment | Config File Written | Default Model | Default Effort | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `~/.claude/agents/atlas-scout.md` | `haiku` | `low` | Read-only subagent restricted to `mcp__faber-atlas__*` + `Read` |
| **Antigravity** | Managed block in `~/.gemini/GEMINI.md` | `flash` | n/a | Instructs primary session to invoke read-only subagent with `Model: "flash"` |
| **Cursor / Claude Desktop / Codex** | MCP config only | Primary model | — | Primary model calls Atlas MCP tools directly (`zoom=0` -> `zoom=1` -> `flow`/`impact`) |

### Changing the Scout Model or Effort

Run the interactive selector anytime:

```bash
npx @fabersep/atlas scout
```

Or configure directly via flags:

```bash
# Claude Code (supports tier aliases: haiku | sonnet | opus | inherit, or any custom model ID)
npx @fabersep/atlas scout --engine claude-code --model haiku --effort low
npx @fabersep/atlas scout --engine claude-code --model sonnet --effort medium

# Antigravity (supports tier aliases: flash | flash_lite | pro | inherit)
npx @fabersep/atlas scout --engine antigravity --model flash
npx @fabersep/atlas scout --engine antigravity --model flash_lite

# Optional live Antigravity model listing (queries local `agy models` CLI)
npx @fabersep/atlas scout --discover
```

### Skipping Scout Setup (MCP-Only)

If you want Atlas MCP without installing any Scout subagent file or rules block:

```bash
npx @fabersep/atlas init --no-scout
```

---

## Why `low` Effort Is the Default

The Scout does not design architecture or write code — it navigates a deterministic index (`map`, `flow`, `impact`, `brief`) and reports exact `file:line` findings.

- On the `immich-server` benchmark (775 files), `low` effort achieved **4/4 accuracy** while cutting primary latency by **49%** (`61.8s -> 31.5s`).
- Raising to `--effort medium` adds thinking tokens and latency; only raise it if your repository relies heavily on indirect dynamic patterns where extra Scout reasoning helps.

---

## Full `immich-server` Benchmark Details

Measured on `immich-app/immich` `server/` (`7b27863`, 775 files, 7,593 declarations) using `gemini-4-hydrogen-low` (primary) and `gemini-3.8-flash-low` (Scout):

- **Layered map sizes:** `--zoom 0` = 171 tokens (18 lines), `--zoom 1` = 9,930 tokens (`controllers + services + repositories` = 3,095 tokens), `--zoom 2` = 17,725 tokens.
- **Zero-LLM AST signals:** 531 entrypoints, 221 thrown exceptions, 7 role tags (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`).
- **Results (4 tasks total):**
  - Primary tokens: **119,415 -> 76,757 (-35.7%)**
  - Primary latency: **61.8 s -> 31.5 s (-49.0%)**
  - Accuracy: **3/4 -> 4/4**

Full raw tables: [Phase 1 summary](../bench/results/immich-server-7b27863-phase1-scout/SUMMARY.md) · [Phase 2 summary](../bench/results/immich-server-7b27863-phase2-flow-scout/SUMMARY.md).

## Getting the assistant to use Atlas (measured 2026-11-28)

Claude Code shows MCP tools by name only until the model loads them, so with no help it never used Atlas (0 of 4 questions). `init` now adds an instruction block, a permission rule, MCP server instructions, and a session-start hook that puts the project's zoom 0 map in front of the model.

Immich server (778 files), 6 plain questions (no "Atlas" in the prompt), one run each, Claude Code with low effort:

| Model | Setup | Correct | Tool calls | Input tokens | Cost |
| :--- | :--- | :---: | ---: | ---: | ---: |
| Sonnet | No Atlas | 6/6 | 20 | 701 k | $0.53 |
| Sonnet | Instruction block | 6/6 | 18 | 667 k | $0.51 |
| Sonnet | Block + session map | 6/6 | **13** | **588 k** | $0.54 |
| Haiku | No Atlas | 5/6 | 38 | 1.34 M | $0.05 |
| Haiku | Instruction block | 6/6 | 45 | 1.51 M | $0.05 |
| Haiku | Block + session map | **6/6** | **35** | **1.17 M** | $0.05 |

The session map is what reduces the work: the model starts from the project's structure and needs fewer searches, even when it does not call an Atlas tool. It is a small sample (one run per cell); on a ~5k-line repository the map added cost instead, so the gain grows with the project's size.

