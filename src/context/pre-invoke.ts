import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import { HYGIENE_BLOCK_START, HYGIENE_HOOK_REMINDER } from '../hygiene/assets.js';
import { antigravityRulesPath, defaultScoutModel, SCOUT_BLOCK_START } from '../init/scout.js';
import { renderSearch, search } from '../queries/search.js';
import { scan } from '../scan/scan.js';
import { startBackgroundScan, type StartScan } from './background-scan.js';
import { readStored, RESCAN_BUDGET_MS } from './fresh-index.js';
import { hookProjectRoot } from './pre-grep.js';

/**
 * Antigravity PreInvocation hook (02/AC-25).
 * Runs once per new user prompt (deduplicated per conversationId + prompt hash), searches the project's
 * Atlas index for structural matches, and injects them as a systemMessage via `injectSteps` before the
 * model makes its first tool call. Never throws.
 */

export interface PreInvocationInput {
  conversationId?: unknown;
  workspacePaths?: unknown;
  cwd?: unknown;
  lastUserInput?: unknown;
  invocationNum?: unknown;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'when', 'where', 'which', 'how', 'does',
  'into', 'are', 'all', 'want', 'need', 'add', 'new', 'list', 'give', 'exact', 'file', 'line', 'files',
  'lines', 'pointers', 'trace', 'happens', 'user', 'users', 'app', 'server', 'across', 'every', 'before',
  'after', 'must', 'stay', 'affected', 'minimal', 'edit', 'plan', 'propose', 'whenever', 'fails', 'should',
  'edited', 'numbers', 'about', 'their', 'during', 'poll', 'start', 'change', 'signature', 'instead',
  'including', 'side', 'effects', 'like', 'full', 'report', 'says', 'sometimes', 'skip', 'please', 'can',
  'you', 'check', 'show', 'find', 'explain', 'tell', 'make', 'fix', 'update', 'code', 'project', 'repo',
  // Common Turkish filler words
  'bir', 'ile', 'icin', 'gibi', 'nasil', 'nerede', 'hangi', 'kadar', 'sonra', 'once', 'bakalim', 'bakar',
  'misin', 'yapar', 'yapalim', 'olsun', 'olan', 'olarak', 'daha', 'cok', 'ama', 'veya', 'bunu', 'buna',
]);

/** Extracts high-signal search keywords from a natural-language user prompt. */
export function extractPromptKeywords(prompt: string, maxTerms = 8): string {
  const words = prompt
    .replace(/[^a-zA-Z0-9._/-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[._/-]+|[._/-]+$/g, ''))
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(w);
    if (unique.length >= maxTerms) break;
  }
  return unique.join(' ');
}

function alreadyInjected(conversationId: string, prompt: string, stateDir: string): boolean {
  const convHash = crypto.createHash('sha1').update(conversationId).digest('hex').slice(0, 12);
  const promptHash = crypto.createHash('sha1').update(prompt).digest('hex').slice(0, 16);
  const file = path.join(stateDir, `faber-atlas-preinvoke-${convHash}.txt`);
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim() === promptHash) {
      return true;
    }
    fs.writeFileSync(file, promptHash, 'utf8');
  } catch {
    // Best-effort deduplication.
  }
  return false;
}

async function loadFastMap(root: string, budgetMs = RESCAN_BUDGET_MS, startScan: StartScan = startBackgroundScan) {
  const out = path.join(root, '.faber-atlas');
  const stored = readStored(out);
  if (stored) return stored;
  try {
    return (await scan({ root, out, packs: PACKS, deadline: Date.now() + budgetMs })).map;
  } catch {
    // A large project does not fit in the hook's timeout: the next prompt finds the index.
    startScan(root);
    return undefined;
  }
}

/** Enriches a new Antigravity user turn with Atlas structural matches; never throws. */
export async function preInvokeEnrich(
  input: PreInvocationInput,
  options: { userHome?: string; stateDir?: string; budgetMs?: number; startScan?: StartScan } = {},
): Promise<string> {
  try {
    const userHome = options.userHome ?? os.homedir();
    const stateDir = options.stateDir ?? os.tmpdir();

    const prompt = typeof input.lastUserInput === 'string' ? input.lastUserInput.trim() : '';
    if (!prompt) return '{}';

    const workspace = Array.isArray(input.workspacePaths)
      ? input.workspacePaths.find((p) => typeof p === 'string')
      : undefined;
    const root = hookProjectRoot(workspace ?? input.cwd, userHome);
    if (!root) return '{}';

    const convId = typeof input.conversationId === 'string' && input.conversationId.trim()
      ? input.conversationId.trim()
      : undefined;
    if (convId) {
      if (alreadyInjected(convId, prompt, stateDir)) return '{}';
    } else if (typeof input.invocationNum === 'number' && input.invocationNum > 1) {
      return '{}';
    }

    // With the Scout installed in GEMINI.md, keep the hook to a single compact routing line without dumping
    // raw search hits: raw file:line matches caused the main model to skip the Scout and call read_file directly.
    const rulesFile = antigravityRulesPath(userHome);
    const rulesText = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile, 'utf8') : '';
    const hasHygiene = rulesText.includes(HYGIENE_BLOCK_START);
    if (rulesText.includes(SCOUT_BLOCK_START)) {
      const model = rulesText.match(/Model:\s*"([^"]+)"/)?.[1]?.trim() ?? defaultScoutModel('antigravity');
      const baseRouting =
        `FaberSEP Atlas (project root: ${root}): for multi-file trace/flow, "what happens when", vague bugs, or unknown-entry-point multi-file coding/fix discovery, ` +
        `define a read-only "atlas-scout" subagent with EnableMCPTools=true (built-in research has no MCP tools) and invoke it via invoke_subagent(TypeName="atlas-scout", Model="${model}"), passing the question/task and root="${root}". ` +
        `For "what breaks if I change <symbol>", call faber-atlas impact first (call_mcp_tool ServerName="faber-atlas", ToolName="impact", root="${root}") before any grep or run_command. ` +
        `Handle named files/symbols, literals, local edits, and loaded context yourself — use Atlas before grep/glob, and reserve full-file read_file strictly for files you are editing (use brief/neighborhood or line ranges to explore).`;
      const routingMsg = hasHygiene ? `${baseRouting} ${HYGIENE_HOOK_REMINDER}` : baseRouting;
      return JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: routingMsg } }],
      });
    }

    const query = extractPromptKeywords(prompt);
    const map = query ? await loadFastMap(root, options.budgetMs, options.startScan) : undefined;
    const hits = query && map ? search(map, query, { limit: 8, specs: false }) : null;
    if (!hits || hits.hits.length === 0) {
      if (!hasHygiene) return '{}';
      return JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: `FaberSEP Atlas: ${HYGIENE_HOOK_REMINDER}` } }],
      });
    }

    const message = [
      renderSearch(hits),
      '',
      `FaberSEP Atlas structural matches for this request (project root: ${root}). ` +
        `Inspect exact lines with read_file, or call faber-atlas flow/impact (pass root="${root}") instead of broad grep searches.`,
      ...(hasHygiene ? ['', HYGIENE_HOOK_REMINDER] : []),
    ].join('\n');

    return JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: message } }],
    });
  } catch {
    return '{}';
  }
}
