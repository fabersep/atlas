import type { CodeMap, SpecPathState, TestName } from '../model.js';
import { isFeature, plainPath, specRefs, specScope, type SpecRef, type SpecScope } from '../packs/specIds.js';

/**
 * Links between specs, code and tests (Feature 06), only from what documents and test names state. An ID belongs to
 * its feature folder (or its document), so equal IDs of two features never mix, and an unclear test name is listed
 * with its candidates instead of being linked.
 */

export interface SpecPlace {
  file: string;
  lineStart: number;
  lineEnd: number;
  text: string;
}

export interface SpecFileLink {
  path: string;
  state: SpecPathState;
  /** The document line that names the path. */
  namedAt: string;
}

export interface SpecTestLink extends TestName {
  file: string;
}

export interface SpecMatch {
  id: string;
  /** The feature folder or document the ID belongs to. */
  feature: string;
  places: SpecPlace[];
  files: SpecFileLink[];
  tests: SpecTestLink[];
}

/** A test that names the ID but does not say clearly which feature it means. */
export interface UnlinkedTest extends SpecTestLink {
  id: string;
  reason: 'ambiguous' | 'not declared';
  /** The features that could be meant, or that do declare the ID. */
  candidates: string[];
}

export interface SpecLookup {
  matches: SpecMatch[];
  unlinked: UnlinkedTest[];
  /** IDs the asked feature does not declare, with the features that do. */
  notes: string[];
}

/** One spec line that names a file or the folder it is in. */
export interface SpecLine extends SpecPlace {
  id: string;
  feature: string;
  path: string;
  namedAt: string;
}

interface Declared {
  scope: SpecScope;
  match: SpecMatch;
}

interface SpecIndex {
  /** Declarations by ID, one per feature or document, in file order. */
  byId: Map<string, Declared[]>;
  unlinked: Map<string, UnlinkedTest[]>;
}

const indexes = new WeakMap<CodeMap, SpecIndex>();

function declarations(map: CodeMap): Map<string, Declared[]> {
  const byId = new Map<string, Declared[]>();
  for (const { path: file, specs = [] } of map.files) {
    if (!specs.length) continue;
    const scope = specScope(file);
    for (const { id, text, lineStart, lineEnd, paths } of specs) {
      const same = byId.get(id) ?? [];
      byId.set(id, same);
      let found = same.find((d) => d.scope.key === scope.key);
      if (!found) same.push((found = { scope, match: { id, feature: scope.key, places: [], files: [], tests: [] } }));
      found.match.places.push({ file, lineStart, lineEnd, text });
      for (const { path, state, line } of paths) {
        const plain = plainPath(path);
        if (state && !found.match.files.some((f) => f.path === plain)) found.match.files.push({ path: plain, state, namedAt: `${file}:${line}` });
      }
    }
  }
  return byId;
}

/** The declarations a reference can mean: those of its feature when it names one, else every one. */
const meant = (declared: Declared[], ref: Pick<SpecRef, 'feature'>) => declared.filter((d) => !ref.feature || isFeature(d.scope, ref.feature));

function specIndex(map: CodeMap): SpecIndex {
  const cached = indexes.get(map);
  if (cached) return cached;
  const byId = declarations(map);
  const unlinked = new Map<string, UnlinkedTest[]>();
  const scopes = new Map([...byId.values()].flat().map((d) => [d.scope.key, d.scope]));
  for (const { path: file, tests = [] } of map.files) {
    for (const test of tests) {
      const refs = new Map(specRefs(test.name).map((ref) => [`${ref.feature ?? ''}/${ref.id}`, ref]));
      for (const ref of refs.values()) {
        const declared = byId.get(ref.id);
        if (!declared) continue;
        const link: SpecTestLink = { file, ...test };
        // A number two folders share stays unclear even when only one of them declares the ID.
        const named = ref.feature ? [...scopes.values()].filter((s) => isFeature(s, ref.feature!)) : [];
        const found = meant(declared, ref);
        if (found.length === 1 && named.length <= 1) {
          if (!found[0].match.tests.some((t) => t.file === file && t.lineStart === test.lineStart && t.name === test.name)) found[0].match.tests.push(link);
          continue;
        }
        const reason = found.length ? 'ambiguous' as const : 'not declared' as const;
        const candidates = !found.length ? declared.map((d) => d.scope.key) : named.length > 1 ? named.map((s) => s.key) : found.map((d) => d.scope.key);
        unlinked.set(ref.id, [...(unlinked.get(ref.id) ?? []), { id: ref.id, ...link, reason, candidates }]);
      }
    }
  }
  const index = { byId, unlinked };
  indexes.set(map, index);
  return index;
}

/** The IDs in a query; a query that is nothing but an ID may write it in lower case. */
function queryRefs(query: string): { refs: SpecRef[]; text: string } {
  const refs = specRefs(query);
  const alone = refs.length || query.length > 300 ? null : /^(\s*(?:[\w./-]+\/|\d{1,4}\s+)?)([a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)\s*$/i.exec(query);
  const text = alone ? `${alone[1]}${alone[2].toUpperCase()}` : query;
  return { refs: alone ? specRefs(text) : refs, text };
}

/** The declared IDs a query asks for, and the query's other words. Nothing when no document declares any of its IDs. */
export function lookupSpecs(map: CodeMap, query: string): { specs: SpecLookup; rest: string } | undefined {
  const { refs, text } = queryRefs(query);
  if (!refs.length) return undefined;
  const index = specIndex(map);
  const known = refs.filter((r) => index.byId.has(r.id));
  if (!known.length) return undefined;

  const specs: SpecLookup = { matches: [], unlinked: [], notes: [] };
  let rest = '';
  let end = 0;
  for (const ref of known) {
    rest += `${text.slice(end, ref.start)} `;
    end = ref.end;
    const declared = index.byId.get(ref.id)!;
    const found = meant(declared, ref);
    if (!found.length) specs.notes.push(`${ref.feature} does not declare ${ref.id}. Declared in: ${declared.map((d) => d.scope.key).join(', ')}.`);
    for (const { match } of found) if (!specs.matches.includes(match)) specs.matches.push(match);
    // For one feature, only the tests that could mean it.
    const near = (t: UnlinkedTest) => !ref.feature || (t.reason === 'ambiguous' && found.some((d) => t.candidates.includes(d.scope.key)));
    for (const test of index.unlinked.get(ref.id) ?? []) if (near(test) && !specs.unlinked.includes(test)) specs.unlinked.push(test);
  }
  rest = (rest + text.slice(end)).replace(/(^|\s)(?:[,&+/]|and)+(?=\s|$)/g, ' ').trim();
  return { specs, rest: /[A-Za-z0-9]/.test(rest) ? rest : '' };
}

/** The spec lines that name these files: the exact file first, then the deepest folder. */
export function specLinesFor(map: CodeMap, files: string[], limit: number): SpecLine[] {
  const wanted = new Set(files);
  const found: Array<SpecLine & { exact: boolean }> = [];
  for (const declared of specIndex(map).byId.values()) {
    for (const { match } of declared) {
      const links = match.files.filter((f) => (f.state === 'file' && wanted.has(f.path)) || (f.state === 'folder' && files.some((p) => p.startsWith(`${f.path}/`))));
      if (!links.length) continue;
      const best = links.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      const line = Number(best.namedAt.slice(best.namedAt.lastIndexOf(':') + 1));
      const place = match.places.find((p) => best.namedAt.startsWith(`${p.file}:`) && p.lineStart <= line && line <= p.lineEnd) ?? match.places[0];
      found.push({ id: match.id, feature: match.feature, ...place, path: best.path, namedAt: best.namedAt, exact: best.state === 'file' });
    }
  }
  return found
    .sort((a, b) => Number(b.exact) - Number(a.exact) || (a.exact ? 0 : depth(b.path) - depth(a.path)) || a.file.localeCompare(b.file) || a.lineStart - b.lineStart || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ exact: _, ...line }) => line);
}

/** How many folders deep a path is. */
const depth = (path: string): number => path.split('/').length;

const rank = (link: SpecFileLink): number => (link.state === 'file' ? Number.MAX_SAFE_INTEGER : depth(link.path));

/** The most entries of each list an answer shows; the rest is counted. */
export const SHOWN = { matches: 8, places: 3, links: 8 };
const MAX_LINE_TEXT = 160;
const short = (text: string, max = MAX_LINE_TEXT) => (text.length > max ? `${text.slice(0, max)}...` : text);
const range = (file: string, start: number, end: number) => `${file}:${start}${end > start ? `-${end}` : ''}`;

/** At most `max` lines, and a count of the rest. */
function capped<T>(items: T[], max: number, what: string, line: (item: T) => string): string[] {
  const lines = items.slice(0, max).map(line);
  return items.length > max ? [...lines, `  (+${items.length - max} more ${what})`] : lines;
}

const STATE: Record<SpecPathState, string> = { file: '', folder: ' (folder)', unscanned: ' (not scanned)', missing: ' (MISSING)' };

const testLine = (t: SpecTestLink) => `${range(t.file, t.lineStart, t.lineEnd)} "${short(t.name)}"${t.group ? ' (test group)' : ''}`;

function renderMatch(match: SpecMatch): string[] {
  return [
    `${match.id} in ${match.feature}`,
    ...capped(match.places, SHOWN.places, 'places', (p) => `  ${range(p.file, p.lineStart, p.lineEnd)} ${p.text}`),
    ...capped(match.files, SHOWN.links, 'paths', (f) => `  names ${f.path}${STATE[f.state]}, in backticks at ${f.namedAt}`),
    ...capped(match.tests, SHOWN.links, 'tests', (t) => `  test name holds the ID: ${testLine(t)}`),
  ];
}

/** The spec part of an answer to an ID. */
export function renderSpecs(specs: SpecLookup): string {
  return [
    'Spec links (what documents and test names state, not proof that a scenario is covered):',
    ...specs.notes,
    ...capped(specs.matches, SHOWN.matches, 'features', (m) => renderMatch(m).join('\n')),
    ...capped(specs.unlinked, SHOWN.links, 'unlinked tests', (t) =>
      `not linked, ${t.reason === 'ambiguous' ? `ambiguous between ${t.candidates.join(', ')}` : `the named feature does not declare ${t.id} (declared in ${t.candidates.join(', ')})`}: ${testLine(t)}`),
  ].join('\n');
}

/** One spec line of a code answer. */
export function renderSpecLine(line: SpecLine): string {
  return `- ${line.id} (${range(line.file, line.lineStart, line.lineEnd)}) names ${line.path} at line ${line.namedAt.slice(line.namedAt.lastIndexOf(':') + 1)}: ${short(line.text)}`;
}
