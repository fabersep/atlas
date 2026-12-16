/** Text that `init` installs for Output Hygiene (05/FR-05..FR-07): rules, the log-scout agent, the quiet-tests skill. */

export const HYGIENE_BLOCK_START = '<!-- faber-atlas-hygiene:start -->';
export const HYGIENE_BLOCK_END = '<!-- faber-atlas-hygiene:end -->';
export const HYGIENE_MANAGED_MARKER = '<!-- faber-atlas-managed -->';
export const HYGIENE_HOOK_REMINDER =
  'For tests, builds, linters, type checks, or other verbose commands, wrap single commands with `faber-atlas hygiene run -- <cmd>`.';

const RUN_RULE =
  'Run tests, builds, linters, type checks, CI log fetches and any other command that may print a lot as `faber-atlas hygiene run -- <command> [args...]` (`npx -y @fabersep/atlas hygiene run -- ...` when `faber-atlas` is not installed). Wrap single commands only; run pipes, redirects and `cd x && ...` chains as they are. Small output prints unchanged; a passing check prints one `PASS` line; large output prints a Preview Card and the full output is saved under `.faber-atlas/logs/`. From a Preview Card, grep or read the exact lines you need from the saved file instead of running the command again.';

const QUIET_RULE =
  'To cut noise at the source once per project, follow the `atlas-quiet-tests` steps: detect the test runner, propose minimal-output flags for agent runs (keeping normal output for humans), and edit nothing before the user agrees.';

export function renderClaudeHygieneBlock(options: { scout?: boolean } = {}): string {
  return [
    HYGIENE_BLOCK_START,
    '## Command Output Hygiene (FaberSEP Atlas)',
    '',
    RUN_RULE,
    ...(options.scout === false ? [] : ['', 'For a large failure or a multi-job CI log that one grep does not settle, delegate to the read-only `atlas-log-scout` agent, passing the saved file path, and work from its report.']),
    '',
    'To make a project\'s test runners quieter at the source, use the `atlas-quiet-tests` skill.',
    HYGIENE_BLOCK_END,
  ].join('\n');
}

const LOG_SCOUT_PROTOCOL = [
  '1. Grep the log for failure markers (`FAIL`, `Error`, `error:`, `panic`, `Exception`, `assert`, `✗`, non-zero exit lines) and for the pass/fail summary lines.',
  '2. Read only the line ranges around those hits; never read the whole log at once.',
  '3. Group cascading failures by their distinct root cause (one broken import or fixture can fail many tests).',
  '4. Report in at most 200 words: total pass/fail counts, each distinct root cause with how many failures it explains, the source `file:line` it points to, and the log line ranges (e.g. `L210-L232`) for deeper inspection.',
  '5. Never edit files and never run commands.',
];

export function renderLogScoutAgent(model = 'haiku', effort = 'low'): string {
  return [
    '---',
    'name: atlas-log-scout',
    'description: Cheap, read-only log analyst. Give it the path of a saved command log (from a faber-atlas Preview Card) to find the root causes of a large failure or a multi-job CI log.',
    `model: ${model}`,
    `effort: ${effort}`,
    'tools: Read, Grep, Glob',
    '---',
    '',
    'You are **Atlas Log Scout**. You read one saved command log on disk and explain why it failed, using few turns and tokens.',
    '',
    '## Protocol',
    ...LOG_SCOUT_PROTOCOL,
    '',
    HYGIENE_MANAGED_MARKER,
    '',
  ].join('\n');
}

export function renderAntigravityHygieneBlock(model = 'flash'): string {
  return [
    HYGIENE_BLOCK_START,
    '## Command Output Hygiene (FaberSEP Atlas)',
    '',
    RUN_RULE,
    '',
    `For a large failure or a multi-job CI log that one grep does not settle, use a read-only \`atlas-log-scout\` subagent: call \`define_subagent\` once with \`Name: "atlas-log-scout"\`, \`EnableMCPTools: false\`, \`EnableWriteTools: false\`, then \`invoke_subagent\` with \`TypeName: "atlas-log-scout"\` and \`Model: "${model}"\`, passing the saved file path. Its instructions:`,
    ...LOG_SCOUT_PROTOCOL,
    '',
    QUIET_RULE,
    HYGIENE_BLOCK_END,
  ].join('\n');
}

/** Engines without a file Atlas can write get the rule as printed setup text. */
export function manualHygieneNote(engine: 'cursor' | 'codex'): string {
  const where = engine === 'cursor' ? 'Cursor has no global rules file Atlas can write; add this to Cursor Settings > Rules' : 'Codex: add this to your AGENTS.md';
  return `${where} to keep command output out of the context: "${RUN_RULE} For a large failure, have a read-only subagent read the saved file and report its root causes. ${QUIET_RULE}"`;
}

export function renderQuietTestsSkill(): string {
  return [
    '---',
    'name: atlas-quiet-tests',
    'description: One-time setup that makes a project\'s test, lint, build and CI-log commands print less in agent runs (minimal or failure-only reporters) while keeping normal output for humans. Use when test or CI output floods the context.',
    '---',
    '',
    '# Atlas Quiet Tests',
    '',
    '1. **Detect.** Read the runner setup: `package.json` scripts and `vitest`/`jest` configs, `pytest.ini`/`pyproject.toml`/`setup.cfg`, `pubspec.yaml`, `Cargo.toml`, `go.mod`, `Makefile`, and CI workflows (`.github/workflows/`). Report each runner you found, and say plainly when a runner is custom or unknown.',
    '2. **Propose.** For each runner, propose an agent-only quiet variant that keeps failures visible, for example:',
    '   - Vitest: `vitest run --reporter=dot`',
    '   - Jest: `jest --silent --ci`',
    '   - pytest: `pytest -q --tb=short`',
    '   - Flutter / Dart: `flutter test --reporter failures-only`, `dart test --reporter failures-only`',
    '   - Cargo: `cargo test -q`',
    '   - Go: `go test ./...` (without `-v`)',
    '   - GitHub Actions logs: `gh run view <run-id> --log-failed`',
    '   Prefer a new script (for example `test:agent`) or a documented command over changing the default one, so normal human output stays as it is. For an unknown runner, suggest manual quiet flags instead of guessing edits.',
    '3. **Ask first.** Show the exact changes and wait for the user\'s yes before editing any config or script. Make no silent edits.',
    '4. **Apply and record.** After a yes, apply only the agreed changes and tell the user which commands to use in agent runs (run them through `faber-atlas hygiene run --`).',
    '',
    HYGIENE_MANAGED_MARKER,
    '',
  ].join('\n');
}
