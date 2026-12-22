import fs from 'node:fs';
import path from 'node:path';
import type { FileRecord, SpecPathState } from '../model.js';
import { plainPath } from '../packs/specIds.js';
import { folderFilter } from '../queries/folder.js';
import { IgnoreRules } from '../walk/ignoreRules.js';

/**
 * What each path a document names points at (Feature 06). It runs on every scan, also for documents that were not
 * read again, so a deleted file turns up as missing. Ignored paths are answered from the ignore rules without looking
 * at the disk, a symbolic link is never followed, and Atlas's own output never counts as a file of the project.
 */

const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,9}$/;

function foldersOf(files: Iterable<string>): Set<string> {
  const folders = new Set<string>();
  for (const file of files) {
    for (let end = file.lastIndexOf('/'); end > 0 && !folders.has(file.slice(0, end)); end = file.lastIndexOf('/', end - 1)) folders.add(file.slice(0, end));
  }
  return folders;
}

class PathStates {
  private readonly folders: Set<string>;
  private readonly rules: IgnoreRules;
  private readonly entered = new Set<string>();
  private readonly known = new Map<string, SpecPathState | undefined>();

  constructor(private readonly root: string, private readonly files: Set<string>, private readonly inOutput: (file: string) => boolean, exclude: string[] | undefined) {
    this.folders = foldersOf(files);
    this.rules = new IgnoreRules(root, exclude);
  }

  of(written: string): SpecPathState | undefined {
    if (!this.known.has(written)) this.known.set(written, this.find(written));
    return this.known.get(written);
  }

  private find(written: string): SpecPathState | undefined {
    const plain = plainPath(written);
    if (this.inOutput(plain)) return 'unscanned';
    if (this.files.has(plain) && !written.endsWith('/')) return 'file';
    if (this.folders.has(plain) && written.includes('/')) return 'folder';
    if (!plain || !written.includes('/')) return undefined;
    const byForm = written.startsWith('./') || written.endsWith('/') || EXTENSION.test(plain);
    if (!byForm && !this.folders.has(plain.split('/')[0])) return undefined;
    return this.onDisk(plain.split('/'), written.endsWith('/'));
  }

  /** A path that is not in the scan, looked up one part at a time. */
  private onDisk(parts: string[], isFolder: boolean): SpecPathState {
    for (let i = 1; i <= parts.length; i++) {
      const rel = parts.slice(0, i).join('/');
      const last = i === parts.length;
      if (this.rules.ignores(rel, !last || isFolder)) return 'unscanned';
      const stat = fs.lstatSync(path.join(this.root, rel), { throwIfNoEntry: false });
      if (!stat) return 'missing';
      if (stat.isSymbolicLink()) return 'unscanned';
      if (stat.isDirectory() && last) return 'folder';
      if (!stat.isDirectory()) return last && !isFolder ? 'unscanned' : 'missing';
      if (!this.entered.has(rel)) this.rules.addFolder(path.join(this.root, rel));
      this.entered.add(rel);
    }
    return 'missing';
  }
}

export function resolveSpecPaths(root: string, out: string, records: FileRecord[], exclude: string[] | undefined): FileRecord[] {
  if (!records.some((r) => r.specs?.length)) return records;
  const output = path.relative(root, out).replace(/\\/g, '/');
  const states = new PathStates(root, new Set(records.map((r) => r.path)), output ? folderFilter(output) : () => false, exclude);
  return records.map((r) => (r.specs?.length ? {
    ...r,
    specs: r.specs.map((s) => ({
      ...s,
      paths: s.paths.map(({ path: written, line }) => {
        const state = states.of(written);
        return { path: written, line, ...(state ? { state } : {}) };
      }),
    })),
  } : r));
}
