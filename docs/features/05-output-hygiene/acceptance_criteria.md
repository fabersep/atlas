---
id: feature.output_hygiene.acceptance_criteria
type: acceptance_criteria
feature: output_hygiene
status: in_review
last_updated: 2026-12-29
---

# Output Hygiene — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioral contract for **Output Hygiene** using atomic **GIVEN / WHEN / THEN** scenarios. Serves as the shared verification truth for developers, reviewers, and AI coding agents. Discussions and approvals of these scenarios are recorded in the PRD's **Review & Approval Record** ([prd.md](prd.md)), not here. Every scenario is checked by `test/feature05.test.ts` (test names start with `05/AC-NN`). AC-29 and AC-30 describe what an agent does with the installed `atlas-log-scout` and `atlas-quiet-tests` text; the tests check that text, not a live model run. AC-26 checks that streaming 20 MB adds less than 16 MB over an idle run, because the absolute peak depends on the Node build (measured 61 MB on Linux with Node 22, where Node alone peaks at about 63 MB piping the same output through an empty handler).

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status |
| :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | Small text output passes through directly (stdout+stderr interleaved) with zero disk writes | `Passing` |
| `AC-02` | `FR-01` | Happy Path | ANSI escape codes are stripped and child exit code is preserved | `Passing` |
| `AC-03` | `FR-01` | Edge Case | First run in a fresh unscanned repo resolves Git root and creates `.faber-atlas/.gitignore` before writing logs | `Passing` |
| `AC-04` | `FR-01` | Edge Case | `SIGTERM` forwards signal, finalizes redacted partial log, prints `INTERRUPTED` card, and exits `143` | `Passing` |
| `AC-05` | `FR-02` | Happy Path | Large passing check command returns 1-line PASS summary and saves full log | `Passing` |
| `AC-06` | `FR-02` | Happy Path | Large plain-text query command with exit 0 returns clamped head/tail Preview Card | `Passing` |
| `AC-07` | `FR-02` | Happy Path | Large failing command returns FAIL Preview Card with matching error lines and `max(10, preview_tail)` tail | `Passing` |
| `AC-08` | `FR-02` | Happy Path | Large JSON output renders bounded shape + sample Preview Card (detected from stdout even with stderr warnings) | `Passing` |
| `AC-09` | `FR-02` | Happy Path | Large NDJSON output renders first-line shape/sample plus total record count | `Passing` |
| `AC-10` | `FR-02` | Happy Path | Large Markdown output (>= 2 ATX headings outside fences) renders heading outline + opening snippet | `Passing` |
| `AC-11` | `FR-02` | Edge Case | Binary output (magic bytes or NUL in first 8 KB) is saved verbatim and renders a Binary Preview Card | `Passing` |
| `AC-12` | `FR-02` | Edge Case | Invalid UTF-8 bytes without magic/NUL remain text with replacement preview and raw bytes saved | `Passing` |
| `AC-13` | `FR-02` | Edge Case | Explicit `--mode check` overrides automatic check-command detection | `Passing` |
| `AC-14` | `FR-02` | Edge Case | Long lines in Preview Card are clamped to `preview_line_chars` while full lines stay on disk | `Passing` |
| `AC-15` | `FR-03` | Happy Path | Offloaded text logs and Preview Cards redact secrets and report the redaction count | `Passing` |
| `AC-16` | `FR-03` | Happy Path | Small pass-through text output redacts secrets in memory with zero disk writes | `Passing` |
| `AC-17` | `FR-03` | Edge Case | Forced mid-stream kill (`SIGKILL`) leaves zero unredacted secrets on disk | `Passing` |
| `AC-18` | `FR-03` | Edge Case | Anchored secret rules preserve ordinary identifiers such as `cache_key=abc123` | `Passing` |
| `AC-19` | `FR-03` | Edge Case | Redaction can be disabled explicitly via `--no-redact` | `Passing` |
| `AC-20` | `FR-04` | Happy Path | Token-based `check_commands` matches custom executable and runner-prefixed checks (`./scripts/my-verify`, `npx vitest`) | `Passing` |
| `AC-21` | `FR-04` | Edge Case | Token-based `check_commands` never matches later arguments (`git log --grep=test` stays `general`) | `Passing` |
| `AC-22` | `FR-04` | Happy Path | Log retention prunes oldest finished logs when exceeding `max_logs` or `max_total_mb` | `Passing` |
| `AC-23` | `FR-04` | Edge Case | Config precedence follows CLI > `.faber-atlas.json` > global config (`FABER_USER_HOME`) > built-in defaults | `Passing` |
| `AC-24` | `FR-04` | Edge Case | Lowering only `max_total_mb` (e.g. `5` MB) auto-adjusts default `max_capture_mb` to `5` MB without error | `Passing` |
| `AC-25` | `FR-04` | Edge Case | Output exceeding `max_capture_mb` drains child pipe, preserves real exit code and tail, and emits `TRUNCATED_AT_CAPTURE_CAP` | `Passing` |
| `AC-26` | `FR-04` | Edge Case | Huge 20 MB single-line JSON keeps peak resident memory under `64 MB`, caps log, and falls back to plain-text Preview Card | `Passing (bounded growth; the absolute 64 MB depends on the Node build)` |
| `AC-27` | `FR-04` | Edge Case | Parallel runs never delete another active run's in-progress log during retention pruning | `Passing` |
| `AC-28` | `FR-04` | Edge Case | Leftover partial log from a dead process is cleaned up on subsequent pruning | `Passing` |
| `AC-29` | `FR-05` | Happy Path | Log Scout subagent groups cascading failures from an offloaded log into root causes | `Passing (definition only; live agent run is manual)` |
| `AC-30` | `FR-06` | Happy Path | Quiet Tests skill detects runner and proposes minimal flags without silent edits | `Passing (definition only; live agent run is manual)` |
| `AC-31` | `FR-07` | Happy Path | `faber-atlas init --preview --details` lists planned Output Hygiene changes without modifying files | `Passing` |
| `AC-32` | `FR-07` | Happy Path | `faber-atlas init` wires Output Hygiene per engine without enabling the opt-in hook by default | `Passing` |
| `AC-33` | `FR-07` | Happy Path | `faber-atlas init --undo` removes all Output Hygiene entries and restores backups cleanly | `Passing` |
| `AC-34` | `FR-07` | Edge Case | Opt-in Claude Code hook wraps eligible commands and skips `FOO=1 cmd`, `cd x && cmd`, pipes, redirects, and already-wrapped commands | `Passing` |
| `AC-35` | `FR-07` | Happy Path | Offloaded runs append closed-enum `hygiene` metrics (zero commands/paths) and display cumulative savings in `faber-atlas stats` | `Passing` |
| `AC-36` | `FR-07` | Happy Path | `faber-atlas doctor` validates Output Hygiene config, `.faber-atlas/.gitignore`, retention/stale partial logs, and hook state | `Passing` |
| `AC-37` | `FR-01` | Error Handling | Missing command after `faber-atlas hygiene run` prints usage help to stderr and exits `2` with no log file | `Passing` |
| `AC-38` | `FR-01` | Error Handling | Non-existent binary exits `127` with a single-line error to stderr and writes no log file | `Passing` |
| `AC-39` | `FR-01` | Error Handling | Unwritable `.faber-atlas/logs/` directory prints the in-memory Preview Card plus a warning and preserves child exit code | `Passing` |
| `AC-40` | `FR-04` | Error Handling | Negative config threshold (e.g. `max_lines: -10`) fails fast naming the key without running the command | `Passing` |
| `AC-41` | `FR-04` | Error Handling | Explicit `max_capture_mb > max_total_mb` fails fast naming both keys without running the command | `Passing` |
| `AC-42` | `FR-04` | Happy Path | Built-in multi-token `check_commands` defaults match `cargo test` and colon-suffixed `npm run test:unit` | `Passing` |
| `AC-43` | `FR-01` | Edge Case | Running in the home directory with no Git repo prints in-memory Preview Card + warning and creates no `~/.faber-atlas/` | `Passing` |
| `AC-46` | `FR-07` | Edge Case | The opt-in hook and the Codex/Cursor rules text start Atlas through the global command only; an installed hook with the `npx` form is upgraded, and undo removes both forms | `Passing` |
| `AC-47` | `FR-02` | Edge Case | A large failing test run with `#` lines (TAP) shows its failed tests instead of a Markdown outline | `Passing` |
| `AC-48` | `FR-07` | Edge Case | Setup removes the command hook an older Atlas installed in Antigravity and keeps the user's own hooks; doctor warns until then | `Passing` |
| `AC-49` | `FR-01` | Happy Path | A file read is printed unchanged and not saved, whatever its number of lines | `Passing` |
| `AC-50` | `FR-01` | Edge Case | A file read above the limit, or of a binary file, gets a Preview Card | `Passing` |
| `AC-51` | `FR-04` | Edge Case | `max_read_bytes` moves the limit for file reads, and a larger `max_bytes` wins | `Passing` |
| `AC-52` | `FR-01` | Edge Case | An explicit mode turns the rule for file reads off | `Passing` |
| `AC-53` | `FR-02` | Happy Path | Lines that state an error are shown before lines that only mention a failure | `Passing` |
| `AC-54` | `FR-02` | Edge Case | A repeated error is shown once with its count, before rarer ones | `Passing` |
| `AC-55` | `FR-02` | Happy Path | An indented error is shown below its heading, such as a file name | `Passing` |
| `AC-56` | `FR-02` | Edge Case | The last matching line, often the summary, is kept | `Passing` |
| `AC-57` | `FR-02` | Happy Path | An error is shown below the failed test named right above it | `Passing` |

---

## 2. BDD Authoring Rules

1. **Behavior Over Implementation:** Describe observable user, CLI, or agent outcomes — never internal variable names, private functions, or class internals.
2. **Atomic Scenarios:** Each scenario verifies **one** concrete outcome. Split multi-step workflows into separate scenarios.
3. **Observable Assertions:** Replace vague assertions (*"works properly"*) with concrete results (*"exits with status 0 and prints a single summary line containing..."*).

---

## 3. Detailed BDD Scenarios

### Group A: Core Behavior (Happy Path)

#### Scenario AC-01: Small text output passes through directly with zero disk writes
- **GIVEN:** A project with default Output Hygiene thresholds (`40` lines and `4096` bytes)
- **WHEN:** `faber-atlas hygiene run -- git status -sb` executes and emits `3` lines (`120` bytes) across stdout and stderr with exit code `0`
- **THEN:** Standard output contains the exact `3` cleaned lines interleaved without wrapper headers, no file is created in `.faber-atlas/logs/`, and the process exits with status `0`

#### Scenario AC-02: ANSI escape sequences stripped and exit code preserved
- **GIVEN:** A fixture script that prints `5` lines wrapped in ANSI color escape codes and exits with status `2`
- **WHEN:** `faber-atlas hygiene run` runs that fixture script
- **THEN:** All ANSI escape sequences are stripped from stdout and the wrapper exits with status `2`

#### Scenario AC-05: Large passing verification command returns a single summary line
- **GIVEN:** A fixture test command (`npm test`) that emits `500` lines (`30 KB`) and exits with status `0`
- **WHEN:** `faber-atlas hygiene run -- npm test` executes in default `auto` mode
- **THEN:** The full cleaned output is saved to `.faber-atlas/logs/`, stdout prints exactly one summary line showing `PASS`, `exit=0`, line count, byte size, duration, and log file path, and the process exits with status `0`

#### Scenario AC-06: Large plain-text query command with exit 0 returns head/tail Preview Card
- **GIVEN:** A non-verification fixture script emitting `300` plain-text lines (`50 KB`) with exit code `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script in default `auto` mode
- **THEN:** The full cleaned output is saved to `.faber-atlas/logs/`, stdout prints an `OUTPUT OFFLOADED` Preview Card with content kind `text`, `exit=0`, total lines and bytes, first `5` lines, omitted count, last `5` lines, log file path, and next-step hint, exiting with status `0`

#### Scenario AC-49: A file read is printed unchanged and not saved
- **GIVEN:** A Markdown file of `300` lines and `20 KB` with one secret assignment on line `120` and one colored line
- **WHEN:** `faber-atlas hygiene run` runs `sed -n 100,250p`, `cat`, `head -n 200`, `tail -n 200`, `nl` and `/bin/cat` on it
- **THEN:** Each run prints what the command prints, with the secret replaced by `[REDACTED]` and without color codes, shows no Preview Card, exits with status `0` and writes no log file

#### Scenario AC-50: A file read above the limit, or of a binary file, gets a Preview Card
- **GIVEN:** Text files of `30,000` and `30,001` bytes and a PNG file of `10 KB`
- **WHEN:** `faber-atlas hygiene run` runs `cat` on each
- **THEN:** The first is printed unchanged and not saved; the other two give an `OUTPUT OFFLOADED` Preview Card and are saved in full

#### Scenario AC-51: The limit for file reads is a setting
- **GIVEN:** Text files of `300` lines with `20 KB` and `50 KB`
- **WHEN:** `cat` runs through `faber-atlas hygiene run` on the first with `max_read_bytes` set to `5000` in the project config, and on the second with `--max-bytes 60000`
- **THEN:** The first gives a Preview Card; the second is printed unchanged

#### Scenario AC-52: An explicit mode turns the rule for file reads off
- **GIVEN:** A text file of `300` lines and `20 KB`
- **WHEN:** `faber-atlas hygiene run` runs `cat` on it with `--mode general`, and with `--mode check`
- **THEN:** The first gives a Preview Card and the second a `PASS` line, and both save the full output

#### Scenario AC-07: Large failing command returns FAIL Preview Card with matching error lines and expanded tail
- **GIVEN:** Default `preview_tail` of `5` and a fixture test script emitting `400` lines where lines `210` and `215` contain failure assertions and exiting with status `1`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** The full output is saved to `.faber-atlas/logs/`, stdout prints a `FAIL (OFFLOADED)` Preview Card showing the first `5` lines, a Matching Error Lines section citing `L210` and `L215`, the last `10` lines (`max(10, preview_tail)`), and the log path, exiting with status `1`

#### Scenario AC-47: A failing test run with `#` lines shows its failed tests
- **GIVEN:** A fixture script emitting `300` TAP results, each after a `# Subtest:` line and each with `error` in its name, where only test `210` is `not ok`, plus passed `✔` lines with `failed` in their names, and exiting with status `1`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Stdout prints a `FAIL (OFFLOADED)` Preview Card with content kind `text` whose Matching Error Lines section cites only the `not ok 210` line, with no Markdown outline

#### Scenario AC-53: Real errors come before lines that only mention a failure
- **GIVEN:** A failing command whose first `30` lines read `suite N (7 tests | 7 failed)` and whose lines `131` and `132` are a `TypeError:` and a compiler's `error TS2322:`
- **WHEN:** `faber-atlas hygiene run` executes it
- **THEN:** The Matching Error Lines section shows `L131` and `L132`

#### Scenario AC-54: A repeated error is shown once with its count
- **GIVEN:** A failing command that prints `15` different assertion errors and then the same error `104` times
- **WHEN:** `faber-atlas hygiene run` executes it
- **THEN:** The Matching Error Lines section has `10` lines, and the repeated error is one of them, once, marked `(104x)`

#### Scenario AC-55: An indented error is shown below its heading
- **GIVEN:** A failing linter that prints each file name on its own line with indented findings below, and the same error text in two files
- **WHEN:** `faber-atlas hygiene run` executes it
- **THEN:** The Matching Error Lines section shows both errors, each below its own file name

#### Scenario AC-56: The last matching line is kept
- **GIVEN:** A failing command with `50` different errors, then a summary line `Tests  50 failed | 377 passed`, then `20` other lines
- **WHEN:** `faber-atlas hygiene run` executes it
- **THEN:** The last line of the Matching Error Lines section is the summary line

#### Scenario AC-57: An error is shown below the failed test named right above it
- **GIVEN:** A failing test run that prints `FAIL <file> > <test>` for each of `7` tests, each with its assertion error on the next line and `20` other lines after it
- **WHEN:** `faber-atlas hygiene run` executes it
- **THEN:** The Matching Error Lines section shows each different error right below the name of its test

#### Scenario AC-08: Large JSON output renders shape + sample Preview Card even with stderr warnings
- **GIVEN:** A fixture script writing a `25 KB` JSON array to stdout and a `2`-line deprecation warning to stderr with exit code `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Content kind is detected as `json` from stdout alone, the saved log contains both streams, and stdout prints a Preview Card with a JSON shape summary (at most `30` lines), a bounded first-item sample, and the saved file path

#### Scenario AC-09: Large NDJSON output renders first-line shape/sample and record count
- **GIVEN:** A fixture script emitting `500` newline-delimited JSON objects (`35 KB`) to stdout with exit code `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** The full output is saved to `.faber-atlas/logs/` and stdout prints an `OUTPUT OFFLOADED` Preview Card with content kind `ndjson`, the parsed shape and sample of the first record, total record count (`500`), and saved file path

#### Scenario AC-10: Large Markdown output renders heading outline and opening snippet
- **GIVEN:** A fixture script emitting a `15 KB` Markdown document containing at least `2` ATX `#` headings outside fenced code blocks with exit code `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** The full document is saved to `.faber-atlas/logs/` and stdout prints an `OUTPUT OFFLOADED` Preview Card with content kind `markdown`, the heading outline, a bounded opening snippet, and the saved file path

#### Scenario AC-15: Offloaded text logs and Preview Cards redact secrets and show redaction count
- **GIVEN:** Default redaction enabled (`redact_secrets: true`) and a fixture script emitting `100` lines including a bearer token and an `API_KEY` assignment with the value `secret123`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Both the saved file in `.faber-atlas/logs/` and the Preview Card replace sensitive values with `[REDACTED]`, and the Preview Card displays the non-zero redaction count

#### Scenario AC-16: Small pass-through text output redacts secrets in memory with zero disk writes
- **GIVEN:** Default redaction enabled (`redact_secrets: true`) and a fixture script emitting `3` lines including an `API_KEY` assignment with the value `secret123`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Standard output prints `API_KEY=[REDACTED]` directly and zero files are created in `.faber-atlas/logs/`

#### Scenario AC-20: Token-based check-command matching classifies custom and runner-prefixed checks
- **GIVEN:** Repo-root `.faber-atlas.json` adds `"my-verify"` to `check_commands`, and both `./scripts/my-verify` and `npx vitest` emit `200` lines with exit `0`
- **WHEN:** `faber-atlas hygiene run` executes `./scripts/my-verify` and `npx vitest` in default `auto` mode
- **THEN:** Both runs are classified as `check` and emit the single-line `PASS` summary

#### Scenario AC-42: Built-in multi-token `check_commands` match `cargo test` and colon-suffixed scripts
- **GIVEN:** Default built-in `check_commands` (no custom config) and fixture commands `cargo test` and `npm run test:unit`, each emitting `200` lines with exit `0`
- **WHEN:** `faber-atlas hygiene run` executes `cargo test` and `npm run test:unit` in default `auto` mode
- **THEN:** Both runs are classified as `check` and emit the single-line `PASS` summary

#### Scenario AC-22: Log retention prunes oldest finished logs beyond count and MB limits
- **GIVEN:** `.faber-atlas/logs/` contains `20` finished logs totaling `1.8 MB` with `max_logs: 20` and `max_total_mb: 2`
- **WHEN:** A new run writes a `0.5 MB` finished log
- **THEN:** Oldest finished logs are deleted until both total count is at most `20` and total directory size is at most `2 MB`, while the newest log is preserved

#### Scenario AC-29: Log Scout subagent groups cascading failures by root cause
- **GIVEN:** An offloaded log file on disk containing `380` passing lines and `15` failing tests caused by `2` distinct underlying errors
- **WHEN:** The main agent delegates analysis of that log file path to the read-only `log-scout` subagent
- **THEN:** The subagent reads the log on disk and returns a concise report (at most `200` words) listing total pass/fail counts, the `2` grouped root causes with source `file:line` pointers, and the corresponding log line ranges

#### Scenario AC-30: Quiet Tests skill detects runner and proposes changes before editing
- **GIVEN:** A repository configured with a supported test runner using default verbose output
- **WHEN:** The `atlas-quiet-tests` skill is invoked
- **THEN:** The skill reports the detected runner, proposes minimal-output flags that preserve normal human output, and waits for user confirmation before modifying any project file

#### Scenario AC-31: Init preview lists planned Output Hygiene changes without writing
- **GIVEN:** A developer machine with supported AI coding tools configured
- **WHEN:** `faber-atlas init --preview --details` executes
- **THEN:** The preview output lists all planned Output Hygiene rules, `~/.claude/agents/atlas-log-scout.md`, and any opt-in hook entries without creating or modifying any files on disk

#### Scenario AC-32: Init wires Output Hygiene per engine without enabling the hook by default
- **GIVEN:** A developer machine with supported AI coding tools configured
- **WHEN:** `faber-atlas init` executes without `--output-hook`
- **THEN:** Output Hygiene routing rules and `~/.claude/agents/atlas-log-scout.md` (for Claude Code) are installed according to the FR-07 engine matrix, and no `PreToolUse` auto-rewrite hook is registered

#### Scenario AC-33: Init undo removes all Output Hygiene entries and restores backups
- **GIVEN:** A machine previously initialized with `faber-atlas init --output-hook`
- **WHEN:** `faber-atlas init --undo` executes
- **THEN:** All Output Hygiene rules, `~/.claude/agents/atlas-log-scout.md`, and the opt-in `PreToolUse` hook are removed and `.faber-atlas.bak` backups are restored without altering unrelated user settings

#### Scenario AC-35: Offloaded runs record privacy-first stats without leaking commands or paths
- **GIVEN:** A project with `.faber-atlas/metrics.jsonl`
- **WHEN:** `faber-atlas hygiene run -- npm test` offloads `500` lines (`30 KB`) and `faber-atlas stats` executes
- **THEN:** `.faber-atlas/metrics.jsonl` appends a closed-enum `hygiene` metric event containing zero command strings, file paths, or output text, and `faber-atlas stats` displays cumulative Output Hygiene savings

#### Scenario AC-36: Doctor verifies Output Hygiene readiness
- **GIVEN:** A project initialized with Atlas Output Hygiene
- **WHEN:** `faber-atlas doctor` executes
- **THEN:** The diagnostic report includes explicit `PASS`, `WARN`, or `FAIL` checks covering config validity, `.faber-atlas/.gitignore` protection, log retention/stale partial-log state, and opt-in hook status

---

### Group B: Boundary & Edge Cases

#### Scenario AC-03: First run in a fresh unscanned repo resolves Git root and creates `.gitignore`
- **GIVEN:** A Git repository where `faber-atlas scan` has never been run and `.faber-atlas/` does not exist, with cwd inside a nested subfolder `packages/app`
- **WHEN:** `faber-atlas hygiene run` executes a fixture script emitting `100` lines
- **THEN:** The project root resolves to the Git repository root, `.faber-atlas/.gitignore` is created before the log file is written, and `git status` reports zero untracked files in `.faber-atlas/`

#### Scenario AC-43: Running in the home directory with no Git repo never creates `~/.faber-atlas/`
- **GIVEN:** The current working directory is the user's home directory (`$FABER_USER_HOME`) with no Git repository and a fixture script emitting `100` lines with exit `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Stdout prints the in-memory Preview Card together with a no-project-root warning, no `~/.faber-atlas/` folder is created, and the wrapper exits with status `0`

#### Scenario AC-04: Signal interruption finalizes partial log and exits `143`
- **GIVEN:** A long-running fixture script emitting continuous output under `faber-atlas hygiene run`
- **WHEN:** `SIGTERM` is sent to the wrapper mid-execution
- **THEN:** The wrapper forwards `SIGTERM` to the child, finalizes the redacted partial log on disk, prints an `INTERRUPTED` Preview Card with the log path, and exits with status `143` (`128 + 15`)

#### Scenario AC-11: Binary output is saved verbatim and renders a Binary Preview Card
- **GIVEN:** A fixture script emitting a `12 KB` PNG image (with PNG magic bytes) to stdout with exit code `0`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Raw binary bytes are saved verbatim to `.faber-atlas/logs/` without UTF-8 corruption or text redaction, stdout prints no raw binary data, and a Binary Preview Card reports `image/png`, byte size, and saved file path

#### Scenario AC-12: Invalid UTF-8 bytes without magic or NUL remain text
- **GIVEN:** A `100`-line fixture log containing a stray Latin-1 byte (`0xE9`) with no NUL bytes and no binary magic header
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Output is classified as `text` (not binary), the Preview Card renders safely with UTF-8 replacement characters, and the saved file preserves the raw bytes

#### Scenario AC-13: Explicit `--mode check` overrides automatic detection
- **GIVEN:** A custom script `./scripts/verify.sh` not listed in `check_commands` emitting `200` lines with exit code `0`
- **WHEN:** `faber-atlas hygiene run --mode check -- ./scripts/verify.sh` executes
- **THEN:** The wrapper treats the command as a check command and prints the single-line `PASS` summary instead of a Preview Card

#### Scenario AC-14: Long lines in Preview Card are clamped while full lines stay on disk
- **GIVEN:** Default `preview_line_chars` of `200` and a fixture script outputting `60` plain-text lines of `500` characters each
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Every displayed line in the Preview Card is truncated to at most `200` characters with a truncation marker, while the saved log file retains full `500`-character lines

#### Scenario AC-17: Forced mid-stream kill leaves zero unredacted secrets on disk
- **GIVEN:** Default redaction enabled and a streaming fixture script emitting an `API_KEY` assignment with the value `topsecret999` across multiple flushed chunks
- **WHEN:** The wrapper process is forcibly terminated with `SIGKILL` mid-stream
- **THEN:** Zero occurrences of `topsecret999` exist in any file inside `.faber-atlas/logs/`

#### Scenario AC-18: Anchored secret rules preserve ordinary identifiers
- **GIVEN:** Default redaction enabled and a fixture script emitting `100` lines containing `cache_key=abc123` and `PRIMARY_KEY=id`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Both `cache_key=abc123` and `PRIMARY_KEY=id` are preserved unmodified in the saved log and Preview Card

#### Scenario AC-19: Redaction can be disabled explicitly via `--no-redact`
- **GIVEN:** A fixture script emitting `100` lines containing an `API_KEY` assignment with the value `literal123`
- **WHEN:** `faber-atlas hygiene run --no-redact` executes that fixture script
- **THEN:** The saved log file preserves an `API_KEY` assignment with the value `literal123` verbatim

#### Scenario AC-21: Token-based `check_commands` never matches later arguments
- **GIVEN:** Default `check_commands` containing `"test"` and a fixture command `git log --grep=test` emitting `200` lines with exit `0`
- **WHEN:** `faber-atlas hygiene run -- git log --grep=test` executes in default `auto` mode
- **THEN:** The command is classified as `general` and prints an `OUTPUT OFFLOADED` Preview Card rather than collapsing to `PASS`

#### Scenario AC-23: Configuration precedence follows CLI > project > global > defaults
- **GIVEN:** Global config (`$FABER_USER_HOME/.faber/atlas/config.json`) sets `max_lines: 15`, no project config exists initially, then repo-root `.faber-atlas.json` sets `max_lines: 25`, and a fixture script emits `20` lines
- **WHEN:** `faber-atlas hygiene run` runs with global config only, then with `.faber-atlas.json` added, then with `--max-lines 10`
- **THEN:** The first run offloads (global `15` beats default `40`), the second passes through (project `25` beats global `15`), and the third offloads (CLI `10` beats project `25`)

#### Scenario AC-24: Lowering only `max_total_mb` auto-adjusts default `max_capture_mb`
- **GIVEN:** Repo-root `.faber-atlas.json` sets `max_total_mb: 5` without setting `max_capture_mb`
- **WHEN:** `faber-atlas hygiene run -- echo hello` executes
- **THEN:** Config validation succeeds using an effective `max_capture_mb` of `5` MB (`min(10, 5)`) and the command completes normally

#### Scenario AC-25: Output exceeding capture cap drains pipe and preserves real exit code and tail
- **GIVEN:** `max_capture_mb` is set to `1` MB and a fixture script emits `3` MB of text ending with `FINAL_ERROR_LINE` and exits with status `1`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** The child runs to completion without hanging, the saved log is capped at `1` MB, the Preview Card includes `TRUNCATED_AT_CAPTURE_CAP` and `FINAL_ERROR_LINE` in its tail, and the wrapper exits with status `1`

#### Scenario AC-26: Huge single-line JSON stays under 64 MB memory and falls back cleanly
- **GIVEN:** `max_capture_mb` is set to `1` MB and a fixture script emits a single `20` MB minified JSON line with no newlines
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Peak resident memory of the wrapper stays under `64 MB`, the saved file is capped at `1` MB, and because the truncated JSON cannot be parsed, stdout prints a clamped plain-text Preview Card with `TRUNCATED_AT_CAPTURE_CAP`

#### Scenario AC-27: Parallel runs never delete another active run's live log
- **GIVEN:** `max_logs: 2` and Run A is actively streaming output to an in-progress file in `.faber-atlas/logs/`
- **WHEN:** Run B finishes and triggers retention pruning while Run A is still running
- **THEN:** Run B's pruning leaves Run A's in-progress file intact, and when Run A finishes, its final log file exists on disk at the path shown in Run A's Preview Card

#### Scenario AC-28: Leftover partial log from a dead process is cleaned up on pruning
- **GIVEN:** `.faber-atlas/logs/` contains a leftover partial log whose owning process ID is no longer alive
- **WHEN:** A subsequent `faber-atlas hygiene run` finishes and runs retention pruning
- **THEN:** The stale partial log from the dead process is removed from `.faber-atlas/logs/`

#### Scenario AC-34: Opt-in hook wraps eligible commands and skips unsafe shell syntax (Claude Code)
- **GIVEN:** Claude Code initialized with `faber-atlas init --output-hook`
- **WHEN:** The hook inspects `npm test`, `faber-atlas hygiene run -- npm test`, `FOO=1 npm test`, `cd apps/web && npm test`, and `cat a.txt | grep foo > out.txt`
- **THEN:** Only `npm test` is wrapped as `faber-atlas hygiene run -- npm test` (`updatedInput.command`); all other commands pass through untouched
- **AND:** The hook output never contains a `permissionDecision` (see `AC-45`)

#### Scenario AC-45: The opt-in hook never approves a command, and no Antigravity command is rewritten
- **GIVEN:** The opt-in hook is installed for Claude Code, and an entry of an older setup is still in Antigravity's hooks file
- **WHEN:** The hook inspects `npm test` as a Claude Code `Bash` call, and `npm test` and `rm -rf build` as an Antigravity `run_command`
- **THEN:** The Claude Code command is rewritten (`updatedInput.command`) with no `permissionDecision`; both Antigravity commands are answered `{}`, with no `overwrite` and no `decision`

#### Scenario AC-48: Setup removes the Antigravity command hook of an older Atlas
- **GIVEN:** `~/.gemini/config/hooks.json` holds the `faber-atlas-hygiene` hook of an earlier release (global command, absolute paths or `npx` form) next to the user's own hooks
- **WHEN:** The user runs `faber-atlas doctor`, then `faber-atlas init`, with or without `--output-hook`
- **THEN:** Doctor warns and names `faber-atlas init`; init removes only Atlas's command, keeps the `pre-invoke` hook and every user hook, and a second run changes nothing
- **AND:** With `--output-hook`, init says that the option does not apply to Antigravity

#### Scenario AC-44: Turn-start hooks inject a fresh hygiene reminder when hygiene rules are installed
- **GIVEN:** `~/.gemini/GEMINI.md` or `~/.claude/CLAUDE.md` contains the `faber-atlas-hygiene` managed block
- **WHEN:** `faber-atlas pre-invoke` (Antigravity) or `faber-atlas pre-prompt` (Claude Code) runs on a new user turn
- **THEN:** The injected context includes a single-sentence reminder to wrap verbose single commands with `faber-atlas hygiene run -- <cmd>` (staying on one line when Scout routing is active), and omits the reminder when the hygiene block is absent

#### Scenario AC-46: The hook and the rules text use the global command, never `npx`
- **GIVEN:** A Claude Code setup whose opt-in hook runs `npx -y @fabersep/atlas hygiene hook` (0.3.0), and the global `faber-atlas` command on the `PATH`
- **WHEN:** The user runs `faber-atlas init`, then `faber-atlas init --undo`
- **THEN:** The hook becomes `faber-atlas hygiene hook`, also without `--output-hook` (an installed hook is only brought up to date, never added), exactly once; undo removes the hook in either form and keeps the user's own commands
- **AND:** The Output Hygiene rules text printed for Codex and Cursor names only `faber-atlas hygiene run -- <command>`, with no `npx` fallback

---

### Group C: Validation & Error Handling

#### Scenario AC-37: Missing command prints usage help and exits 2
- **GIVEN:** No command is provided after `faber-atlas hygiene run`
- **WHEN:** `faber-atlas hygiene run` executes
- **THEN:** Concise usage help is printed to stderr, no log file is written, and the process exits with status `2`

#### Scenario AC-38: Non-existent binary exits 127 cleanly
- **GIVEN:** A binary name `nonexistent_binary_xyz` not present on `PATH`
- **WHEN:** `faber-atlas hygiene run -- nonexistent_binary_xyz` executes
- **THEN:** A single-line spawn error naming `nonexistent_binary_xyz` is printed to stderr, no log file is written, and the process exits with status `127`

#### Scenario AC-39: Unwritable logs directory falls back to in-memory Preview Card
- **GIVEN:** `.faber-atlas/logs/` is read-only/unwritable and a fixture script emits `100` lines and exits with status `1`
- **WHEN:** `faber-atlas hygiene run` executes that fixture script
- **THEN:** Stdout prints the in-memory Preview Card together with a clear warning that the log could not be saved to disk, and the wrapper exits with status `1`

#### Scenario AC-40: Negative config threshold fails fast naming the invalid key
- **GIVEN:** Repo-root `.faber-atlas.json` contains `max_lines: -10`
- **WHEN:** `faber-atlas hygiene run -- echo hello` executes
- **THEN:** The command exits with a non-zero validation error naming `max_lines` and its expected positive constraint, without running `echo` or modifying disk

#### Scenario AC-41: Explicit `max_capture_mb > max_total_mb` fails fast
- **GIVEN:** Repo-root `.faber-atlas.json` explicitly sets `max_capture_mb: 30` and `max_total_mb: 20`
- **WHEN:** `faber-atlas hygiene run -- echo hello` executes
- **THEN:** The command exits with a non-zero validation error naming `max_capture_mb` and `max_total_mb`, without running `echo` or modifying disk
