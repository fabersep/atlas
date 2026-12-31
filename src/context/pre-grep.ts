import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectRootFrom } from '../mcp/server.js';
import { renderSearch, search, type SearchHit } from '../queries/search.js';
import { hookIndex, type HookIndex } from './fresh-index.js';
import { parseShellSearches, type SearchTool } from './shell-search.js';

/**
 * Claude Code PreToolUse hook for Grep (02/AC-24) and for the grep/rg searches in shell commands (02/AC-32).
 * Never blocks the search: runs a fast structural Atlas search for the same pattern and attaches matching
 * symbols, signatures, entrypoints, and call/event/job links as `additionalContext`.
 */

export interface PreToolUseInput {
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
}

const NON_CODE_EXTS = /\.(md|markdown|json|yaml|yml|toml|ini|env|txt|csv|tsv|sql|html|css|scss|svg|xml|lock|log|jsonl|sh|bash|zsh)$/i;

/** Resolves the project git root for the hook's cwd, or undefined outside any project (home folder or `/`). */
export function hookProjectRoot(cwd: unknown, userHome = os.homedir()): string | undefined {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) return undefined;
  const root = projectRootFrom(cwd);
  const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
  if (real(root) === real(userHome) || path.dirname(root) === root) return undefined;
  return root;
}

/** One code search: what it looks for and the folder that decides which project answers. */
interface CodeSearch {
  pattern: string;
  folder: string;
}

/** The existing folder a path operand points into; a glob counts up to its last plain folder. */
function folderOf(dir: string, operand: string): string | undefined {
  const plain = operand.replace(/[^/]*[*?[{].*$/, '');
  const target = path.resolve(dir, plain);
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) return undefined;
  return stat.isDirectory() ? target : path.dirname(target);
}

/** The search as a code search, or `undefined` when it only looks at documents, data or installed packages. */
function codeSearch(pattern: string, dir: string, paths: string[], globs: string[]): CodeSearch | undefined {
  if (globs.some((g) => !g.startsWith('!') && NON_CODE_EXTS.test(g))) return undefined;
  const code = paths.filter((p) => !NON_CODE_EXTS.test(p) && !/(^|\/)node_modules(\/|$)/.test(p));
  if (paths.length > 0 && code.length === 0) return undefined;
  const folders = code.map((p) => folderOf(dir, p));
  const folder = folders[0];
  return { pattern, folder: folder && folders.every((f) => f === folder) ? folder : dir };
}

/** The code searches a Grep or Bash call makes; none when the call is something else or not understood. */
function searchesOf(input: PreToolUseInput, userHome: string, tool: SearchTool | undefined): CodeSearch[] {
  const toolInput = input.tool_input ?? {};
  const text = (key: string) => (typeof toolInput[key] === 'string' ? (toolInput[key] as string).trim() : '');
  const cwd = input.cwd;
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return [];
  let found: Array<CodeSearch | undefined> = [];
  if (input.tool_name === 'Grep') {
    if (text('pattern')) found = [codeSearch(text('pattern'), cwd, text('path') ? [text('path')] : [], text('glob') ? [text('glob')] : [])];
  } else if (input.tool_name === 'Bash') {
    // Claude Code starts every handler for a command with `$`, whatever its `if`. A setup from before `--tool` cannot
    // tell its handlers apart, so it would get the same answer several times.
    if (!tool && /[$`]/.test(text('command'))) return [];
    found = parseShellSearches(text('command'), cwd, userHome)
      .filter((s) => !tool || s.tool === tool)
      .map((s) => codeSearch(s.pattern, s.dir, s.paths, s.globs));
  }
  return found.filter((s) => s !== undefined);
}

/** Words of a declaration around the searched name (`export function getUser`). */
const DECLARATION_WORDS = /\b(?:export|default|async|function|class|interface|type|enum|const|let|var|def|import|from|new|return|await|public|private|protected|static|void)\b/g;
const MAX_NAMES = 8;
const MAX_HITS = 6;
/** The score of a symbol, route, event or job whose name holds the searched name; weaker hits only share words with it. */
const NAME_SCORE = 110;

/** Written like code (`getUser`, `user_id`, `app.start`, `change-password`) rather than as an ordinary word. */
const CODE_NAME = /[a-z0-9][A-Z]|[A-Za-z0-9][_./:-][A-Za-z0-9]/;

/** The names a pattern looks for: its single words and, from longer text, the words written like code. */
export function searchedNames(pattern: string): string[] {
  const names = pattern.split(/\\?\|/).flatMap((part) => {
    const words = part
      .replace(/\\[bBsSwWdD<>]/g, ' ')
      .replace(/[\\^$*+?()[\]{}"'`=;,<>!]/g, ' ')
      .replace(DECLARATION_WORDS, ' ')
      .split(/\s+/)
      .map((w) => w.replace(/^[^A-Za-z0-9_]+|[^A-Za-z0-9_]+$/g, ''))
      .filter((w) => w.length >= 4 && w.length <= 60 && /[A-Za-z]{2}/.test(w));
    return words.length === 1 ? words : words.filter((w) => CODE_NAME.test(w));
  });
  return [...new Set(names)].slice(0, MAX_NAMES);
}

/** Whether a hit answers the search: a name written like code may be part of a longer one, an ordinary word must be the name. */
function answers(hit: SearchHit, name: string, totalMatches: number): boolean {
  // A field called `kind` or `name` says nothing about a search for that word.
  if (!CODE_NAME.test(name)) return hit.kind !== 'field' && hit.label.split('.').pop() === name;
  return hit.score >= (totalMatches > 200 ? 150 : NAME_SCORE);
}

/**
 * Enriches a Claude Code Grep call, or the `grep`/`rg` searches of a Bash command, with Atlas structural matches; never
 * throws or blocks. Neither a Grep call nor a Bash command is ever allowed, rewritten or
 * delayed by this hook, it only gets context, so the optional output hook can still wrap the same command.
 * `tool` keeps the handler to one search tool, so a command that starts several handlers is answered once.
 */
export async function preGrepEnrich(
  input: PreToolUseInput,
  userHome = os.homedir(),
  { tool, loadIndex = hookIndex }: { tool?: SearchTool; loadIndex?: (root: string, options: { readOnly: boolean }) => Promise<HookIndex | undefined> } = {},
): Promise<string> {
  try {
    const searches = searchesOf(input, userHome, tool).map((s) => ({ ...s, names: searchedNames(s.pattern) })).filter((s) => s.names.length > 0);
    if (searches.length === 0) return '{}';
    // One index per command: the project of the first search answers, and later searches in it join.
    const root = hookProjectRoot(searches[0].folder, userHome);
    if (!root) return '{}';
    const names = [...new Set(searches.filter((s, i) => i === 0 || hookProjectRoot(s.folder, userHome) === root).flatMap((s) => s.names))].slice(0, MAX_NAMES);

    const isOwn = root === hookProjectRoot(input.cwd, userHome);
    const index = await loadIndex(root, { readOnly: !isOwn });
    if (!index) return '{}';
    const perName = names.length === 1 ? 4 : 2;
    const hits = new Map<string, SearchHit>();
    let coverage: string | undefined;
    // Respect scoped path/folder when the agent explicitly narrowed its Grep target (avoid unrelated repo-wide noise).
    const scopedRel = path.relative(root, searches[0].folder).split(path.sep).join('/');
    const scopeFolder = searches.every((s) => s.folder === searches[0].folder) && scopedRel && scopedRel !== '.' && !scopedRel.startsWith('..') ? scopedRel : undefined;
    for (const name of names) {
      const result = search(index.map, name, { limit: perName, specs: false, ...(scopeFolder ? { folder: scopeFolder } : {}) });
      if (scopeFolder && result.coverage) coverage = result.coverage;
      for (const h of result.hits) {
        if (answers(h, name, result.totalMatches)) hits.set(`${h.file}:${h.lineStart}:${h.label}`, h);
      }
    }
    if (hits.size === 0) return '{}';
    const shown = [...hits.values()].slice(0, MAX_HITS);

    const additionalContext = [
      renderSearch({ query: names.join(' | '), totalMatches: hits.size, hits: shown, coverage }),
      ...(isOwn ? [] : [`Project of these matches: ${root}`]),
      ...(index.stale > 0
        ? [`Note: the Atlas index may be old (${index.stale} file${index.stale === 1 ? '' : 's'} changed since the last scan); run "faber-atlas scan" to refresh it.`]
        : []),
      'Tip: use mcp__faber-atlas__flow(symbol), impact(symbol), or read(file:line) instead of extra Grep/Read.',
    ].join('\n');

    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext,
      },
    });
  } catch {
    return '{}';
  }
}
