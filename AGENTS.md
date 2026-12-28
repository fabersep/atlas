# AGENTS.md

Entry file for AI coding agents working on **FaberSEP Atlas** (`@fabersep/atlas`). Claude Code loads this file through `CLAUDE.md` (`@AGENTS.md`); Antigravity, Codex, and Cursor read it directly.

## Project

FaberSEP Atlas is a set of deterministic, local-only tools that keep unneeded reading out of an AI coding agent's context: one CLI (`faber-atlas`) and a stdio MCP server. It has two main tools. The **code map** parses repositories with Tree-sitter language packs to produce layered symbol maps (`--zoom 0|1|2`), declaration briefs, token-budgeted neighborhoods, execution flow/impact graphs, dependency hubs, code health checks, and privacy-first local performance stats. **Output hygiene** (`faber-atlas hygiene run -- <command>`) saves long command output on disk and returns one line or a short preview. Start with [docs/master-prd.md](docs/master-prd.md) and [docs/architecture.md](docs/architecture.md).

## Map

- **Product vision & capabilities:** [docs/master-prd.md](docs/master-prd.md)
- **System architecture & contracts:** [docs/architecture.md](docs/architecture.md)
- **Feature specs & BDD criteria:** [docs/features/README.md](docs/features/README.md)
- **Language pack guide:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Deferred roadmap:** [ROADMAP.md](ROADMAP.md)

## Gates

- `npm test` must pass (`tsc -p tsconfig.json && node --test dist/test/*.test.js`).
- Golden pack fixtures (`packs/*/fixtures/expected/`) must stay deterministic; only update via `npm run golden:update` when output changes are intentional and reviewed.
- Schema changes require updating `schema/` and `SCHEMA_VERSION` when breaking.

## Rules

1. **Zero network, zero telemetry, zero LLM calls:** Atlas never phones home, never runs model inference, and never writes code, file paths, or symbol names into local metrics logs (`metrics.jsonl`) or `--share` benchmark cards.
2. **Pack contract isolation:** Adding a new language must happen under `packs/<lang>/` via the `LanguagePack` contract without modifying core scanning or graph modules.
3. **Spec-driven changes:** New user-facing capabilities get a feature folder under `docs/features/<NN>-<slug>/` (`prd.md` + `acceptance_criteria.md`) before implementation.
4. **Cross-engine safety:** `faber-atlas init` must show detected tools interactively (letting the user choose or press Enter to apply all) and support `--preview`, create `.bak` backups on first edit, and support clean `--undo` (restoring backups and preserving user files/hooks).

## Releases

Releases are automatic (`.github/workflows/release.yml`):

- PR titles and commit subjects are [Conventional Commits](https://www.conventionalcommits.org/): `feat:` for a new capability, `fix:` for a bug fix, `docs:`, `test:`, `ci:` or `chore:` for the rest; a breaking change adds `!` (`feat!:`). Only `feat:` and `fix:` lead to a release.
- After a `feat:` or `fix:` lands on `main`, release-please opens or updates a `chore(main): release x.y.z` PR that bumps the version and writes the `CHANGELOG.md` entry. Do not edit the version or `CHANGELOG.md` by hand.
- Merging that PR publishes the version to npm (Trusted Publishing, with provenance) and creates the `vX.Y.Z` tag and GitHub release.
- If the version in `package.json` is ever not on npm, the next push to `main` publishes it.
