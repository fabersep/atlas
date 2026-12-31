import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap, FileRecord, SymbolNode } from '../model.js';
import { isTestFile } from '../queries/map.js';
import { GENERATOR_VERSION } from '../version.js';
import { parseSearchQuery, splitCodeTokens, stemWord, termFrequencies } from './stemmer.js';

/**
 * Incremental, zero-dependency, cAST-style Pre-Inverted BM25F + Reference Sidecar Indexes (v2).
 *
 * Stored alongside `ast_code_map.json` in `.faber-atlas/`:
 * - `search_index.json` (v5): compact pre-inverted BM25F postings (`term -> [chunkIdx, packedTF, ...]`)
 *   so cold `search()`/`investigate()` loads in ~390 ms with 0 ms compile on 34k-file monorepos.
 * - `refs_index.json` (v2): compact inverted identifier/type/JSX/test occurrences (`name -> [fileIdx, line, kindCode, ...]`)
 *   so `impact(..., includeTests: true)` never loads or compiles full-text search data.
 * - `search_index.meta.json`: <200-byte stamp tying sidecars to `ast_code_map.json` in <1 ms.
 */

export const TEXT_INDEX_VERSION = 5;
export const TEXT_INDEX_FILE = 'search_index.json';
export const REFS_INDEX_VERSION = 2;
export const REFS_INDEX_FILE = 'refs_index.json';
export const TEXT_INDEX_META_FILE = 'search_index.meta.json';

const KIND_TO_CODE: Record<SymbolOccurrence['kind'], number> = { call: 0, jsx: 1, type: 2, ref: 3 };
const CODE_TO_KIND: readonly SymbolOccurrence['kind'][] = ['call', 'jsx', 'type', 'ref'];

/** Maximum bytes of a file we index full text for (skips giant generated/minified bundles). */
const MAX_CODE_TEXT_BYTES = 250_000;
const MAX_DATA_TEXT_BYTES = 400_000;
const MAX_TOKENS_PER_CHUNK = 1200;
const MAX_LITERALS_PER_CHUNK = 24;

/** Public chunk metadata returned by `queryTextIndex`. */
export interface TextChunk {
  file: string;
  label: string;
  kind: string;
  lineStart: number;
  lineEnd: number;
  signature: string;
  literals?: string[];
  entrypoints?: string[];
  roles?: string[];
  throws?: string[];
}

/** Lightweight identifier/type/JSX/test-call reference occurrence for high-recall impact analysis. */
export interface SymbolOccurrence {
  name: string;
  line: number;
  /** `call` = foo(...), `jsx` = <Foo, `type` = : Foo / <Foo> / implements Foo / extends Foo, `ref` = other identifier ref */
  kind: 'call' | 'jsx' | 'type' | 'ref';
}

/** Compact per-file freshness tuple in `search_index.json` v5: `[path, sizeBytes, mtimeMs]`. */
export type CompactFileMeta = [path: string, sizeBytes: number, mtimeMs: number];

/**
 * Compact chunk row in `search_index.json` v5 (avoids repeating 15 JSON keys across 200k+ chunks):
 * `[fileIdx, label, kind, lineStart, lineEnd, signature, literals|0, entrypoints|0, roles|0, throws|0, lenN, lenM, lenP, lenS, lenB]`.
 */
export type CompactChunk = [
  number,
  string,
  string,
  number,
  number,
  string,
  string[] | 0,
  string[] | 0,
  string[] | 0,
  string[] | 0,
  number,
  number,
  number,
  number,
  number,
];

/** Pre-inverted, zero-compile BM25F sidecar (`search_index.json` v5). */
export interface TextIndex {
  version: number;
  generatorVersion: string;
  mapGeneratedAt?: string;
  files: CompactFileMeta[];
  chunks: CompactChunk[];
  /** Average field lengths: `[avgName, avgMeta, avgPath, avgSig, avgBody]`. */
  avg: [number, number, number, number, number];
  /** Pre-inverted postings: `stemmedTerm -> [chunkIdx, packedTF, ...]` (24-bit SMI per posting). */
  postings: Record<string, number[]>;
}

/** Compact inverted reference sidecar (`refs_index.json`): O(1) symbol-occurrence lookup without loading BM25F data. */
export interface RefsIndex {
  version: number;
  generatorVersion: string;
  mapGeneratedAt?: string;
  files: string[];
  /** Packed triples per symbol name: `[fileIdx, line, kindCode, ...]`. */
  byName: Record<string, number[]>;
}

/** Tiny sidecar freshness stamp (`search_index.meta.json`) tying sidecars to `ast_code_map.json` in <1 ms. */
export interface TextIndexMeta {
  version: number;
  refsVersion: number;
  generatorVersion: string;
  mapGeneratedAt: string;
  fileCount: number;
}

/** Lightweight per-file runtime cache derived lazily in <5 ms (never rebuilds postings). */
interface QueryAux {
  fileIsTest: Uint8Array;
  fileLower: string[];
  filenameOnly: number[];
  postingKeys?: string[];
}

/** WeakMap bindings attaching sidecar indexes (or lazy loaders) to a `CodeMap` without polluting serialized JSON. */
const indexByMap = new WeakMap<CodeMap, TextIndex>();
const lazyTextLoaderByMap = new WeakMap<CodeMap, () => TextIndex | undefined>();
const refsByMap = new WeakMap<CodeMap, RefsIndex>();
const lazyRefsLoaderByMap = new WeakMap<CodeMap, () => RefsIndex | undefined>();
const auxByIndex = new WeakMap<TextIndex, QueryAux>();

export function attachTextIndex(map: CodeMap, index: TextIndex): void {
  lazyTextLoaderByMap.delete(map);
  indexByMap.set(map, index);
}

export function attachLazyTextIndex(map: CodeMap, loader: () => TextIndex | undefined): void {
  indexByMap.delete(map);
  lazyTextLoaderByMap.set(map, loader);
}

export function getTextIndex(map: CodeMap): TextIndex | undefined {
  const existing = indexByMap.get(map);
  if (existing) return existing;
  const loader = lazyTextLoaderByMap.get(map);
  if (!loader) return undefined;
  lazyTextLoaderByMap.delete(map);
  const loaded = loader();
  if (loaded) indexByMap.set(map, loaded);
  return loaded;
}

export function attachRefsIndex(map: CodeMap, refs: RefsIndex): void {
  lazyRefsLoaderByMap.delete(map);
  refsByMap.set(map, refs);
}

export function attachLazyRefsIndex(map: CodeMap, loader: () => RefsIndex | undefined): void {
  refsByMap.delete(map);
  lazyRefsLoaderByMap.set(map, loader);
}

export function getRefsIndex(map: CodeMap): RefsIndex | undefined {
  const existing = refsByMap.get(map);
  if (existing) return existing;
  const loader = lazyRefsLoaderByMap.get(map);
  if (!loader) return undefined;
  lazyRefsLoaderByMap.delete(map);
  const loaded = loader();
  if (loaded) refsByMap.set(map, loaded);
  return loaded;
}

function writeAtomicCompact(file: string, content: string): void {
  const temp = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temp, 'wx');
  try {
    try {
      fs.writeFileSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

export function readTextIndex(out: string, mapGeneratedAt?: string): TextIndex | undefined {
  const file = path.join(out, TEXT_INDEX_FILE);
  if (!fs.existsSync(file)) return undefined;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<TextIndex>;
    if (
      doc?.version !== TEXT_INDEX_VERSION
      || doc.generatorVersion !== GENERATOR_VERSION
      || (mapGeneratedAt !== undefined && doc.mapGeneratedAt !== mapGeneratedAt)
      || !Array.isArray(doc.files)
      || !Array.isArray(doc.chunks)
      || !Array.isArray(doc.avg)
      || doc.avg.length !== 5
      || !doc.postings
      || typeof doc.postings !== 'object'
    ) {
      return undefined;
    }
    return doc as TextIndex;
  } catch {
    return undefined;
  }
}

export function writeTextIndex(out: string, index: TextIndex, mapGeneratedAt: string): void {
  fs.mkdirSync(out, { recursive: true });
  writeAtomicCompact(path.join(out, TEXT_INDEX_FILE), JSON.stringify({ ...index, mapGeneratedAt }));
}

export function readRefsIndex(out: string, mapGeneratedAt?: string): RefsIndex | undefined {
  const file = path.join(out, REFS_INDEX_FILE);
  if (!fs.existsSync(file)) return undefined;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<RefsIndex>;
    if (
      doc?.version !== REFS_INDEX_VERSION
      || doc.generatorVersion !== GENERATOR_VERSION
      || (mapGeneratedAt !== undefined && doc.mapGeneratedAt !== mapGeneratedAt)
      || !Array.isArray(doc.files)
      || !doc.byName
      || typeof doc.byName !== 'object'
    ) {
      return undefined;
    }
    return doc as RefsIndex;
  } catch {
    return undefined;
  }
}

export function writeRefsIndex(out: string, refs: RefsIndex, mapGeneratedAt: string): void {
  fs.mkdirSync(out, { recursive: true });
  writeAtomicCompact(path.join(out, REFS_INDEX_FILE), JSON.stringify({ ...refs, mapGeneratedAt }));
}

export function writeTextIndexMeta(out: string, map: Pick<CodeMap, 'generatedAt' | 'files'>): void {
  fs.mkdirSync(out, { recursive: true });
  const meta: TextIndexMeta = {
    version: TEXT_INDEX_VERSION,
    refsVersion: REFS_INDEX_VERSION,
    generatorVersion: GENERATOR_VERSION,
    mapGeneratedAt: map.generatedAt,
    fileCount: map.files.length,
  };
  writeAtomicCompact(path.join(out, TEXT_INDEX_META_FILE), JSON.stringify(meta));
}

/** O(1) freshness check tying `search_index.json` + `refs_index.json` to `prevMap` without parsing sidecar JSON. */
export function isTextIndexMetaFresh(out: string, map: Pick<CodeMap, 'generatedAt' | 'files'>): boolean {
  const metaFile = path.join(out, TEXT_INDEX_META_FILE);
  if (!fs.existsSync(metaFile)) return false;
  if (!fs.existsSync(path.join(out, TEXT_INDEX_FILE))) return false;
  if (!fs.existsSync(path.join(out, REFS_INDEX_FILE))) return false;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Partial<TextIndexMeta>;
    return (
      meta?.version === TEXT_INDEX_VERSION
      && meta.refsVersion === REFS_INDEX_VERSION
      && meta.generatorVersion === GENERATOR_VERSION
      && meta.mapGeneratedAt === map.generatedAt
      && meta.fileCount === map.files.length
    );
  } catch {
    return false;
  }
}

/** Packs 5 field term frequencies into a single 24-bit positive V8 SMI. */
function packTf(name: number, meta: number, pathTf: number, sig: number, body: number): number {
  return (
    ((name < 15 ? name : 15) << 20)
    | ((meta < 15 ? meta : 15) << 16)
    | ((pathTf < 15 ? pathTf : 15) << 12)
    | ((sig < 15 ? sig : 15) << 8)
    | (body < 255 ? body : 255)
  );
}

function sumValues(bag: Record<string, number>): number {
  let s = 0;
  for (const k in bag) s += bag[k];
  return s;
}

/** Extracts notable string literals, env var keys, and routes from a code slice. */
function extractLiterals(slice: string): string[] {
  const out = new Set<string>();
  const strRx = /(?:'([^'\n\\]{3,80})'|"([^"\n\\]{3,80})"|`([^`\n\\$]{3,80})`)/g;
  let m: RegExpExecArray | null;
  while ((m = strRx.exec(slice)) !== null) {
    const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!val || /^https?:\/\/|^#[0-9a-f]{3,8}$|^\s*$/i.test(val)) continue;
    if (val.length >= 3 && /[a-zA-Z]{2}/.test(val)) {
      out.add(val.toLowerCase());
      if (out.size >= MAX_LITERALS_PER_CHUNK) break;
    }
  }
  return [...out];
}

const REF_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'throw', 'try', 'catch', 'finally',
  'const', 'let', 'var', 'function', 'class', 'interface', 'type', 'enum', 'extends', 'implements', 'import', 'export', 'from', 'as',
  'new', 'this', 'super', 'async', 'await', 'yield', 'typeof', 'instanceof', 'void', 'delete', 'in', 'of', 'true', 'false', 'null', 'undefined',
  'public', 'private', 'protected', 'static', 'readonly', 'abstract', 'override', 'final', 'late', 'def', 'self', 'cls', 'None', 'True', 'False',
  'string', 'number', 'boolean', 'any', 'unknown', 'never', 'object', 'Promise', 'Array', 'Map', 'Set', 'Record', 'Partial', 'Required', 'Readonly',
  'Error', 'console', 'Math', 'JSON', 'Object', 'String', 'Number', 'Boolean', 'Date', 'RegExp', 'Buffer', 'process', 'expect', 'describe', 'it', 'test',
  'beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'vi', 'jest', 'assert', 'print', 'len', 'str', 'int', 'float', 'bool', 'list', 'dict', 'tuple',
]);

const CODE_LANGUAGES = new Set(['typescript', 'dart', 'csharp', 'python']);

/**
 * Extracts high-signal symbol/type/JSX/call occurrences from raw source lines (including inside JS/TS
 * `describe`/`it`/`test` blocks, callbacks, HOF wrappers, JSX tags, and type annotations).
 * Used to close Tree-sitter's static recall gaps in `impact` and `impact --diff`.
 */
function extractOccurrences(content: string, language: string): SymbolOccurrence[] | undefined {
  if (!CODE_LANGUAGES.has(language)) return undefined;
  const lines = content.split(/\r?\n/);
  const seen = new Set<string>();
  const out: SymbolOccurrence[] = [];
  const push = (name: string, line: number, kind: SymbolOccurrence['kind']) => {
    if (name.length < 3 || REF_KEYWORDS.has(name)) return;
    const key = `${name}:${line}:${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, line, kind });
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#') || trimmed.startsWith('/*')) continue;
    const code = raw.replace(/(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g, '""').replace(/\/\/.*$/, '');
    const lineNo = i + 1;

    if (language === 'typescript') {
      const jsxRx = /<([A-Z][A-Za-z0-9_]{2,})\b/g;
      let m: RegExpExecArray | null;
      while ((m = jsxRx.exec(code)) !== null) push(m[1], lineNo, 'jsx');
    }

    const callRx = /\b([A-Za-z_][A-Za-z0-9_]{2,})\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRx.exec(code)) !== null) {
      const before = code.slice(Math.max(0, m.index - 12), m.index);
      if (/\b(?:function|def|class)\s+$/.test(before)) continue;
      push(m[1], lineNo, 'call');
    }

    const typeRx = /(?::\s*|\bas\s+|\bextends\s+|\bimplements\s+|\bnew\s+|<\s*)([A-Z][A-Za-z0-9_]{2,})\b/g;
    while ((m = typeRx.exec(code)) !== null) push(m[1], lineNo, 'type');

    const cbRx = /[(,]\s*([a-z][A-Za-z0-9_]{3,}|[A-Z][A-Za-z0-9_]{2,})\s*[,)]/g;
    while ((m = cbRx.exec(code)) !== null) push(m[1], lineNo, 'ref');
  }
  return out.length ? out : undefined;
}

/** Collects flattened searchable symbols for a file (containers + their members + top-level). */
function flattenSymbols(symbols: SymbolNode[], owner?: string): Array<{ sym: SymbolNode; label: string }> {
  const out: Array<{ sym: SymbolNode; label: string }> = [];
  for (const sym of symbols) {
    const label = owner ? `${owner}.${sym.name}` : sym.name;
    out.push({ sym, label });
    if (sym.members?.length) out.push(...flattenSymbols(sym.members, label));
  }
  return out;
}

const EXTRA_TEXT_EXTS = new Set(['.arb', '.toml', '.ini', '.graphql', '.gql', '.proto', '.sql', '.prisma']);

function shouldReadText(record: FileRecord): boolean {
  if (record.skipped || record.document) return false;
  if (record.language === 'other') {
    const ext = path.posix.extname(record.path).toLowerCase();
    return EXTRA_TEXT_EXTS.has(ext) && record.sizeBytes <= MAX_DATA_TEXT_BYTES;
  }
  const limit = record.language === 'json' || record.language === 'yaml' ? MAX_DATA_TEXT_BYTES : MAX_CODE_TEXT_BYTES;
  return record.sizeBytes <= limit;
}

interface RawChunk {
  row: CompactChunk;
  postings: Array<[string, number]>;
}

/** Extracts compact chunks, pre-packed per-chunk postings, and symbol occurrences from one changed file. */
function extractFileChunksAndRefs(
  root: string,
  record: FileRecord,
  fileIdx: number,
  wantChunks: boolean,
  wantRefs: boolean,
): { chunks: RawChunk[]; refs?: SymbolOccurrence[] } {
  // Markdown prose documents (`record.document`) are searched via spec IDs, not general code search (06/AC-39).
  if (record.document) return { chunks: [] };

  let content = '';
  if (shouldReadText(record)) {
    try {
      content = fs.readFileSync(path.join(root, record.path), 'utf8');
    } catch {
      content = '';
    }
  }
  const refs = wantRefs && content ? extractOccurrences(content, record.language) : undefined;
  if (!wantChunks) return { chunks: [], refs };

  const pathTerms = termFrequencies(record.path, { dropStopWords: true });
  const lenPath = sumValues(pathTerms);
  const lines = content ? content.split(/\r?\n/) : [];
  const flat = flattenSymbols(record.symbols);
  const emptyTerms: Record<string, number> = Object.create(null);
  const outChunks: RawChunk[] = [];
  const covered = new Uint8Array(lines.length + 1);

  const pushChunk = (
    label: string,
    kind: string,
    lineStart: number,
    lineEnd: number,
    signature: string,
    nameTf: Record<string, number>,
    metaTf: Record<string, number>,
    sigTf: Record<string, number>,
    bodyTf: Record<string, number>,
    literals: string[],
    entrypoints?: string[],
    roles?: string[],
    throws?: string[],
  ) => {
    const row: CompactChunk = [
      fileIdx,
      label,
      kind,
      lineStart,
      lineEnd,
      signature,
      literals.length ? literals : 0,
      entrypoints?.length ? entrypoints : 0,
      roles?.length ? roles : 0,
      throws?.length ? throws : 0,
      sumValues(nameTf),
      sumValues(metaTf),
      lenPath,
      sumValues(sigTf),
      sumValues(bodyTf),
    ];

    const localTerms = new Set<string>();
    for (const k in nameTf) localTerms.add(k);
    for (const k in metaTf) localTerms.add(k);
    for (const k in pathTerms) localTerms.add(k);
    for (const k in sigTf) localTerms.add(k);
    for (const k in bodyTf) localTerms.add(k);

    const postings: Array<[string, number]> = [];
    for (const term of localTerms) {
      postings.push([
        term,
        packTf(nameTf[term] ?? 0, metaTf[term] ?? 0, pathTerms[term] ?? 0, sigTf[term] ?? 0, bodyTf[term] ?? 0),
      ]);
    }
    outChunks.push({ row, postings });
  };

  for (const { sym, label } of flat) {
    const start = Math.max(1, sym.lineStart);
    const end = Math.min(lines.length, Math.max(start, sym.lineEnd));
    let docStart = start;
    for (let ln = start - 1; ln >= Math.max(1, start - 6); ln--) {
      const t = (lines[ln - 1] ?? '').trim();
      if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/') || t.startsWith('///') || t.startsWith('#') || t.startsWith('@') || t.startsWith('[')) {
        docStart = ln;
      } else {
        break;
      }
    }

    const isContainerWithMembers = (sym.members?.length ?? 0) > 0;
    const bodyEnd = isContainerWithMembers ? Math.min(end, start + 35) : end;
    const slice = lines.length ? lines.slice(docStart - 1, bodyEnd).join('\n') : '';
    if (!isContainerWithMembers) {
      for (let ln = start; ln <= end; ln++) covered[ln] = 1;
    }

    const metaParts: string[] = [];
    if (sym.entrypoints?.length) metaParts.push(...sym.entrypoints);
    if (sym.throws?.length) metaParts.push(...sym.throws);
    if (record.roles?.length) metaParts.push(...record.roles);
    for (const c of sym.calls ?? []) {
      if (c.targetKey) metaParts.push(c.targetKey);
    }

    pushChunk(
      label,
      sym.kind,
      sym.lineStart,
      sym.lineEnd,
      sym.signature,
      termFrequencies(label, { dropStopWords: false }),
      metaParts.length ? termFrequencies(metaParts.join(' '), { dropStopWords: true }) : emptyTerms,
      termFrequencies(`${sym.signature} ${sym.type ?? ''}`, { dropStopWords: true }),
      slice ? termFrequencies(slice, { dropStopWords: true, maxTokens: MAX_TOKENS_PER_CHUNK }) : emptyTerms,
      slice ? extractLiterals(slice) : [],
      sym.entrypoints,
      record.roles,
      sym.throws,
    );
  }

  if (lines.length > 0) {
    const uncovered: string[] = [];
    let firstUncovered = 1;
    let lastUncovered = lines.length;
    if (flat.length > 0) {
      firstUncovered = 0;
      for (let ln = 1; ln <= lines.length; ln++) {
        if (!covered[ln]) {
          if (firstUncovered === 0) firstUncovered = ln;
          lastUncovered = ln;
          uncovered.push(lines[ln - 1]);
        }
      }
    } else {
      uncovered.push(...lines);
    }
    const text = uncovered.join('\n');
    const bodyTf = text ? termFrequencies(text, { dropStopWords: true, maxTokens: MAX_TOKENS_PER_CHUNK }) : emptyTerms;
    if (Object.keys(bodyTf).length > 0 || flat.length === 0) {
      const base = path.posix.basename(record.path);
      pushChunk(
        record.path,
        'file',
        firstUncovered || 1,
        Math.min(lines.length, lastUncovered || lines.length),
        record.roles?.length ? `[${record.roles.join(', ')}]` : '(file)',
        termFrequencies(base, { dropStopWords: false }),
        record.roles?.length ? termFrequencies(record.roles.join(' '), { dropStopWords: true }) : emptyTerms,
        emptyTerms,
        bodyTf,
        text ? extractLiterals(text) : [],
        undefined,
        record.roles,
        undefined,
      );
    }
  }

  return { chunks: outChunks, refs };
}

/**
 * Incrementally builds or updates both `search_index.json` (v5 pre-inverted BM25F)
 * and `refs_index.json` (v2 compact inverted occurrences) in a single pass, reading changed files at most once.
 */
export function buildOrUpdateSidecarIndexes(
  root: string,
  records: FileRecord[],
  previousText: TextIndex | undefined,
  previousRefs: RefsIndex | undefined,
): { textIndex: TextIndex; refsIndex: RefsIndex } {
  if (previousRefs?.mapGeneratedAt !== previousText?.mapGeneratedAt) previousRefs = undefined;
  const prevFileByPath = new Map<string, { idx: number; sizeBytes: number; mtimeMs: number }>();
  if (previousText) {
    for (let i = 0; i < previousText.files.length; i++) {
      const [p, sizeBytes, mtimeMs] = previousText.files[i];
      prevFileByPath.set(p, { idx: i, sizeBytes, mtimeMs });
    }
  }

  const newFiles: CompactFileMeta[] = [];
  const oldFileToNew = new Int32Array(previousText?.files.length ?? 0);
  oldFileToNew.fill(-1);

  const refFiles: string[] = [];
  const refFileIndex = new Map<string, number>();
  const unchangedRefPaths = new Set<string>();
  const byName: Record<string, number[]> = Object.create(null);
  const pendingNewChunks: RawChunk[] = [];

  const ensureRefFileIdx = (filePath: string): number => {
    let idx = refFileIndex.get(filePath);
    if (idx === undefined) {
      idx = refFiles.length;
      refFiles.push(filePath);
      refFileIndex.set(filePath, idx);
    }
    return idx;
  };

  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    newFiles.push([record.path, record.sizeBytes, record.mtimeMs]);
    const old = prevFileByPath.get(record.path);
    const unchanged = Boolean(old && old.sizeBytes === record.sizeBytes && old.mtimeMs === record.mtimeMs);
    const reuseChunks = unchanged && Boolean(old);
    const reuseRefs = unchanged && (Boolean(previousRefs) || !CODE_LANGUAGES.has(record.language));

    if (reuseChunks && old) oldFileToNew[old.idx] = i;
    if (reuseRefs) unchangedRefPaths.add(record.path);

    if (!reuseChunks || !reuseRefs) {
      const extracted = extractFileChunksAndRefs(root, record, i, !reuseChunks, !reuseRefs);
      if (!reuseChunks) {
        for (const ch of extracted.chunks) pendingNewChunks.push(ch);
      }
      if (!reuseRefs && extracted.refs?.length) {
        const fileIdx = ensureRefFileIdx(record.path);
        for (const occurrence of extracted.refs) {
          const postings = byName[occurrence.name] ??= [];
          postings.push(fileIdx, occurrence.line, KIND_TO_CODE[occurrence.kind]);
        }
      }
    }
  }

  // Assemble compact chunks + remap postings for all unchanged files in one linear integer pass.
  const chunks: CompactChunk[] = [];
  const postings: Record<string, number[]> = Object.create(null);

  if (previousText) {
    const oldToNewChunk = new Int32Array(previousText.chunks.length);
    oldToNewChunk.fill(-1);
    for (let i = 0; i < previousText.chunks.length; i++) {
      const oldRow = previousText.chunks[i];
      const mappedFile = oldFileToNew[oldRow[0]];
      if (mappedFile === undefined || mappedFile < 0) continue;
      const newIdx = chunks.length;
      oldToNewChunk[i] = newIdx;
      chunks.push(
        mappedFile === oldRow[0]
          ? oldRow
          : [
              mappedFile,
              oldRow[1], oldRow[2], oldRow[3], oldRow[4], oldRow[5],
              oldRow[6], oldRow[7], oldRow[8], oldRow[9],
              oldRow[10], oldRow[11], oldRow[12], oldRow[13], oldRow[14],
            ],
      );
    }

    for (const term of Object.keys(previousText.postings)) {
      const src = previousText.postings[term];
      if (!Array.isArray(src)) continue;
      let dst: number[] | undefined;
      for (let i = 0; i + 1 < src.length; i += 2) {
        const mapped = oldToNewChunk[src[i]];
        if (mapped === undefined || mapped < 0) continue;
        if (!dst) {
          dst = [];
          postings[term] = dst;
        }
        dst.push(mapped, src[i + 1]);
      }
    }
  }

  // Append newly built chunks and postings for changed/new files.
  for (const ch of pendingNewChunks) {
    const chunkIdx = chunks.length;
    chunks.push(ch.row);
    for (const [term, packed] of ch.postings) {
      let arr = postings[term];
      if (!arr) {
        arr = [];
        postings[term] = arr;
      }
      arr.push(chunkIdx, packed);
    }
  }

  const N = Math.max(1, chunks.length);
  let sumName = 0, sumMeta = 0, sumPath = 0, sumSig = 0, sumBody = 0;
  for (let i = 0; i < chunks.length; i++) {
    const r = chunks[i];
    sumName += r[10];
    sumMeta += r[11];
    sumPath += r[12];
    sumSig += r[13];
    sumBody += r[14];
  }
  const avg: [number, number, number, number, number] = [
    Math.max(1, sumName / N),
    Math.max(1, sumMeta / N),
    Math.max(1, sumPath / N),
    Math.max(1, sumSig / N),
    Math.max(1, sumBody / N),
  ];

  // Assemble compact inverted RefsIndex.
  if (previousRefs) {
    const oldToNewRefFile = new Int32Array(previousRefs.files.length);
    oldToNewRefFile.fill(-1);
    for (let i = 0; i < previousRefs.files.length; i++) {
      const p = previousRefs.files[i];
      if (unchangedRefPaths.has(p)) oldToNewRefFile[i] = ensureRefFileIdx(p);
    }
    for (const name of Object.keys(previousRefs.byName)) {
      const src = previousRefs.byName[name];
      if (!Array.isArray(src)) continue;
      let dst = byName[name];
      for (let i = 0; i + 2 < src.length; i += 3) {
        const mapped = oldToNewRefFile[src[i]];
        if (mapped === undefined || mapped < 0) continue;
        if (!dst) {
          dst = [];
          byName[name] = dst;
        }
        dst.push(mapped, src[i + 1], src[i + 2]);
      }
    }
  }

  return {
    textIndex: { version: TEXT_INDEX_VERSION, generatorVersion: GENERATOR_VERSION, files: newFiles, chunks, avg, postings },
    refsIndex: { version: REFS_INDEX_VERSION, generatorVersion: GENERATOR_VERSION, files: refFiles, byName },
  };
}

/** Incrementally builds or updates the full-text index (preserving exported library API). */
export function buildOrUpdateTextIndex(
  root: string,
  records: FileRecord[],
  previous: TextIndex | undefined,
): TextIndex {
  return buildOrUpdateSidecarIndexes(root, records, previous, undefined).textIndex;
}

function getQueryAux(index: TextIndex): QueryAux {
  const cached = auxByIndex.get(index);
  if (cached) return cached;
  const F = index.files.length;
  const fileIsTest = new Uint8Array(F);
  const fileLower = new Array<string>(F);
  for (let i = 0; i < F; i++) {
    const p = index.files[i][0];
    fileIsTest[i] = isTestFile(p) ? 1 : 0;
    fileLower[i] = p.toLowerCase();
  }
  const hasChunk = new Uint8Array(F);
  for (const chunk of index.chunks) hasChunk[chunk[0]] = 1;
  const filenameOnly: number[] = [];
  for (let i = 0; i < F; i++) {
    if (!hasChunk[i] && !fileLower[i].endsWith('.md')) filenameOnly.push(i);
  }
  const aux: QueryAux = { fileIsTest, fileLower, filenameOnly };
  auxByIndex.set(index, aux);
  return aux;
}

export interface TextHit {
  score: number;
  chunk: TextChunk;
  matchedTerms: number;
  totalActiveTerms: number;
}

/** True multi-field BM25 weights & saturation parameters (balanced across symbol names and code bodies). */
const W_NAME = 4.5;
const W_META = 4.0;
const W_PATH = 2.8;
const W_SIG = 2.0;
const W_BODY = 1.4;
const K1_STRUCT = 1.0;
const K1_BODY = 1.4;
const B_NAME = 0.35;
const B_META = 0.4;
const B_PATH = 0.5;
const B_SIG = 0.5;
const B_BODY = 0.35;

/** Mildly down-ranks generated, migration, evaluation, and fixture boilerplate paths vs core source code. */
const BOILERPLATE_PATH_RX = /(?:^|\/)(?:migrations?|__snapshots__|generated|evaluations?|fixtures?|seeds?|locales?)(?:\/|$)/i;

function getPostings(index: TextIndex, term: string): number[] | undefined {
  return Object.prototype.hasOwnProperty.call(index.postings, term) ? index.postings[term] : undefined;
}

function materializeChunk(index: TextIndex, row: CompactChunk): TextChunk {
  return {
    file: index.files[row[0]][0],
    label: row[1],
    kind: row[2],
    lineStart: row[3],
    lineEnd: row[4],
    signature: row[5],
    ...(row[6] ? { literals: row[6] } : {}),
    ...(row[7] ? { entrypoints: row[7] } : {}),
    ...(row[8] ? { roles: row[8] } : {}),
    ...(row[9] ? { throws: row[9] } : {}),
  };
}

/**
 * Executes a fast multi-field BM25 + exact-compound-identifier hybrid query directly over the pre-inverted v5 index.
 * Zero compilation step, zero-DF terms excluded cleanly, superlinear multi-term coordination so full-coverage
 * matches outrank partial symbol-name hits.
 */
export function queryTextIndex(
  index: TextIndex,
  query: string,
  options: { folder?: (file: string) => boolean; includeTests?: boolean; limit?: number } = {},
): { hits: TextHit[]; totalMatches: number } {
  const parsed = parseSearchQuery(query);
  if (!parsed.rawLower && parsed.terms.length === 0) return { hits: [], totalMatches: 0 };

  const N = index.chunks.length;

  const aux = getQueryAux(index);
  const includeTests = options.includeTests === true;
  const folderOk = options.folder;
  const [avgName, avgMeta, avgPath, avgSig, avgBody] = index.avg;

  // Gather candidate postings per query term (with prefix fallback for regular stems >= 4 chars when df == 0)
  const activePostings: Array<{ idf: number; list: number[]; df: number; raw: string; isCompound: boolean }> = [];
  for (const term of parsed.terms) {
    const isCompound = term.stem.startsWith('$');
    let list = getPostings(index, term.stem);
    if (!list && !isCompound && term.stem.length >= 4) {
      aux.postingKeys ??= Object.keys(index.postings);
      const merged = new Map<number, number>();
      const maxLen = term.stem.length + 5;
      for (const k of aux.postingKeys) {
        if (!k.startsWith('$') && k.startsWith(term.stem) && k.length <= maxLen) {
          const pList = index.postings[k];
          for (let j = 0; j + 1 < pList.length; j += 2) {
            const cIdx = pList[j];
            const pk = pList[j + 1];
            const prev = merged.get(cIdx);
            if (prev === undefined) {
              merged.set(cIdx, pk);
            } else {
              merged.set(
                cIdx,
                packTf(
                  Math.max((prev >>> 20) & 0xf, (pk >>> 20) & 0xf),
                  Math.max((prev >>> 16) & 0xf, (pk >>> 16) & 0xf),
                  Math.max((prev >>> 12) & 0xf, (pk >>> 12) & 0xf),
                  Math.max((prev >>> 8) & 0xf, (pk >>> 8) & 0xf),
                  Math.max(prev & 0xff, pk & 0xff),
                ),
              );
            }
          }
        }
      }
      if (merged.size > 0) {
        const flat: number[] = [];
        for (const [cIdx, pk] of merged) flat.push(cIdx, pk);
        list = flat;
      }
    }
    if (!list || list.length === 0) continue;
    const df = list.length >>> 1;
    const baseIdf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    const idf = isCompound ? baseIdf * 2.2 : baseIdf;
    activePostings.push({ idf, list, df, raw: term.raw, isCompound });
  }

  activePostings.sort((a, b) => a.df - b.df);
  const filteredPostings = activePostings.length > 3
    ? activePostings.filter((p, i) => i < 3 || p.isCompound || p.df <= N * 0.35)
    : activePostings;

  const scores = new Map<number, { bm25: number; matched: number; compoundMatched: number; hasPrimary: boolean }>();
  const fileTermBits = new Map<number, number>();
  const totalActive = filteredPostings.length;

  const bm25Field = (tf: number, len: number, avg: number, k1: number, b: number): number =>
    (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (len / avg)));

  for (let tIdx = 0; tIdx < filteredPostings.length; tIdx++) {
    const { idf, list, isCompound } = filteredPostings[tIdx];
    const bit = tIdx < 30 ? (1 << tIdx) : 0;
    for (let j = 0; j + 1 < list.length; j += 2) {
      const idx = list[j];
      const row = index.chunks[idx];
      const fileIdx = row[0];
      if (!includeTests && aux.fileIsTest[fileIdx]) continue;
      if (folderOk && !folderOk(index.files[fileIdx][0])) continue;
      if (bit) fileTermBits.set(fileIdx, (fileTermBits.get(fileIdx) ?? 0) | bit);

      const pk = list[j + 1];
      const pName = (pk >>> 20) & 0xf;
      const pMeta = (pk >>> 16) & 0xf;
      const pPath = (pk >>> 12) & 0xf;
      const pSig = (pk >>> 8) & 0xf;
      const pBody = pk & 0xff;

      let fieldScore = 0;
      if (pName > 0) fieldScore += W_NAME * bm25Field(pName, row[10], avgName, K1_STRUCT, B_NAME);
      if (pMeta > 0) fieldScore += W_META * bm25Field(pMeta, row[11], avgMeta, K1_STRUCT, B_META);
      if (pPath > 0) fieldScore += W_PATH * bm25Field(pPath, row[12], avgPath, K1_STRUCT, B_PATH);
      if (pSig > 0) fieldScore += W_SIG * bm25Field(pSig, row[13], avgSig, K1_STRUCT, B_SIG);
      if (pBody > 0) fieldScore += W_BODY * bm25Field(pBody, row[14], avgBody, K1_BODY, B_BODY);

      const termScore = idf * fieldScore;
      const primary = pName > 0 || pMeta > 0 || pPath > 0;
      const prev = scores.get(idx);
      if (prev) {
        prev.bm25 += termScore;
        prev.matched += 1;
        if (isCompound) prev.compoundMatched += 1;
        prev.hasPrimary ||= primary;
      } else {
        scores.set(idx, { bm25: termScore, matched: 1, compoundMatched: isCompound ? 1 : 0, hasPrimary: primary });
      }
    }
  }

  // Exact literal / quoted phrase / identifier boost over candidates
  const boostExact = (idx: number, state: { bm25: number; matched: number; compoundMatched: number; hasPrimary: boolean }): number => {
    const row = index.chunks[idx];
    const fileIdx = row[0];
    const file = index.files[fileIdx][0];
    const lbl = row[1].toLowerCase();
    const shortName = lbl.includes('.') ? lbl.slice(lbl.lastIndexOf('.') + 1) : lbl;
    const literals = row[6];
    const entrypoints = row[7];
    let s = state.bm25;

    // Superlinear multi-term coordination with modest file-level corroboration when sibling methods complete the query.
    if (totalActive > 1) {
      const chunkCov = state.matched / totalActive;
      let fileBits = fileTermBits.get(fileIdx) ?? 0;
      let fileMatched = 0;
      while (fileBits) {
        fileBits &= fileBits - 1;
        fileMatched++;
      }
      const fileCov = Math.min(1, Math.max(chunkCov, fileMatched / Math.min(totalActive, 30)));
      const cov = 0.65 * chunkCov + 0.35 * fileCov;
      s *= 0.30 + 1.25 * cov * cov;
      if (state.matched === totalActive) {
        s *= state.hasPrimary || state.compoundMatched > 0 ? 1.25 : 1.12;
      } else if (fileMatched >= Math.min(totalActive, 30)) {
        s *= 1.12;
      }
    }

    if (parsed.rawLower.length >= 2) {
      if (shortName === parsed.rawLower || lbl === parsed.rawLower) s += 90;
      else if (lbl.includes(parsed.rawLower)) s += 42;
      if (entrypoints && entrypoints.some((e) => e.toLowerCase().includes(parsed.rawLower))) s += 45;
      if (literals && literals.some((l) => l.includes(parsed.rawLower))) s += 38;
    }

    for (const id of parsed.exactIdentifiers) {
      if (shortName === id || lbl === id) s += 75;
      else if (id.length >= 5 && lbl.includes(id)) s += 32;
      else if (aux.fileLower[fileIdx].includes(id)) s += 20;
      else if (literals && literals.some((l) => l.includes(id))) s += 28;
    }

    for (const ph of parsed.quotedPhrases) {
      if (literals && literals.some((l) => l.includes(ph))) s += 55;
    }

    const kind = row[2];
    const kindMul =
      kind === 'method' || kind === 'function' ? 1.15
      : kind === 'class' ? 1.06
      : kind === 'file' ? 0.90
      : kind === 'interface' || kind === 'type' ? 0.85
      : kind === 'field' || kind === 'variable' || kind === 'constant' ? 0.75
      : 1.0;

    const ext = path.posix.extname(file).toLowerCase();
    const dataPenalty = ext === '.json' || ext === '.yaml' || ext === '.yml' || ext === '.arb' || ext === '.md' ? 0.72 : 1.0;
    const boilerplatePenalty = BOILERPLATE_PATH_RX.test(file) ? 0.55 : 1.0;
    const testPenalty = aux.fileIsTest[fileIdx] ? 0.7 : 1.0;

    return s * kindMul * dataPenalty * boilerplatePenalty * testPenalty;
  };

  if (parsed.quotedPhrases.length > 0 || (parsed.rawLower.length >= 4 && !parsed.rawLower.includes(' '))) {
    const needles = parsed.quotedPhrases.length ? parsed.quotedPhrases : [parsed.rawLower];
    for (let i = 0; i < N; i++) {
      if (scores.has(i)) continue;
      const row = index.chunks[i];
      const fileIdx = row[0];
      if (!includeTests && aux.fileIsTest[fileIdx]) continue;
      if (folderOk && !folderOk(index.files[fileIdx][0])) continue;
      const literals = row[6];
      if (literals && literals.some((l) => needles.some((n) => l.includes(n)))) {
        scores.set(i, { bm25: 18, matched: 1, compoundMatched: 0, hasPrimary: true });
      }
    }
  }

  const scored: Array<{ idx: number; score: number; matched: number }> = [];
  for (const [idx, st] of scores) {
    scored.push({ idx, score: boostExact(idx, st), matched: st.matched });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = index.chunks[a.idx];
    const rb = index.chunks[b.idx];
    return index.files[ra[0]][0].localeCompare(index.files[rb[0]][0]) || ra[3] - rb[3];
  });

  const cap = options.limit ?? 60;
  const hits = scored.slice(0, cap).map((item) => ({
    score: item.score,
    chunk: materializeChunk(index, index.chunks[item.idx]),
    matchedTerms: item.matched,
    totalActiveTerms: totalActive,
  }));

  // Files without content chunks are discoverable by name without changing the
  // content corpus's term frequencies or length normalization.
  let totalMatches = scored.length;
  const needle = parsed.rawLower.replaceAll('\\', '/');
  if (needle) {
    for (const idx of aux.filenameOnly) {
      const lower = aux.fileLower[idx];
      const name = path.posix.basename(lower);
      const stem = path.posix.basename(name, path.posix.extname(name));
      if (needle !== lower && needle !== name && needle !== stem) continue;
      const file = index.files[idx][0];
      if ((!includeTests && aux.fileIsTest[idx]) || (folderOk && !folderOk(file))) continue;
      totalMatches++;
      if (hits.length < cap) hits.push({
        score: 22,
        chunk: { file, label: file, kind: 'file', lineStart: 1, lineEnd: 1, signature: '(file)' },
        matchedTerms: 1,
        totalActiveTerms: 1,
      });
    }
  }
  return { hits, totalMatches };
}

/** Looks up persisted identifier/call/JSX/type occurrences across the repo for high-recall impact analysis. */
export function lookupOccurrences(
  map: CodeMap,
  symbolName: string,
  options: { includeTests?: boolean; excludeFile?: string; excludeLine?: number } = {},
): Array<{ file: string; line: number; kind: SymbolOccurrence['kind'] }> {
  const refs = getRefsIndex(map);
  if (!refs) return [];
  const packed = Object.prototype.hasOwnProperty.call(refs.byName, symbolName) ? refs.byName[symbolName] : undefined;
  if (!packed?.length) return [];

  const includeTests = options.includeTests === true;
  const out: Array<{ file: string; line: number; kind: SymbolOccurrence['kind'] }> = [];
  for (let i = 0; i + 2 < packed.length; i += 3) {
    const file = refs.files[packed[i]];
    if (!file) continue;
    if (!includeTests && isTestFile(file)) continue;
    const line = packed[i + 1];
    if (options.excludeFile && file === options.excludeFile && options.excludeLine === line) continue;
    const kind = CODE_TO_KIND[packed[i + 2]] ?? 'ref';
    out.push({ file, line, kind });
  }
  return out.sort((a, b) => (
    (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.line - b.line || KIND_TO_CODE[a.kind] - KIND_TO_CODE[b.kind]
  ));
}

/** Helper to find the best matching line inside a file for an excerpt when a `file`-kind hit is read. */
export function findBestLineInFile(lines: string[], query: string): number {
  const parsed = parseSearchQuery(query);
  const stems = new Set(parsed.terms.map((t) => t.stem));
  const ids = parsed.exactIdentifiers;
  let bestLine = 1;
  let bestScore = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();
    let score = 0;
    for (const id of ids) if (lower.includes(id)) score += 6;
    for (const ph of parsed.quotedPhrases) if (lower.includes(ph)) score += 8;
    for (const tok of splitCodeTokens(line)) {
      if (stems.has(stemWord(tok))) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestLine = i + 1;
    }
  }
  return bestLine;
}
