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

`run` stops before any session when the project is off its pin or dirty, the index is missing or built at another commit, a key is missing or unchecked, the Atlas tree is dirty, or a task/setup changed under existing results of the same major version. Finished runs are skipped on a rerun; failed and invalid runs run again. `--only` and `--setups` narrow a run.

## Known limits (v1)

- Atlas does not parse `.vue` files (n8n's editor UI, 1,561 files) and fails on ~300 of 34k n8n files; the tasks are backend code.
- Routing is scored only in C and D (A and B have no subagent tool).
- Hook text before turn 1 is counted in approximate tokens (characters / 4).
- Prices in `suite.json` are only for cache-neutral cost; real cost comes from the CLI.
