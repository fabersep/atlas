# FaberSEP Atlas — Scout Guide

Atlas supports **Scout Isolation**: keeping exploratory code navigation out of your expensive primary model's context window by delegating it to a fast, cheap, read-only Scout subagent backed by Atlas MCP tools.

For full benchmark tables and cost/latency trade-offs, see [Benchmarks](benchmarks.md).

---

## Why Use a Scout?

1. **Lower cost:** Exploration reads happen on a cheap model (`haiku`, `flash`, `flash_lite`) instead of Opus/Sonnet/Neon/Pro.
2. **Cleaner primary context:** Your primary model never ingests 15 intermediate grep outputs or 2,000-line files; it receives only verified `file:line` pointers, flow trees, and affected test files.
3. **Higher edit accuracy:** Deterministic `flow` and `impact` graphs catch async event handlers (`@OnEvent`), job queues (`@OnJob`), C# MediatR handlers, and existing test mocks that text search frequently misses.

---

## Automatic Setup & Model Selection

When you run `faber-atlas init`, Atlas automatically sets up both the MCP server and a default Scout for supported environments using **stable tier aliases** (so model version upgrades never break your config):

| Environment | Config File Written | Default Model | Default Effort | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `~/.claude/agents/atlas-scout.md` | `haiku` | `low` | Read-only subagent restricted to `mcp__faber-atlas__*` + `Read` |
| **Antigravity** | Managed block in `~/.gemini/GEMINI.md` | `flash` | n/a | Instructs primary session to invoke read-only subagent with `Model: "flash"` |
| **Cursor / Claude Desktop / Codex** | MCP config only | Primary model | — | Primary model calls Atlas MCP tools directly (`zoom=0` -> `zoom=1` -> `flow`/`impact`) |

### Changing the Scout Model or Effort

Run the interactive selector anytime:

```bash
faber-atlas scout
```

Or configure directly via flags:

```bash
# Claude Code (supports tier aliases: haiku | sonnet | opus | inherit, or any custom model ID)
faber-atlas scout --engine claude-code --model haiku --effort low
faber-atlas scout --engine claude-code --model sonnet --effort medium

# Antigravity (supports tier aliases: flash | flash_lite | pro | inherit)
faber-atlas scout --engine antigravity --model flash
faber-atlas scout --engine antigravity --model flash_lite

# Optional live Antigravity model listing (queries local `agy models` CLI)
faber-atlas scout --discover
```

Running `faber-atlas init` again, for example after an update, keeps your choice.

### Skipping Scout Setup (MCP-Only)

If you want Atlas MCP without installing any Scout subagent file or rules block:

```bash
faber-atlas init --no-scout
```

---

## Why `low` Effort Is the Default

The Scout does not design architecture or write code — it navigates a deterministic index (`map`, `flow`, `impact`, `brief`) and reports exact `file:line` findings.

- On the `immich-server` benchmark (775 files), `low` effort achieved **4/4 accuracy** while cutting primary-model latency by **49%** (`61.8s -> 31.5s`).
- On the Outline + production app Claude Code benchmark (48 sessions), adding a `haiku` `low` Scout cut total cost by **37%** (**45%** on code questions) while roughly doubling wall time (`+98%`) because the main model waits while Haiku searches step by step. On n8n (10 tasks) it cut total cost by **17%** and took about 1.4 times as long.
- Raising to `--effort medium` adds thinking tokens and latency; only raise it if your repository relies heavily on indirect dynamic patterns where extra Scout reasoning helps.

For all tables, setups, and raw run links, see [Benchmarks](benchmarks.md).
