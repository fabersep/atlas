---
id: lesson.ts-grammar-gap-recursion-and-tsc-cost
type: lesson
status: active
date: 2026-12-29
source: branch atlas_phase_a_validation
---

# Stop recursion on matched Tree-sitter grammar gaps and avoid `ts.createProgram` in hot query paths

## What happened

1. Adding a grammar-gap predicate in `src/packs/treeSitter.ts` for TypeScript 5.2 `using` identifiers and generic `typeof import(...)` calls left valid files (including `src/scan/audit.ts` and multiple monorepo files) marked `partial` with syntax errors on the very lines the predicate already matched.
2. Evaluating the TypeScript Compiler API (`ts.createProgram`) as a backing engine for `impact` / `impact --diff` on a large TypeScript monorepo took `8.7 s` and `3.27 GB` RSS for a single package (~5,000 files, 13,700 program files), whereas static AST + workspace resolution + aliased/default import tracking answered cross-package `impact` in `3 ms` warm with 100% key-file recall on the suite's impact tasks.

## Cause

1. `collectErrors()` checked `if (isBroken && !isGap?.(node))` and returned only when `isGap` was false. When `isGap` returned true on an outer `ERROR` node (for example `importCount: using.length, files: using`), traversal continued into its children and reported inner synthetic `ERROR` fragments (such as `.length, files:`) that no longer contained the `using` token. Separately, letting `isUsingIdentGap` match errors whose parent was a declaration or `statement_block` could hide lost function headers when `using` broke parameter parsing.
2. Loading full TypeScript type-checking programs loads every transitive `.d.ts` and dependency graph into memory per `tsconfig.json`, which scales poorly on multi-package monorepos with dozens of projects.

## Lesson

- In `collectErrors()`, always return immediately when `isGap?.(node)` matches a known grammar-gap `ERROR` node instead of recursing into its synthetic child error fragments; keep gap predicates tight on `error.parent?.type` so declaration-breaking or block-level real syntax errors are never swallowed.
- Keep `impact` and `impact --diff` on the zero-dependency static AST + workspace package resolver + aliased/default import + explicit `possibleCallers` pipeline by default; do not introduce `ts.createProgram` into the default CLI/MCP hot path unless real agent transcripts demonstrate concrete type-inference misses that justify an opt-in slow mode.

## Where it applies

- `src/packs/treeSitter.ts`
- `packs/typescript/resolve.ts`, `packs/typescript/calls.ts`
- `src/queries/flow.ts`, `src/queries/diffImpact.ts`
