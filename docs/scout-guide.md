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

- On the `immich-server` benchmark (775 files), `low` effort achieved **4/4 accuracy** while cutting the primary model's own latency by **49%** (`61.8s -> 31.5s`). That count leaves out the Scout's time; the Claude Code benchmark below counts the whole run.
- Raising to `--effort medium` adds thinking tokens and latency; only raise it if your repository relies heavily on indirect dynamic patterns where extra Scout reasoning helps.

---

## Claude Code Benchmark: Cost and Time of the Whole Run

Measured 2026-11-28 on [Outline](https://github.com/outline/outline) (`227f85c`, 2,662 files) and a private Flutter + TypeScript app (992 files). Each repo had 3 trace or impact questions and 1 edit, each run twice in every arm, which makes 48 fresh `claude -p` sessions. Totals include every model, the Scout too.

| | Sonnet low alone | + Atlas (MCP, Grep hook, rules) | + Atlas + Haiku low Scout |
| :--- | ---: | ---: | ---: |
| Cost | $2.14 | $2.28 | **$1.34** (-37%; questions -45%, edits +20%) |
| Wall time | **467 s** | 422 s | 926 s (+98%) |
| Main-model turns | 193 | 167 | **37** |
| Correct | 16/16 | 14/16 | 15/16 |

- **Cheaper:** Sonnet reads one Scout report instead of searching for 8 to 20 turns. Haiku's share of the bill is 12%.
- **Slower:** Haiku calls its tools one after another while Sonnet waits, so an answer takes about twice as long.
- **Edits:** no gain; a small edit does not need the Scout.
- **Accuracy:** the Scout missed one of four event processors once. It has no Grep, and Atlas `search` did not surface that processor.

Runner `bench/run-claude-scout.py`; setup and per-run table: [SUMMARY](../bench/results/outline-227f85c-claude-scout/SUMMARY.md).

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
