# Benchmark suite (feature 04)

**What to run, when, and what a result may be used for is decided in [docs/features/04-bench-suite](../../docs/features/04-bench-suite/prd.md). Read it before you plan a benchmark.** This page has the commands.

| Layer | Command |
|---|---|
| 1. Retrieval check, no model | `npm run build`, then `node bench/suite/retrieval.mjs <project> <checkout> [--index <dir>] [--detail]` |
| 2. Task benchmark, model sessions | `python3 bench/suite/suite.py run <project> <checkout>` (setup C only), then the same with `--setups A` |
| 3. Real use, no model | `node bench/suite/usage.mjs [--since YYYY-MM-DD]` |

`--index` keeps the index of the checkout for the next retrieval run. Delete that folder after a change to a language pack.

## Task benchmark

A fixed, versioned benchmark across coding-agent engines (`claude-code`, `antigravity`): the same pinned projects, tasks and setups every time, so only Atlas changes between runs. Spec: [docs/features/04-bench-suite](../../docs/features/04-bench-suite/prd.md).

This harness is a maintainer tool outside the published package. It calls the active engine CLI (`claude` or `agy`) and keeps transcripts.

## Files

- `retrieval.json`: the fixed `short` and `plain` query of every task.
- `suite.json`: suite version, engine profiles (`main` model + `subagent` model + optional prices), the four setups, the Explore agent, the pinned projects.
- `tasks/<project>.json`: ten tasks (two per category a–e) with answer keys; `key_meta.checked_by` must be set.
- `suite.py`: `prepare`, `plan`, `run`, `report` (pass `--engine claude-code|antigravity`, default `claude-code`). `scoring.py`: pure scoring rules. `test_suite.py`: unit tests.
- Results: `bench/results/suite-<major>/<project>/` for `claude-code` and `bench/results/suite-<major>/<engine>/<project>/` for other engines. It holds `fingerprints.json` and one folder per Atlas commit with one `<task>__<setup>.json` and a gzipped transcript per run and `REPORT.md`; dry runs under `dry/`. Run C and A at the same commit: commit the report only after both.

## Setups

| Id | What the session has |
|---|---|
| A | Main model only. No tool servers, no subagent. |
| D | Main model + `explore` subagent (subagent model, Grep/Glob/Read) and a routing rule derived from Atlas's own Scout sentence. No tool servers. |
| B | `faber-atlas init --engine <engine> --no-hooks --no-scout`: Atlas tools and rules. No subagent. |
| C | `faber-atlas init --engine <engine>`: Atlas tools, rules, hooks, and Scout (subagent model). |

Every run: a fresh CLI session (`claude -p` or `agy -p`), its own temporary home (auth linked, never the maintainer's rules, hooks, MCP servers or plugins), a clean environment, and the project reset to its pin before and after each run while keeping the Atlas index.

## Running

```bash
# once per project checkout (n8n needs Node 24 and pnpm via corepack)
B=<bench>
git clone --depth 1 --branch n8n@2.49.8 https://github.com/n8n-io/n8n.git $B/n8n
cd $B/n8n && source ~/.nvm/nvm.sh && nvm use 24 && pnpm install --frozen-lockfile --ignore-scripts && pnpm turbo run build --filter='n8n^...'

# after every Atlas commit: full scan + stamp + baseline type check
python3 bench/suite/suite.py prepare n8n $B/n8n
python3 bench/suite/suite.py plan n8n $B/n8n
python3 bench/suite/suite.py run n8n $B/n8n --dry   # setup guards only, no model calls
python3 bench/suite/suite.py run n8n $B/n8n         # setup C only: 10 sessions, then REPORT.md
# read the report, fix Atlas if needed (commit, prepare, run again), then the comparison:
python3 bench/suite/suite.py run n8n $B/n8n --setups A
```

### Immich (suite 1.1, Flutter app in `mobile/`)

The checkout lives next to n8n (`<bench>/immich`), and its toolchains in `<bench>/.toolchains/`, outside every project. `suite.json` finds Flutter there through `toolchain.bin_dirs` (relative to the checkout). Immich pins Flutter exactly and its Dart build hooks compile a Rust crate, so code generation needs both. The generated files are git-ignored, so the project stays clean and the reset between runs keeps them.

```bash
B=<bench>; T=$B/.toolchains
git clone --depth 1 --branch v3.4.2 https://github.com/immich-app/immich.git $B/immich
git clone --depth 1 --branch 3.47.2 https://github.com/flutter/flutter.git $T/flutter-3.47.2
export RUSTUP_HOME=$T/rustup CARGO_HOME=$T/cargo
curl -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal --default-toolchain 1.98.0
(cd $T && mkdir -p ogen && cd ogen && npm init -y && npm i @openapitools/openapi-generator-cli)   # needs Java 21
export PATH="$T/cargo/bin:$T/flutter-3.47.2/bin:$T/ogen/node_modules/.bin:$PATH"
(cd $B/immich/open-api && bash ./bin/generate-dart-sdk.sh)          # mobile/generated/openapi
cd $B/immich/mobile && flutter pub get
ls pigeon/*.dart | xargs -n1 -I{} dart run pigeon --input {}
dart run build_runner build
dart run easy_localization:generate -S ../i18n && dart run bin/generate_keys.dart
dart run drift_dev make-migrations
dart run drift_dev schema generate --data-classes --companions drift_schemas/main/ test/drift/main/generated/
flutter analyze --no-fatal-infos --no-fatal-warnings                # baseline: No issues found
```

Then `prepare`, `plan` and `run` as above with `immich <bench>/immich` (`--engine antigravity` selects the Antigravity profile, which FR-04 excludes until its shell and web tools can be turned off).

`run` stops before any session when the project is off its pin or dirty, the index is missing or built at another commit, a key is missing or unchecked, the Atlas tree is dirty, or a task/setup changed under existing results of the same major version. Finished runs of the same Atlas commit are skipped on a rerun; failed and invalid runs run again. `--only` and `--setups` narrow a run.

## Known limits (v1)

- Atlas does not parse `.vue` files (n8n's editor UI, 1,561 files) and fails on ~300 of 34k n8n files; the tasks are backend code.
- Immich: Atlas reads Dart and TypeScript but not Svelte (the web app), Kotlin, Swift or Rust; the tasks are Dart code in `mobile/`. Generated Dart files are git-ignored, so Atlas does not map them and a cited generated file counts as not valid.
- The shell tool is off, so the search hook is measured through Grep only. Results of suite 1.x used `sonnet` as the main model; 2.0 uses `haiku`.
- Routing is scored only in C and D (A and B have no subagent tool).
- Hook text before turn 1 is counted in approximate tokens (characters / 4).
- Prices in `suite.json` are only for cache-neutral cost; real cost comes from the CLI.
- Antigravity: subagent token usage is collected from each subagent's `transcript.jsonl` before the temporary home is removed and reported as `Main tok`, `Sub tok`, and `Total tok`. Built-in `research` has no MCP access, so Setup C defines a read-only `atlas-scout` subagent with `EnableMCPTools: true`. On current Antigravity builds, `Model: "flash"` resolves to `gemini-4-hydrogen-tiered-high` while `Model: "flash_lite"` resolves to `gemini-3.5-flash-lite`.
