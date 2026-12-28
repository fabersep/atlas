import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Output Hygiene settings (05/FR-04): CLI flags > repo-root `.faber-atlas.json` > global config > built-in defaults. */
export interface HygieneConfig {
  max_lines: number;
  max_bytes: number;
  /** The limit for file reads such as `cat`; the larger of this and `max_bytes` counts. */
  max_read_bytes: number;
  preview_head: number;
  preview_tail: number;
  preview_line_chars: number;
  max_logs: number;
  max_total_mb: number;
  max_capture_mb: number;
  redact_secrets: boolean;
  check_commands: string[];
}

export const PROJECT_CONFIG_FILE = '.faber-atlas.json';

export const DEFAULT_CHECK_COMMANDS: readonly string[] = [
  'vitest', 'jest', 'pytest', 'mocha', 'phpunit', 'rspec', 'eslint', 'tsc',
  ...['npm', 'pnpm', 'yarn'].flatMap((pm) => [`${pm} test`, `${pm} run test`, `${pm} run lint`, `${pm} run build`, `${pm} run typecheck`]),
  'cargo test', 'cargo clippy', 'cargo build', 'cargo check', 'go test', 'go vet', 'go build',
  'flutter test', 'flutter analyze', 'dart analyze', 'make test', 'make lint', 'make check',
];

const DEFAULTS: Omit<HygieneConfig, 'max_capture_mb' | 'check_commands'> = {
  max_lines: 40, max_bytes: 4096, max_read_bytes: 30_000, preview_head: 5, preview_tail: 5, preview_line_chars: 200,
  max_logs: 20, max_total_mb: 20, redact_secrets: true,
};

type Rule = 'positiveInt' | 'nonNegativeInt' | 'positiveNumber' | 'boolean' | 'stringList';
const RULES: Record<keyof HygieneConfig, Rule> = {
  max_lines: 'positiveInt', max_bytes: 'positiveInt', max_read_bytes: 'positiveInt', preview_head: 'nonNegativeInt', preview_tail: 'nonNegativeInt',
  preview_line_chars: 'positiveInt', max_logs: 'positiveInt', max_total_mb: 'positiveNumber',
  max_capture_mb: 'positiveNumber', redact_secrets: 'boolean', check_commands: 'stringList',
};
const EXPECTED: Record<Rule, string> = {
  positiveInt: 'a positive integer', nonNegativeInt: 'a non-negative integer', positiveNumber: 'a positive number',
  boolean: 'true or false', stringList: 'a list of non-empty command strings',
};

export class HygieneConfigError extends Error {}

export type PartialConfig = Partial<HygieneConfig>;

function validValue(rule: Rule, v: unknown): boolean {
  switch (rule) {
    case 'positiveInt': return Number.isInteger(v) && (v as number) > 0;
    case 'nonNegativeInt': return Number.isInteger(v) && (v as number) >= 0;
    case 'positiveNumber': return typeof v === 'number' && Number.isFinite(v) && v > 0;
    case 'boolean': return typeof v === 'boolean';
    case 'stringList': return Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim() !== '');
  }
}

/** Picks the known keys of one config source, failing on the first invalid value (unknown keys belong to other features). */
export function validateLayer(raw: Record<string, unknown>, source: string): PartialConfig {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(RULES) as (keyof HygieneConfig)[]) {
    if (!(key in raw)) continue;
    const rule = RULES[key];
    if (!validValue(rule, raw[key])) {
      throw new HygieneConfigError(`${key} must be ${EXPECTED[rule]} (got ${JSON.stringify(raw[key])}) in ${source}.`);
    }
    out[key] = raw[key];
  }
  return out as PartialConfig;
}

function readLayer(file: string): PartialConfig {
  if (!fs.existsSync(file)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new HygieneConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new HygieneConfigError(`${file} must hold a JSON object.`);
  return validateLayer(raw as Record<string, unknown>, file);
}

export function globalConfigPath(): string {
  return path.join(process.env.FABER_USER_HOME ?? os.homedir(), '.faber', 'atlas', 'config.json');
}

/** Config `check_commands` extend the built-ins; an entry written `!name` removes that built-in. */
function mergeCheckCommands(layers: PartialConfig[]): string[] {
  const set = new Set(DEFAULT_CHECK_COMMANDS);
  for (const entry of layers.flatMap((l) => l.check_commands ?? [])) {
    const e = entry.trim().replace(/\s+/g, ' ');
    if (e.startsWith('!')) set.delete(e.slice(1));
    else set.add(e);
  }
  return [...set];
}

/** Resolves the effective config; `projectRoot` is null when no project was found (no project config is read). */
export function loadHygieneConfig(projectRoot: string | null, cli: PartialConfig = {}): HygieneConfig {
  const global = readLayer(globalConfigPath());
  const project = projectRoot ? readLayer(path.join(projectRoot, PROJECT_CONFIG_FILE)) : {};
  const flags = validateLayer(cli as Record<string, unknown>, 'command-line flags');
  const layers = [global, project, flags];
  const merged = Object.assign({}, DEFAULTS, ...layers.map(({ check_commands: _c, ...rest }) => rest)) as HygieneConfig;
  const explicitCap = layers.map((l) => l.max_capture_mb).filter((v) => v !== undefined).pop();
  if (explicitCap !== undefined && explicitCap > merged.max_total_mb) {
    throw new HygieneConfigError(`max_capture_mb (${explicitCap}) must not be greater than max_total_mb (${merged.max_total_mb}).`);
  }
  merged.max_capture_mb = explicitCap ?? Math.min(10, merged.max_total_mb);
  merged.check_commands = mergeCheckCommands(layers);
  return merged;
}

const RUNNER_PREFIXES = [['npx'], ['pnpm', 'exec'], ['uv', 'run'], ['python', '-m'], ['python3', '-m']];

const exeName = (token: string) => path.basename(token).replace(/\.(cmd|bat|exe)$/i, '');

function matchesEntry(argv: string[], entry: string): boolean {
  const tokens = entry.split(' ');
  if (argv.length < tokens.length || exeName(argv[0]) !== tokens[0]) return false;
  if (tokens.length === 1) return true;
  for (let i = 1; i < tokens.length; i++) {
    const last = i === tokens.length - 1;
    if (argv[i] !== tokens[i] && !(last && argv[i].startsWith(`${tokens[i]}:`))) return false;
  }
  return true;
}

/** Token-based check-command matching (05/FR-04): only the executable and subcommand tokens, never later arguments. */
export function isCheckCommand(argv: string[], entries: readonly string[]): boolean {
  const candidates = [argv];
  for (const prefix of RUNNER_PREFIXES) {
    if (argv.length > prefix.length && prefix.every((t, i) => (i === 0 ? exeName(argv[0]) === t : argv[i] === t))) {
      candidates.push(argv.slice(prefix.length));
    }
  }
  return candidates.some((c) => entries.some((e) => matchesEntry(c, e)));
}

const FILE_READERS = new Set(['cat', 'head', 'tail', 'nl', 'sed']);

/** The limits for one command: a file read is what the agent asked to see, so only its size counts (05/FR-01). */
export function limitsFor(argv: string[], config: HygieneConfig): HygieneConfig {
  if (!FILE_READERS.has(exeName(argv[0]))) return config;
  return { ...config, max_lines: Infinity, max_bytes: Math.max(config.max_read_bytes, config.max_bytes) };
}
