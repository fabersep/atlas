import path from 'node:path';
import type { CodeMap, FileRecord, RoleTag, ScanSummary } from '../model.js';
import { ROLE_TAGS } from '../scan/roles.js';
import { byName } from '../text/collapse.js';
import { fullBlock, mapSummary, mapSummaryZoom1 } from '../text/declarations.js';
import { renderTree } from '../text/tree.js';
import { UnknownFileError } from './neighborhood.js';

/**
 * The repo map text of a scanned folder, one of its subfolders, or one file, read from the stored code map (CIN-07).
 * Supports layered zoom levels:
 *   - zoom 0: folders/modules with file counts and dominant roles
 *   - zoom 1: files + top-level declarations only (no method lists), excluding test files by default
 *   - zoom 2: full method-level compact map (default)
 */

export type ZoomLevel = 0 | 1 | 2;

export interface MapOptions {
  /** A subfolder or a file of the scanned folder; the whole folder when absent. */
  folder?: string;
  /** Include fields and getters in the one-line summaries (zoom 2). */
  fields?: boolean;
  /** Print every public declaration under its file (the TopologyFULL text) instead of a one-line summary. */
  full?: boolean;
  /** Folder levels to print below the root. */
  depth?: number;
  /** Print the folders only. */
  foldersOnly?: boolean;
  /** Layered zoom level: 0 (modules), 1 (files + top-level symbols), 2 (method-level compact map, default). */
  zoom?: ZoomLevel;
  /** Include test files in zoom 0 and zoom 1 maps (excluded by default). */
  includeTests?: boolean;
}

const TEST_DIR = /(^|\/)(test|tests|__tests__|__mocks__|e2e)\//i;
const TEST_FILE = /(\.(spec|test|e2e-spec|e2e-test)\.[^.]+$|_test\.dart$|(Tests?|Specs?)\.cs$|^test_.*\.py$|_test\.py$|^conftest\.py$)/i;

/** Whether a project-relative path looks like a test or spec file. */
export function isTestFile(filePath: string): boolean {
  return TEST_DIR.test(filePath) || TEST_FILE.test(path.posix.basename(filePath));
}

function renderFile(record: FileRecord, options: MapOptions): string {
  if (options.full) return fullBlock(record).join('\n');
  if (options.zoom === 1) return mapSummaryZoom1(record) ?? '';
  return mapSummary(record, options.fields === true) ?? '';
}

interface Zoom0Folder {
  name: string;
  folders: Map<string, Zoom0Folder>;
  ownFiles: number;
  totalFiles: number;
  roles: Map<RoleTag, number>;
}

function createZoom0Folder(name: string): Zoom0Folder {
  return { name, folders: new Map(), ownFiles: 0, totalFiles: 0, roles: new Map() };
}

function dominantRoles(counts: Map<RoleTag, number>, limit = 4): RoleTag[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || ROLE_TAGS.indexOf(a[0]) - ROLE_TAGS.indexOf(b[0]))
    .slice(0, limit)
    .map(([role]) => role);
}

function formatZoom0Suffix(totalFiles: number, roles: Map<RoleTag, number>): string {
  const count = `(${totalFiles} ${totalFiles === 1 ? 'file' : 'files'})`;
  const dom = dominantRoles(roles);
  return dom.length ? `${count} [${dom.join(', ')}]` : count;
}

function renderZoom0(rootName: string, records: Array<[string, FileRecord]>, maxDepth?: number): string {
  const root = createZoom0Folder(rootName);
  for (const [relPath, record] of records) {
    const parts = relPath.split('/');
    let cur = root;
    const chain: Zoom0Folder[] = [cur];
    for (const part of parts.slice(0, -1)) {
      if (!cur.folders.has(part)) cur.folders.set(part, createZoom0Folder(part));
      cur = cur.folders.get(part)!;
      chain.push(cur);
    }
    cur.ownFiles++;
    for (const f of chain) {
      f.totalFiles++;
      for (const role of record.roles ?? []) f.roles.set(role, (f.roles.get(role) ?? 0) + 1);
    }
  }

  const lines = [`${rootName}/ ${formatZoom0Suffix(root.totalFiles, root.roles)}`];
  if (records.length === 0) {
    lines.push('  (no files)');
    return lines.join('\n');
  }

  const walk = (folder: Zoom0Folder, depth: number, prefix: string): void => {
    if (maxDepth !== undefined && depth > maxDepth) return;
    const subs = [...folder.folders.values()].sort((a, b) => byName(a.name, b.name));
    for (const sub of subs) {
      lines.push(`${prefix}${sub.name}/ ${formatZoom0Suffix(sub.totalFiles, sub.roles)}`);
      walk(sub, depth + 1, `${prefix}  `);
    }
  };
  walk(root, 0, '  ');
  return lines.join('\n');
}

const LEFT_OUT_SHOWN = 5;

/** One line on the folders a scan left out by name, inside `folder` when it is given; undefined when there is none. */
export function leftOutLine({ leftOut = [] }: ScanSummary, folder = ''): string | undefined {
  const inside = leftOut.filter((f) => !folder || f.startsWith(`${folder}/`));
  if (!inside.length) return undefined;
  const rest = inside.length - LEFT_OUT_SHOWN;
  const pattern = inside[0].replace(/[\\*?[\]]/g, '\\$&');
  return `Left out by folder name: ${inside.slice(0, LEFT_OUT_SHOWN).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}. To scan the first one, add "!/${pattern}/" to .contextignore.`;
}

export function renderMap(map: CodeMap, options: MapOptions = {}): string {
  const zoom: ZoomLevel = options.zoom ?? 2;
  const inputFolder = options.folder ?? '';
  let start = inputFolder.startsWith('./') ? 2 : 0;
  let end = inputFolder.length;
  while (start < end && inputFolder[start] === '/') start++;
  while (end > start && inputFolder[end - 1] === '/') end--;
  const folder = inputFolder.slice(start, end);
  const file = map.files.find((f) => f.path === folder);
  if (file) return renderFile(file, options);
  const inFolder = map.files.filter((f) => f.language !== 'other' && (!folder || f.path.startsWith(`${folder}/`)));
  if (folder && inFolder.length === 0 && !map.files.some((f) => f.path.startsWith(`${folder}/`))) {
    throw new UnknownFileError(`Not in the code map: ${folder}`);
  }
  const excludeTests = (zoom === 0 || zoom === 1) && !options.includeTests;
  const records = excludeTests ? inFolder.filter((f) => !isTestFile(f.path)) : inFolder;
  const rootName = folder ? path.posix.basename(folder) : map.rootName;
  const entries: Array<[string, FileRecord]> = records.map((r) => [folder ? r.path.slice(folder.length + 1) : r.path, r]);

  if (zoom === 0) {
    const leftOut = leftOutLine(map.summary, folder);
    return renderZoom0(rootName, entries, options.depth) + (leftOut ? `\n${leftOut}` : '');
  }

  const byPath = new Map(entries);
  return renderTree([...byPath.keys()], {
    rootName,
    maxDepth: options.depth,
    foldersOnly: options.foldersOnly,
    describe: (p) => {
      const record = byPath.get(p)!;
      if (options.full) {
        const block = fullBlock(record);
        return block.length ? { block } : {};
      }
      if (zoom === 1) return { inline: mapSummaryZoom1(record) };
      return { inline: mapSummary(record, options.fields === true) };
    },
  });
}
