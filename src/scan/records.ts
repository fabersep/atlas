import fs from 'node:fs';
import path from 'node:path';
import type { FileRecord, SymbolNode } from '../model.js';
import { isTestFile } from '../queries/map.js';
import { ParseError, type LanguagePack } from '../packs/pack.js';
import { skeletonOf } from '../text/declarations.js';
import { estimateTokens } from '../tokens.js';
import type { WalkedFile } from '../walk/walk.js';

/** One file's record: parsed by its pack, or listed without symbols when no pack claims it or it is too large. */

export const DEFAULT_MAX_FILE_BYTES = 200_000;
/** Data files (JSON, YAML) are only shaped, so much larger ones are read. */
export const DEFAULT_MAX_DATA_FILE_BYTES = 20_000_000;

export function packFor(file: string, packs: LanguagePack[]): LanguagePack | undefined {
  return packs.find((p) => p.claims(file));
}

function base(file: WalkedFile, language: string): FileRecord {
  return { path: file.path, language, sizeBytes: file.sizeBytes, mtimeMs: file.mtimeMs, symbols: [], imports: [], skeleton: '', rawTokens: 0, skeletonTokens: 0 };
}

/** A file no pack claims: listed as `other`, never read, never guessed at (CIN-05). */
export function unsupportedRecord(file: WalkedFile): FileRecord {
  return base(file, 'other');
}

const touches = (ranges: Array<[number, number]>, symbol: { lineStart: number; lineEnd: number }) =>
  ranges.some(([start, end]) => symbol.lineStart <= end && symbol.lineEnd >= start);

/** Symbols outside the broken lines; a container that holds members keeps the members that are intact. */
function intactSymbols(symbols: SymbolNode[], broken: Array<[number, number]>): SymbolNode[] {
  return symbols.flatMap((s): SymbolNode[] => {
    if (!touches(broken, s)) return [s];
    return s.members?.length ? [{ ...s, members: intactSymbols(s.members, broken) }] : [];
  });
}

/** Parses one file with its pack. A ParseError is recorded on the file; a partial parse keeps the symbols outside the broken part (CIN-04); any other error is a bug and propagates. */
export async function parsedRecord(root: string, file: WalkedFile, pack: LanguagePack, maxBytes: number): Promise<FileRecord> {
  const record: FileRecord = { ...base(file, pack.id), ...(pack.document ? { document: true } : {}) };
  if (file.sizeBytes > maxBytes) return { ...record, skipped: `larger than ${Math.round(maxBytes / 1000)} KB` };
  const content = fs.readFileSync(path.join(root, file.path), 'utf8');
  record.rawTokens = estimateTokens(content);
  try {
    const parsed = await pack.parse({ path: file.path, content });
    const broken = parsed.partial?.errorLines;
    const symbols = broken ? intactSymbols(parsed.symbols, broken) : parsed.symbols;
    const imports = broken ? parsed.imports.filter((i) => !touches(broken, { lineStart: i.line, lineEnd: i.line })) : parsed.imports;
    const skeleton = broken || !parsed.skeleton ? skeletonOf(symbols, content) : parsed.skeleton;
    // A test's name is on its first line, so a broken line further down does not lose the name.
    const tests = broken ? parsed.tests?.filter((t) => !touches(broken, { lineStart: t.lineStart, lineEnd: t.lineStart })) : parsed.tests;
    return {
      ...record, symbols, skeleton, skeletonTokens: estimateTokens(skeleton),
      imports: imports.map((i) => ({ ...i, kind: 'unresolved' as const })),
      ...(parsed.partial ? { error: parsed.partial.error, partial: true } : {}),
      ...(parsed.declares ? { declares: parsed.declares } : {}),
      ...(parsed.roles?.length ? { roles: parsed.roles } : {}),
      ...(parsed.specs?.length && !isTestFile(file.path) ? { specs: parsed.specs } : {}),
      ...(tests?.length ? { tests } : {}),
    };
  } catch (err) {
    if (err instanceof ParseError) return { ...record, error: err.message };
    throw err;
  }
}
