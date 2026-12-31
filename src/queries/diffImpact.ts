import { execFileSync, spawnSync } from 'node:child_process';
import type { LanguagePack } from '../packs/pack.js';
import { unsupportedRecord } from '../scan/records.js';
import { resolveImports } from '../scan/resolveImports.js';
import type { CodeMap, FileRecord, SymbolNode } from '../model.js';
import { lookupOccurrences, type SymbolOccurrence } from '../search/textIndex.js';
import { coverageNote } from './coverage.js';
import { impact, type FlowNode } from './flow.js';
import { isTestFile } from './map.js';

/**
 * Git-diff blast-radius & test selector (`impact --diff`, v2):
 * Inspects changed hunks in the working tree (or against `--base <ref>`), maps them to
 * enclosing declarations, and reports resolved callers, type/JSX/callback references,
 * framework entrypoints (routes/events/jobs), affected test files, and explicit uncertainty.
 */

export type ImpactConfidence = 'resolved' | 'inferred' | 'possible';

export interface DiffChangedSymbol {
  file: string;
  label: string;
  name: string;
  kind: string;
  lineStart: number;
  lineEnd: number;
  changedLines: number[];
  omittedCallers?: number;
  omittedReferences?: number;
  callers: Array<{ label: string; file: string; line: number; confidence: ImpactConfidence; entrypoints?: string[] }>;
  references: Array<{ file: string; line: number; kind: SymbolOccurrence['kind']; confidence: ImpactConfidence }>;
  entrypoints: string[];
  tests: Array<{ file: string; line?: number; confidence: ImpactConfidence }>;
  uncertainCount: number;
}

export interface DiffImpactResult {
  base: string;
  changedFiles: string[];
  symbols: DiffChangedSymbol[];
  deletedFiles?: Array<{ file: string; importers: string[] }>;
  affectedTests: Array<{ file: string; confidence: ImpactConfidence }>;
  coverage?: string;
}

/** Git C-quotes names with tabs, quotes and other special bytes. */
function patchPath(header: string, prefix: string): string | undefined {
  const value = header.slice(4).replace(/\t$/, '');
  const decoded = value.startsWith('"')
    ? Buffer.from(value.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, escape: string) => {
        if (escape.length === 3) return String.fromCharCode(Number.parseInt(escape, 8));
        return ({ a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' } as Record<string, string>)[escape] ?? escape;
      }), 'latin1').toString('utf8')
    : value;
  return decoded.startsWith(prefix) ? decoded.slice(prefix.length) : undefined;
}

/** Parses changed paths and 1-based added lines. A deletion has no line in the working tree. */
export function parseGitDiffLines(diffText: string): Map<string, number[]> {
  const byFile = new Map<string, number[]>();
  let oldFile: string | undefined;
  let currentFile: string | undefined;
  let inHunks = false;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      oldFile = currentFile = undefined;
      inHunks = false;
    } else if (!inHunks && line.startsWith('--- ')) {
      oldFile = patchPath(line, 'a/');
    } else if (!inHunks && line.startsWith('+++ ')) {
      currentFile = patchPath(line, 'b/');
      const file = currentFile ?? oldFile;
      if (file && !byFile.has(file)) byFile.set(file, []);
    } else if (line.startsWith('@@ ')) {
      inHunks = true;
      const match = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (!currentFile || !match) continue;
      const lines = byFile.get(currentFile)!;
      const start = Number(match[1]);
      const count = match[2] === undefined ? 1 : Number(match[2]);
      for (let lineNumber = start; lineNumber < start + count; lineNumber++) lines.push(lineNumber);
    }
  }
  return byFile;
}

function gitChanges(root: string, base?: string) {
  const options = { cwd: root, encoding: 'utf8', timeout: 10_000, maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] } as const;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { ...options, stdio: [...options.stdio] });
  if (base !== undefined && (!base || base.startsWith('-') || /[\x00\r\n]/.test(base))) {
    throw new Error('Invalid Git base ref.');
  }

  let compare: string;
  if (base !== undefined) {
    const commit = git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim();
    compare = git('merge-base', commit, 'HEAD').trim();
  } else {
    const head = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { ...options, stdio: [...options.stdio] });
    if (head.error) throw head.error;
    if (head.status === 0) compare = head.stdout.trim();
    else if (head.status === 1) compare = git('hash-object', '-t', 'tree', '--stdin').trim();
    else throw new Error(head.stderr.trim() || 'Could not resolve Git HEAD.');
  }

  const diffArgs = ['-c', 'core.quotePath=true', 'diff', '--relative', '--no-color', '--no-ext-diff',
    '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '--ignore-submodules=none'];
  const changedByFile = parseGitDiffLines(git(...diffArgs, '-U0', compare, '--'));
  const status = git(...diffArgs, '--name-status', '-z', compare, '--').split('\0');
  const deleted = new Set<string>();
  for (let i = 0; i + 1 < status.length; i += 2) {
    const file = status[i + 1];
    if (status[i] === 'D') deleted.add(file);
    if (!changedByFile.has(file)) changedByFile.set(file, []);
  }
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z', '--', '.').split('\0').filter(Boolean)) {
    if (!changedByFile.has(file)) changedByFile.set(file, []);
  }
  return { changedByFile, deleted };
}

function flattenSymbols(record: FileRecord): Array<{ sym: SymbolNode; label: string }> {
  const out: Array<{ sym: SymbolNode; label: string }> = [];
  const visit = (sym: SymbolNode, owner?: string) => {
    const label = owner ? `${owner}.${sym.name}` : sym.name;
    for (const m of sym.members ?? []) visit(m, label);
    out.push({ sym, label });
  };
  for (const s of record.symbols) visit(s);
  return out;
}

function collectUpstream(node: FlowNode, callers: DiffChangedSymbol['callers'], entrypoints: Set<string>, seen = new Set<string>()): void {
  if (node.entrypoints?.length) for (const ep of node.entrypoints) entrypoints.add(ep);
  for (const child of node.children) {
    if (child.entrypoints?.length) for (const ep of child.entrypoints) entrypoints.add(ep);
    if (child.file && child.line && !seen.has(child.id)) {
      seen.add(child.id);
      callers.push({
        label: child.label,
        file: child.file,
        line: child.callLine ?? child.line,
        confidence: 'resolved',
        ...(child.entrypoints?.length ? { entrypoints: child.entrypoints } : {}),
      });
    }
    collectUpstream(child, callers, entrypoints, seen);
  }
}

export function diffImpact(
  map: CodeMap,
  root: string,
  options: { base?: string; depth?: number; diffText?: string; packs?: LanguagePack[] } = {},
): DiffImpactResult {
  const depth = Math.max(1, Math.min(options.depth ?? 4, 10));
  const { changedByFile, deleted } = options.diffText === undefined
    ? gitChanges(root, options.base)
    : { changedByFile: parseGitDiffLines(options.diffText), deleted: new Set<string>() };
  const importRecords = deleted.size && options.packs
    ? resolveImports(root, [
        ...map.files.filter((record) => !deleted.has(record.path)),
        ...[...deleted].map((file) => unsupportedRecord({ path: file, sizeBytes: Number.POSITIVE_INFINITY, mtimeMs: 0 })),
      ], options.packs).filter((record) => !deleted.has(record.path))
    : map.files;
  const deletedImporters = new Map([...deleted].map((file) => [file, new Set<string>()]));
  if (deleted.size) {
    for (const record of importRecords) {
      for (const { target } of record.imports) {
        if (target) deletedImporters.get(target)?.add(record.path);
      }
    }
  }
  const deletedFiles = [...deletedImporters].map(([file, importers]) => ({ file, importers: [...importers].sort() }));
  const recordsByPath = new Map(map.files.map((f) => [f.path, f]));

  // Map file -> test files that directly import it
  const testImporters = new Map<string, string[]>();
  for (const r of map.files) {
    if (!isTestFile(r.path)) continue;
    for (const imp of r.imports) {
      if (imp.kind === 'file' && imp.target) {
        const list = testImporters.get(imp.target) ?? [];
        list.push(r.path);
        testImporters.set(imp.target, list);
      }
    }
  }

  const symbols: DiffChangedSymbol[] = [];
  const allTests = new Map<string, ImpactConfidence>();
  const rankConf = (c: ImpactConfidence) => (c === 'resolved' ? 3 : c === 'inferred' ? 2 : 1);
  const addTest = (file: string, conf: ImpactConfidence) => {
    const prev = allTests.get(file);
    if (!prev || rankConf(conf) > rankConf(prev)) allTests.set(file, conf);
  };

  for (const { importers } of deletedFiles) {
    for (const file of importers) if (isTestFile(file)) addTest(file, 'inferred');
  }

  for (const [file, lines] of changedByFile) {
    if (deleted.has(file)) continue;
    if (isTestFile(file)) {
      addTest(file, 'resolved');
      continue;
    }
    const record = recordsByPath.get(file);
    if (!record) continue;

    for (const tf of testImporters.get(file) ?? []) addTest(tf, 'inferred');

    const flat = flattenSymbols(record);
    // Group changed lines by their smallest enclosing declaration
    const bySym = new Map<string, { sym: SymbolNode; label: string; lines: number[] }>();
    for (const ln of lines) {
      const enc = flat
        .filter(({ sym }) => ln >= sym.lineStart && ln <= sym.lineEnd)
        .sort((a, b) => (a.sym.lineEnd - a.sym.lineStart) - (b.sym.lineEnd - b.sym.lineStart));
      if (!enc.length) continue;
      const best = enc[0];
      const key = `${best.label}:${best.sym.lineStart}`;
      const existing = bySym.get(key);
      if (existing) existing.lines.push(ln);
      else bySym.set(key, { sym: best.sym, label: best.label, lines: [ln] });
    }

    for (const { sym, label, lines: symLines } of bySym.values()) {
      const callers: DiffChangedSymbol['callers'] = [];
      const entrypoints = new Set<string>(sym.entrypoints ?? []);
      const tests = new Map<string, { file: string; line?: number; confidence: ImpactConfidence }>();
      let uncertainCount = 0;

      const allowRepoWide = sym.exported && sym.kind !== 'field' && sym.name.length >= 5;
      const importsThis = (from: string) => recordsByPath.get(from)?.imports.some((imp) => imp.target === file) ?? false;

      // 1. Static FlowGraph upstream impact (including tests)
      try {
        const res = impact(map, `${file}#${label}`, { depth, includeTests: true });
        for (const r of res.roots) collectUpstream(r, callers, entrypoints);
        for (const pc of res.possibleCallers ?? []) {
          if (!allowRepoWide && pc.file !== file && !importsThis(pc.file)) continue;
          uncertainCount++;
          if (isTestFile(pc.file)) {
            tests.set(pc.file, { file: pc.file, line: pc.line, confidence: 'possible' });
            addTest(pc.file, 'possible');
          } else {
            callers.push({ label: pc.label, file: pc.file, line: pc.line, confidence: 'possible' });
          }
        }
      } catch {
        // Non-callable symbol (type, interface, enum, variable) — handled via occurrence lookup below!
      }

      // 2. Persisted occurrence lookup (catches JS/TS describe/it/test calls, JSX, callbacks, types, DTOs!)
      // For private/non-exported symbols or fields, restrict occurrences to the same file or files that import it (no repo-wide noise).
      const occs = lookupOccurrences(map, sym.name, { includeTests: true, excludeFile: file, excludeLine: sym.lineStart });
      const callerFiles = new Set(callers.map((c) => `${c.file}:${c.line}`));
      const references: DiffChangedSymbol['references'] = [];
      let omittedReferences = 0;

      // Check which referencing files actually import this file (or a barrel) to assign `inferred` vs `possible`
      for (const occ of occs) {
        if (callerFiles.has(`${occ.file}:${occ.line}`)) continue;
        const importsFile = importsThis(occ.file);
        if (!allowRepoWide && occ.file !== file && !importsFile) continue;
        const conf: ImpactConfidence = importsFile ? 'inferred' : 'possible';
        if (conf === 'possible') uncertainCount++;
        if (isTestFile(occ.file)) {
          const prev = tests.get(occ.file);
          if (!prev || rankConf(conf) > rankConf(prev.confidence)) {
            tests.set(occ.file, { file: occ.file, line: occ.line, confidence: conf });
          }
          addTest(occ.file, conf);
        } else if (references.length < 15) {
          references.push({ file: occ.file, line: occ.line, kind: occ.kind, confidence: conf });
        } else {
          omittedReferences++;
        }
      }

      // Add direct test importers as inferred tests for this file
      for (const tf of testImporters.get(file) ?? []) {
        if (!tests.has(tf)) tests.set(tf, { file: tf, confidence: 'inferred' });
      }

      // Separate test callers into `tests`
      const nonTestCallers = callers.filter((c) => {
        if (isTestFile(c.file)) {
          tests.set(c.file, { file: c.file, line: c.line, confidence: c.confidence });
          addTest(c.file, c.confidence);
          return false;
        }
        return true;
      });

      symbols.push({
        file,
        label,
        name: sym.name,
        kind: sym.kind,
        lineStart: sym.lineStart,
        lineEnd: sym.lineEnd,
        changedLines: symLines,
        callers: nonTestCallers.slice(0, 12),
        references,
        ...(nonTestCallers.length > 12 ? { omittedCallers: nonTestCallers.length - 12 } : {}),
        ...(omittedReferences ? { omittedReferences } : {}),
        entrypoints: [...entrypoints],
        tests: [...tests.values()],
        uncertainCount,
      });
    }
  }

  const affectedTests = [...allTests.entries()]
    .map(([file, confidence]) => ({ file, confidence }))
    .sort((a, b) => rankConf(b.confidence) - rankConf(a.confidence) || a.file.localeCompare(b.file));

  const coverage = coverageNote(map);
  return {
    base: options.base ?? 'working-tree',
    changedFiles: [...changedByFile.keys()],
    symbols,
    ...(deletedFiles.length ? { deletedFiles } : {}),
    affectedTests,
    ...(coverage ? { coverage } : {}),
  };
}

export function renderDiffImpact(res: DiffImpactResult): string {
  if (res.changedFiles.length === 0) return 'No git diff changes detected.';
  const lines: string[] = [
    `Atlas impact --diff (${res.base}): ${res.changedFiles.length} changed file(s), ${res.symbols.length} changed symbol(s)`,
  ];

  for (const { file, importers } of res.deletedFiles ?? []) {
    lines.push(`DELETED  ${file}`);
    if (!importers.length) lines.push('  IMPORTERS  none traced');
    for (const importer of importers.slice(0, 20)) lines.push(`  IMPORTER  ${importer}`);
    if (importers.length > 20) lines.push(`  ... +${importers.length - 20} more importers`);
  }
  const explained = new Set([...res.symbols.map((symbol) => symbol.file), ...(res.deletedFiles ?? []).map(({ file }) => file)]);
  for (const file of res.changedFiles) if (!explained.has(file)) lines.push(`CHANGED  ${file}`);

  for (const s of res.symbols) {
    lines.push('');
    lines.push(`TARGET  ${s.file}:${s.lineStart}-${s.lineEnd}  ${s.label} [${s.kind}]`);
    if (s.entrypoints.length) lines.push(`  ENTRYPOINTS  ${s.entrypoints.join(', ')}`);
    if (s.callers.length) {
      lines.push(`  CALLERS (${s.callers.length})`);
      for (const c of s.callers) {
        const ep = c.entrypoints?.length ? ` [${c.entrypoints.join(', ')}]` : '';
        lines.push(`    [${c.confidence}] ${c.label} (${c.file}:${c.line})${ep}`);
      }
    }
    if (s.omittedCallers) lines.push(`    ... +${s.omittedCallers} more callers`);
    if (s.references.length) {
      lines.push(`  REFERENCES (${s.references.length})`);
      for (const r of s.references) {
        lines.push(`    [${r.confidence} ${r.kind}] ${r.file}:${r.line}`);
      }
    }
    if (s.omittedReferences) lines.push(`    ... +${s.omittedReferences} more references`);
    if (!s.callers.length && !s.references.length) {
      lines.push('  CONSUMERS  none found statically (verify dynamic/string callers before deleting)');
    }
    if (s.uncertainCount > 0) {
      lines.push(`  UNCERTAIN  ${s.uncertainCount} name-matched / dynamic candidate(s)`);
    }
  }

  if (res.affectedTests.length) {
    lines.push('');
    lines.push(`AFFECTED TESTS (${res.affectedTests.length})`);
    for (const t of res.affectedTests.slice(0, 20)) {
      lines.push(`  [${t.confidence}] ${t.file}`);
    }
    if (res.affectedTests.length > 20) lines.push(`  ... +${res.affectedTests.length - 20} more tests`);
  }

  if (res.coverage) {
    lines.push('');
    lines.push(res.coverage);
  }
  return lines.join('\n');
}
