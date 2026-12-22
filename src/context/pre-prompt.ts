import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import { HYGIENE_BLOCK_START, HYGIENE_HOOK_REMINDER } from '../hygiene/assets.js';
import { claudeRulesPath } from '../init/init.js';
import { readCodeMap } from '../outputs.js';
import { renderSearch, search } from '../queries/search.js';
import { scan } from '../scan/scan.js';
import { hookProjectRoot } from './pre-grep.js';
import { extractPromptKeywords } from './pre-invoke.js';

/**
 * Claude Code UserPromptSubmit hook (03/AC-08).
 * Runs once per user prompt, extracts high-signal keywords, searches the project's
 * Atlas index, and attaches matching symbols/routes/events/jobs as `additionalContext`.
 * Never throws or blocks.
 */

export interface PrePromptInput {
  session_id?: unknown;
  cwd?: unknown;
  prompt?: unknown;
  hook_event_name?: unknown;
}

async function loadFastMap(root: string) {
  const out = path.join(root, '.faber-atlas');
  try {
    return readCodeMap(out);
  } catch {
    return (await scan({ root, out, packs: PACKS })).map;
  }
}

/** Internal Claude Code system notifications that also fire UserPromptSubmit; never enrich them. */
const SYSTEM_PROMPT_PREFIX = /^<(?:task-notification|system-reminder|command-message|local-command)\b/i;

/** Enriches a Claude Code user prompt with Atlas structural matches; never throws or blocks. */
export async function prePromptEnrich(
  input: PrePromptInput,
  options: { userHome?: string } = {},
): Promise<string> {
  try {
    const userHome = options.userHome ?? os.homedir();
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt || SYSTEM_PROMPT_PREFIX.test(prompt)) return '{}';

    const root = hookProjectRoot(input.cwd, userHome);
    if (!root) return '{}';

    const rulesFile = claudeRulesPath(userHome);
    const hasHygiene = fs.existsSync(rulesFile) && fs.readFileSync(rulesFile, 'utf8').includes(HYGIENE_BLOCK_START);

    const query = extractPromptKeywords(prompt);
    const result = query ? search(await loadFastMap(root), query, { limit: 6 }) : null;
    if (!result || result.hits.length === 0) {
      if (!hasHygiene) return '{}';
      return JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext: `FaberSEP Atlas: ${HYGIENE_HOOK_REMINDER}`,
        },
      });
    }

    const additionalContext = [
      renderSearch(result),
      '',
      'FaberSEP Atlas structural matches for this prompt. Use mcp__faber-atlas__investigate / flow / impact for full chains.',
      ...(hasHygiene ? ['', HYGIENE_HOOK_REMINDER] : []),
    ].join('\n');

    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext,
      },
    });
  } catch {
    return '{}';
  }
}
