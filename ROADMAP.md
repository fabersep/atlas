# FaberSEP Atlas Roadmap

## Shipped in v0.1.0

- **Core incremental Tree-sitter engine:** 6 language packs (`typescript`, `dart`, `csharp`, `msbuild`, `json`, `yaml`), versioned JSON schemas, `brief`, `neighborhood`, `hubs`, `health`, `health-compare`.
- **Layered zoom & deterministic AST signals:** `map --zoom 0|1|2`, `--include-tests`, entrypoints, thrown exceptions, closed-vocabulary roles (`http`, `event`, `job`, `db`, `auth`, `ui`, `io`).
- **Execution flow & impact graph:** `flow` and `impact` across TS, C#, and Dart (constructor/field calls, `implements`, `@OnEvent`, `@OnJob`, C# MediatR).
- **Zero-dependency stdio MCP server:** `faber-atlas mcp` (7 tools) with automatic incremental freshness (`--fresh`).
- **Multi-agent onboarding & privacy-first measurement:** `faber-atlas init` (preview/apply/undo + optional `--agents-md`), read-only `faber-atlas doctor`, local zero-telemetry `metrics.jsonl`, `faber-atlas stats`, and anonymized `faber-atlas stats --share`.

---

## Next

- **Python follow-ups:** Django `urls.py` routes, router prefixes, and declared dependencies (`pyproject.toml`, `requirements.txt`). The Python pack itself is feature 07.
- **Module-aware call targets, follow-ups:** typed fields, calls at the top level of a file, and TypeScript aliases that come from a config package or from `references` (feature 01, OQ-01 to OQ-03).
- **Additional community packs:** Go, Rust, Java/Kotlin via the `LanguagePack` contract (`CONTRIBUTING.md`).
- **One-line AI-facing file/symbol briefs & staleness check:** Extract concise 1-line doc comments and optional `[BDD-ID]` traceability tags with `briefs --check`.

---

## Deferred / Optional Upgrades (Later)

- **Language-native semantic layer (optional):** Plug into Roslyn (`Microsoft.CodeAnalysis` / `scip-dotnet`), TypeScript Compiler API (`ts.createProgram`), or Dart `analyzer` for complex generics, multi-level inheritance, and extension methods when the language toolchain is present.
- **Hash-cached 1-line LLM behavior summaries:** Optional sidecar (`.faber-atlas/summaries.json` keyed by function body hash) capturing non-obvious invariants that static AST cannot infer.
- **Embedded BM25 / FTS5 code search:** Identifier-split lexical search over symbols and signals for very large repositories (2,000+ files).
