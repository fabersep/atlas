# FaberSEP Atlas — Output Hygiene Guide

**Output Hygiene keeps long test, build, CI, and CLI outputs out of your AI coding assistant's context window without losing a single line of data.**

---

## The Problem

Even when Atlas maps your code in one step, running shell commands can still flood the conversation:

- A passing test suite prints 400–1,500 lines of runner output.
- A failing build or CI job prints thousands of lines of cascading errors.
- A CLI query (`gh`, `curl`, `kubectl`, `docker logs`, database dumps) returns 50 KB+ of JSON, Markdown, or plain text.

Once that raw output lands in the main chat, **every subsequent turn pays a re-read tax** on those tokens, reasoning quality drops, and the session hits context compaction early.

Common workarounds have sharp trade-offs:

- **Lossy regex compressors** maintain per-command parsers that can silently strip the one error line you actually needed (causing multi-turn retry loops) or break on chained shell commands.
- **Heavy search-database wrappers** add MCP prompt overhead, background processes, and keyword-miss blind spots.

---

## Goal & Design Principles

Atlas Output Hygiene solves this with a **deterministic, local-only, 3-layer design**:

1. **Zero data loss on disk:** Any large output is saved in full (with ANSI codes stripped and secrets redacted) under `<git root>/.faber-atlas/logs/`, which ignores itself in git.
2. **Zero LLM calls in the wrapper:** `faber-atlas hygiene run` is a pure CLI command (never an MCP tool). It adds near-zero latency and never calls a model.
3. **No command-specific lossy parsers:** Instead of guessing which lines to delete per tool, Atlas uses two simple signals — **output size** and **check vs. general mode** — plus content-aware Preview Cards.
4. **Safe by default:** Commands run directly without a shell (no shell injection), secrets are redacted as bytes stream to disk, and parallel runs never clobber each other's logs.

---

## How the 3 Layers Work

```text
Command runs via: faber-atlas hygiene run -- <command> [args...]
  │
  ├─ Layer 1 (Prevention): atlas-quiet-tests skill
  │    One-time per-project setup for quieter agent test flags
  │    (human test scripts stay untouched)
  │
  ├─ Layer 2 (Deterministic Wrapper): faber-atlas hygiene run
  │    ├─ Small output (<= 40 lines AND <= 4 KB), or a file read (cat, sed ...) <= 30,000 bytes
  │    │    → Pass through directly (ANSI stripped, secrets redacted, 0 disk writes)
  │    ├─ Large passing check command (exit 0, e.g. npm test / pytest / cargo test)
  │    │    → Full log on disk + 1-line PASS summary
  │    └─ Any other large output (query, structured data, or failure)
  │         → Full log on disk + compact content-aware Preview Card
  │
  └─ Layer 3 (On-Demand Diagnosis): atlas-log-scout subagent
       Invoked only when a large failure or multi-job CI log needs deeper analysis.
       Reads targeted ranges from the saved log on disk, groups cascading failures
       by root cause, and returns a <= 200-word report with source + log line pointers.
```

### Layer 1 — Quiet Tests Skill (`atlas-quiet-tests`)

The cheapest output is the noise never printed in the first place. When invoked in a project, `atlas-quiet-tests`:

1. **Detects** the project's test and CI setup (`package.json`, Vitest/Jest, `pytest.ini`/`pyproject.toml`, `pubspec.yaml`, `Cargo.toml`, `go.mod`, `Makefile`, `.github/workflows/`).
2. **Proposes** minimal-output agent variants that keep failures visible — for example:
   - Vitest: `vitest run --reporter=dot`
   - Jest: `jest --silent --ci`
   - pytest: `pytest -q --tb=short`
   - Flutter / Dart: `flutter test --reporter failures-only` / `dart test --reporter failures-only`
   - Cargo: `cargo test -q`
   - Go: `go test ./...` (without `-v`)
   - GitHub Actions logs: `gh run view <run-id> --log-failed`
3. **Asks first** before editing anything, preferring a dedicated script (like `test:agent`) so normal human terminal output never changes.

### Layer 2 — Deterministic Wrapper & Content-Aware Preview Cards

Run any noisy command through `faber-atlas hygiene run -- <command> [args...]`:

#### 1. Small output → pass-through (zero friction)
If stdout + stderr is at most `40` lines and `4 KB`, Atlas prints it directly (ANSI stripped, secrets redacted) and writes nothing to disk. A file read (`cat`, `head`, `tail`, `nl`, `sed`) is printed this way up to 30,000 bytes, whatever its number of lines, because it is what your assistant asked to see.

#### 2. Large passing check command → 1-line `PASS`
When a recognized verification command (`npm test`, `vitest`, `jest`, `pytest`, `cargo test`, `go test`, `flutter test`, `tsc`, `eslint`, `ruff`, etc. — or any command matched by `check_commands` or `--mode check`) exits `0` with large output:

```text
PASS | exit=0 | 482 lines (31.4 KB) | 4.2s | npm test | log: .faber-atlas/logs/20261215T090000123Z-4210-1-npm-test.log
```

#### 3. Large failing command → `FAIL (OFFLOADED)` Preview Card
On non-zero exit, Atlas saves the full log and prints a compact card containing up to 10 matching error lines plus the last 10 lines. Lines that state an error come before lines that only mention one, a repeated error appears once with its count, and an indented error appears below its heading, such as the file name in ESLint's output or the name of the failed test:

```text
FAIL (OFFLOADED) | exit=1 | kind=text | 614 lines (48.2 KB) | 5.1s | saved: .faber-atlas/logs/20261215T090112456Z-4210-2-npm-test.log
--- matching error lines (3) ---
L118: FAIL test/auth.test.ts > refreshToken rejects expired token
L124: (12x) AssertionError: expected 401 to equal 200
L590: Tests  13 failed | 482 passed
--- last 10 lines ---
  ...
```

#### 4. Large query or structured output → content-aware `OUTPUT OFFLOADED` card
For non-check commands (or `--mode general`), Atlas detects the content kind from the stream and formats the Preview Card to fit:

- **Plain text:** first 5 lines (`preview_head`) + last 5 lines (`preview_tail`), each clamped to 200 chars in the card while the full lines remain intact on disk.
- **JSON:** top-level shape (object keys / array length) and a compact sample; saved as `.json`.
- **NDJSON:** record count and the first record's shape/sample; saved as `.ndjson`.
- **Markdown:** heading outline (`#`, `##`, `###`) and opening snippet; saved as `.md`.
- **Binary:** detected file type and byte size; saved verbatim with the matching extension (`.png`, `.pdf`, `.zip`, `.bin`, etc.) without corrupting bytes.

From any Preview Card, the assistant immediately knows the output's shape and exact path, so it can grep or read just the lines it needs instead of re-running the command.

### Layer 3 — Cheap Read-Only Log Scout (`atlas-log-scout`)

When a failure log has hundreds of cascading errors or multiple CI jobs that a single grep does not settle, the main model delegates the saved log path to **`atlas-log-scout`** (a cheap, read-only subagent using `Read`, `Grep`, `Glob` — never editing files or running commands).

`atlas-log-scout` greps for failure markers, reads only the surrounding line ranges, groups cascading failures by distinct root cause, and returns a `<= 200`-word report with pass/fail counts, source `file:line` pointers, and log line ranges (`L210-L232`).

---

## Setup per AI Tool

Run the standard one-time setup (after `npm install -g @fabersep/atlas`):

```bash
faber-atlas init
```

Add `--preview` first to inspect every planned change without writing, or `--undo` to cleanly remove everything Atlas added.

| Tool | Setup Mode | What `faber-atlas init` installs for Output Hygiene |
| :--- | :--- | :--- |
| **Claude Code** | Automatic | Output Hygiene block in `~/.claude/CLAUDE.md` (`--no-rules` skips it), read-only `~/.claude/agents/atlas-log-scout.md` (`--no-scout` skips it), `~/.claude/skills/atlas-quiet-tests/SKILL.md`, and **opt-in** `--output-hook` (`PreToolUse` `Bash` hook in `~/.claude/settings.json`). |
| **Antigravity** | Automatic | Output Hygiene block in `~/.gemini/GEMINI.md` (with `atlas-log-scout` protocol and `atlas-quiet-tests` steps) and a turn-start reminder in `pre-invoke`. No command hook, see below. |
| **Codex** | Manual rule snippet | `faber-atlas init --engine codex` prints the ready-to-paste rule for your `AGENTS.md` (or `~/.codex/AGENTS.md`). The `faber-atlas hygiene run` CLI works directly in Codex shell turns. |
| **Cursor** | Manual rule snippet | `faber-atlas init --engine cursor` prints the ready-to-paste rule for **Cursor Settings > Rules**. |

### Opt-in Auto-Wrap Hook (Claude Code)

By default, `init` does **not** install a shell-rewrite hook — Claude Code and Antigravity use their global rules (plus the turn-start reminder in `pre-prompt` / `pre-invoke`) to call `faber-atlas hygiene run -- ...` when appropriate.

If you want plain Bash commands in Claude Code to be wrapped automatically, install Atlas globally (so `faber-atlas` is on `PATH`) and enable the opt-in hook:

```bash
npm install -g @fabersep/atlas
faber-atlas init --output-hook
```

The hook (`faber-atlas hygiene hook`) only wraps a single plain command; it never approves a command (it only rewrites it). It leaves commands containing environment prefixes, `cd ... && ...` chains, pipes, redirects, subshells, interactive tools (`vim`, `ssh`, `less`, etc.), or an existing wrapper untouched.

Antigravity gets no such hook. Its hook documentation treats a hook answer without a decision as "allow", so a rewritten command could run without asking you. Atlas 0.3.5 and earlier installed one there with `--output-hook`; run `faber-atlas init` once to remove it.

### Manual Setup Snippet (Codex & Cursor)

If you use **Codex** (in `~/.codex/AGENTS.md` or a project `AGENTS.md`) or **Cursor** (**Settings > Rules**), add:

```markdown
## Command Output Hygiene (FaberSEP Atlas)

Run tests, builds, linters, type checks, CI log fetches, `git diff`, `git log` and any other command that may print a lot as `faber-atlas hygiene run -- <command> [args...]`. Wrap single commands only; run pipes, redirects and `cd x && ...` chains as they are. Small output prints unchanged; a passing check prints one `PASS` line; large output prints a Preview Card and the full output is saved under `.faber-atlas/logs/`. From a Preview Card, grep or read the exact lines you need from the saved file instead of running the command again.

For a large failure or a multi-job CI log that one grep does not settle, have a read-only subagent read the saved file and report its root causes in at most 200 words.
```

---

## Configuration

Settings resolve in strict precedence order:

1. CLI flags on `faber-atlas hygiene run`
2. Project config: `<git root>/.faber-atlas.json`
3. Global config: `$FABER_USER_HOME/.faber/atlas/config.json` (default `~/.faber/atlas/config.json`)
4. Built-in defaults

Example `.faber-atlas.json`:

```json
{
  "max_lines": 60,
  "max_bytes": 6144,
  "max_logs": 30,
  "max_total_mb": 25,
  "check_commands": ["my-verify", "make e2e", "!eslint"]
}
```

| Key | Default | Meaning |
| :--- | :--- | :--- |
| `max_lines` | `40` | Pass-through line ceiling (must satisfy both `max_lines` and `max_bytes`). |
| `max_bytes` | `4096` | Pass-through byte ceiling. |
| `max_read_bytes` | `30000` | Pass-through byte ceiling for file reads (`cat`, `head`, `tail`, `nl`, `sed`); the larger of this and `max_bytes` counts. |
| `preview_head` | `5` | Leading lines shown in plain-text Preview Cards. |
| `preview_tail` | `5` | Trailing lines shown in plain-text Preview Cards (`10` on failure). |
| `preview_line_chars` | `200` | Per-line character clamp inside Preview Cards (disk logs are never clamped). |
| `max_logs` | `20` | Maximum finished log files kept under `.faber-atlas/logs/`. |
| `max_total_mb` | `20` | Maximum total MB of finished logs kept before pruning oldest files. |
| `max_capture_mb` | `min(10, max_total_mb)` | Per-run capture cap; runaway output is drained cleanly, preserving tail and exit code. |
| `redact_secrets` | `true` | Streaming secret redaction before bytes are printed or written (`--no-redact` disables per run). |
| `check_commands` | Built-in list | Extends the built-in check command list (matched on leading command tokens only); prefix with `!` to exclude a built-in entry. |

---

## Safety, Signals & Edge Cases

- **Streaming secret redaction:** API keys, bearer tokens, private key blocks, and common credential assignments are redacted *in flight* before writing to disk — even if the process is killed mid-stream with `SIGKILL`. Anchored patterns preserve ordinary code identifiers.
- **Signal handling:** `SIGINT` / `SIGTERM` are forwarded to the child process, the `.part` log is finalized into a `.log` file, an `INTERRUPTED` Preview Card is printed, and Atlas exits with `128 + signal` (e.g. `143` for `SIGTERM`).
- **Exit codes:** The wrapped command's real exit code is always preserved (`2` for invalid CLI usage or config, `127` when the binary cannot be found).
- **Parallel safety:** Active runs write to `.part` files tagged with PID and sequence number; retention pruning never deletes an active run's `.part` file, while stale `.part` files from dead processes are cleaned up automatically.
- **Home-directory guard:** Running outside any Git repository directly in your home directory never creates `~/.faber-atlas/`; Atlas falls back to an in-memory Preview Card.

---

## Checking Health & Savings

- **Verify setup:** `faber-atlas doctor` checks Output Hygiene config validity, `.faber-atlas/.gitignore`, saved/stale log counts, and whether the opt-in auto-wrap hook is active.
- **Measure savings:** `faber-atlas stats` reports how many lines and bytes Output Hygiene kept out of your conversations (strictly numeric, zero commands or paths logged).

For every flag and low-level detail, see the [CLI Reference](cli-reference.md) and the [05-output-hygiene PRD](features/05-output-hygiene/prd.md).
