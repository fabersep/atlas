import fs from 'node:fs';
import path from 'node:path';

/** The git root above `start` (the folder that holds `.git`), else `start` itself. Kept free of heavy imports. */
export function projectRootFrom(start: string): string {
  const begin = path.resolve(start);
  for (let dir = begin; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return begin;
  }
}

/** The user's home folder or the file system root, also through a link: Atlas never maps either (02/AC-19, 02/AC-26). */
export function isHomeOrFsRoot(folder: string, userHome: string): boolean {
  const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p));
  const dir = real(folder);
  return dir === real(userHome) || path.dirname(dir) === dir;
}
