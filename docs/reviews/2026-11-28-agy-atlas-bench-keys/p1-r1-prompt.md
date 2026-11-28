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
