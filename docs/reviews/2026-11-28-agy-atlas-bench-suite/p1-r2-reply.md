### Rulings Status

- **F-1, F-2, F-3, F-4, F-5, F-7, F-8:** `CLOSED` (verified `src/outputs.ts:24-29` self-ignore for F-3).
- **F-6, F-9 (Flutter repo choice):** `OWNER` (not reopened; `<major>.<minor>` versioning `CLOSED`).
- **A2, A4, A5:** Uncontested. Cache-neutral cost is the right call over 5-minute waits; for A4, ensure key authoring reads pinned source directly without Atlas MCP so keys are not biased toward what Atlas indexes.

### New Findings

**F-10 [MAJOR] [OPEN] `--strict-mcp-config` conflicts with `init`'s `~/.claude.json`, and Arm D must not run `faber-atlas init`**
- **Claim:** Two wiring hazards in F-1 + A1: (1) keeping `--strict-mcp-config` from the current runner makes Claude Code ignore `<throwaway HOME>/.claude.json` written by `faber-atlas init`, silently bypassing the installed MCP config; (2) F-1's ruling text says "Arms B/C/D run in a throwaway HOME; `faber-atlas init` installs...", whereas Arm D must not have Atlas initialized.
- **Evidence:** [init.ts:90](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L90) writes `faber-atlas` into `~/.claude.json`; [run-claude-scout.py:86-87](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L86-L87) passes `--strict-mcp-config --mcp-config`.
- **Proposed change:** Run `faber-atlas init` only in Arm B (`--no-hooks --no-scout`, with MCP-only rules) and Arm C (full `init`), never in A or D (D gets only its throwaway `HOME` with `CLAUDE.md` and `agents/explore.md`). Drop `--strict-mcp-config` in B and C so Claude loads `init`'s `~/.claude.json`, and add a fail-fast assertion on the `stream-json` init event that `faber-atlas` is connected in B/C and absent in A/D.

**F-11 [MAJOR] [OPEN] Category c ("who calls X") conflicts with `renderClaudeRulesBlock()`'s skip-Scout rule in A3**
- **Claim:** A3 groups category c ("who calls X / what breaks") with b/e in the "why no delegation" check, but a named symbol impact query explicitly falls under `renderClaudeRulesBlock()`'s rule to skip `atlas-scout` and call `impact` directly.
- **Evidence:** [init.ts:137](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L137) (*"`impact` to see what calls it and what a change breaks ... skip it for a named file or single symbol"*); [claude-scout-tasks.json:14-16](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/claude-scout-tasks.json#L14-L16) (`WebhookSubscription.matchEvent`).
- **Proposed change:** Record A3's diagnostic fields on every run, but define expected routing per category as: **delegate expected** = b, e; **no delegation expected** = a, d; **direct `impact` expected (delegation optional)** = c.

---

## Owner questions

None new this round (OQ-1 through OQ-4 remain open).

VERDICT: CONTINUE
