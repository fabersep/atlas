/**
 * The opt-in `PreToolUse` hook for Claude Code's Bash tool (05/FR-07, `init --output-hook`): wraps one plain command
 * with `faber-atlas hygiene run --` and leaves everything else untouched.
 */

export const HYGIENE_HOOK_MARK = 'hygiene hook';
export const HYGIENE_HOOK_COMMAND = `faber-atlas ${HYGIENE_HOOK_MARK}`;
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

/** `toolCall` marks a call from Antigravity, where releases up to 0.3.5 installed this hook. */
export type HygieneHookInput = BashHookInput & { toolCall?: unknown };

/**
 * The hook's stdout: the rewritten command for Claude Code, or a pass-through. It never answers "allow".
 * Antigravity gets no rewrite: its hook documentation gives a missing decision the default "allow", so a rewritten
 * command could run without the question the user expects (05/AC-45). An older entry rewrites nothing.
 */
export function hygieneHookOutput(input: HygieneHookInput): string {
  if (input.toolCall) return '{}';
  const command = input.tool_input?.command;
  if (input.tool_name !== 'Bash' || typeof command !== 'string' || !shouldWrap(command)) return '';
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { ...input.tool_input, command: `${WRAP_PREFIX}${command.trim()}` },
    },
  });
}
