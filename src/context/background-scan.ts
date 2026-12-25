import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SELF_IGNORE } from '../version.js';

/**
 * Starts a full scan that outlives the hook which asked for it (02/AC-33). A hook must answer at once, but agents
 * often never call an Atlas tool, so nothing else would build the index of a new checkout or renew an old one.
 */

const LOCK_FILE = 'background-scan.lock';
/** No second scan of a project starts within this time, also when the first one failed. */
const COOLDOWN_MS = 5 * 60 * 1000;

export type StartScan = (root: string) => void;

/** Takes the project's scan turn; false when another hook took it a moment ago. */
function takeTurn(out: string): boolean {
  fs.mkdirSync(out, { recursive: true });
  if (fs.lstatSync(out).isSymbolicLink()) return false;
  const ignore = path.join(out, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, SELF_IGNORE);
  const lock = path.join(out, LOCK_FILE);
  const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
  if (age < COOLDOWN_MS) return false;
  fs.rmSync(lock, { force: true });
  fs.writeFileSync(lock, '', { flag: 'wx' }); // Throws for the slower of two hooks.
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
