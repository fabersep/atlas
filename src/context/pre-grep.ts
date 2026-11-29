import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import { projectRootFrom } from '../mcp/server.js';
import { readCodeMap } from '../outputs.js';
import { renderSearch, search } from '../queries/search.js';
import { scan } from '../scan/scan.js';

/**
 * Claude Code PreToolUse hook for Grep (02/AC-24).
 * Never blocks Grep: runs a fast structural Atlas search for the same pattern and attaches matching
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

async function loadFastMap(root: string) {
  const out = path.join(root, '.faber-atlas');
  try {
    return readCodeMap(out);
  } catch {
    return (await scan({ root, out, packs: PACKS })).map;
  }
}

/** Broad multi-branch regexes or very long patterns are literal scans, not symbol lookups. */
function isBroadRegexPattern(pattern: string): boolean {
  if (pattern.length > 60) return true;
  const pipes = (pattern.match(/\|/g) ?? []).length;
  return pipes >= 2;
}

/** Enriches a Claude Code Grep call with Atlas structural matches; never throws or blocks. */
export async function preGrepEnrich(input: PreToolUseInput, userHome = os.homedir()): Promise<string> {
  try {
    if (input.tool_name !== 'Grep') return '{}';
    const toolInput = input.tool_input ?? {};
    const pattern = typeof toolInput.pattern === 'string' ? toolInput.pattern.trim() : '';
    if (!pattern || isNonCodeTarget(toolInput) || isBroadRegexPattern(pattern)) return '{}';

    const root = hookProjectRoot(input.cwd, userHome);
    if (!root) return '{}';

    const map = await loadFastMap(root);
    const result = search(map, pattern, { limit: 4 });
    if (result.hits.length === 0) return '{}';
    // Skip noisy low-signal keyword matches on huge repos (e.g. generic tokens matching thousands of symbols)
    if (result.totalMatches > 200 && result.hits[0].score < 150) return '{}';

    const additionalContext = [
      renderSearch(result),
      'Tip: use mcp__faber-atlas__flow(symbol) or mcp__faber-atlas__impact(symbol) to trace call/event/job chains instead of extra Grep or Read calls.',
    ].join('\n');

    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        additionalContext,
      },
    });
  } catch {
    return '{}';
  }
}
