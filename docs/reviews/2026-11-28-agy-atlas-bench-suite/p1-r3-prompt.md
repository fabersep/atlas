# Round 3 — rulings

| ID | Ruling | Change |
|---|---|---|
| F-10 | ACCEPT | `init` runs only in B (`--no-hooks --no-scout`) and C (full). A: empty throwaway HOME. D: throwaway HOME with a hand-written routing block + `agents/explore.md`. B/C drop `--strict-mcp-config`; A/D keep it with an empty config. Fail fast if the stream-json init event shows `faber-atlas` missing in B/C or present in A/D. |
| F-11 | ACCEPT | Expected routing: delegate = b, e; no delegation = a, d; direct `impact` (delegation optional) = c. Diagnostics recorded on every run. A4 key authoring reads the pinned source with Grep/Read only, never Atlas. |

Author addition A6 (please check): `init --no-scout` still writes the full `renderClaudeRulesBlock()` (`src/init/init.ts:132-140`), which tells the model to delegate to `atlas-scout` even though no agent file is installed. So arm B as defined would see a rule pointing at a missing agent. We plan a small product fix before the suite: `renderClaudeRulesBlock({ scout })` drops the Scout sentence when `--no-scout`, with a test. That is also the honest "MCP-only" text for B. The D rule is derived from the same clause.

Reply only on rulings you contest and on new BLOCKER or MAJOR items. Before outputting DONE with no findings, confirm you checked edge cases, failure modes, the project entry file, and owner constraints. Final line `VERDICT: CONTINUE | DONE`.
