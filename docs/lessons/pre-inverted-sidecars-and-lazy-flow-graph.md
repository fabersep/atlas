---
id: lesson.pre-inverted-sidecars-and-lazy-flow-graph
type: lesson
status: active
date: 2026-12-29
source: branch atlas_phase_b_mcp
---

# Pre-invert search/reference sidecars and resolve FlowGraph call sites on demand

## What happened

On a 34k-file TypeScript monorepo, a cold MCP `impact(..., includeTests: true)` call took ~11 seconds and a cold `search` took ~10.8 seconds even after the 0-change `scan()` short-circuit was added. Profiling revealed three distinct causes:
1. `scan()` and `readCodeMap()` eagerly read and parsed the 260 MB `search_index.json` even for non-search tools (`impact`, `flow`, `read`, `map`, `brief`).
2. `lookupOccurrences()` called `compileTextIndex()` — compiling all BM25F inverted postings (~5.0 s) just to read symbol reference locations.
3. `new FlowGraph()` eagerly resolved all 121k+ call sites across the whole repository (~1.0 s) even when a query only walked one symbol's depth-4 callers or callees.

## Cause

Storing per-file nested term dictionaries and inline reference objects in one monolithic JSON file forces every new process to pay full JSON parse + inversion cost before serving its first query. Similarly, resolving every call site upfront scales with total repository size instead of query depth.

## Lesson

- **Profile before optimizing:** Only ~1 s of the ~11 s cold `impact` latency was `FlowGraph`; ~9 s came from eager parsing and BM25F compilation of the full-text sidecar.
- **Separate concerns and pre-invert on write:** Store symbol/JSX/type/test occurrences in a compact inverted `refs_index.json` (`name -> [fileIdx, line, kindCode, ...]`) and full-text BM25F postings in a pre-inverted `search_index.json` (`term -> [chunkIdx, packedTF, ...]`), tied to `ast_code_map.json` by a tiny `search_index.meta.json` stamp. Attach both via lazy `WeakMap` loaders so tools only pay for what they touch.
- **Resolve `FlowGraph` on demand with canonical ordering:** Bucket call sites lazily by method name / virtual key (`event:`, `job:`, `mediatr:`), resolve only the symbols traversed by `flow`/`impact`, and sort resolved edges by `(callerOrder, callSeq)` so output is bit-for-bit invariant to query order.
- **Guard prototype keys and deleted sidecars:** Always check `Object.prototype.hasOwnProperty` when looking up symbol/term keys in JSON objects (`toString`, `constructor`), and rebuild missing/corrupt sidecars instead of silently returning empty results.

## Where it applies

- `src/queries/flow.ts`
- `src/search/textIndex.ts`
- `src/scan/scan.ts`, `src/outputs.ts`
- `test/v2-core.test.ts`
