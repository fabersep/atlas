### Findings

**F-1 [BLOCKER] [OPEN] Throwaway `HOME` with `faber-atlas init` will run npm's published package, and current flags ignore user config**
- **Claim:** Running `faber-atlas init` unmodified in a throwaway `HOME` installs `npx -y @fabersep/atlas` (testing npm, not the local commit), while the current runner's `--setting-sources project` ignores `~/.claude/CLAUDE.md` and `~/.claude/agents/atlas-scout.md`.
- **Evidence:** [init.ts:169-174](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L169-L174) and [init.ts:356-362](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L356-L362) hardcode `npx -y @fabersep/atlas`; [run-claude-scout.py:86](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L86) passes `--setting-sources project`.
- **Proposed change:** Run local `faber-atlas init` into a throwaway `HOME` (with auth via `ANTHROPIC_API_KEY` or symlinked credentials), rewrite only the `npx -y @fabersep/atlas` command to `node <local-dist/src/cli.js>`, and run Claude with `--setting-sources user,project` so Arm C tests the real installed files without drift.

**F-2 [BLOCKER] [OPEN] Current runner discards the transcript and hook output needed to explain non-delegation**
- **Claim:** With `--output-format json` and `--no-session-persistence`, saved results contain only final text and aggregate usage—not tool calls, `ToolSearch` attempts, `Agent` availability, or `pre-prompt`/`pre-grep` hook output.
- **Evidence:** [run-claude-scout.py:85-86](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L85-L86); [SUMMARY.md:28-29](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L28-L29) had to infer why 0/8 delegations occurred.
- **Proposed change:** Capture `--output-format stream-json --verbose` (or persist and archive the session JSONL) per run, plus a run manifest recording `atlas_sha`, `claude_version`, resolved `model_ids`, `project_sha`, `suite_version`, and SHA-256 hashes of the rendered `CLAUDE.md` and `atlas-scout.md`. Parse out tool-call sequence, hook injections, and per-model token counts automatically.

**F-3 [BLOCKER] [OPEN] `git clean -fdq` deletes `.faber-atlas` on any repo that does not gitignore it**
- **Claim:** The reset step assumes `.faber-atlas` is in the target repo's `.gitignore`; on clean OSS checkouts it is not, so every run wipes the pre-scanned index.
- **Evidence:** [run-claude-scout.py:78](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L78): `git clean -fdq  # keeps ignored .faber-atlas`.
- **Proposed change:** Change to `git clean -fdq -e .faber-atlas`, verify `.faber-atlas` exists before arms B/C, and record initial `atlas scan` duration once per repo.

**F-4 [MAJOR] [OPEN] Arm B is underspecified and confounded with hooks**
- **Claim:** Without a rules block, Claude Code does not load deferred MCP tools (`ToolSearch`), so Arm B ("MCP only") will make 0 Atlas calls. With a rules block, C still differs from B in *two* variables (hooks + Scout), so C−B cannot separate them.
- **Evidence:** [init.ts:129-130](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L129-L130) notes 0/4 Atlas uses without the rules block; Open point 5 defines B as "no hooks, no Scout" and C as "MCP + hooks + Scout".
- **Proposed change:** Give Arm B the MCP-only subset of `renderClaudeRulesBlock()` (without the Scout sentence), and explicitly document that C−B measures `hooks + Scout` together—or add a diagnostic `B+hooks` arm when Scout routing is under investigation.

**F-5 [MAJOR] [OPEN] Arm D routing text drifted from `renderClaudeRulesBlock()`, biasing C vs D**
- **Claim:** Arm D still uses the old defensive *"Delegate ... only for ..."* wording while `init.ts` was updated to proactive *"delegate ... first"*, confounding Atlas's value with prompt phrasing.
- **Evidence:** [run-claude-scout.py:39](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L39) vs [init.ts:137](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/src/init/init.ts#L137).
- **Proposed change:** Generate Arm D's rules mechanically from the same routing clause as Arm C (replacing `atlas-scout` with `explore` and removing Atlas tool instructions).

**F-6 [MAJOR] [OPEN] Benchmarking on Outline `227f85c` risks overfitting to recent Atlas work**
- **Claim:** Event-listener and `perform` handler indexing were built while inspecting Outline tasks, so Outline will overstate general TS performance.
- **Evidence:** [SUMMARY.md:3](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L3).
- **Proposed change:** Keep Outline `227f85c` as an internal dev/regression set and select a held-out TS repo for suite v1; author and commit all tasks and answer keys from source *before* running Atlas on that repo.

**F-7 [MAJOR] [OPEN] Pure file/symbol string matching misses wrong claims, hallucinations, and broken edits**
- **Claim:** Matching required file/symbol names checks recall only; it misses wrong factual claims (e.g., wrong threshold in `webhook-fail`), hallucinated paths, unnecessary delegation on category (a), and non-compiling edits (since `Bash` is disabled).
- **Evidence:** [run-claude-scout.py:88](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L88) disables `Bash`; [run-claude-scout.py:127-128](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/run-claude-scout.py#L127-L128) saves raw `git diff` with no compile/test check.
- **Proposed change:** Keep deterministic scoring (no LLM judge in v1) with four checks: (1) required repo-relative paths + symbols + concrete fact regexes, (2) cited-path existence rate to penalize hallucinations, (3) routing accuracy (`scout_used == 0` for category a/d), and (4) harness-side typecheck + pinned unit test for category (d) edits.

**F-8 [MAJOR] [OPEN] Prompt-cache reuse across runs within 5 minutes distorts real USD**
- **Claim:** Consecutive runs for the same arm within Anthropic's 5-minute cache TTL pay 1.25× cache-write on task 1 and 0.1× cache-read on later tasks, skewing n=1 real costs.
- **Evidence:** [SUMMARY.md:37-48](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/results/outline-227f85c-qb-scout-active/SUMMARY.md#L37-L48) shows rep 1 at ~$0.07–0.09 vs rep 2 at ~$0.03–0.04 on identical tasks.
- **Proposed change:** Make cache-neutral USD, turns, wall time, and score the primary metrics; report real USD alongside `input`/`cache_write`/`cache_read`/`output` breakdowns for main and subagent separately, and flag n=1 deltas as directional.

**F-9 [MINOR] [OPEN] Suite versioning and Flutter repo criteria need explicit boundaries**
- **Claim:** AppFlowy mixes Flutter with a large Rust core (confounding Dart-pack evaluation), and suite versioning lacks bump rules.
- **Evidence:** Open points 4 and 8.
- **Proposed change:** Require pure/predominantly Dart Flutter repos (≥300 Dart files, layered architecture, runnable `flutter test` on Linux—favoring Immich `mobile/` or LocalSend over AppFlowy). Use `<major>.<minor>` suite versioning: major bump when any existing task/key/SHA/arm changes; minor bump when adding a new project.

---

## Owner questions

- **OQ-1:** For TS v1, should we demote Outline `227f85c` to a dev set and pick a held-out TS repo (e.g., Cal.com, Dub, Plane), or keep Outline in v1?
- **OQ-2:** For Flutter v1, do you prefer **Immich `mobile/`** (larger, multi-layer Riverpod/Isar/API) or **LocalSend** (smaller, faster tests), avoiding AppFlowy's Rust layer?
- **OQ-3:** Keep 4 arms (B = MCP + MCP-only rules, accepting C−B bundles hooks + Scout) or add a 5th `B+hooks` arm (~+$1–1.50/project) to isolate hooks from Scout?
- **OQ-4:** Does the Linux runner have Node and Flutter SDKs (or Docker) available to run post-edit typecheck/tests for category (d) tasks?

VERDICT: CONTINUE
