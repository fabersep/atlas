import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SELF_IGNORE } from '../version.js';

/**
 * Starts a full scan that outlives the hook which asked for it (02/AC-33). A hook must answer at once, but agents
 * often never call an Atlas tool, so nothing else would build the index of a new checkout or renew an old one.
 */

/** No second scan of a project starts within this time, also when the first one failed. */
export const COOLDOWN_MS = 5 * 60 * 1000;
const LOCK_NAME = /^background-scan\.(\d+)\.lock$/;

export type StartScan = (root: string) => void;

/** The lock file of the period `now` falls in. Creating it is atomic, so one hook per period wins and none is ever stolen. */
export const lockFile = (out: string, now = Date.now()): string => path.join(out, `background-scan.${Math.floor(now / COOLDOWN_MS)}.lock`);

/** Creates a file that must not exist yet; a link at its path, also a broken one, is not followed. */
function createNew(file: string, content: string): boolean {
  try {
    fs.writeFileSync(file, content, { flag: 'wx' });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

/** Takes the project's scan turn; false when another hook took it less than `COOLDOWN_MS` ago. */
function takeTurn(out: string): boolean {
  fs.mkdirSync(out, { recursive: true });
  if (fs.lstatSync(out).isSymbolicLink()) return false;
  createNew(path.join(out, '.gitignore'), SELF_IGNORE);
  const now = Date.now();
  const previous = fs.statSync(lockFile(out, now - COOLDOWN_MS), { throwIfNoEntry: false });
  if (previous && now - previous.mtimeMs < COOLDOWN_MS) return false;
  if (!createNew(lockFile(out, now), '')) return false;
  const period = Math.floor(now / COOLDOWN_MS);
  for (const name of fs.readdirSync(out)) {
    const old = LOCK_NAME.exec(name);
    if (old && Number(old[1]) < period) fs.rmSync(path.join(out, name), { force: true });
  }
  return true;
}

/** Only a git project is scanned unasked: a plain folder may hold many projects. Never throws. */
export const startBackgroundScan: StartScan = (root) => {
  try {
    if (!fs.existsSync(path.join(root, '.git')) || !takeTurn(path.join(root, '.faber-atlas'))) return;
    const bin = fileURLToPath(new URL('../bin.js', import.meta.url));
    const child = spawn(process.execPath, [bin, 'scan', root], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // The hook goes on without matches.
  }
};
