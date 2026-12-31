import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap } from '../model.js';
import { CHARS_PER_TOKEN, estimateTokens } from '../tokens.js';
import { flow, impact, renderFlowTree, type FlowResult } from './flow.js';
import { isTestFile } from './map.js';
import { renderSearch, search, shownQuery, type SearchHit, type SearchResult } from './search.js';
import { findBestLineInFile } from '../search/textIndex.js';
import { renderSpecLine, renderSpecs, SHOWN, specLinesFor, type SpecLine, type SpecLookup, type SpecMatch } from './specs.js';

/**
 * One-call deterministic context pack (`investigate`, Feature 03 FR-02).
 * Combines structural search hits, non-trivial flow/impact chains, token-budgeted
 * line-numbered source excerpts, and related test file pointers in a single call.
 */

export interface InvestigateOptions {
  /** Token budget for the full rendered pack (default: 3000, clamped to 400..16000). */
  budget?: number;
  /** Optional subfolder prefix to restrict search. */
  folder?: string;
  /** Maximum number of search hits to consider (default: 8, clamped to 1..20). */
  limit?: number;
  /** Maximum flow/impact traversal depth (default: 2, clamped to 1..5). */
  depth?: number;
  /** Include test/spec files in search and chains (default: false). */
  includeTests?: boolean;
}

export interface InvestigateChain {
  symbol: string;
  flowText?: string;
  impactText?: string;
}

export interface InvestigateExcerpt {
  file: string;
  label: string;
  lineStart: number;
  lineEnd: number;
  truncated: boolean;
  code: string;
}

export interface InvestigateResult {
  query: string;
  budget: number;
  estimatedTokens: number;
  search: SearchResult;
  chains: InvestigateChain[];
  excerpts: InvestigateExcerpt[];
  relatedTests: string[];
  /** The spec lines, files and tests of the IDs in the query. */
  specs?: SpecLookup;
  /** Spec lines that name the files found. */
  specLines?: SpecLine[];
  /** Set when parts of the pack were left out to stay within the budget: what was left out. */
  cut?: string;
}

const CALLABLE_KINDS = new Set(['function', 'method', 'constructor', 'getter', 'setter']);
const MAX_EXCERPT_LINES = 60;
const MAX_SPEC_LINES = 5;
/** A longer source line (minified code, a data blob) is cut, so one line cannot fill the budget. */
const MAX_LINE_CHARS = 200;
/** Room kept for the closing footer line when the whole text is cut to the budget. */
const FOOTER_CHARS = 70;

function hasEdges(res: FlowResult): boolean {
  return res.roots.some((r) => r.children.length > 0);
}

function chainQueryForHit(hit: SearchHit): string | undefined {
  if (CALLABLE_KINDS.has(hit.kind)) return `${hit.file}#${hit.label}`;
  if (hit.kind === 'class') return hit.label;
  return undefined;
}

function findRelatedTests(map: CodeMap, hits: SearchHit[], maxTests = 6): string[] {
  const matchedFiles = new Set(hits.map((h) => h.file));
  const stems = new Set<string>();
  for (const file of matchedFiles) {
    const base = path.posix.basename(file).replace(/\.[^.]+$/, '').toLowerCase();
    if (base.length >= 4 && base !== 'index') stems.add(base);
  }
  const scored: Array<{ path: string; score: number }> = [];
  for (const record of map.files) {
    if (!isTestFile(record.path)) continue;
    let score = 0;
    for (const imp of record.imports) {
      if (imp.kind === 'file' && imp.target && matchedFiles.has(imp.target)) {
        score += 3;
      }
    }
    const lower = record.path.toLowerCase();
    for (const stem of stems) {
      if (lower.includes(stem)) score += 1;
    }
    if (score > 0) scored.push({ path: record.path, score });
  }
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return scored.slice(0, maxTests).map((s) => s.path);
}

function overlaps(ranges: Array<[number, number]>, start: number, end: number): boolean {
  return ranges.some(([s, e]) => start <= e && end >= s);
}

function readExcerpt(
  root: string,
  hit: SearchHit,
  maxLines: number,
  fileCache: Map<string, string[] | null>,
  query?: string,
): InvestigateExcerpt | undefined {
  let lines = fileCache.get(hit.file);
  if (lines === undefined) {
    const abs = path.join(root, hit.file);
    try {
      // The scan follows no links, so a file that is one now (or is under one) was replaced after it: not read.
      // A damaged index can also name a path outside the project, which is never read.
      const realRoot = fs.realpathSync(root);
      const real = fs.realpathSync(abs);
      const isScannedFile = real === path.join(realRoot, hit.file) && real.startsWith(realRoot + path.sep);
      lines = isScannedFile ? fs.readFileSync(abs, 'utf8').split(/\r?\n/) : null;
    } catch {
      lines = null;
    }
    fileCache.set(hit.file, lines);
  }
  if (!lines || lines.length === 0) return undefined;

  let start = Math.max(1, hit.lineStart);
  let rawEnd = hit.kind === 'file' ? Math.min(lines.length, start + 24) : Math.min(lines.length, Math.max(start, hit.lineEnd));
  // For file-level hits, center the excerpt on the best matching line instead of dumping top-of-file imports.
  if (hit.kind === 'file' && query && lines.length > 25) {
    const best = findBestLineInFile(lines, query);
    if (best > 1) {
      start = Math.max(1, best - 4);
      rawEnd = Math.min(lines.length, start + Math.min(maxLines, 28) - 1);
    }
  }
  const totalLines = rawEnd - start + 1;
  const end = totalLines > maxLines ? start + maxLines - 1 : rawEnd;
  const truncated = end < rawEnd;

  const formatted: string[] = [];
  let hasLongLine = false;
  for (let ln = start; ln <= end; ln++) {
    const text = lines[ln - 1] ?? '';
    hasLongLine ||= text.length > MAX_LINE_CHARS;
    formatted.push(`${ln}: ${text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}... (+${text.length - MAX_LINE_CHARS} chars)` : text}`);
  }
  if (truncated) {
    formatted.push(`... (${rawEnd - end} more lines)`);
  }
  return {
    file: hit.file,
    label: hit.label,
    lineStart: start,
    lineEnd: end,
    truncated: truncated || hasLongLine,
    code: formatted.join('\n'),
  };
}

/** The tests and files linked to the IDs of the query, as places to read: tests first. */
function linkedHits(specs: SpecLookup, limit: number): SearchHit[] {
  const at = (kind: string, label: string, file: string, lineStart: number, lineEnd: number): SearchHit => ({ score: 0, kind, label, file, lineStart, lineEnd, signature: '' });
  const tests = specs.matches.flatMap((m) => m.tests.map((t) => at('test', t.name, t.file, t.lineStart, t.lineEnd)));
  const files = specs.matches.flatMap((m) => m.files.filter((f) => f.state === 'file').map((f) => at('file', f.path, f.path, 1, 1)));
  return [...tests, ...files].slice(0, limit);
}

export function investigate(
  map: CodeMap,
  root: string,
  query: string,
  options: InvestigateOptions = {},
): InvestigateResult {
  const budget = Math.max(400, Math.min(options.budget ?? 3000, 16000));
  const limit = Math.max(1, Math.min(options.limit ?? 8, 20));
  const depth = Math.max(1, Math.min(options.depth ?? 2, 5));
  const includeTests = options.includeTests === true;

  // The spec part has its own section, so it is taken out of the search part.
  const { specs, ...searchResult } = search(map, query, { folder: options.folder, limit, includeTests });
  if (searchResult.hits.length === 0 && !specs) {
    const empty: InvestigateResult = {
      query,
      budget,
      estimatedTokens: 0,
      search: searchResult,
      chains: [],
      excerpts: [],
      relatedTests: [],
    };
    empty.estimatedTokens = estimateTokens(renderInvestigate(empty));
    return empty;
  }

  // 40 tokens for headings and the footer, 20 for the line that says what was cut.
  let usedTokens = (searchResult.hits.length ? estimateTokens(renderSearch(searchResult)) : 0) + 60;
  const relatedTests = findRelatedTests(map, searchResult.hits);
  if (relatedTests.length) {
    usedTokens += estimateTokens(relatedTests.join('\n')) + 20;
  }

  /** What the budget kept out while the pack is built. */
  const skipped = { chains: 0, excerpts: 0, specs: 0 };

  // 1. Flow / impact chains for up to top 3 distinct callable symbols (within ~35% of budget)
  const chains: InvestigateChain[] = [];
  const chainBudget = Math.max(250, Math.floor(budget * 0.35));
  let chainTokens = 0;
  const seenChainKeys = new Set<string>();

  for (const hit of searchResult.hits) {
    if (chains.length + skipped.chains >= 3) break;
    const symQuery = chainQueryForHit(hit);
    if (!symQuery || seenChainKeys.has(symQuery)) continue;
    seenChainKeys.add(symQuery);

    let flowText: string | undefined;
    let impactText: string | undefined;
    try {
      const f = flow(map, symQuery, { depth, includeTests });
      if (hasEdges(f)) flowText = renderFlowTree(f);
    } catch {
      // Not in flow graph
    }
    try {
      const imp = impact(map, symQuery, { depth, includeTests });
      if (hasEdges(imp)) {
        const tree = renderFlowTree(imp);
        const possible = imp.possibleCallers?.length
          ? `\nPossible callers (untyped): ${imp.possibleCallers.slice(0, 4).map((c) => `${c.label} (${c.file}:${c.line})`).join(', ')}${imp.possibleCallers.length > 4 ? `, +${imp.possibleCallers.length - 4} more` : ''}`
          : '';
        impactText = tree + possible;
      }
    } catch {
      // Not in flow graph
    }
    if (!flowText && !impactText) continue;

    const cost = estimateTokens((flowText ?? '') + (impactText ?? '')) + 24;
    // After the first chain that does not fit, the rest are only counted.
    if (skipped.chains > 0 || (chainTokens + cost > chainBudget && chains.length > 0) || usedTokens + cost > budget) {
      skipped.chains++;
      continue;
    }

    chains.push({ symbol: hit.label, ...(flowText ? { flowText } : {}), ...(impactText ? { impactText } : {}) });
    chainTokens += cost;
    usedTokens += cost;
  }

  // 2. Spec lines: those of the IDs asked for, and those that name the files found
  if (specs) usedTokens += estimateTokens(renderSpecs(specs));
  const specLines: SpecLine[] = [];
  for (const line of specLinesFor(map, [...new Set(searchResult.hits.map((h) => h.file))], MAX_SPEC_LINES)) {
    if (specs?.matches.some((m) => m.id === line.id && m.feature === line.feature)) continue;
    const cost = estimateTokens(renderSpecLine(line)) + 1;
    if (skipped.specs > 0 || usedTokens + cost > budget) {
      skipped.specs++;
      continue;
    }
    specLines.push(line);
    usedTokens += cost;
  }

  // 3. Line-numbered source excerpts within remaining token budget
  const excerpts: InvestigateExcerpt[] = [];
  const covered = new Map<string, Array<[number, number]>>();
  const fileCache = new Map<string, string[] | null>();

  for (const hit of [...(specs ? linkedHits(specs, limit) : []), ...searchResult.hits]) {
    const remaining = budget - usedTokens;
    const ranges = covered.get(hit.file) ?? [];
    const hitEnd = hit.kind === 'file' ? hit.lineStart + 24 : Math.max(hit.lineStart, hit.lineEnd);
    if (overlaps(ranges, hit.lineStart, hitEnd)) continue;
    // Too little is left for any excerpt, or a spec line, which goes first, did not fit: count it without reading the file.
    if (remaining < 80 || skipped.specs > 0) {
      skipped.excerpts++;
      continue;
    }

    let maxLines = Math.min(MAX_EXCERPT_LINES, Math.max(8, Math.floor(remaining / 12)));
    let excerpt = readExcerpt(root, hit, maxLines, fileCache, query);
    // Shorten the excerpt until it fits what is left of the budget.
    while (excerpt && estimateTokens(excerpt.code) + 20 > remaining && maxLines > 2) {
      maxLines = Math.max(2, Math.floor(maxLines / 2));
      excerpt = readExcerpt(root, hit, maxLines, fileCache, query);
    }
    if (!excerpt) continue;

    const cost = estimateTokens(excerpt.code) + 20;
    if (cost > remaining) {
      skipped.excerpts++;
      continue;
    }

    excerpts.push(excerpt);
    ranges.push([excerpt.lineStart, excerpt.lineEnd]);
    covered.set(hit.file, ranges);
    usedTokens += cost;
  }

  const result: InvestigateResult = {
    query,
    budget,
    estimatedTokens: 0,
    search: searchResult,
    chains,
    excerpts,
    relatedTests,
    ...(specs ? { specs } : {}),
    ...(specLines.length ? { specLines } : {}),
  };
  return fitToBudget(result, skipped);
}

/**
 * Drops the last excerpts, spec lines, chains, related tests and hits, in that order, until the rendered pack fits its budget.
 * `cut` names them together with what was already `skipped` while the pack was built.
 */
function fitToBudget(result: InvestigateResult, skipped: { chains: number; excerpts: number; specs: number }): InvestigateResult {
  const dropped = { excerpts: skipped.excerpts, 'spec entries': skipped.specs, chains: skipped.chains, tests: 0, hits: 0 };
  const describe = () => Object.entries(dropped).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what}`).join(', ');
  if (skipped.excerpts || skipped.specs || skipped.chains) result.cut = describe();
  let specEntries = 0;
  while (estimateTokens(renderUnclamped(result)) > result.budget) {
    if (result.excerpts.length) { result.excerpts.pop(); dropped.excerpts++; }
    else if ((specEntries = dropSpecPart(result))) dropped['spec entries'] += specEntries;
    else if (result.chains.length) { result.chains.pop(); dropped.chains++; }
    else if (result.relatedTests.length) { dropped.tests += result.relatedTests.length; result.relatedTests = []; }
    else if (result.search.hits.length > 1) { result.search = { ...result.search, hits: result.search.hits.slice(0, -1) }; dropped.hits++; }
    else {
      result.cut = [describe(), 'the end of the text'].filter(Boolean).join(', ');
      break;
    }
    result.cut = describe();
  }
  result.estimatedTokens = estimateTokens(renderInvestigate(result));
  return result;
}

/**
 * Drops one part of the spec section, the least needed first, and returns how many entries that left out (0 when only
 * the first spec line, or the only note, remains). A list longer than its shown part is cut below that part at once.
 */
function dropSpecPart(result: InvestigateResult): number {
  if (result.specLines?.length) {
    result.specLines = result.specLines.length > 1 ? result.specLines.slice(0, -1) : undefined;
    return 1;
  }
  const { specs } = result;
  if (!specs) return 0;
  const shorter = <T>(list: T[], shown: number): T[] => list.slice(0, Math.min(list.length, shown) - 1);
  const { matches, unlinked, notes } = specs;
  if (unlinked.length) {
    result.specs = { ...specs, unlinked: shorter(unlinked, SHOWN.links) };
    return unlinked.length - result.specs.unlinked.length;
  }
  if (matches.length > 1) {
    result.specs = { ...specs, matches: shorter(matches, SHOWN.matches) };
    return matches.length - result.specs.matches.length;
  }
  if (notes.length > 1) {
    result.specs = { ...specs, notes: notes.slice(0, -1) };
    return 1;
  }
  const [match] = matches;
  if (!match) return 0;
  const part = match.places.length > 1 ? 'places' : match.files.length > match.tests.length ? 'files' : 'tests';
  if (!match[part].length) return 0;
  const left = { ...match, [part]: shorter<unknown>(match[part], part === 'places' ? SHOWN.places : SHOWN.links) } as SpecMatch;
  result.specs = { ...specs, matches: [left] };
  return match[part].length - left[part].length;
}

function renderUnclamped(result: InvestigateResult): string {
  if (result.search.hits.length === 0 && !result.specs) {
    const note = result.search.coverage ? `\n${result.search.coverage}` : '';
    return `No structural matches for "${shownQuery(result.query)}". Try broader keywords, map(zoom=0), or Grep/Read for literal text.${note}`;
  }

  const sections: string[] = [];
  if (result.search.hits.length > 0) sections.push(`## Matches\n${renderSearch(result.search)}`);
  if (result.specs || result.specLines?.length) {
    const spec = [...(result.specs ? [renderSpecs(result.specs)] : []), ...(result.specLines ?? []).map(renderSpecLine)];
    if (result.search.hits.length === 0 && result.search.coverage) spec.push(result.search.coverage);
    sections.push(`## Specs\n${spec.join('\n')}`);
  }

  if (result.chains.length > 0) {
    const chainLines: string[] = ['## Chains'];
    for (const c of result.chains) {
      if (c.flowText) chainLines.push(`### Flow: ${c.symbol}\n${c.flowText}`);
      if (c.impactText) chainLines.push(`### Impact: ${c.symbol}\n${c.impactText}`);
    }
    sections.push(chainLines.join('\n\n'));
  }

  if (result.excerpts.length > 0) {
    const exLines: string[] = ['## Code Excerpts'];
    for (const ex of result.excerpts) {
      exLines.push(`### ${ex.label} (${ex.file}:${ex.lineStart}-${ex.lineEnd})\n\`\`\`\n${ex.code}\n\`\`\``);
    }
    sections.push(exLines.join('\n\n'));
  }

  if (result.relatedTests.length > 0) {
    sections.push(`## Related Tests\n${result.relatedTests.map((t) => `- ${t}`).join('\n')}`);
  }

  if (result.cut) sections.push(`(cut to fit the ${result.budget}-token budget: left out ${result.cut})`);

  const body = sections.join('\n\n');
  return `${body}\n\n(investigate pack: ~${estimateTokens(body)}/${result.budget} tokens)`;
}

/** The rendered pack for the CLI and MCP; never over the budget: text still too long is cut, and the cut is said. */
export function renderInvestigate(result: InvestigateResult): string {
  const text = renderUnclamped(result);
  const limit = Math.floor(result.budget * CHARS_PER_TOKEN);
  if (text.length <= limit) return text;
  const marker = `\n... (cut to fit the ${result.budget}-token budget)`;
  return `${text.slice(0, limit - FOOTER_CHARS - marker.length)}${marker}`;
}
