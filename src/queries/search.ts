import type { CodeMap, FileRecord, SymbolNode } from '../model.js';
import { isTestFile } from './map.js';

/**
 * Fast structural search across symbols, files, entrypoints, and call/event/job references.
 * Gives an agent a 1-turn replacement for Grep when it does not know the exact symbol or file name yet.
 */

export interface SearchOptions {
  /** Maximum number of hits to return (default: 12). */
  limit?: number;
  /** Include test/spec files (default: false). */
  includeTests?: boolean;
  /** Restrict search to files under this folder prefix. */
  folder?: string;
}

export interface SearchHit {
  score: number;
  kind: string;
  label: string;
  file: string;
  lineStart: number;
  lineEnd: number;
  signature: string;
  entrypoints?: string[];
  roles?: string[];
  emits?: string[];
  queues?: string[];
  sends?: string[];
  calls?: string[];
}

export interface SearchResult {
  query: string;
  totalMatches: number;
  hits: SearchHit[];
}

/** Splits camelCase, PascalCase, snake_case, kebab-case, and regex/punctuation into lowercase terms. */
export function tokenize(text: string): string[] {
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const raw = spaced.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  return [...new Set(raw)];
}

/** Strips common regex metacharacters when a query comes from a Grep pattern. */
function cleanQuery(q: string): string {
  return q.replace(/[\\^$*+?()[\]{}|]/g, ' ').replace(/\s+/g, ' ').trim();
}

function summarizeCalls(sym: SymbolNode): Pick<SearchHit, 'emits' | 'queues' | 'sends' | 'calls'> {
  if (!sym.calls?.length) return {};
  const emits = new Set<string>();
  const queues = new Set<string>();
  const sends = new Set<string>();
  const calls = new Set<string>();
  for (const c of sym.calls) {
    if (c.kind === 'emits' && c.targetKey) emits.add(c.targetKey);
    else if (c.kind === 'queues' && c.targetKey) queues.add(c.targetKey);
    else if (c.kind === 'sends' && c.targetKey) sends.add(c.targetKey);
    else if (c.callee) calls.add(c.callee.replace(/^this\./, ''));
  }
  return {
    emits: emits.size ? [...emits] : undefined,
    queues: queues.size ? [...queues] : undefined,
    sends: sends.size ? [...sends] : undefined,
    calls: calls.size ? [...calls].slice(0, 6) : undefined,
  };
}

function scoreEntry(
  rawLower: string,
  terms: string[],
  label: string,
  name: string,
  file: string,
  signature: string,
  entrypoints: string[] | undefined,
  calls: SymbolNode['calls'],
): number {
  const labelLower = label.toLowerCase();
  const nameLower = name.toLowerCase();
  const fileLower = file.toLowerCase();
  const sigLower = signature.toLowerCase();
  const epLower = (entrypoints ?? []).join(' ').toLowerCase();
  const callKeysLower = (calls ?? [])
    .map((c) => `${c.targetKey ?? ''} ${c.callee} ${c.method}`)
    .join(' ')
    .toLowerCase();

  let score = 0;

  // Exact or substring matches on primary identifiers
  if (rawLower.length >= 2) {
    if (nameLower === rawLower || labelLower === rawLower) score += 220;
    else if (nameLower.includes(rawLower) || labelLower.includes(rawLower)) score += 110;
    if (epLower.includes(rawLower)) score += 95;
    if (callKeysLower.includes(rawLower)) score += 80;
    if (fileLower.includes(rawLower)) score += 55;
    if (sigLower.includes(rawLower)) score += 35;
  }

  // Token-level scoring across all structural fields
  if (terms.length > 0) {
    const nameTokens = new Set(tokenize(label));
    const fileTokens = new Set(tokenize(file));
    const epTokens = new Set(tokenize(epLower));
    const callTokens = new Set(tokenize(callKeysLower));
    const sigTokens = new Set(tokenize(signature));

    let matched = 0;
    for (const t of terms) {
      let termBest = 0;
      if (nameTokens.has(t)) termBest = Math.max(termBest, 40);
      else if (nameLower.includes(t)) termBest = Math.max(termBest, 28);
      if (epTokens.has(t) || epLower.includes(t)) termBest = Math.max(termBest, 35);
      if (callTokens.has(t) || callKeysLower.includes(t)) termBest = Math.max(termBest, 30);
      if (fileTokens.has(t) || fileLower.includes(t)) termBest = Math.max(termBest, 22);
      if (sigTokens.has(t) || sigLower.includes(t)) termBest = Math.max(termBest, 15);
      if (termBest > 0) {
        matched++;
        score += termBest;
      }
    }
    if (matched === 0) return 0;
    // Strong bonus when every query term is represented
    if (matched === terms.length && terms.length > 1) score += 50;
    else if (terms.length > 1) score = Math.round(score * (matched / terms.length));
  }

  return score;
}

export function search(map: CodeMap, query: string, options: SearchOptions = {}): SearchResult {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 50));
  const cleaned = cleanQuery(query);
  const rawLower = cleaned.toLowerCase();
  const terms = tokenize(cleaned);
  if (!rawLower && terms.length === 0) {
    return { query, totalMatches: 0, hits: [] };
  }

  const folderPrefix = options.folder ? options.folder.replace(/^\/+|\/+$/g, '') : undefined;
  const includeTests = options.includeTests === true || /\b(test|spec)\b/i.test(query);

  const hits: SearchHit[] = [];

  for (const record of map.files) {
    const testFile = isTestFile(record.path);
    if (testFile && !includeTests) continue;
    if (folderPrefix && record.path !== folderPrefix && !record.path.startsWith(`${folderPrefix}/`)) continue;

    let fileBest = 0;
    const visit = (sym: SymbolNode, owner?: string) => {
      const label = owner ? `${owner}.${sym.name}` : sym.name;
      const s = scoreEntry(rawLower, terms, label, sym.name, record.path, sym.signature, sym.entrypoints, sym.calls);
      if (s > 0) {
        const penalty = testFile ? 0.7 : 1;
        const kindBoost = sym.kind === 'method' || sym.kind === 'function' ? 1.08 : 1;
        const finalScore = Math.round(s * penalty * kindBoost);
        fileBest = Math.max(fileBest, finalScore);
        hits.push({
          score: finalScore,
          kind: sym.kind,
          label,
          file: record.path,
          lineStart: sym.lineStart,
          lineEnd: sym.lineEnd,
          signature: sym.signature,
          entrypoints: sym.entrypoints,
          roles: record.roles,
          ...summarizeCalls(sym),
        });
      }
      for (const m of sym.members ?? []) {
        visit(m, owner ? `${owner}.${sym.name}` : sym.name);
      }
    };

    for (const sym of record.symbols) {
      visit(sym);
    }

    // If no symbol in this file scored well, check file path itself
    if (fileBest < 40) {
      const fsScore = scoreEntry(rawLower, terms, pathBasename(record.path), pathBasename(record.path), record.path, '', undefined, undefined);
      if (fsScore > 0) {
        hits.push({
          score: Math.round(fsScore * (testFile ? 0.6 : 0.85)),
          kind: 'file',
          label: record.path,
          file: record.path,
          lineStart: 1,
          lineEnd: 1,
          signature: record.roles?.length ? `[${record.roles.join(', ')}]` : '(file)',
          roles: record.roles,
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.lineStart - b.lineStart);
  return {
    query,
    totalMatches: hits.length,
    hits: hits.slice(0, limit),
  };
}

function pathBasename(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(idx + 1) : p;
}

function formatEntrypoints(entrypoints: string[] | undefined, query: string, maxShow = 5): string {
  if (!entrypoints?.length) return '';
  if (entrypoints.length <= maxShow) return ` [${entrypoints.join(', ')}]`;
  const qLower = cleanQuery(query).toLowerCase();
  const qTerms = tokenize(qLower);
  const scored = entrypoints.map((ep, idx) => {
    const lower = ep.toLowerCase();
    let s = 0;
    if (qLower.length >= 2 && lower.includes(qLower)) s += 100;
    for (const t of qTerms) if (lower.includes(t)) s += 10;
    return { ep, s, idx };
  });
  scored.sort((a, b) => b.s - a.s || a.idx - b.idx);
  const shown = scored.slice(0, maxShow).map((x) => x.ep);
  const rest = entrypoints.length - shown.length;
  return ` [${shown.join(', ')}, +${rest} more]`;
}

export function renderSearch(result: SearchResult): string {
  if (result.hits.length === 0) {
    return `No structural matches for "${result.query}". Try broader keywords, map(zoom=0), or Read/Grep for literal text.`;
  }
  const lines: string[] = [
    `Atlas search "${result.query}" (${result.hits.length} of ${result.totalMatches} matches):`,
  ];
  for (const h of result.hits) {
    const loc = h.kind === 'file' ? h.file : `${h.file}:${h.lineStart}-${h.lineEnd}`;
    const ep = formatEntrypoints(h.entrypoints, result.query);
    const sig = h.signature ? ` — ${h.signature}` : '';
    lines.push(`- ${h.label} (${loc})${ep}${sig}`);
    const meta: string[] = [];
    if (h.emits?.length) meta.push(`emits: ${h.emits.join(', ')}`);
    if (h.queues?.length) meta.push(`queues: ${h.queues.join(', ')}`);
    if (h.sends?.length) meta.push(`sends: ${h.sends.join(', ')}`);
    if (h.calls?.length) meta.push(`calls: ${h.calls.join(', ')}`);
    if (meta.length) lines.push(`    ${meta.join(' | ')}`);
  }
  return lines.join('\n');
}
