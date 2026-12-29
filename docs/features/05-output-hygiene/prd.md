---
id: feature.output_hygiene.prd
type: prd
feature: output_hygiene
status: in_review
last_updated: 2026-12-29
---

# Output Hygiene (Quiet Tests, Lossless Log Wrapper & Log Scout) — Product Requirements Document (PRD)

> **Purpose:** Defines the intended behavior, user goals, functional requirements (`FR-XX`), boundaries, and edge cases for **Output Hygiene** in FaberSEP Atlas (**WHAT** and **WHY**). Verification scenarios live in [acceptance_criteria.md](acceptance_criteria.md).

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Universal Streaming Command Wrapper (`faber-atlas hygiene run`) & Content-Aware Preview Card** | `v0.5` | `P0 (Must Have)` | AI Coding Agent / Developer | `Implemented` |
| **Streaming Secret Redaction, Configurable Check Commands & Parallel-Safe Log Retention** | `v0.5` | `P0 (Must Have)` | AI Coding Agent / Developer | `Implemented` |
| **Cheap Read-Only Log Scout Subagent (`log-scout`)** | `v0.5` | `P0 (Must Have)` | Main AI Coding Agent | `Implemented` |
| **Source-Level Quiet Tests Skill (`atlas-quiet-tests`)** | `v0.5` | `P0 (Must Have)` | Developer / AI Coding Agent | `Implemented` |
| **Multi-Agent Init Wiring, Opt-In Claude Code Hook, Privacy-First Stats & Doctor Checks** | `v0.5` | `P0 (Must Have)` | Developer | `Implemented` |

---

## 2. Problem Statement & Value

### 2.1 Problem
Even when code discovery is optimized by Atlas, primary AI models still suffer severe context bloat when running shell commands: test suites printing 300–1,500 passing lines, verbose build logs, CI pipeline logs, or large query outputs (such as 50 KB+ CLI lists, JSON payloads, Markdown documents, or accidental binary streams). Once raw output enters the main conversation history, it incurs a repeated re-read tax on every subsequent turn, degrades reasoning quality, and triggers premature context compaction. Existing external workarounds either rely on lossy command-specific regex filters (which can hide critical error lines and cause multi-turn retry loops) or heavy external database wrappers that overlap with Atlas's discovery workflow.

### 2.2 Expected Outcome
- Passing verification commands (`test`, `lint`, `build`, `typecheck`, or user-configured check commands) compress from hundreds or thousands of lines down to a **single line** (`PASS` + exit code + log path) with zero LLM calls and near-zero latency.
- Large unknown, query, or structured command outputs never flood the main context; instead, the full output (lossless except redactions and optional runaway capture cap) is saved on disk and the main agent receives a deterministic, content-aware **Preview Card** (plain-text head/tail + failure error highlights, JSON/NDJSON shape + sample, Markdown outline + opening snippet, or binary file-type metadata).
- Large failure logs and multi-job CI logs are diagnosed by a cheap, read-only **Log Scout** subagent that reads the full log on disk, groups cascading failures by root cause, and returns a concise report with exact source and log line pointers.
- A one-time **Quiet Tests** skill reduces noise at the source without breaking normal human terminal workflows.
- Privacy-first local stats (`faber-atlas stats`) report cumulative lines and bytes kept out of the main context.

---

## 3. Explicit Non-Goals

- **NG-01 (No Command-Specific Lossy Parsers):** Atlas does not maintain per-tool regex output compressors (such as custom parsers for `git`, `cargo`, `npm`, or `docker`). Full text output is preserved on disk (except configured secret redactions and runaway capture-cap truncation).
- **NG-02 (No Embedded Search Database or Vector Index for Logs):** Offloaded logs are plain files on disk, inspected via standard targeted reads, grep, or the cheap read-only `log-scout` subagent.
- **NG-03 (No Direct LLM Calls Inside the CLI):** Consistent with Atlas Master PRD `NG-02`, `faber-atlas hygiene run` is 100% deterministic and never invokes an LLM API; subagent delegation is orchestrated by the host AI tool.
- **NG-04 (No Default Auto-Rewrite Hook):** Automatic shell command rewriting via hooks is strictly opt-in so complex shell pipelines and interactive commands are never unexpectedly altered by default.
- **NG-05 (No Interactive TTY Wrapping):** Interactive commands requiring live terminal UI (editors, interactive prompts, watch modes) are out of scope for `faber-atlas hygiene run`; standard input is closed/ignored so commands never hang waiting for input.
- **NG-06 (CLI-Only, Never an MCP Tool):** `faber-atlas hygiene run` executes arbitrary commands and is strictly CLI-only. It must never be exposed through `faber-atlas mcp`, preserving the MCP server's strictly read-only security boundary.

---

## 4. Functional Requirements

### FR-01: Universal Streaming Command Wrapper & Small-Output Pass-Through (`faber-atlas hygiene run`)
- Invoked under the `hygiene` command namespace (CLI syntax: `faber-atlas hygiene run [options] -- <command> [args...]`).
- Spawns the target command directly without invoking a shell (resolving Windows `.cmd`/`.bat` executables directly), ignores standard input so interactive prompts cannot hang, and captures stdout and stderr in best-effort interleaved order.
- Preserves the child process's exact exit code; if the child is terminated by an OS signal, exits with `128 + signal`.
- On `SIGINT` or `SIGTERM` sent to the wrapper: forwards the signal to the child, finalizes any partial log cleanly, emits an `INTERRUPTED` Preview Card with the log path, and exits with `128 + signal`.
- Observable streaming and storage guarantees (internal buffering and atomic-rename mechanics are documented in `docs/architecture.md`):
  - **Small text pass-through:** When stdout is not binary and combined output finishes at or below **both** `max_lines` (default `40`) and `max_bytes` (default `4096`), strips ANSI escape sequences, applies secret redaction in memory (when enabled), prints stdout and stderr best-effort interleaved directly to stdout with no wrapper framing, and performs **zero disk writes**.
  - **File reads:** in `auto` mode, output of a command whose executable is `cat`, `head`, `tail`, `nl` or `sed` is what the agent asked to read. It passes through as above up to `max_read_bytes` (default `30000`), or up to `max_bytes` when that is larger, whatever its number of lines. The executable is matched like a `check_commands` entry (file name, without `.exe`, `.cmd` or `.bat`), and the size is counted like for `max_bytes`: stdout and stderr together, after cleaning and redaction. A larger or binary file read, and any run with `--mode general` or `--mode check`, follows the usual rules.
  - **Bounded memory:** Large or single-line outputs never grow memory unboundedly during capture (peak resident memory stays under `64 MB` even for multi-megabyte single-line outputs).
  - **Git-safe project root:** Resolves the project root using Atlas's Git-root detection (never the user's home directory; falls back to the current working directory only when it is not the home directory) and ensures a self-ignoring `.faber-atlas/.gitignore` exists before writing any log file so logs are never tracked by Git. When there is no Git repository and the current working directory is the user's home directory, small output still passes through normally while large output uses the in-memory Preview Card fallback with a warning that no project root was found, writing nothing to `~/.faber-atlas/` and preserving the child's exit code.
  - **Collision-free deterministic naming:** Offloaded logs live in `.faber-atlas/logs/` under the project root with unique filenames combining a UTC timestamp, process ID, sequence counter, sanitized command slug, and content extension (`.log`, `.json`, `.md`, detected binary extension, or `.bin`), with deterministic timestamps supported for automated tests.
- Rejects missing commands with usage help to stderr and exit status `2`; reports spawn failures (such as command not found) cleanly to stderr with exit status `127` and writes no log file.

### FR-02: Lossless Disk Offloading & Content-Aware Preview Card
- Content kind (JSON, NDJSON, Markdown, binary, or plain text) is detected from **stdout alone**, while the saved log file preserves both stdout and stderr.
- Binary classification triggers **only** on recognizable magic bytes or NUL bytes in stdout's first `8 KB`; invalid UTF-8 sequences without magic or NUL bytes remain text (previewed with replacement characters and saved as raw bytes).
- Supports `--mode auto|check|general` (default `auto`):
  - `check` mode (or `auto` when the command matches a configured `check_commands` rule) with exit code `0` and text output: prints a single summary line containing status (`PASS`), exit code, line count, byte size, elapsed duration, redaction count (when greater than `0`), command label, and log file path.
  - All other offloaded cases — any `general`/unknown command with exit code `0`, any binary output, any non-zero exit, or interrupted runs — print a deterministic **Preview Card** containing:
    - Header line: status (`OUTPUT OFFLOADED`, `FAIL (OFFLOADED)`, or `INTERRUPTED`), exit code, detected content kind, line count (for text), byte size, elapsed duration, redaction count (when greater than `0`), capture-cap warning (when triggered), and saved file path.
    - Content-aware body:
      - **JSON:** Compact schema/shape summary capped at `30` lines plus a bounded sample (first array item or compact top-level snippet, clamped). Falls back to plain text if truncated at the capture cap or malformed.
      - **NDJSON:** First-line parsed shape/sample plus total record count.
      - **Markdown** (detected when the run exited `0` and stdout has at least `2` ATX `#` headings outside fenced code blocks; a failed or interrupted run gets the plain-text body, because `#` lines in a test log look like headings and an outline would hide the errors): Heading outline plus a bounded snippet of the opening section.
      - **Binary:** Never prints raw bytes; reports detected media/file type (or `binary`), byte size, and saved file path; saved verbatim without UTF-8 replacement or text redaction.
      - **Plain text / logs (exit `0`):** First `preview_head` lines (default `5`), omitted line count, and last `preview_tail` lines (default `5`).
      - **Plain text / logs (non-zero exit):** First `preview_head` lines (default `5`), a bounded generic **Matching Error Lines** section (at most `10` lines matching generic `error|fail|panic|exception|assert` indicators or a TAP `not ok`, leaving out lines of passed tests such as `ok 3 - reports an error`, with `L`-prefixed 1-based line numbers, in the order of the output; lines that state an error come before lines that only mention one, an error repeated under the same heading is shown once with its count, such as `L692: (104x)`, and counts first; an indented error is shown below the nearest less indented line above it, such as the file name over a linter's findings; an error without such a line is shown below the matching line right above it, such as the name of the failed test; below an error only its first matching detail is kept; the last matching line, often the summary, is always kept), omitted line count, and a failure tail of `max(10, preview_tail)` lines.
    - Every displayed preview line is clamped to `preview_line_chars` (default `200` characters) with an explicit truncation indicator.
    - A one-line next-step hint that says the saved file is the output of this command and directs the agent to targeted grep/read, instead of running the command again, or to cheap `log-scout` delegation.

### FR-03: Streaming Secret Redaction (Crash-Safe & Anchored)
- When `redact_secrets` is enabled (default `true`), text output is redacted **before** reaching disk (for offloaded logs) and before printing to stdout (for both pass-through output and Preview Cards), so even a forced kill (`SIGKILL`) mid-stream never leaves unredacted secrets on disk.
- Handles secrets split across streaming chunks, long single lines without newlines, and multi-line PEM private-key blocks without unbounded memory growth.
- Redacts bearer/JWT tokens, known cloud/API key prefixes, PEM private-key blocks, credentials in URLs, and strictly anchored sensitive assignments (`SECRET`, `TOKEN`, `PASSWORD`, `API_KEY` variable names at line start, optionally preceded by `export`) with `[REDACTED]`, avoiding false positives on ordinary identifiers such as `cache_key=`.
- Reports the redaction count in the Preview Card or `PASS` line whenever at least one redaction occurred.
- Binary outputs bypass text secret redaction so binary files remain intact on disk.
- Users may disable redaction via configuration or `--no-redact`.

### FR-04: Configurable Thresholds, Check Commands, Capture Cap & Parallel-Safe Retention
- Output hygiene settings resolve in strict precedence order: **CLI flags > project config (repo-root `.faber-atlas.json`, commit-friendly and team-shareable) > global config (`$FABER_USER_HOME/.faber/atlas/config.json`, falling back to `~/.faber/atlas/config.json`) > built-in defaults**:
  - `max_lines` (positive integer, default `40`)
  - `max_bytes` (positive integer, default `4096`)
  - `max_read_bytes` (positive integer, default `30000`): the limit for file reads (`FR-01`); a value up to `max_bytes` turns the longer limit off, and `max_lines` still does not count for file reads
  - `preview_head` / `preview_tail` (non-negative integers, default `5` each)
  - `preview_line_chars` (positive integer, default `200`)
  - `max_logs` (positive integer, default `20` files)
  - `max_total_mb` (positive number, default `20` MB)
  - `max_capture_mb` (positive number, default `min(10, max_total_mb)` MB; explicit values greater than `max_total_mb` are rejected)
  - `redact_secrets` (boolean, default `true`)
  - `check_commands` (list of token-based command rules; users can extend or override in config without waiting for a release). Built-in defaults:
    - Single-token executables: `vitest`, `jest`, `pytest`, `mocha`, `phpunit`, `rspec`, `eslint`, `tsc`
    - Multi-token commands: `npm test`, `npm run test`, `npm run lint`, `npm run build`, `npm run typecheck`, the same five entries for `pnpm` and `yarn`, `cargo test`, `cargo clippy`, `cargo build`, `cargo check`, `go test`, `go vet`, `go build`, `flutter test`, `flutter analyze`, `dart analyze`, `make test`, `make lint`, `make check`
- **Token-based `check_commands` matching:** Matches only against command executable and subcommand tokens — never later arguments:
  - Basename of the executable equals a single-token entry (e.g., `pytest`, `tsc`, `my-verify` matching `./scripts/my-verify`), or
  - A multi-token entry is a prefix of the command arguments (e.g., `npm test`, `npm run lint`, `cargo test`, `flutter analyze`), where the final script token also matches colon-suffixed variants (e.g., `npm run test:unit` matches `npm run test`), or
  - Either of the above after stripping one runner prefix (`npx`, `pnpm exec`, `uv run`, `python -m`).
- **Runaway capture cap (`max_capture_mb`):** Counts bytes as output arrives (not per line). Once `max_capture_mb` is reached, stops writing to the log file, **keeps draining and discarding** the child's pipes so the child never blocks or hangs, continues updating the tail and matching-error-line buffers, never kills the child, preserves its real exit code, and adds a `TRUNCATED_AT_CAPTURE_CAP` warning to the output.
- **Parallel-safe retention:** Count/size pruning (`max_logs`, `max_total_mb`) deletes only oldest **finished** logs and tolerates files already deleted by concurrent runs. In-progress logs are never deleted by count/size pruning; a leftover partial log from a killed run is removed as stale only when its owning process is no longer alive or its modification time is older than `1` hour.
- Invalid configuration values (including negative limits or an explicit `max_capture_mb > max_total_mb`) fail fast with a clear validation error naming the invalid key without executing the target command or modifying files.

### FR-05: Cheap Read-Only Log Scout Subagent (`log-scout`)
- Provides a read-only `log-scout` subagent prompt/definition sharing the existing Atlas Scout model/effort default (overridable via config), installed alongside existing Scout files.
- Invoked by the main agent only when a Preview Card indicates a large failure log or complex unstructured output (e.g., multi-job CI logs) that cannot be resolved with a single targeted grep.
- Reads or searches the full log file on disk, groups cascading failures by distinct root cause, and returns a concise report (target <= `200` words) containing pass/fail counts, distinct root causes with affected counts, source `file:line` pointers, and exact log line ranges for optional deep inspection.

### FR-06: Source-Level Quiet Tests Skill (`atlas-quiet-tests`)
- Provides a one-time skill that inspects a project's test runner configuration and scripts (including Vitest, Jest, pytest, Flutter, Cargo, Go, and CI log commands).
- Proposes minimal-output flags or agent-aware reporter settings (such as minimal failure-only reporters for agent runs and `--log-failed` for CI log inspection) while preserving normal verbose output for human developers.
- Always presents the proposed changes to the user before editing any project configuration or script file; makes no silent edits.

### FR-07: Multi-Agent Init Wiring, Opt-In Hook, Privacy-First Stats & Doctor Verification
- **Per-engine wiring matrix (`faber-atlas init`):**

| Engine | Output Hygiene Rule / Pin | `log-scout` Subagent | `atlas-quiet-tests` Skill | Opt-In `PreToolUse` Hook (`--output-hook`) |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | Global instructions rule | Native agent file (`~/.claude/agents/atlas-log-scout.md`) | `GAP-01`: verify global Claude Code skill path; fallback: rule text | Optional (`--output-hook`, default off) |
| **Antigravity** | Global `~/.gemini/GEMINI.md` routing rule + `pre-invoke` reminder | Subagent definition & prompt in routing rule | `GAP-02`: verify Antigravity skill install path; fallback: rule text | Not installed: a rewritten command could run without asking (`AC-45`) |
| **Cursor** | Rules block (`faber-atlas hygiene run`) | Manual delegation guidance in rules | `GAP-03`: rule text only (Cursor has no verified global skill installer in Atlas `init`) | Not applicable (rule-based) |
| **Codex** | Manual setup instructions printed (`AGENTS.md` / rules block) | Manual delegation guidance in instructions | `GAP-03`: manual instructions only (matching Atlas Master PRD `GAP-02`) | Not applicable (rule-based) |

- **`faber-atlas init --preview`:** Lists all planned Output Hygiene file additions, edits, and opt-in hook changes without writing to disk (matching `AGENTS.md` Rule 4).
- **Opt-in `PreToolUse` hook (`--output-hook`, default off):** Claude Code only (`Bash` in `~/.claude/settings.json`). Wraps eligible single commands with `faber-atlas hygiene run -- ...` and never answers `allow` (it returns only the rewritten command, `AC-45`). It passes through unmodified any already-wrapped command, interactive tool, or command containing env-assignment prefixes (`FOO=1 cmd`), directory-change chains (`cd x && ...`), pipes, redirections, or subshells.
- **No rewrite in Antigravity (`AC-45`, `AC-48`):** Antigravity's hook documentation gives a hook answer without a decision the default `allow`, so a command that Atlas rewrites could run without the question the user expects. Atlas therefore installs no command hook there; the rules block and the turn-start reminder tell the agent to wrap commands itself. Releases up to 0.3.5 installed one with `--output-hook`: `init` removes it, with or without that flag, `doctor` warns until then, and a hook that is still installed rewrites nothing.
- **Turn-start reminder (`pre-invoke` / `pre-prompt`):** When the Output Hygiene rule block is installed in `~/.gemini/GEMINI.md` or `~/.claude/CLAUDE.md`, `pre-invoke` and `pre-prompt` append a one-sentence hygiene reminder to the injected turn context so models see it fresh on every turn without enabling auto-rewrite.
- **Global command (`AC-46`):** The hook and the rules text start Atlas as `faber-atlas ...`, never through `npx`; a Claude Code hook installed in the `npx` form by 0.3.0 is replaced by `init`, also without `--output-hook`, and removed by undo like the new one.
- **`faber-atlas init --undo`:** Cleanly removes all Output Hygiene rules, skills, subagent files, and opt-in hooks added by `init` and restores `.faber-atlas.bak` backups.
- **Privacy-first stats (`faber-atlas stats`):** `faber-atlas hygiene run` appends a closed-enum `hygiene` metric event to `.faber-atlas/metrics.jsonl` containing only anonymized counters (mode, outcome kind, content kind, raw lines/bytes, emitted lines/bytes, redaction count, duration — strictly zero command strings, file paths, or output text). `faber-atlas stats` displays cumulative Output Hygiene savings.
- **`faber-atlas doctor`:** Reports `PASS / WARN / FAIL` checks for Output Hygiene config validity, `.faber-atlas/.gitignore` protection, log directory retention/stale partial-log state, and opt-in hook wiring (`WARN` while Antigravity still has the hook of an older setup).

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    Cmd["Agent runs faber-atlas hygiene run -- command"] --> Valid["Load & validate config (CLI > .faber-atlas.json > global > defaults)"]
    Valid --> Spawn["Spawn without shell, stdin ignored, classify first 8 KB of stdout"]
    Spawn --> Bin{"Binary (magic bytes or NUL)?"}
    Bin -->|Yes| BinStream["Ensure .gitignore, stream raw bytes (cap max_capture_mb), print Binary Preview Card"]
    Bin -->|No| Small{"Finished & lines <= max_lines & bytes <= max_bytes, or a file read <= max_read_bytes?"}
    Small -->|Yes| PassThrough["Strip ANSI, redact in memory, print stdout+stderr interleaved (0 disk writes)"]
    Small -->|No| TextStream["Ensure .gitignore, stream redacted text to log (drain past cap), prune finished logs"]
    TextStream --> CheckPass{"check mode (argv match) AND exit == 0?"}
    CheckPass -->|Yes| OneLine["Print 1-line PASS + log path + redaction count"]
    CheckPass -->|No| Preview["Print Content-Aware Preview Card (JSON/NDJSON, Markdown, or Text + failure error lines, clamped)"]
    Preview --> Decision{"Main agent needs?"}
    Decision -->|Exact line| Grep["Targeted grep / read_file on log"]
    Decision -->|Root-cause diagnosis| Scout["Invoke cheap read-only log-scout subagent"]
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **First run in a fresh repo (never scanned)** | Resolves Git root (never home dir), creates `.faber-atlas/.gitignore` before writing the first log file so logs remain untracked by Git. |
| **Missing command after `--` (or no args)** | Prints concise usage help to stderr and exits with status `2`; writes no log file. |
| **Command not found / spawn failure** | Prints a clear single-line error with command name to stderr and exits with status `127`; writes no log file. |
| **Empty output (`0` bytes, exit `0` or non-zero)** | Treated as small pass-through; prints nothing extra, creates no log file, preserves exact exit code. |
| **Invalid UTF-8 without magic/NUL bytes (e.g., Latin-1 byte in test log)** | Treated as text (not binary): preview rendered with UTF-8 replacement characters, raw bytes preserved on disk. |
| **Runaway output exceeding `max_capture_mb`** | Stops writing to disk at cap, keeps draining child pipes (no hang/deadlock), keeps updating tail & error-line buffers, preserves real exit code, appends `TRUNCATED_AT_CAPTURE_CAP`. |
| **Huge single-line output (20 MB minified JSON, no newlines)** | Peak resident memory stays under `64 MB`; saved file capped at `max_capture_mb`; truncated unparseable JSON falls back cleanly to plain-text Preview Card with `TRUNCATED_AT_CAPTURE_CAP`. |
| **`SIGINT` / `SIGTERM` during execution** | Forwards signal to child, finalizes redacted partial log on disk, emits `INTERRUPTED` Preview Card, exits with `128 + signal`. |
| **`SIGKILL` mid-stream** | Because text is redacted before writing, zero unredacted secrets exist on disk; leftover partial log is cleaned once owning process is no longer alive (or older than `1` hour). |
| **Parallel runs pruning concurrently** | In-progress logs are excluded from count/size pruning; active runs are never unlinked; pruner tolerates already-deleted files cleanly. |
| **Unwritable `.faber-atlas/logs/` directory** | Prints the in-memory Preview Card plus a clear disk-write warning and preserves the child process's exact exit code. |
| **Current working directory is home directory with no Git repo** | Small output passes through normally; large output prints the in-memory Preview Card plus a no-project-root warning, writes nothing to `~/.faber-atlas/`, and preserves the child process's exact exit code. |
| **Invalid config (e.g., `max_lines: -5` or explicit `max_capture_mb > max_total_mb`)** | Fails fast with a clear validation error naming the invalid key; does not run the command or modify disk. |
| **Opt-in Claude Code hook sees `FOO=1 cmd`, `cd x && cmd`, pipes, redirects, or already-wrapped cmd** | Passes the command through untouched. |
| **File read of up to `max_read_bytes` (`sed -n 1,200p file`, `cat file`)** | Printed unchanged, except for redacted secrets and ANSI codes; nothing is saved. |
| **File read above `max_read_bytes`, or of a binary file** | Saved, with a Preview Card, like any other command. |
| **Unsupported or custom test runner** | `atlas-quiet-tests` reports what it detected honestly and suggests manual quiet flags rather than guessing edits. |

---

## 7. Open Questions, Gaps & Dependencies

### Open Questions (Pending Owner Confirmation)

| ID | Question / Dependency | Recommended Default | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | Should project config live in a committed repo-root `.faber-atlas.json` (team-shareable) or stay local-only inside ignored `.faber-atlas/`? | Committed repo-root `.faber-atlas.json` | `Resolved (Owner Approved)` |
| **OQ-02** | On non-zero exit, should the Preview Card include a generic "Matching Error Lines" section (full log stays on disk)? | Yes (first 10 matching lines + `max(10, preview_tail)` tail) | `Resolved (Owner Approved)` |
| **OQ-03** | Should a check command exiting `0` with warnings (e.g., lint warnings) still collapse to `PASS`? | Yes (use `--mode general` or linter strict flags when warnings matter) | `Resolved (Owner Approved)` |
| **OQ-04** | Should runaway capture stop at a configurable `max_capture_mb` cap (`min(10, max_total_mb)` default) while keeping tail/exit code intact? | Yes (`min(10, max_total_mb)` default, configurable) | `Resolved (Owner Approved)` |
| **OQ-05** | Should `log-scout` share the existing Scout model/effort default or have a separate default? | Share existing Scout default (overridable in config) | `Resolved (Owner Approved)` |

### Decisions & Rejected Alternatives

| Decision | Rejected alternative | Reason | Ledger |
| :--- | :--- | :--- | :--- |
| Print a file read of up to 30,000 bytes unchanged; the limit is a setting | Cut it like any other output | In real use since 2026-12-18, 82 file reads were cut; all 39 `sed` line ranges among them were under 27 KB, and a cut read shows 10 lines of what the agent asked for, so it has to ask again | `private` |
| Rank error lines with the same rules for every command | A filter for each tool, or the first `10` matches | The first matches of a large vitest run were only names of failed files, and ESLint findings came without their file name. A filter for each tool would have to be written and kept up to date for every tool | `private` |
| Keep a limit for file reads | Never cut a file read | A whole generated or log file can be very large, and one careless `cat` would fill the context. Claude Code itself cuts command output at 30,000 characters by default, so a higher limit would only move the cut | `private` |
| Decide in `hygiene run` | Leave file reads out of the opt-in hook | Agents also wrap file reads themselves, and secrets stay redacted. Accepted: a line with a secret reads `[REDACTED]`, as in small output today; `--no-redact` or the agent's own file reader shows it | `private` |

### Verified Gaps & Document Dependencies

- **GAP-01 / GAP-02 / GAP-03:** Atlas `init` currently does not install standalone skill files for Claude Code, Antigravity, Cursor, or Codex. Before implementing `atlas-quiet-tests` installation, verify each engine's supported global skill path or fall back to rule text / manual instructions as listed in FR-07.
  - **As implemented:** Claude Code gets `~/.claude/skills/atlas-quiet-tests/SKILL.md` (Claude Code's personal skills folder). Antigravity gets the quiet-tests steps as rule text in its `~/.gemini/GEMINI.md` block (no verified skill path). Cursor has no global rules file Atlas can write, so `init` prints the Output Hygiene rule for Cursor Settings > Rules; Codex gets printed instructions as well.
- **Implementation notes (owner confirmed):**
  - Binary output: the saved binary file holds stdout verbatim (byte for byte) so it stays a valid file; redacted stderr of a binary run is saved to a companion `.stderr.log` file alongside it and both paths are shown in the Binary Preview Card.
  - Interactive `init`: on a TTY without `--engine`/`--preview`/`--undo`/`--yes`, `faber-atlas init` lists tools on the machine (marking detected ones), lets the user pick by number or press Enter to apply to all detected tools, and `q` to cancel.
  - JSON detection parses stdout only up to `2 MB` (or `max_capture_mb`, if lower) to keep memory bounded; larger JSON falls back to the plain-text card.
  - Project and global config use top-level keys (`{"max_lines": 60}`); `check_commands` entries extend the built-in list and `"!name"` removes a built-in entry.
  - A passing check command whose output hit the capture cap prints the Preview Card (with `TRUNCATED_AT_CAPTURE_CAP`) instead of the one-line `PASS`.
  - The opt-in hook returns only `updatedInput` (no permission decision), so Claude Code's normal permission rules still apply to the wrapped command.
- **DEP-01 (`docs/master-prd.md`):** Update the Master PRD vision and capability table to add Output Hygiene alongside Code Discovery when this feature is implemented.
- **DEP-02 (`docs/architecture.md`):** Add the `hygiene` module boundaries, streaming/redaction buffer mechanics, atomic `.part` rename lifecycle, and `hygiene` metric schema to `docs/architecture.md` when implementing.

---

## 8. Review & Approval Record

> One row per event, appended at the end, never rewritten. **Kind:** `discussion`, `waiver` or `approval`. **Scope:** the requirement and scenario IDs covered, an ID-less item by section and first words, or `whole spec`. **Outcome** of a discussion: `done`, `cap`, `budget`, `stalemate`, `stopped` or `error` (only `done` qualifies); a waiver holds the owner's reason, an approval the approver. **Ledger:** a publishable reference, or `private`. Rules: `rules/documentation-rules.md` §6.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-15 | discussion | whole spec | gemini-4-neon-medium | claude-opus-medium | done | private |
| 2026-12-15 | approval | whole spec | gemini-4-neon-medium | claude-opus-medium | owner | private |
| 2026-12-15 | waiver | FR-07 Antigravity PreToolUse hook & turn-start hygiene reminder | gemini-4-neon-medium | — | owner requested both fixes directly | private |
| 2026-12-15 | approval | FR-07 Antigravity PreToolUse hook & turn-start hygiene reminder | gemini-4-neon-medium | — | owner | private |
| 2026-12-22 | approval | AC-31 (preview lists changes with `--details`, following `02/AC-29`) | claude-sonnet | — | owner | private |
| 2026-12-24 | approval | FR-07, AC-34 (check commands only for Antigravity), AC-45, AC-46 | claude-sonnet | — | owner | private |
| 2026-12-25 | approval | FR-02, AC-47 (a failing run is never shown as a Markdown outline) | claude-opus | — | owner, by merging the pull request | private |
| 2026-12-27 | waiver | FR-07, AC-34, AC-36, AC-45, AC-46, AC-48 (no command hook in Antigravity) | claude-opus-5-6 | — | owner asked for the removal directly; approval is decided at the pull request | private |
| 2026-12-28 | discussion | FR-01 (file reads), FR-04 (`max_read_bytes`), section 5 flowchart, edge cases and decisions on file reads, AC-49 to AC-52 | claude-opus-5-6 | gemini-4-neon-medium | done | `private` |
| 2026-12-28 | approval | FR-01 (file reads), FR-04 (`max_read_bytes`), section 5 flowchart, edge cases and decisions on file reads, AC-49 to AC-52 | claude-opus-5-6 | — | owner | `private` |
| 2026-12-29 | waiver | FR-02 (matching error lines, next-step hint), FR-07 (rule text names `git diff` and `git log`), decision on error lines, AC-53 to AC-57 | claude-opus-5-6 | — | owner asked for the fixes directly; approval is decided at the pull request | `private` |
