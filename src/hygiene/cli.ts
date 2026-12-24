import fs from 'node:fs';
import { HygieneConfigError, loadHygieneConfig, type PartialConfig } from './config.js';
import { hygieneHookOutput, type HygieneHookInput } from './hook.js';
import { hygieneProjectRoot } from './logs.js';
import { runHygiene, type HygieneMode } from './run.js';

export const HYGIENE_USAGE = `Usage: faber-atlas hygiene run [--mode auto|check|general] [--no-redact] [--max-lines <n>] [--max-bytes <n>]
         [--preview-head <n>] [--preview-tail <n>] [--preview-line-chars <n>] [--max-logs <n>]
         [--max-total-mb <n>] [--max-capture-mb <n>] -- <command> [args...]
       faber-atlas hygiene hook   (PreToolUse hook for Claude Code Bash & Antigravity run_command, installed by "init --output-hook")`;

const NUMBER_FLAGS: Record<string, keyof PartialConfig> = {
  'max-lines': 'max_lines', 'max-bytes': 'max_bytes', 'preview-head': 'preview_head', 'preview-tail': 'preview_tail',
  'preview-line-chars': 'preview_line_chars', 'max-logs': 'max_logs', 'max-total-mb': 'max_total_mb', 'max-capture-mb': 'max_capture_mb',
};

interface ParsedRun {
  mode: HygieneMode;
  flags: PartialConfig;
  command: string[];
}

/** Options come before the command; `--` (or the first word that is not an option) starts the command. */
function parseRunArgs(argv: string[]): ParsedRun | string {
  const parsed: ParsedRun = { mode: 'auto', flags: {}, command: [] };
  const flags = parsed.flags as Record<string, unknown>;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--' || !arg.startsWith('--')) {
      parsed.command = argv.slice(arg === '--' ? i + 1 : i);
      break;
    }
    const [name, inline] = arg.slice(2).split(/=(.*)/s);
    const takeValue = () => inline ?? argv[++i];
    if (name === 'no-redact') flags.redact_secrets = false;
    else if (name === 'mode') {
      const mode = takeValue();
      if (mode !== 'auto' && mode !== 'check' && mode !== 'general') return '--mode must be auto, check, or general.';
      parsed.mode = mode;
    } else if (name in NUMBER_FLAGS) flags[NUMBER_FLAGS[name]] = Number(takeValue());
    else return `Unknown option --${name}.`;
  }
  return parsed;
}

async function runCommand(argv: string[]): Promise<number> {
  const parsed = parseRunArgs(argv);
  if (typeof parsed === 'string' || parsed.command.length === 0) {
    process.stderr.write(`${typeof parsed === 'string' ? `${parsed}\n` : 'hygiene run needs a command after "--".\n'}${HYGIENE_USAGE}\n`);
    return 2;
  }
  const projectRoot = hygieneProjectRoot(process.cwd());
  let config;
  try {
    config = loadHygieneConfig(projectRoot, parsed.flags);
  } catch (err) {
    if (!(err instanceof HygieneConfigError)) throw err;
    process.stderr.write(`faber-atlas hygiene: invalid config: ${err.message}\n`);
    return 2;
  }
  return runHygiene({ argv: parsed.command, mode: parsed.mode, config, projectRoot }, { stdout: process.stdout, stderr: process.stderr });
}

function runHook(): number {
  let input: HygieneHookInput = {};
  if (!process.stdin.isTTY) {
    const raw = fs.readFileSync(0, 'utf8');
    try {
      input = raw.trim() ? (JSON.parse(raw) as HygieneHookInput) : {};
    } catch {
      // Not hook JSON: let the command run as it is.
      return 0;
    }
  }
  let checkCommands: readonly string[] | undefined;
  try {
    checkCommands = loadHygieneConfig(null).check_commands;
  } catch {
    // An unreadable config falls back to the built-in check commands.
  }
  const out = hygieneHookOutput(input, checkCommands);
  if (out) process.stdout.write(`${out}\n`);
  return 0;
}

/** `faber-atlas hygiene <run|hook>`: CLI only, never exposed through the MCP server (05/NG-06). */
export async function hygieneCli(argv: string[]): Promise<number> {
  const isHelp = (arg: string | undefined) => arg === '--help' || arg === '-h';
  if (isHelp(argv[0]) || ((argv[0] === 'run' || argv[0] === 'hook') && isHelp(argv[1]))) {
    process.stdout.write(`${HYGIENE_USAGE}\n`);
    return 0;
  }
  if (argv[0] === 'run') return runCommand(argv.slice(1));
  if (argv[0] === 'hook') return runHook();
  process.stderr.write(`${HYGIENE_USAGE}\n`);
  return 2;
}
