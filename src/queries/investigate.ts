import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap } from '../model.js';
import { estimateTokens } from '../tokens.js';
import { flow, impact, renderFlowTree, type FlowResult } from './flow.js';
import { isTestFile } from './map.js';
import { renderSearch, search, shownQuery, type SearchHit, type SearchResult } from './search.js';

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
  /** Set when parts of the pack were left out to stay within the budget: what was left out. */
  cut?: string;
}

const CALLABLE_KINDS = new Set(['function', 'method', 'constructor', 'getter', 'setter']);
const MAX_EXCERPT_LINES = 60;
/** A longer source line (minified code, a data blob) is cut, so one line cannot fill the budget. */
const MAX_LINE_CHARS = 200;
/** Room kept for the closing footer line when the whole text is cut to the budget. */
const FOOTER_CHARS = 70;
const CHARS_PER_TOKEN = 3.8;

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
): InvestigateExcerpt | undefined {
  let lines = fileCache.get(hit.file);
  if (lines === undefined) {
    const abs = path.join(root, hit.file);
    try {
      lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    } catch {
      lines = null;
    }
    fileCache.set(hit.file, lines);
  }
  if (!lines || lines.length === 0) return undefined;

  const start = Math.max(1, hit.lineStart);
  const rawEnd = hit.kind === 'file' ? Math.min(lines.length, start + 24) : Math.min(lines.length, Math.max(start, hit.lineEnd));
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

  const searchResult = search(map, query, { folder: options.folder, limit, includeTests });
  if (searchResult.hits.length === 0) {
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
  let usedTokens = estimateTokens(renderSearch(searchResult)) + 60;
  const relatedTests = findRelatedTests(map, searchResult.hits);
  if (relatedTests.length) {
    usedTokens += estimateTokens(relatedTests.join('\n')) + 20;
  }

  /** What the budget kept out while the pack is built. */
  const skipped = { chains: 0, excerpts: 0 };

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
      if (hasEdges(imp)) impactText = renderFlowTree(imp);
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

  // 2. Line-numbered source excerpts within remaining token budget
  const excerpts: InvestigateExcerpt[] = [];
  const covered = new Map<string, Array<[number, number]>>();
  const fileCache = new Map<string, string[] | null>();

  for (const hit of searchResult.hits) {
    const remaining = budget - usedTokens;
    const ranges = covered.get(hit.file) ?? [];
    const hitEnd = hit.kind === 'file' ? hit.lineStart + 24 : Math.max(hit.lineStart, hit.lineEnd);
    if (overlaps(ranges, hit.lineStart, hitEnd)) continue;
    // Too little is left for any excerpt: count it without reading the file.
    if (remaining < 80) {
      skipped.excerpts++;
      continue;
    }

    let maxLines = Math.min(MAX_EXCERPT_LINES, Math.max(8, Math.floor(remaining / 12)));
    let excerpt = readExcerpt(root, hit, maxLines, fileCache);
    // Shorten the excerpt until it fits what is left of the budget.
    while (excerpt && estimateTokens(excerpt.code) + 20 > remaining && maxLines > 2) {
      maxLines = Math.max(2, Math.floor(maxLines / 2));
      excerpt = readExcerpt(root, hit, maxLines, fileCache);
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
  };
  return fitToBudget(result, skipped);
}

/**
 * Drops the last excerpts, chains, related tests and hits, in that order, until the rendered pack fits its budget.
 * `cut` names them together with what was already `skipped` while the pack was built.
 */
function fitToBudget(result: InvestigateResult, skipped: { chains: number; excerpts: number }): InvestigateResult {
  const dropped = { excerpts: skipped.excerpts, chains: skipped.chains, tests: 0, hits: 0 };
  const describe = () => Object.entries(dropped).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what}`).join(', ');
  if (skipped.excerpts || skipped.chains) result.cut = describe();
  while (estimateTokens(renderUnclamped(result)) > result.budget) {
    if (result.excerpts.length) { result.excerpts.pop(); dropped.excerpts++; }
    else if (result.chains.length) { result.chains.pop(); dropped.chains++; }
    else if (result.relatedTests.length) { dropped.tests += result.relatedTests.length; result.relatedTests = []; }
    else if (result.search.hits.length > 1) { result.search = { ...result.search, hits: result.search.hits.slice(0, -1) }; dropped.hits++; }
    else break;
    result.cut = describe();
  }
  result.estimatedTokens = estimateTokens(renderInvestigate(result));
  return result;
}

function renderUnclamped(result: InvestigateResult): string {
  if (result.search.hits.length === 0) {
    const note = result.search.coverage ? `\n${result.search.coverage}` : '';
    return `No structural matches for "${shownQuery(result.query)}". Try broader keywords, map(zoom=0), or Grep/Read for literal text.${note}`;
  }

  const sections: string[] = [
    `## Matches\n${renderSearch(result.search)}`,
  ];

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
