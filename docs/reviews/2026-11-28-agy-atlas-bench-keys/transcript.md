# p1-r1: author -> reviewer

# Answer-key check — benchmark suite 1.0, project n8n

## Role
You are the second, independent checker of a benchmark's answer keys. Find what is wrong, missing, or unfair; do not agree to be polite. Read files from disk; do not edit files, run commands, or use subagents, workflows, schedules, or web search.

## What to check
File: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/suite/tasks/n8n.json` (10 tasks). Project source: `/Users/k/Projects/_isolated-projects/bench-projects/n8n` (n8n@2.49.8, commit 62bb4c7). Ignore `dist/` and `node_modules/`.
Scoring rules: `/Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/suite/scoring.py` (functions `path_found`, `symbol_found`, `fact_found`, `routing_ok`). A path matches when the answer contains it or any suffix with at least 3 segments; symbols are case-sensitive whole words; facts are case-insensitive regexes. Categories: a named file/symbol, b behaviour, c impact of a named symbol, d small edit (key = files that must change; the harness type-checks packages/cli), e vague bug report.

For every task, verify against the source:
1. Every required path, symbol and fact is real and correct at this commit (open the files; quote lines).
2. The key does not require anything the prompt does not ask for, and a correct, complete answer would reasonably mention each item.
3. Nothing important is missing (e.g. a caller of the symbol in a category c task, or a file that must change in a d task).
4. Each regex matches the intended wording and is not so loose that a wrong answer passes (or so strict that a right answer fails).
5. The prompt is unambiguous and fits its category.

Start points (all relative to the project): packages/cli/src/webhooks/webhook-request-sanitizer.ts; packages/@n8n/backend-services/src/services/url.service.ts; packages/cli/src/services/pruning/; packages/@n8n/db/src/repositories/execution.repository.ts (softDeletePrunableExecutions ~768, findSoftDeletedExecutions ~817, getWaitingExecutions ~928); packages/@n8n/config/src/configs/executions.config.ts; packages/cli/src/execution-lifecycle/execute-error-workflow.ts; packages/cli/src/workflows/workflow-execution.service.ts (~682); packages/cli/src/workflows/error-workflow-id.ts; packages/workflow/src/execution-context.ts (~296); packages/core/src/execution-engine/execution-context.ts (~138); packages/cli/src/concurrency/; packages/cli/src/wait-tracker.ts.

## Answer format
Findings as `F-n [BLOCKER|MAJOR|MINOR] [OPEN]` naming the task id, with **Claim**, **Evidence** (path:line quote), **Proposed change** (exact replacement value or regex). At most 12. A BLOCKER is a key item that is false at this commit. End with `## Owner questions` (or "none") and the final line `VERDICT: CONTINUE | DONE`. Limit ~900 words.


---

# p1-r1: reviewer -> author

All 10 tasks in [n8n.json](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/suite/tasks/n8n.json) were checked against `n8n@2.49.8` (`62bb4c7`) and [scoring.py](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/suite/scoring.py). Every required path and symbol exists and is accurate at this commit (no **BLOCKER**s). Tasks `a-webhook-sanitizer`, `a-instance-base-url`, `c-static-error-workflow-id`, `d-policy-refusal-log`, and `d-concurrency-limit` have no issues.

### Findings

#### F-1 [MAJOR] [OPEN] — `e-concurrency-queued`
- **Claim:** Fact `queue-mode-off` requires mentioning queue/scaling mode, which the prompt never asks about and which does not apply to the user's scenario (throttling is active, so the instance is in `regular` mode).
- **Evidence:** [n8n.json](file:///Users/k/Projects/_isolated-projects/atlas-bench-suite/bench/suite/tasks/n8n.json#L161) asks: *"Is something broken? Explain what decides this and when a queued execution gets to run."* [concurrency-control.service.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/concurrency/concurrency-control.service.ts#L66-L69) disables the service when `this.globalConfig.executions.mode === 'queue'`, which is an unrelated mode.
- **Proposed change:** Remove `{ "id": "queue-mode-off", "pattern": "queue mode|mode === ['\"`]queue|scaling mode" }` from `facts`.

#### F-2 [MAJOR] [OPEN] — `e-wait-multi-main`
- **Claim:** Fact `lookahead-70s` (`\b70\b`) fails to match `70000` (the literal constant in the source) or `70s`.
- **Evidence:** [execution.repository.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/@n8n/db/src/repositories/execution.repository.ts#L930): `const waitTill = new Date(Date.now() + 70000);`. Neither `70000` nor `70s` matches `\b70\b` in `re.search`.
- **Proposed change:** Replace `lookahead-70s` pattern with `"70[ ,_]?000|\\b70\\s*(s|sec|seconds?)\\b|\\b70\\b"`.

#### F-3 [MAJOR] [OPEN] — `e-concurrency-queued`
- **Claim:** `paths` omits `packages/cli/src/active-executions.ts`, which is the file that actually wires execution start and completion to concurrency reservation and release (answering *"when a queued execution gets to run"*).
- **Evidence:** [active-executions.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/active-executions.ts#L124-L126) calls `capacityReservation.reserve({ mode, executionId })` and [active-executions.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/active-executions.ts#L186-L192) calls `capacityReservation.release()` in `postExecutePromise.promise.finally(...)`. Neither `concurrency-control.service.ts` nor `concurrency-queue.ts` shows *when* `release()` is called.
- **Proposed change:** Add `"packages/cli/src/active-executions.ts"` to `paths` for `e-concurrency-queued`.

#### F-4 [MINOR] [OPEN] — `e-concurrency-queued`
- **Claim:** `released-on-finish` misses the codebase's own wording (`settles`/`finalizes`), while `manual-unlimited` (`manual`) is so loose that an answer wrongly claiming manual runs are throttled still passes.
- **Evidence:** [active-executions.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/active-executions.ts#L185-L192): `// Automatically remove execution once the postExecutePromise settles` and `finalizeExecution` at [active-executions.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/active-executions.ts#L277). [concurrency-control.service.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/concurrency/concurrency-control.service.ts#L258-L268) returns `undefined` for `mode === 'manual'`.
- **Proposed change:**
  - `released-on-finish`: `"(finish|complet|end|settl|finaliz)[\\s\\S]{0,200}(release|dequeue)|(release|dequeue)[\\s\\S]{0,200}(finish|complet|end|settl|finaliz)"`
  - `manual-unlimited`: `"manual[\\s\\S]{0,120}(unlimit|undefined|not throttled|exempt|no (queue|limit)|bypass|immediate)|(unlimit|undefined|exempt)[\\s\\S]{0,120}manual"`

#### F-5 [MINOR] [OPEN] — `b-execution-pruning`
- **Claim:** `hard-interval-15m` and `soft-interval-60m` reject common valid shorthands (`15m`, `15-minute`, `60m`, `1 hour`, `1h`).
- **Evidence:** [executions.config.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/@n8n/config/src/configs/executions.config.ts#L11): `hardDelete: number = 15;` and [executions.config.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/@n8n/config/src/configs/executions.config.ts#L15): `softDelete: number = 60;`.
- **Proposed change:**
  - `hard-interval-15m`: `"\\b15[- ]?(m|min|minutes?)\\b"`
  - `soft-interval-60m`: `"\\b60[- ]?(m|min|minutes?)\\b|\\b1[- ]?(h|hr|hour)\\b|hourly|every hour"`

#### F-6 [MINOR] [OPEN] — `c-error-workflow-context`
- **Claim:** `undefined-input` (`undefined`) is overly loose (passes on any incidental mention of `undefined`), while `overloads` (`overload`) can fail a correct answer that describes the two signatures without using the word "overload".
- **Evidence:** [execution-context.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/workflow/src/execution-context.ts#L296-L303) defines two call signatures (`IExecutionContext` and `IExecutionContext | undefined`) and returns `undefined` when `!context`.
- **Proposed change:**
  - `overloads`: `"overload|two (call )?signatures|both signatures"`
  - `undefined-input`: `"IExecutionContext\\s*\\|\\s*undefined|undefined[\\s\\S]{0,60}(input|param|context|return)"`

#### F-7 [MINOR] [OPEN] — `b-error-workflow`
- **Claim:** `mode-error` requires quotes around `error`, rejecting valid unquoted phrasing like `error mode` or `mode: error`.
- **Evidence:** [workflow-execution.service.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/workflows/workflow-execution.service.ts#L689): `const executionMode = 'error';` and [execute-error-workflow.ts](file:///Users/k/Projects/_isolated-projects/bench-projects/n8n/packages/cli/src/execution-lifecycle/execute-error-workflow.ts#L105): `mode === 'error'`.
- **Proposed change:** Replace `mode-error` pattern with `"mode[\\s\\S]{0,40}['\"`]?error['\"`]?\\b|['\"`]?\\berror['\"`]?[\\s\\S]{0,40}mode"`.

## Owner questions
None.

VERDICT: CONTINUE

