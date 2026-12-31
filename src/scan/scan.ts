import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap, FileRecord, Generator, ScanSummary, Topology } from '../model.js';
import type { LanguagePack } from '../packs/pack.js';
import { buildTopology } from '../graph/topology.js';
import { recordScanMetric } from '../metrics/log.js';
import { previousCodeMap, previousTopology, writeOutputs } from '../outputs.js';
import {
  attachLazyRefsIndex,
  attachLazyTextIndex,
  attachRefsIndex,
  attachTextIndex,
  buildOrUpdateSidecarIndexes,
  isTextIndexMetaFresh,
  readRefsIndex,
  readTextIndex,
  writeRefsIndex,
  writeTextIndex,
  writeTextIndexMeta,
} from '../search/textIndex.js';
import { GENERATOR_VERSION, OUTPUT_FILES, SCHEMA_VERSION } from '../version.js';
import { walkProject, type WalkedFile } from '../walk/walk.js';
import { dependencyAudit } from './audit.js';
import { DEFAULT_MAX_DATA_FILE_BYTES, DEFAULT_MAX_FILE_BYTES, packFor, parsedRecord, unsupportedRecord } from './records.js';
import { resolveImports } from './resolveImports.js';
import { inferFileRoles } from './roles.js';
import { resolveSpecPaths } from './specPaths.js';

/** A scan (FR-01): walk the folder, parse what changed, resolve imports, build the graph, write the four outputs. */

export interface ScanOptions {
  /** The folder to scan. */
  root: string;
  /** The output folder; `<root>/.faber-atlas` when absent. */
  out?: string;
  /** Paths relative to `root` that are left out, as if they were ignored. */
  exclude?: string[];
  /** Parse every file again instead of reusing the records of unchanged ones. */
  full?: boolean;
  /** Files larger than this are listed without being parsed; 200 KB when absent. */
  maxFileBytes?: number;
  /** The same for data files (JSON, YAML), which are only shaped; 20 MB when absent. */
  maxDataFileBytes?: number;
  packs: LanguagePack[];
  /** Epoch ms after which the scan stops with an error, checked before each file is parsed, before the graph is built and before writing. */
  deadline?: number;
}

export interface ScanResult {
  map: CodeMap;
  topology: Topology;
  out: string;
}

/** Records of the previous scan that still match the file's size and modification time. */
function reusable(previous: CodeMap | undefined): Map<string, FileRecord> {
  return new Map((previous?.files ?? []).map((f) => [f.path, f]));
}

function sizeLimit(options: ScanOptions, pack: LanguagePack): number {
  return pack.data ? (options.maxDataFileBytes ?? DEFAULT_MAX_DATA_FILE_BYTES) : (options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES);
}

function checkDeadline(options: ScanOptions): void {
  if (options.deadline !== undefined && Date.now() >= options.deadline) throw new Error('The scan ran out of time.');
}

async function recordsOf(options: ScanOptions, files: WalkedFile[], previous: Map<string, FileRecord>) {
  const records: FileRecord[] = [];
  let parsed = 0;
  let reused = 0;
  for (const file of files) {
    const old = previous.get(file.path);
    const pack = packFor(file.path, options.packs);
    // Another pack (or none) read the file before: its record says nothing about what this pack finds.
    if (old && old.language === (pack?.id ?? 'other') && old.sizeBytes === file.sizeBytes && old.mtimeMs === file.mtimeMs) {
      records.push(old);
      reused++;
    } else if (!pack) records.push(unsupportedRecord(file));
    else {
      checkDeadline(options);
      records.push(await parsedRecord(options.root, file, pack, sizeLimit(options, pack)));
      parsed++;
    }
  }
  return { records, parsed, reused };
}

function extensionOf(file: string): string {
  const ext = path.posix.extname(file);
  return ext || path.posix.basename(file);
}

function summarize(records: FileRecord[], leftOut: string[], parsed: number, durationMs: number): ScanSummary {
  const count = (key: (r: FileRecord) => string, list: FileRecord[]) => list.reduce<Record<string, number>>((acc, r) => ({ ...acc, [key(r)]: (acc[key(r)] ?? 0) + 1 }), {});
  const countSymbols = (list: FileRecord[]): number => list.reduce((sum, r) => sum + r.symbols.length + r.symbols.reduce((m, s) => m + (s.members?.length ?? 0), 0), 0);
  const partial = records.filter((r) => r.partial).map((r) => ({ path: r.path, error: r.error! }));
  return {
    files: records.length, parsed, reused: records.length - parsed,
    failed: records.filter((r) => r.error && !r.partial).map((r) => ({ path: r.path, error: r.error! })),
    unsupported: count((r) => extensionOf(r.path), records.filter((r) => r.language === 'other')),
    languages: count((r) => r.language, records),
    ...(partial.length ? { partial } : {}),
    ...(leftOut.length ? { leftOut } : {}),
    symbols: countSymbols(records),
    rawTokens: records.reduce((s, r) => s + r.rawTokens, 0),
    skeletonTokens: records.reduce((s, r) => s + r.skeletonTokens, 0),
    durationMs,
  };
}

function sameLeftOut(a: string[] | undefined, b: string[]): boolean {
  const prev = a ?? [];
  return prev.length === b.length && prev.every((v, i) => v === b[i]);
}

function attachSidecars(root: string, out: string, map: CodeMap): void {
  const rebuild = () => {
    const { textIndex, refsIndex } = buildOrUpdateSidecarIndexes(root, map.files, readTextIndex(out), readRefsIndex(out));
    writeTextIndex(out, textIndex, map.generatedAt);
    writeRefsIndex(out, refsIndex, map.generatedAt);
    writeTextIndexMeta(out, map);
    attachTextIndex(map, textIndex);
    attachRefsIndex(map, refsIndex);
    return { textIndex, refsIndex };
  };

  if (isTextIndexMetaFresh(out, map)) {
    attachLazyTextIndex(map, () => readTextIndex(out, map.generatedAt) ?? rebuild().textIndex);
    attachLazyRefsIndex(map, () => readRefsIndex(out, map.generatedAt) ?? rebuild().refsIndex);
  } else {
    rebuild();
  }
}

function sameSpecStates(previous: FileRecord[], current: FileRecord[]): boolean {
  return current.every((record, i) => record === previous[i] || record.specs?.every(
    (spec, j) => spec.paths.every((ref, k) => ref.state === previous[i]?.specs?.[j]?.paths[k]?.state),
  ));
}

export async function scan(options: ScanOptions, cached?: Pick<ScanResult, 'map' | 'topology'>): Promise<ScanResult> {
  const started = Date.now();
  const root = path.resolve(options.root);
  const out = path.resolve(options.out ?? path.join(root, '.faber-atlas'));
  const { files, leftOut } = walkProject(root, options.exclude);
  const prevMap = options.full ? undefined : cached?.map ?? previousCodeMap(out, GENERATOR_VERSION);
  const previous = reusable(prevMap);
  const { records: raw, parsed, reused } = await recordsOf({ ...options, root }, files, previous);

  // The file list can stay unchanged while a folder named by a document is created or removed.
  const withSpecPaths = resolveSpecPaths(root, out, raw, options.exclude);
  if (prevMap && reused === files.length && files.length === previous.size
      && sameLeftOut(prevMap.summary.leftOut, leftOut) && sameSpecStates(raw, withSpecPaths)) {
    const prevTopo = cached?.topology ?? previousTopology(out, GENERATOR_VERSION);
    const outputsExist = [OUTPUT_FILES.topologyText, OUTPUT_FILES.structure, '.gitignore']
      .every((file) => fs.existsSync(path.join(out, file)));
    if (prevTopo?.generatedAt === prevMap.generatedAt && outputsExist) {
      const unchangedMap: CodeMap = {
        ...prevMap,
        summary: { ...prevMap.summary, parsed: 0, reused, durationMs: Date.now() - started },
      };
      attachSidecars(root, out, unchangedMap);
      recordScanMetric(out, unchangedMap.summary, true);
      return { map: unchangedMap, topology: prevTopo, out };
    }
  }

  checkDeadline(options);
  const resolved = resolveImports(root, withSpecPaths, options.packs);
  const records = resolved.map((r) => {
    const roles = inferFileRoles(r, r.roles);
    return roles.length ? { ...r, roles } : r;
  });
  const previousTime = prevMap ? Date.parse(prevMap.generatedAt) : NaN;
  const generatedAt = new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
  const generator: Generator = { schemaVersion: SCHEMA_VERSION, generatorVersion: GENERATOR_VERSION, generatedAt };
  const codeLanguages = new Set(options.packs.filter((p) => p.resolve).map((p) => p.id));
  const topology = buildTopology(records, codeLanguages, generator);
  const map: CodeMap = { ...generator, rootName: path.basename(root), summary: summarize(records, leftOut, parsed, Date.now() - started), files: records, audit: dependencyAudit(records) };
  checkDeadline(options);
  writeOutputs(out, map, topology);
  const { textIndex, refsIndex } = buildOrUpdateSidecarIndexes(
    root,
    records,
    options.full ? undefined : readTextIndex(out),
    options.full ? undefined : readRefsIndex(out),
  );
  writeTextIndex(out, textIndex, map.generatedAt);
  writeRefsIndex(out, refsIndex, map.generatedAt);
  writeTextIndexMeta(out, map);
  attachTextIndex(map, textIndex);
  attachRefsIndex(map, refsIndex);
  const totalDurationMs = Date.now() - started;
  map.summary.durationMs = totalDurationMs;
  recordScanMetric(out, map.summary, previous.size > 0);
  return { map, topology, out };
}
