import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap, FileRecord, Topology } from './model.js';
import { renderMap } from './queries/map.js';
import { attachLazyRefsIndex, attachLazyTextIndex, readRefsIndex, readTextIndex } from './search/textIndex.js';
import { renderStructure } from './text/structure.js';
import { OUTPUT_FILES, SCHEMA_VERSION, SELF_IGNORE } from './version.js';

/** The four output files of a scan, written to and read from one output folder. */

/** Outputs made by another major schema version are never read or converted (CIN-15). */
export class OutputVersionError extends Error {
  constructor(file: string, found: unknown) {
    super(`${file} was made with schema version ${String(found)}; this version reads ${SCHEMA_VERSION}. Scan the folder again.`);
  }
}

export class OutputMissingError extends Error {
  constructor(file: string) {
    super(`${file} does not exist. Run "faber-atlas scan" first.`);
  }
}

export { SELF_IGNORE };

/**
 * Writes through a temporary file in the same folder, then renames it, so a reader never sees half a file.
 * The random name and the exclusive open keep a link prepared in the folder from redirecting the write.
 */
function writeAtomic(file: string, content: string): void {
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

export function writeOutputs(out: string, map: CodeMap, topology: Topology): void {
  fs.mkdirSync(out, { recursive: true });
  const ignoreFile = path.join(out, '.gitignore');
  if (!fs.existsSync(ignoreFile)) writeAtomic(ignoreFile, SELF_IGNORE);
  writeAtomic(path.join(out, OUTPUT_FILES.codeMap), `${JSON.stringify(map, null, 2)}\n`);
  writeAtomic(path.join(out, OUTPUT_FILES.topology), `${JSON.stringify(topology, null, 2)}\n`);
  writeAtomic(path.join(out, OUTPUT_FILES.topologyText), `${renderMap(map, { full: true })}\n`);
  writeAtomic(path.join(out, OUTPUT_FILES.structure), renderStructure(map));
}

function readJson<T extends { schemaVersion?: unknown }>(out: string, name: string): T {
  const file = path.join(out, name);
  if (!fs.existsSync(file)) throw new OutputMissingError(file);
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  if (doc.schemaVersion !== SCHEMA_VERSION) throw new OutputVersionError(file, doc.schemaVersion);
  return doc;
}

export function readCodeMap(out: string): CodeMap {
  const map = readJson<CodeMap>(out, OUTPUT_FILES.codeMap);
  attachLazyTextIndex(map, () => readTextIndex(out, map.generatedAt));
  attachLazyRefsIndex(map, () => readRefsIndex(out, map.generatedAt));
  return map;
}
export const readTopology = (out: string): Topology => readJson<Topology>(out, OUTPUT_FILES.topology);

/** The previous topology for a 0-change short-circuit; none when absent, damaged, or from another version. */
export function previousTopology(out: string, generatorVersion: string): Topology | undefined {
  const file = path.join(out, OUTPUT_FILES.topology);
  if (!fs.existsSync(file)) return undefined;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as Topology;
    if (doc?.schemaVersion !== SCHEMA_VERSION || doc.generatorVersion !== generatorVersion) return undefined;
    return Array.isArray(doc.nodes) && Array.isArray(doc.edges) ? doc : undefined;
  } catch {
    return undefined;
  }
}

const isList = (value: unknown, isEntry: (entry: any) => boolean): boolean => value === undefined || (Array.isArray(value) && value.every((e) => e && isEntry(e)));
const isLine = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 1;
const hasRange = (entry: any): boolean => isLine(entry.lineStart) && isLine(entry.lineEnd);

/** Whether the spec declarations and test names of a stored entry, when present, can be read by the queries. */
function hasSpecParts(record: Partial<FileRecord>): boolean {
  const isPath = (p: any) => typeof p.path === 'string' && isLine(p.line);
  const isSpec = (s: any) => typeof s.id === 'string' && ['heading', 'row', 'item'].includes(s.kind) && typeof s.text === 'string' && hasRange(s) && Array.isArray(s.paths) && isList(s.paths, isPath);
  return isList(record.specs, isSpec) && isList(record.tests, (t) => typeof t.name === 'string' && hasRange(t) && ['undefined', 'boolean'].includes(typeof t.group));
}

/** Whether a stored file entry has the parts a rescan reads; a damaged index can be valid JSON. */
function isFileRecord(entry: unknown): boolean {
  const record = entry as Partial<FileRecord> | null;
  return typeof record?.path === 'string' && Array.isArray(record.symbols) && Array.isArray(record.imports) && hasSpecParts(record);
}

/** The previous code map for an incremental scan; none when there is no file or it was made by another version. */
export function previousCodeMap(out: string, generatorVersion: string): CodeMap | undefined {
  const file = path.join(out, OUTPUT_FILES.codeMap);
  if (!fs.existsSync(file)) return undefined;
  let doc: CodeMap;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8')) as CodeMap;
  } catch {
    return undefined; // Truncated or invalid: the scan rebuilds it.
  }
  if (doc?.schemaVersion !== SCHEMA_VERSION || doc.generatorVersion !== generatorVersion) return undefined;
  return Array.isArray(doc.files) && doc.files.every(isFileRecord) ? doc : undefined;
}
