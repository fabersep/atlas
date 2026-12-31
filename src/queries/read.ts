import fs from 'node:fs';
import path from 'node:path';
import type { CodeMap, FileRecord, SymbolNode } from '../model.js';
import { isTestFile } from './map.js';
import { estimateTokens } from '../tokens.js';

/**
 * Enclosing declaration reader (`read`, v2):
 * Accepts `path/to/file.ts:84`, `path/to/file.ts#Symbol`, `Class.method`, or `functionName`
 * and returns the complete enclosing declaration (including leading docstrings/decorators and
 * private methods) with exact 1-based line numbers in a single call.
 */

export interface ReadTargetOptions {
  /** Maximum lines to return per declaration (default: 160, clamped to 20..500). */
  maxLines?: number;
  /** Number of leading doc/decorator lines to include above the symbol (default: 8). */
  docLines?: number;
}

export interface ReadTargetResult {
  target: string;
  file: string;
  label: string;
  kind: string;
  lineStart: number;
  lineEnd: number;
  truncated: boolean;
  code: string;
  estimatedTokens: number;
  /** When a symbol name matched multiple declarations, lists the other matches. */
  alternatives?: Array<{ label: string; file: string; lineStart: number; lineEnd: number }>;
}

interface FlatSym {
  record: FileRecord;
  sym: SymbolNode;
  label: string;
}

function flattenFile(record: FileRecord): FlatSym[] {
  const out: FlatSym[] = [];
  const visit = (sym: SymbolNode, owner?: string) => {
    const label = owner ? `${owner}.${sym.name}` : sym.name;
    out.push({ record, sym, label });
    for (const m of sym.members ?? []) visit(m, label);
  };
  for (const s of record.symbols) visit(s);
  return out;
}

function readSafeLines(root: string, relFile: string): string[] {
  const abs = path.join(root, relFile);
  const realRoot = fs.realpathSync(root);
  const real = fs.realpathSync(abs);
  if (real !== path.join(realRoot, relFile) || !real.startsWith(realRoot + path.sep)) {
    throw new Error(`Refusing to read path outside project root: ${relFile}`);
  }
  return fs.readFileSync(abs, 'utf8').split(/\r?\n/);
}

function findLeadingDocStart(lines: string[], start: number, maxLookback: number): number {
  let docStart = start;
  for (let ln = start - 1; ln >= Math.max(1, start - maxLookback); ln--) {
    const t = (lines[ln - 1] ?? '').trim();
    if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/') || t.startsWith('///') || t.startsWith('#') || t.startsWith('@') || t.startsWith('[')) {
      docStart = ln;
    } else {
      break;
    }
  }
  return docStart;
}

function formatSlice(lines: string[], start: number, end: number, maxLines: number, anchor = start): { lineStart: number; lineEnd: number; truncated: boolean; code: string } {
  const originalStart = Math.max(1, start);
  const clampedStart = Math.max(originalStart, anchor - maxLines + 1);
  const clampedEnd = Math.min(lines.length, Math.max(clampedStart, end));
  const actualEnd = clampedEnd - clampedStart + 1 > maxLines ? clampedStart + maxLines - 1 : clampedEnd;
  const truncated = clampedStart > originalStart || actualEnd < clampedEnd;
  const out: string[] = [];
  if (clampedStart > originalStart) out.push(`... (lines ${originalStart}-${clampedStart - 1} omitted)`);
  for (let ln = clampedStart; ln <= actualEnd; ln++) {
    out.push(`${ln}: ${lines[ln - 1] ?? ''}`);
  }
  if (actualEnd < clampedEnd) out.push(`... (${clampedEnd - actualEnd} more lines; lines ${actualEnd + 1}-${clampedEnd})`);
  return { lineStart: clampedStart, lineEnd: actualEnd, truncated, code: out.join('\n') };
}

function normalizeRelPath(rawPath: string, root: string): string {
  const trimmed = rawPath.trim();
  if (path.isAbsolute(trimmed)) {
    const resolved = path.resolve(trimmed);
    const resolvedRoot = path.resolve(root);
    const roots = [resolvedRoot];
    try {
      const realRoot = fs.realpathSync(root);
      if (realRoot !== resolvedRoot) roots.push(realRoot);
    } catch {
      // Ignore if root cannot be realpath'd.
    }
    for (const r of roots) {
      if (resolved.startsWith(r + path.sep)) {
        return path.relative(r, resolved).split(path.sep).join('/');
      }
    }
    try {
      const realTarget = fs.realpathSync(trimmed);
      for (const r of roots) {
        if (realTarget.startsWith(r + path.sep)) {
          return path.relative(r, realTarget).split(path.sep).join('/');
        }
      }
    } catch {
      // Non-existent absolute path falls through to "File not in code map".
    }
  }
  return trimmed.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Resolves `file:line`, `file#Symbol`, `file:Symbol`, `Class.method`, or `Symbol` and returns its complete line-numbered source. */
export function readTarget(map: CodeMap, root: string, rawTarget: string, options: ReadTargetOptions = {}): ReadTargetResult {
  const target = rawTarget.trim().replace(/^\.\//, '');
  if (!target) throw new Error('target is required (e.g. "src/file.ts:84" or "AuthService.changePassword").');
  const maxLines = Math.max(20, Math.min(options.maxLines ?? 160, 500));
  const docLines = Math.max(0, Math.min(options.docLines ?? 8, 25));

  const recordsByPath = new Map(map.files.map((f) => [f.path, f]));

  // Form 1: `path/to/file.ts:84` or `path/to/file.ts:84-120` (also accepts absolute paths inside root)
  const locMatch = /^(.+?):(\d+)(?:-(\d+))?$/.exec(target);
  if (locMatch) {
    const filePath = normalizeRelPath(locMatch[1], root);
    const lineNo = Number(locMatch[2]);
    const explicitEnd = locMatch[3] ? Number(locMatch[3]) : undefined;
    const record = recordsByPath.get(filePath);
    if (!record) throw new Error(`File not in code map: ${filePath}`);
    const lines = readSafeLines(root, record.path);

    if (lineNo < 1) throw new Error('Line numbers start at 1.');
    if (lineNo > lines.length) throw new Error(`Line ${lineNo} is past the end of ${record.path}.`);
    if (explicitEnd && explicitEnd >= lineNo) {
      const slice = formatSlice(lines, lineNo, explicitEnd, maxLines);
      return {
        target,
        file: record.path,
        label: `${record.path}:${slice.lineStart}-${slice.lineEnd}`,
        kind: 'range',
        ...slice,
        estimatedTokens: estimateTokens(slice.code),
      };
    }

    // Find the smallest enclosing symbol containing `lineNo` (preferring callables over containers)
    const enclosing = flattenFile(record)
      .filter(({ sym }) => lineNo >= sym.lineStart && lineNo <= sym.lineEnd)
      .sort((a, b) => (a.sym.lineEnd - a.sym.lineStart) - (b.sym.lineEnd - b.sym.lineStart));

    if (enclosing.length > 0) {
      const best = enclosing[0];
      const start = findLeadingDocStart(lines, best.sym.lineStart, docLines);
      const slice = formatSlice(lines, start, best.sym.lineEnd, maxLines, lineNo);
      return {
        target,
        file: record.path,
        label: best.label,
        kind: best.sym.kind,
        ...slice,
        estimatedTokens: estimateTokens(slice.code),
      };
    }

    // Line is outside any declaration (top-level code/imports): return a ±20-line window
    const slice = formatSlice(lines, Math.max(1, lineNo - Math.min(15, maxLines - 1)), Math.min(lines.length, lineNo + 25), maxLines);
    return {
      target,
      file: record.path,
      label: `${record.path}:${lineNo}`,
      kind: 'file',
      ...slice,
      estimatedTokens: estimateTokens(slice.code),
    };
  }

  // Form 2: `path/to/file.ts#Symbol` or `path/to/file.ts:Symbol` (LLMs commonly use `:` like `file:line`)
  const hashIdx = target.indexOf('#');
  const colonIdx = hashIdx < 0 ? target.lastIndexOf(':') : -1;
  const colonFile = colonIdx > 0 ? normalizeRelPath(target.slice(0, colonIdx), root) : undefined;
  const fileSymSplit =
    hashIdx > 0
      ? { filePath: normalizeRelPath(target.slice(0, hashIdx), root), symName: target.slice(hashIdx + 1) }
      : colonFile && recordsByPath.has(colonFile)
        ? { filePath: colonFile, symName: target.slice(colonIdx + 1) }
        : undefined;

  const allFlat: FlatSym[] = [];
  if (fileSymSplit) {
    const { filePath } = fileSymSplit;
    const symName = fileSymSplit.symName.trim().replace(/\(\)$/, '');
    const record = recordsByPath.get(filePath);
    if (!record) throw new Error(`File not in code map: ${filePath}`);
    const flat = flattenFile(record);
    let matches = flat.filter((f) => f.label === symName || f.sym.name === symName);
    if (matches.length === 0) {
      const lower = symName.toLowerCase();
      matches = flat.filter((f) => f.label.toLowerCase() === lower || f.sym.name.toLowerCase() === lower);
    }
    if (matches.length === 0) throw new Error(`Symbol "${symName}" not found in ${filePath}`);
    allFlat.push(...matches);
  } else {
    // Form 3: Exact symbol name (`Class.method` or `functionName` or `ClassName`)
    const cleanSym = target.replace(/\(\)$/, '');
    for (const record of map.files) {
      for (const f of flattenFile(record)) {
        if (f.label === cleanSym || f.sym.name === cleanSym) allFlat.push(f);
      }
    }
    if (allFlat.length === 0) {
      // Case-insensitive fallback
      const lower = cleanSym.toLowerCase();
      for (const record of map.files) {
        for (const f of flattenFile(record)) {
          if (f.label.toLowerCase() === lower || f.sym.name.toLowerCase() === lower) allFlat.push(f);
        }
      }
    }
    if (allFlat.length === 0) throw new Error(`Symbol or file:line not found in code map: ${target}`);
    // Prefer exact `label` match, exported definitions, and non-test files
    allFlat.sort((a, b) => {
      const aExact = a.label === cleanSym ? 0 : 1;
      const bExact = b.label === cleanSym ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      if (a.sym.exported !== b.sym.exported) return a.sym.exported ? -1 : 1;
      return Number(isTestFile(a.record.path)) - Number(isTestFile(b.record.path))
        || a.record.path.localeCompare(b.record.path) || a.sym.lineStart - b.sym.lineStart;
    });
  }

  const chosen = allFlat[0];
  const lines = readSafeLines(root, chosen.record.path);
  const start = findLeadingDocStart(lines, chosen.sym.lineStart, docLines);
  const slice = formatSlice(lines, start, chosen.sym.lineEnd, maxLines);
  const alternatives = allFlat.slice(1, 6).map((a) => ({
    label: a.label,
    file: a.record.path,
    lineStart: a.sym.lineStart,
    lineEnd: a.sym.lineEnd,
  }));

  return {
    target,
    file: chosen.record.path,
    label: chosen.label,
    kind: chosen.sym.kind,
    ...slice,
    estimatedTokens: estimateTokens(slice.code),
    ...(alternatives.length ? { alternatives } : {}),
  };
}

export function renderReadTarget(res: ReadTargetResult): string {
  const header = `${res.label} [${res.kind}] (${res.file}:${res.lineStart}-${res.lineEnd})`;
  const parts = [header, '```', res.code, '```'];
  if (res.alternatives?.length) {
    parts.push(`Other matches: ${res.alternatives.map((a) => `${a.label} (${a.file}:${a.lineStart})`).join(', ')}`);
  }
  return parts.join('\n');
}
