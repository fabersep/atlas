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
