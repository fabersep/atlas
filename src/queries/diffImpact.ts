import { execFileSync } from 'node:child_process';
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
  affectedTests: Array<{ file: string; confidence: ImpactConfidence }>;
  coverage?: string;
}

/** Parses `git diff -U0` output into `file -> changed 1-based new-file line numbers`. */
export function parseGitDiffLines(diffText: string): Map<string, number[]> {
  const byFile = new Map<string, Set<number>>();
  let currentFile: string | undefined;

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length).trim();
      continue;
    }
    if (line.startsWith('+++ /dev/null')) {
      currentFile = undefined;
      continue;
    }
    if (currentFile && line.startsWith('@@ ')) {
      // @@ -oldStart,oldCount +newStart,newCount @@
      const m = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const set = byFile.get(currentFile) ?? new Set<number>();
      if (count === 0) {
        if (start > 0) set.add(start);
      } else {
        for (let ln = start; ln < start + count; ln++) set.add(ln);
      }
      byFile.set(currentFile, set);
    }
  }

  const out = new Map<string, number[]>();
  for (const [file, set] of byFile) out.set(file, [...set].sort((a, b) => a - b));
  return out;
}

function runGitDiff(root: string, base?: string): string {
  const args = base
    ? ['diff', '-U0', '--no-color', `${base}...HEAD`]
    : ['diff', '-U0', '--no-color', 'HEAD'];
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    // Fallback for repos without HEAD commits yet (unstaged diff only)
    return execFileSync('git', ['diff', '-U0', '--no-color'], { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  }
}

function flattenSymbols(record: FileRecord): Array<{ sym: SymbolNode; label: string }> {
  const out: Array<{ sym: SymbolNode; label: string }> = [];
  const visit = (sym: SymbolNode, owner?: string) => {
    const label = owner ? `${owner}.${sym.name}` : sym.name;
    out.push({ sym, label });
    for (const m of sym.members ?? []) visit(m, label);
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
  options: { base?: string; depth?: number; diffText?: string } = {},
): DiffImpactResult {
  const depth = Math.max(1, Math.min(options.depth ?? 3, 6));
  const diffText = options.diffText ?? runGitDiff(root, options.base);
  const changedByFile = parseGitDiffLines(diffText);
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

  for (const [file, lines] of changedByFile) {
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

      // 1. Static FlowGraph upstream impact (including tests)
      try {
        const res = impact(map, `${file}#${label}`, { depth, includeTests: true });
        for (const r of res.roots) collectUpstream(r, callers, entrypoints);
        for (const pc of res.possibleCallers ?? []) {
          uncertainCount++;
          if (isTestFile(pc.file)) {
            tests.set(pc.file, { file: pc.file, line: pc.line, confidence: 'possible' });
            addTest(pc.file, 'possible');
          } else if (callers.length < 12) {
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
      const allowRepoWide = sym.exported && sym.kind !== 'field' && sym.name.length >= 5;

      // Check which referencing files actually import this file (or a barrel) to assign `inferred` vs `possible`
      for (const occ of occs) {
        if (callerFiles.has(`${occ.file}:${occ.line}`)) continue;
        const refRec = recordsByPath.get(occ.file);
        const importsThis = refRec?.imports.some((i) => i.target === file || i.own) ?? false;
        if (!allowRepoWide && occ.file !== file && !importsThis) continue;
        const conf: ImpactConfidence = occ.file === file ? 'resolved' : importsThis ? 'inferred' : 'possible';
        if (conf === 'possible') uncertainCount++;
        if (isTestFile(occ.file)) {
          const prev = tests.get(occ.file);
          if (!prev || rankConf(conf) > rankConf(prev.confidence)) {
            tests.set(occ.file, { file: occ.file, line: occ.line, confidence: conf });
          }
          addTest(occ.file, conf);
        } else if (references.length < 15) {
          references.push({ file: occ.file, line: occ.line, kind: occ.kind, confidence: conf });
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
    affectedTests,
    ...(coverage ? { coverage } : {}),
  };
}

export function renderDiffImpact(res: DiffImpactResult): string {
  if (res.changedFiles.length === 0) return 'No git diff changes detected.';
  const lines: string[] = [
    `Atlas impact --diff (${res.base}): ${res.changedFiles.length} changed file(s), ${res.symbols.length} changed symbol(s)`,
  ];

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
    if (s.references.length) {
      lines.push(`  REFERENCES (${s.references.length})`);
      for (const r of s.references) {
        lines.push(`    [${r.confidence} ${r.kind}] ${r.file}:${r.line}`);
      }
    }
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
