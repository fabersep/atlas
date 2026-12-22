import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectRootFrom } from '../mcp/server.js';
import { renderSearch, search } from '../queries/search.js';
import { hookIndex } from './fresh-index.js';
import { parseShellSearch } from './shell-search.js';

/**
 * Claude Code PreToolUse hook for Grep (02/AC-24) and for plain grep/rg shell commands (02/AC-32).
 * Never blocks the search: runs a fast structural Atlas search for the same pattern and attaches matching
 * symbols, signatures, entrypoints, and call/event/job links as `additionalContext`.
 */

export interface PreToolUseInput {
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
}

const NON_CODE_EXTS = /\.(md|markdown|json|yaml|yml|toml|ini|env|txt|csv|tsv|sql|html|css|scss|svg|xml|lock|sh|bash|zsh)$/i;

function isNonCodeTarget(toolInput: Record<string, unknown>): boolean {
  const targetPath = typeof toolInput.path === 'string' ? toolInput.path : '';
  const glob = typeof toolInput.glob === 'string' ? toolInput.glob : '';
  if (targetPath && NON_CODE_EXTS.test(targetPath)) return true;
  if (glob && NON_CODE_EXTS.test(glob)) return true;
  return false;
}

/** Resolves the project git root for the hook's cwd, or undefined outside any project (home folder or `/`). */
export function hookProjectRoot(cwd: unknown, userHome = os.homedir()): string | undefined {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) return undefined;
  const root = projectRootFrom(cwd);
  const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
  if (real(root) === real(userHome) || path.dirname(root) === root) return undefined;
  return root;
}

/** Broad multi-branch regexes or very long patterns are literal scans, not symbol lookups. */
function isBroadRegexPattern(pattern: string): boolean {
  if (pattern.length > 60) return true;
  const pipes = (pattern.match(/\|/g) ?? []).length;
  return pipes >= 2;
}

/** The search a Grep or Bash call makes: its pattern and whether it targets non-code files; `null` when not understood. */
function searchOf(input: PreToolUseInput): { pattern: string; nonCode: boolean } | null {
  const toolInput = input.tool_input ?? {};
  if (input.tool_name === 'Grep') {
    const pattern = typeof toolInput.pattern === 'string' ? toolInput.pattern.trim() : '';
    return pattern ? { pattern, nonCode: isNonCodeTarget(toolInput) } : null;
  }
  if (input.tool_name === 'Bash' && typeof toolInput.command === 'string') {
    const parsed = parseShellSearch(toolInput.command);
    return parsed ? { pattern: parsed.pattern, nonCode: parsed.targets.some((t) => !t.startsWith('!') && NON_CODE_EXTS.test(t)) } : null;
  }
  return null;
}

/**
 * Enriches a Claude Code Grep call, or a plain `grep`/`rg` run through Bash, with Atlas structural matches; never
 * throws or blocks. A Grep call is answered with `allow` as before; a Bash command is never allowed, rewritten or
 * delayed by this hook, it only gets context, so the optional output hook can still wrap the same command.
 */
export async function preGrepEnrich(input: PreToolUseInput, userHome = os.homedir()): Promise<string> {
  try {
    const found = searchOf(input);
    if (!found || found.nonCode || isBroadRegexPattern(found.pattern)) return '{}';

    const root = hookProjectRoot(input.cwd, userHome);
    if (!root) return '{}';

    const index = await hookIndex(root);
    if (!index) return '{}';
    const result = search(index.map, found.pattern, { limit: 4, specs: false });
    if (result.hits.length === 0) return '{}';
    // Skip noisy low-signal keyword matches on huge repos (e.g. generic tokens matching thousands of symbols)
    if (result.totalMatches > 200 && result.hits[0].score < 150) return '{}';

    const additionalContext = [
      renderSearch(result),
      ...(index.stale > 0
        ? [`Note: the Atlas index may be old (${index.stale} file${index.stale === 1 ? '' : 's'} changed since the last scan); run "faber-atlas scan" to refresh it.`]
        : []),
      'Tip: use mcp__faber-atlas__flow(symbol) or mcp__faber-atlas__impact(symbol) to trace call/event/job chains instead of extra Grep or Read calls.',
    ].join('\n');

    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        ...(input.tool_name === 'Grep' ? { permissionDecision: 'allow' } : {}),
        additionalContext,
      },
    });
  } catch {
    return '{}';
  }
}
