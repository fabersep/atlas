# Benchmark suite (feature 04)

A fixed, versioned Claude Code benchmark: the same pinned projects, tasks and setups every time, so only Atlas changes between runs. Spec: [docs/features/04-bench-suite](../../docs/features/04-bench-suite/prd.md); design record: [docs/reviews/2026-11-28-agy-atlas-bench-suite](../../docs/reviews/2026-11-28-agy-atlas-bench-suite/decisions.md); key check: [docs/reviews/2026-11-28-agy-atlas-bench-keys](../../docs/reviews/2026-11-28-agy-atlas-bench-keys/).

This harness is a maintainer tool outside the published package. It calls Claude Code and keeps transcripts.

## Files

- `suite.json`: suite version, models, prices for cache-neutral cost, the four setups, the Explore agent, the pinned projects.
- `tasks/<project>.json`: ten tasks (two per category a–e) with answer keys; `key_meta.checked_by` must be set.
- `suite.py`: `prepare`, `plan`, `run`, `report`. `scoring.py`: pure scoring rules. `test_suite.py`: unit tests.
- Results: `bench/results/suite-<major>/<project>/` (one `<task>__<setup>.json` and a gzipped transcript per run, `fingerprints.json`, `REPORT.md`); dry runs under `dry/`.

## Setups

| Id | What the session has |
|---|---|
| A | Sonnet low only. No tool servers, no subagent tool. |
| D | Sonnet low + `explore` agent (Haiku low, Grep/Glob/Read) and a routing rule made from Atlas's own Scout sentence. No tool servers. |
| B | `faber-atlas init --engine claude-code --no-hooks --no-scout`: Atlas tools and rules. No subagent tool. |
| C | `faber-atlas init --engine claude-code`: Atlas tools, rules, `pre-prompt` and `pre-grep` hooks, `atlas-scout` (Haiku low). |

Every run: a fresh `claude -p` session, its own temporary home (macOS Keychains linked for the login, onboarding and project trust pre-set), a clean environment (no variables from the calling session), `--setting-sources user,project`, a strict MCP config (none for A/D, exactly the entry `init` wrote for B/C, so account connectors never load), the project's own Claude plugin turned off (`settings_override`), and Bash/Web/Skill/NotebookEdit disallowed. The project is reset to its pin before and after each run; the Atlas index stays.

## Running (on this Mac)

```bash
# once per project checkout (n8n needs Node 24 and pnpm via corepack)
git clone --depth 1 --branch n8n@2.49.8 https://github.com/n8n-io/n8n.git ~/Projects/_isolated-projects/bench-projects/n8n
cd ~/Projects/_isolated-projects/bench-projects/n8n && source ~/.nvm/nvm.sh && nvm use 24 && pnpm install --frozen-lockfile --ignore-scripts && pnpm turbo run build --filter='n8n^...'

# after every Atlas commit: full scan + stamp + baseline type check
python3 bench/suite/suite.py prepare n8n ~/Projects/_isolated-projects/bench-projects/n8n
python3 bench/suite/suite.py plan n8n ~/Projects/_isolated-projects/bench-projects/n8n
python3 bench/suite/suite.py run n8n ~/Projects/_isolated-projects/bench-projects/n8n --dry   # setup guards only, no model calls
python3 bench/suite/suite.py run n8n ~/Projects/_isolated-projects/bench-projects/n8n         # 40 sessions, then REPORT.md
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

Then `prepare`, `plan` and `run` as above with `immich <bench>/immich`.

`run` stops before any session when the project is off its pin or dirty, the index is missing or built at another commit, a key is missing or unchecked, the Atlas tree is dirty, or a task/setup changed under existing results of the same major version. Finished runs are skipped on a rerun; failed and invalid runs run again. `--only` and `--setups` narrow a run.

## Known limits (v1)

- Atlas does not parse `.vue` files (n8n's editor UI, 1,561 files) and fails on ~300 of 34k n8n files; the tasks are backend code.
- Immich: Atlas reads Dart and TypeScript but not Svelte (the web app), Kotlin, Swift or Rust; the tasks are Dart code in `mobile/`. Generated Dart files are git-ignored, so Atlas does not map them and a cited generated file counts as not valid.
- Routing is scored only in C and D (A and B have no subagent tool).
- Hook text before turn 1 is counted in approximate tokens (characters / 4).
- Prices in `suite.json` are only for cache-neutral cost; real cost comes from the CLI.
