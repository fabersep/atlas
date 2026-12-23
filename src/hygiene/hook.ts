/**
 * The opt-in `PreToolUse` hook for shell commands (05/FR-07, `init --output-hook`): wraps one plain command with
 * `faber-atlas hygiene run --` and leaves everything else untouched. Supports Claude Code (`Bash`) and
 * Antigravity (`run_command`).
 */

import { DEFAULT_CHECK_COMMANDS, isCheckCommand } from './config.js';

export const HYGIENE_HOOK_MARK = '@fabersep/atlas hygiene hook';
export const HYGIENE_HOOK_COMMAND = `npx -y ${HYGIENE_HOOK_MARK}`;
export const ANTIGRAVITY_HYGIENE_HOOK_KEY = 'faber-atlas-hygiene';
export const WRAP_PREFIX = 'faber-atlas hygiene run -- ';

/** Shell syntax the hook never rewrites: chains, pipes, redirects, subshells, substitutions, background jobs, newlines. */
const SHELL_SYNTAX = /[|&;<>()`\n\\]|\$\(/;
const ENV_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*=/;
const INTERACTIVE = new Set([
  'vi', 'vim', 'nvim', 'nano', 'emacs', 'less', 'more', 'man', 'top', 'htop', 'ssh', 'tmux', 'screen', 'watch', 'cd',
  'faber-atlas', 'sudo', 'exec', 'source', 'export',
]);
const REPLS = new Set(['python', 'python3', 'node', 'irb', 'psql', 'mysql', 'sqlite3', 'bash', 'sh', 'zsh']);

export function shouldWrap(command: string): boolean {
  const cmd = command.trim();
  if (!cmd || cmd.includes('hygiene run') || SHELL_SYNTAX.test(cmd) || ENV_PREFIX.test(cmd)) return false;
  const tokens = cmd.split(/\s+/);
  const exe = tokens[0].split('/').pop() ?? '';
  if (INTERACTIVE.has(exe) || (REPLS.has(exe) && tokens.length === 1)) return false;
  return !tokens.some((t) => t === '-i' || t === '-p' || t === '--interactive' || t === '--watch' || t === 'watch');
}

export interface BashHookInput {
  tool_name?: string;
  tool_input?: { command?: unknown; [key: string]: unknown };
}

export interface AntigravityHookInput {
  toolCall?: {
    name?: unknown;
    args?: { CommandLine?: unknown; IsDaemon?: unknown; [key: string]: unknown };
  };
}

export type HygieneHookInput = BashHookInput & AntigravityHookInput;

/**
 * The hook's stdout: rewritten command payload for Claude Code or Antigravity, or pass-through when untouched.
 * It never answers "allow": Claude Code gets `updatedInput` only, Antigravity gets `overwrite` only. Because it is
 * not documented that Antigravity still asks before running an overwritten command, Antigravity commands are
 * rewritten only when they are on the check-command list; everything else is left untouched.
 */
export function hygieneHookOutput(input: HygieneHookInput, checkCommands: readonly string[] = DEFAULT_CHECK_COMMANDS): string {
  if (input.tool_name === 'Bash') {
    const command = input.tool_input?.command;
    if (typeof command !== 'string' || !shouldWrap(command)) return '';
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        updatedInput: { ...input.tool_input, command: `${WRAP_PREFIX}${command.trim()}` },
      },
    });
  }
  if (input.toolCall && typeof input.toolCall === 'object') {
    const commandLine = input.toolCall.args?.CommandLine;
    if (
      input.toolCall.name !== 'run_command' ||
      input.toolCall.args?.IsDaemon === true ||
      typeof commandLine !== 'string' ||
      !shouldWrap(commandLine) ||
      !isCheckCommand(commandLine.trim().split(/\s+/), checkCommands)
    ) {
      return '{}';
    }
    return JSON.stringify({
      overwrite: { CommandLine: `${WRAP_PREFIX}${commandLine.trim()}` },
    });
  }
  return '';
}
