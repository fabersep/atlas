### Rulings Status

- **F-10, F-11:** `CLOSED`.
- **A6 (`renderClaudeRulesBlock({ scout })`):** Uncontested — verified at [init.ts:132-140](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L132-L140) and [init.ts:479-486](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L479-L486) that `--no-scout` currently leaves the Scout delegation sentence in `CLAUDE.md`. Dropping it when `scout: false` fixes a real bug and lets Arm B use `faber-atlas init --no-hooks --no-scout` with zero hand-edited rules, while keeping `RULES_BLOCK_START`/`RULES_BLOCK_END` intact for `--undo`.

### Verification Summary

No new BLOCKER or MAJOR findings. Checked:
- **Edge cases & failure modes:** throwaway `HOME` isolation and auth across all 4 arms, `npx` → local `dist/src/cli.js` rewrite, `--strict-mcp-config` vs `init`'s `~/.claude.json` with fail-fast `stream-json` init assertions, `.faber-atlas` index preservation and SHA check, 5-minute cache-TTL distortion, non-delegation diagnostics, and edit-task verification without agent `Bash`.
- **Project entry file ([AGENTS.md](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/AGENTS.md)):** aligns with `npm test` gate (unit test for A6), zero-network/zero-telemetry runtime rules, pack isolation, and safe `init`/`--undo` behavior.
- **Owner constraints:** fixed task categories, pinned repo commits, natural routing with diagnosable non-delegation, 1 TS + 1 Flutter scope, 1 repetition to start, and 1 project evaluated before deciding on the second.

---

## Owner questions

- **OQ-1:** TS v1 repo — demote Outline `227f85c` to dev-only and pick a held-out TS repo (recommended), or keep Outline in v1?
- **OQ-2:** Flutter v1 repo — Immich `mobile/` vs LocalSend (avoiding AppFlowy's Rust layer)?
- **OQ-3:** Arm B scope — keep 4 arms (C−B = hooks + Scout together) or add a 5th `B+hooks` arm (~+$1–1.50/project)?
- **OQ-4:** Linux runner toolchains — confirm Node/Flutter SDKs (or Docker) are available for post-edit typecheck/tests, or accept diff-only checks?
- **OQ-5:** Confirm approval for the small user-visible fix in A6 (`faber-atlas init --no-scout` omitting the Scout sentence from `~/.claude/CLAUDE.md`).

VERDICT: DONE
