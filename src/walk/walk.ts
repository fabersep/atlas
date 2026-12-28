import fs from 'node:fs';
import path from 'node:path';
import { IgnoreRules } from './ignoreRules.js';

export interface WalkedFile {
  /** Relative to the scan root, with forward slashes. */
  path: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface Walk {
  /** Sorted by path. */
  files: WalkedFile[];
  /** Folders left out only because of their name (`build`, `vendor`), sorted; they were not opened. */
  leftOut: string[];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every file under `root` that the ignore rules keep, and the folders left out by name. Symbolic links are not
 * followed, so a link can never lead the scan outside the folder.
 */
export function walkProject(root: string, excludedPaths: string[] = []): Walk {
  const rules = new IgnoreRules(root, excludedPaths);
  const files: WalkedFile[] = [];
  const leftOut: string[] = [];
  const visit = (absDir: string, relDir: string) => {
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    if (relDir) rules.addFolder(absDir, entries.map((e) => e.name));
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (!rules.ignores(rel, true)) visit(abs, rel);
        else if (rules.isLeftOutByName(rel)) leftOut.push(rel);
      } else if (entry.isFile() && !rules.ignores(rel, false)) {
        const stat = fs.statSync(abs);
        files.push({ path: rel, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  };
  visit(root, '');
  return { files: files.sort((a, b) => byText(a.path, b.path)), leftOut: leftOut.sort(byText) };
}

/** Every file under `root` that the ignore rules keep, sorted by path. */
export const walk = (root: string, excludedPaths: string[] = []): WalkedFile[] => walkProject(root, excludedPaths).files;
