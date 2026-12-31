import type { CodeMap, FileRecord, SymbolNode } from '../model.js';
import { isChainedCall } from '../packs/calls.js';
import { parseSearchQuery, stemWord, STOP_WORDS } from '../search/stemmer.js';
import { getTextIndex, queryTextIndex } from '../search/textIndex.js';
import { coverageNote } from './coverage.js';
import { folderFilter } from './folder.js';
import { isTestFile } from './map.js';
import { lookupSpecs, renderSpecs, type SpecLookup } from './specs.js';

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
  /** Look up rule and scenario IDs in the query (default: true). */
  specs?: boolean;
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
  /** One line naming unparsed or partial files when the answer may be incomplete because of them. */
  coverage?: string;
  /** Set when the query holds an ID a document declares; a query that is only an ID has no other hits. */
  specs?: SpecLookup;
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
    else if (c.callee && !isChainedCall(c)) calls.add(c.callee.replace(/^this\./, ''));
  }
  return {
    emits: emits.size ? [...emits] : undefined,
    queues: queues.size ? [...queues] : undefined,
    sends: sends.size ? [...sends] : undefined,
    calls: calls.size ? [...calls].slice(0, 6) : undefined,
  };
}

/** Extracts code-identifier-like words (camelCase, snake_case, dot.names) from a cleaned query. */
function extractIdentifiers(cleaned: string): string[] {
  const words = cleaned.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    if (/[a-z][A-Z]|_|\./.test(w) && w.length >= 4) {
      out.push(w.toLowerCase());
    }
  }
  return [...new Set(out)];
}

/** Words of a question that say nothing about code. They are left out only between other words, never inside a name. */
const QUESTION_WORDS = new Set((
  'a an the and or but if then than so as of to in on at by for from with without into out up about after before while during until ' +
  'how what when where why which who whom whose does do did done is are was were be been being am has have had having ' +
  'can could should would will shall may might must not no yes it its this that these those there here they them their we us our you your i me my mine he she his her ' +
  'some any all every each other others another both either neither only just also still even too very more most less least one ones same such own ' +
  'because since though although'
).split(' '));

/** Shorter words match whole name parts only: `log` is no part of `dialog`. */
const MIN_SUBSTRING_CHARS = 4;
/** Endings a word may have beyond its stem, so `deleted` finds `delete` and `executions` finds `execution`. */
const MAX_ENDING_CHARS = 4;

/** Points of a term found only among the called functions, or only in the signature. */
const CALL_POINTS = 26;
const SIGNATURE_POINTS = 15;
const MAX_PASSING_POINTS = 40;
/** Hits of one file shown before other files get their turn, so one class with ten similar methods does not fill the answer. */
const MAX_HITS_PER_FILE = 3;

/** One word of the query and the start its other forms share with it. */
interface Term {
  text: string;
  stem: string;
}

/** Cuts common English endings using the shared morphological stemmer. */
function stemOf(word: string): string {
  return stemWord(word);
}

function queryTerms(cleaned: string): Term[] {
  const words = cleaned.split(/\s+/).filter(Boolean);
  const isQuestionWord = (w: string) => {
    const parts = w.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return parts.length === 1 && (QUESTION_WORDS.has(parts[0]) || STOP_WORDS.has(parts[0]));
  };
  const telling = words.filter((w) => !isQuestionWord(w));
  return tokenize((telling.length ? telling : words).join(' ')).map((text) => ({ text, stem: stemOf(text) }));
}

/** A searched text with its words, split only when a term may be in it. */
class Field {
  private words?: string[];
  readonly lower: string;

  constructor(private readonly text: string) {
    this.lower = text.toLowerCase();
  }

  /** `exact` for the word itself, `form` for another form of it, `part` inside a longer word. */
  match(term: Term, isOnlyTerm: boolean): 'exact' | 'form' | 'part' | undefined {
    if (!this.lower.includes(term.stem)) return undefined;
    this.words ??= tokenize(this.text);
    if (this.words.includes(term.text)) return 'exact';
    if (term.stem.length >= 4 && this.words.some((w) => w.startsWith(term.stem) && w.length <= term.stem.length + MAX_ENDING_CHARS)) return 'form';
    return (isOnlyTerm || term.text.length >= MIN_SUBSTRING_CHARS) && this.lower.includes(term.text) ? 'part' : undefined;
  }
}

interface Entry {
  label: string;
  name: string;
  signature: string;
  entrypoints?: string[];
  calls?: SymbolNode['calls'];
}

/** How well an entry matches: points for the whole query and its identifiers, and points per term before weighting. */
interface EntryScore {
  phrase: number;
  terms: Uint8Array;
  /** A large function counts as a full match only when a name, path, route or event holds a term. */
  canBeFull: boolean;
}

function scoreEntry(rawLower: string, terms: Term[], identifiers: string[], entry: Entry, file: Field): EntryScore | undefined {
  const callList = entry.calls ?? [];
  const label = new Field(entry.label);
  const signature = new Field(entry.signature);
  const entrypoints = new Field((entry.entrypoints ?? []).join(' '));
  const targetKeys = new Field(callList.flatMap((c) => c.targetKey ?? []).join(' '));
  // The text of a call chain holds whole statements, comments included; only the name of its last call is searched.
  const callKeys = new Field(callList.map((c) => (/\s/.test(c.callee) || isChainedCall(c) ? c.method : `${c.callee} ${c.method}`)).join(' '));
  const nameLower = entry.name.toLowerCase();

  // Exact or substring matches on primary identifiers
  let phrase = 0;
  if (rawLower.length >= 2) {
    if (nameLower === rawLower || label.lower === rawLower) phrase += 220;
    else if (label.lower.includes(rawLower)) phrase += 110;
    if (entrypoints.lower.includes(rawLower)) phrase += 95;
    if (targetKeys.lower.includes(rawLower)) phrase += 85;
    else if (callKeys.lower.includes(rawLower)) phrase += callList.length > 20 ? 30 : 75;
    if (file.lower.includes(rawLower)) phrase += 55;
    if (signature.lower.includes(rawLower)) phrase += 35;
  }

  // Exact identifier word matches inside multi-word queries (e.g. "what breaks if staticErrorWorkflowId changes")
  if (rawLower.includes(' ')) {
    for (const id of identifiers) {
      if (nameLower === id || label.lower === id) phrase += 200;
      else if (id.length >= 6 && label.lower.includes(id)) phrase += 95;
      if (entrypoints.lower.includes(id)) phrase += 80;
    }
  }

  // Scale down generic call-list weight for very large "god functions" (100+ calls)
  // so they do not match every multi-word query solely via their callee list.
  const callWeight = callList.length <= 15 ? CALL_POINTS : Math.min(SIGNATURE_POINTS, Math.max(6, Math.round((CALL_POINTS * 15) / callList.length)));
  const isOnlyTerm = terms.length === 1;
  const points = new Uint8Array(terms.length);
  let hasMatch = false;
  let hasPrimary = false;
  terms.forEach((term, i) => {
    const inName = label.match(term, isOnlyTerm);
    const primary = Math.max(
      inName === 'exact' ? 40 : inName === 'form' ? 34 : inName ? 28 : 0,
      entrypoints.match(term, isOnlyTerm) ? 35 : 0,
      targetKeys.match(term, isOnlyTerm) ? 30 : 0,
      file.match(term, isOnlyTerm) ? 22 : 0,
    );
    const best = Math.max(primary, primary < callWeight && callKeys.match(term, isOnlyTerm) ? callWeight : 0, primary < SIGNATURE_POINTS && signature.match(term, isOnlyTerm) ? SIGNATURE_POINTS : 0);
    points[i] = best;
    hasMatch ||= best > 0;
    hasPrimary ||= primary > 0;
  });
  // A name in another script has no terms, only the phrase.
  return hasMatch || (terms.length === 0 && phrase > 0) ? { phrase, terms: points, canBeFull: callList.length <= 20 || hasPrimary } : undefined;
}

/** Weights around 1 for the terms: a word found in few files says more than one found everywhere. Zero-DF terms get 0. */
function termWeights(filesWithTerm: number[], fileCount: number): number[] {
  const rarity = filesWithTerm.map((n) => (n === 0 ? 0 : Math.sqrt(Math.log(1 + fileCount / n))));
  const active = rarity.filter((r) => r > 0);
  const mean = active.length ? active.reduce((a, b) => a + b, 0) / active.length : 1;
  return rarity.map((r) => (r > 0 && mean > 0 ? r / mean : 0));
}

function totalScore(score: EntryScore, weights: number[]): number {
  let sum = score.phrase;
  let passing = 0;
  let matchedWeight = 0;
  let activeWeight = 0;
  let activeTerms = 0;
  let isFull = score.canBeFull;
  score.terms.forEach((points, i) => {
    const w = weights[i];
    if (w === 0) return;
    activeTerms++;
    activeWeight += w;
    if (points === CALL_POINTS || points <= SIGNATURE_POINTS) passing += points * w;
    else sum += points * w;
    if (points > 0) matchedWeight += w;
    else isFull = false;
  });
  // A long function touches many words in passing; together they count about as much as one name.
  sum += Math.min(passing, MAX_PASSING_POINTS);
  if (activeTerms <= 1 || activeWeight === 0) return sum;
  // Strong bonus when every active query term is represented; otherwise the share of active query weight that matched counts.
  if (matchedWeight >= activeWeight - 1e-9) return isFull ? sum + 50 : sum;
  return sum * Math.sqrt(matchedWeight / activeWeight);
}

export function search(map: CodeMap, query: string, options: SearchOptions = {}): SearchResult {
  const found = options.specs === false ? undefined : lookupSpecs(map, query);
  const result: SearchResult = found ? { ...findHits(map, found.rest, options), query, specs: found.specs } : findHits(map, query, options);
  const coverage = coverageNote(map, options.folder);
  return coverage ? { ...result, coverage } : result;
}

/** The best hits, with at most `MAX_HITS_PER_FILE` of a file while other files have hits left; `sorted` has the best first. */
function pickHits<T extends SearchHit>(sorted: T[], limit: number): T[] {
  const perFile = new Map<string, number>();
  const later: T[] = [];
  const picked: T[] = [];
  for (const hit of sorted) {
    if (picked.length === limit) break;
    const count = perFile.get(hit.file) ?? 0;
    perFile.set(hit.file, count + 1);
    if (count < MAX_HITS_PER_FILE) picked.push(hit);
    else if (later.length < limit) later.push(hit);
  }
  return [...picked, ...later].slice(0, limit);
}

/** Cached O(1) symbol lookup for enriching BM25F full-text hits with call/emit/queue metadata. */
const symbolLookupCache = new WeakMap<CodeMap, Map<string, SymbolNode>>();

function getSymbolLookup(map: CodeMap): Map<string, SymbolNode> {
  let lookup = symbolLookupCache.get(map);
  if (lookup) return lookup;
  lookup = new Map();
  for (const record of map.files) {
    const visit = (sym: SymbolNode, owner?: string) => {
      const label = owner ? `${owner}.${sym.name}` : sym.name;
      lookup!.set(`${record.path}#${label}:${sym.lineStart}`, sym);
      for (const m of sym.members ?? []) visit(m, label);
    };
    for (const sym of record.symbols) visit(sym);
  }
  symbolLookupCache.set(map, lookup);
  return lookup;
}

/** True when a query genuinely asks for tests/specs rather than prose like "press the test button". */
function queryAsksForTests(query: string): boolean {
  return /\b(?:tests|specs|unit\s+test|test\s+file|test\s+suite|spec\s+file|jest|vitest|pytest|mocha|mock|mocks)\b|\.(?:test|spec)\b/i.test(query);
}

function findHits(map: CodeMap, query: string, options: SearchOptions): SearchResult {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 50));
  const cleaned = cleanQuery(query);
  const rawLower = cleaned.toLowerCase();
  const terms = queryTerms(cleaned);
  const identifiers = extractIdentifiers(cleaned);
  if (!rawLower && terms.length === 0) {
    return { query, totalMatches: 0, hits: [] };
  }

  const inFolder = folderFilter(options.folder);
  const includeTests = options.includeTests === true || queryAsksForTests(query);

  // Fast path (v2): when the full-text BM25F inverted index is attached, use it for <10ms hybrid retrieval
  // across symbol names, signatures, entrypoints, throws, roles, comments, string literals, and full bodies!
  const textIndex = getTextIndex(map);
  if (textIndex) {
    const { hits: textHits, totalMatches } = queryTextIndex(textIndex, query, {
      folder: options.folder ? inFolder : undefined,
      includeTests,
      limit: Math.max(limit * 6, 80),
    });
    const symLookup = getSymbolLookup(map);
    const parsed = parseSearchQuery(query);

    const mapped: SearchHit[] = textHits.map((th) => {
      const ch = th.chunk;
      const sym = ch.kind === 'file' ? undefined : symLookup.get(`${ch.file}#${ch.label}:${ch.lineStart}`);
      const lblLower = ch.label.toLowerCase();
      const shortName = lblLower.includes('.') ? lblLower.slice(lblLower.lastIndexOf('.') + 1) : lblLower;

      // Scale BM25F score onto Atlas's established integer score range (exact name >= 220, substring >= 110)
      let score = Math.round(th.score * 6);
      if (parsed.rawLower.length >= 2) {
        if (shortName === parsed.rawLower || lblLower === parsed.rawLower) score = Math.max(score, 260);
        else if (lblLower.includes(parsed.rawLower)) score = Math.max(score, 130);
        if (ch.entrypoints?.some((e) => e.toLowerCase().includes(parsed.rawLower))) score = Math.max(score, 140);
      }
      if (sym?.name === cleaned) score += 60;

      return {
        score,
        kind: ch.kind,
        label: ch.label,
        file: ch.file,
        lineStart: ch.lineStart,
        lineEnd: ch.lineEnd,
        signature: ch.signature,
        ...(ch.entrypoints?.length ? { entrypoints: ch.entrypoints } : {}),
        ...(ch.roles?.length ? { roles: ch.roles } : {}),
        ...(sym ? summarizeCalls(sym) : {}),
      };
    });

    mapped.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.lineStart - b.lineStart);
    return {
      query,
      totalMatches,
      hits: pickHits(mapped, limit),
    };
  }

  /** Fallback structural scan for synthetic in-memory CodeMaps created without a text index. */
  const found: Array<{ record: FileRecord; own?: EntryScore; symbols: Array<{ sym: SymbolNode; label: string; score: EntryScore }> }> = [];
  const filesWithTerm = terms.map(() => 0);
  let fileCount = 0;

  for (const record of map.files) {
    if (isTestFile(record.path) && !includeTests) continue;
    if (!inFolder(record.path)) continue;
    fileCount++;

    const file = new Field(record.path);
    const symbols: (typeof found)[number]['symbols'] = [];
    const visit = (sym: SymbolNode, owner?: string) => {
      const label = owner ? `${owner}.${sym.name}` : sym.name;
      const extraMeta = [...(sym.entrypoints ?? []), ...(sym.throws ?? []), ...(record.roles ?? [])];
      const score = scoreEntry(rawLower, terms, identifiers, { ...sym, label, entrypoints: extraMeta.length ? extraMeta : undefined }, file);
      if (score) symbols.push({ sym, label, score });
      for (const m of sym.members ?? []) visit(m, label);
    };
    for (const sym of record.symbols) visit(sym);

    const base = pathBasename(record.path);
    const own = scoreEntry(rawLower, terms, identifiers, { label: base, name: base, signature: '', entrypoints: record.roles }, file);
    if (!own && symbols.length === 0) continue;
    found.push({ record, own, symbols });
    terms.forEach((_, i) => {
      if (own?.terms[i] || symbols.some((s) => s.score.terms[i] > 0)) filesWithTerm[i]++;
    });
  }

  const weights = termWeights(filesWithTerm, fileCount);
  const hits: Array<SearchHit & { sym?: SymbolNode }> = [];
  for (const { record, own, symbols } of found) {
    const testFile = isTestFile(record.path);
    let fileBest = 0;
    for (const { sym, label, score } of symbols) {
      const penalty = testFile ? 0.7 : 1;
      // `WorkflowService` means the class of that name before the fields and methods that hold or return it.
      const kindBoost = sym.kind === 'method' || sym.kind === 'function' ? 1.08 : sym.kind === 'field' ? 0.8 : 1;
      const finalScore = Math.round((totalScore(score, weights) + (sym.name === cleaned ? 60 : 0)) * penalty * kindBoost);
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
        sym,
      });
    }

    // If no symbol in this file scored well, check file path itself
    if (own && fileBest < 40) {
      hits.push({
        score: Math.round(totalScore(own, weights) * (testFile ? 0.6 : 0.85)),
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

  hits.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.lineStart - b.lineStart);
  return {
    query,
    totalMatches: hits.length,
    hits: pickHits(hits, limit).map(({ sym, ...hit }) => (sym ? { ...hit, ...summarizeCalls(sym) } : hit)),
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

const MAX_SHOWN_QUERY = 200;

/** The query as an answer repeats it: a very long one is cut, so it cannot push out the rest of the answer. */
export function shownQuery(query: string): string {
  return query.length > MAX_SHOWN_QUERY ? `${query.slice(0, MAX_SHOWN_QUERY)}...` : query;
}

export function renderSearch(result: SearchResult): string {
  const note = result.coverage ? `\n${result.coverage}` : '';
  const specs = result.specs ? renderSpecs(result.specs) : '';
  if (specs && result.hits.length === 0) return specs + note;
  if (result.hits.length === 0) {
    return `No structural matches for "${shownQuery(result.query)}". Try broader keywords, map(zoom=0), or Read/Grep for literal text.${note}`;
  }
  const lines: string[] = [
    ...(specs ? [specs, ''] : []),
    `Atlas search "${shownQuery(result.query)}" (${result.hits.length} of ${result.totalMatches} matches):`,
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
  return lines.join('\n') + note;
}
