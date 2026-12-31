---
id: lesson.search-ranking-and-rescan-short-circuit
type: lesson
status: active
date: 2026-12-29
source: branch atlas_expert_architecture_review
---

# Keep per-field BM25 saturation, compound identifier tokens, and 0-change rescan short-circuits

## What happened

1. On a 34k-file TypeScript monorepo, every MCP query triggered a full repository walk, import resolution, PageRank topology build, and rewrite of all four index files even when zero files had changed, while `investigate` rebuilt `FlowGraph` up to 16–40 times per call.
2. When full-text symbol bodies were first added to a single combined BM25F formula (`pseudoTf / (pseudoTf + 1.2)`), database migrations and long prompt bodies outranked exact service symbols, and exact camelCase/snake_case identifier queries lost callers because compound identifiers were only stored as split sub-tokens.

## Cause

1. `scan()` had no early exit for `parsed === 0` with unchanged file counts, `McpHandler` kept no in-memory index cache and serialized all tool calls behind one write queue, and `flow()` / `impact()` constructed a fresh `FlowGraph` on every call.
2. Combining weighted field counts inside a single low-`k1` BM25F saturation term causes repeated body occurrences to saturate close to symbol-name matches. Splitting compound identifiers (`staticErrorWorkflowId`) without also indexing the whole normalized identifier (`$staticerrorworkflowid`) throws away the highest-IDF signal for finding definitions and callers.

## Lesson

- Always short-circuit `scan()` with zero disk writes when no files changed, cache loaded indexes in memory with an `O(changed)` Git stamp check in `McpHandler`, and cache `FlowGraph` per `(CodeMap, includeTests)` via `WeakMap`.
- Never combine high-priority structural fields (`name`, `meta`, `path`) and noisy full-text `body` inside a single low-`k1` saturation curve; saturate BM25 per field before weighting.
- Always index both split sub-token stems and whole normalized compound identifiers (`$...`) for camelCase/snake_case names, and assign zero-DF query terms weight `0` so unmatched prose words never penalize valid hits.

## Where it applies

- `src/scan/scan.ts`, `src/outputs.ts`, `src/mcp/server.ts`
- `src/search/stemmer.ts`, `src/search/textIndex.ts`, `src/queries/search.ts`
- `src/queries/flow.ts`, `src/queries/investigate.ts`
