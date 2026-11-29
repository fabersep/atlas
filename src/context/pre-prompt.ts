import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import { claudeScoutFilePath } from '../init/scout.js';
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

/** Enriches a Claude Code user prompt with Atlas structural matches; never throws or blocks. */
export async function prePromptEnrich(
  input: PrePromptInput,
  options: { userHome?: string } = {},
): Promise<string> {
  try {
    const userHome = options.userHome ?? os.homedir();
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt) return '{}';

    const root = hookProjectRoot(input.cwd, userHome);
    if (!root) return '{}';

    const query = extractPromptKeywords(prompt);
    if (!query) return '{}';

    const map = await loadFastMap(root);
    const result = search(map, query, { limit: 8 });
    if (result.hits.length === 0) return '{}';

    // With the Scout installed, the matches come after a routing line: listed first and alone, they read as the entry
    // points and the main model skipped the Scout in 6 of 6 open-ended runs (suite 1.0, n8n, 2026-11-29).
    const scout = fs.existsSync(claudeScoutFilePath(userHome));
    const additionalContext = scout
      ? [
          'FaberSEP Atlas: if this question spans several files or its entry points are unknown, delegate it to the atlas-scout agent first; to see what changing a named symbol breaks, call mcp__faber-atlas__impact on it before any Grep (load it with ToolSearch, query "faber-atlas"). The keyword matches below are unverified hints, not the entry points.',
          '',
          renderSearch(result),
        ].join('\n')
      : [
          renderSearch(result),
          '',
          'FaberSEP Atlas structural matches for this prompt. Use mcp__faber-atlas__investigate / flow / impact for full chains.',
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
