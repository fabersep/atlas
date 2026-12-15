import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectRootFrom } from '../projectRoot.js';
import { SELF_IGNORE } from '../version.js';

/** Where offloaded logs live and how they are named, finished and pruned (05/FR-01, FR-04). */

export const PART_SUFFIX = '.part';
const STALE_PART_MS = 60 * 60 * 1000;
const NAME = /^\d{8}T\d{9}Z-(\d+)-\d+-/;

const realPath = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p));

/** The git root above `cwd`, else `cwd` itself; null when that is the user's home folder (never write `~/.faber-atlas/`). */
export function hygieneProjectRoot(cwd: string, userHome = process.env.FABER_USER_HOME ?? os.homedir()): string | null {
  const root = projectRootFrom(cwd);
  return realPath(root) === realPath(userHome) ? null : root;
}

export const atlasDir = (root: string) => path.join(root, '.faber-atlas');
export const logsDir = (root: string) => path.join(atlasDir(root), 'logs');

/** Creates `.faber-atlas/` with its self-ignoring `.gitignore` before any log is written, then the logs folder. */
export function ensureLogsDir(root: string): string {
  const out = atlasDir(root);
  fs.mkdirSync(out, { recursive: true });
  const ignore = path.join(out, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, SELF_IGNORE);
  fs.mkdirSync(logsDir(root), { recursive: true });
  return logsDir(root);
}

let sequence = 0;

/** `FABER_ATLAS_NOW` (an ISO time) makes names deterministic in tests. */
function timestamp(): string {
  const now = process.env.FABER_ATLAS_NOW ? new Date(process.env.FABER_ATLAS_NOW) : new Date();
  return now.toISOString().replace(/[-:]/g, '').replace('.', '');
}

export function commandSlug(argv: string[]): string {
  const words = [path.basename(argv[0] ?? 'cmd'), ...argv.slice(1, 3)];
  const slug = words.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug.replace(/-+$/, '') || 'cmd';
}

/** `<UTC time>-<pid>-<sequence>-<slug>`; the extension is added when the run finishes. */
export function logBaseName(argv: string[]): string {
  return `${timestamp()}-${process.pid}-${++sequence}-${commandSlug(argv)}`;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function statOrNull(file: string): fs.Stats | null {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

function unlinkQuiet(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** A `.part` file whose writer is gone (dead process id) or that has not changed for an hour. */
export function isStalePart(name: string, mtimeMs: number, nowMs = Date.now()): boolean {
  const pid = Number(NAME.exec(name)?.[1]);
  return (Number.isInteger(pid) && pid > 0 && pid !== process.pid && !isAlive(pid)) || nowMs - mtimeMs > STALE_PART_MS;
}

export interface LogEntry {
  name: string;
  file: string;
  size: number;
  mtimeMs: number;
}

/** Finished logs, oldest first, and stale partial logs. Files deleted meanwhile by another run are skipped. */
export function listLogs(dir: string): { finished: LogEntry[]; staleParts: LogEntry[]; activeParts: number } {
  const finished: LogEntry[] = [];
  const staleParts: LogEntry[] = [];
  let activeParts = 0;
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  for (const name of names) {
    const file = path.join(dir, name);
    const st = statOrNull(file);
    if (!st?.isFile()) continue;
    const entry = { name, file, size: st.size, mtimeMs: st.mtimeMs };
    if (!name.endsWith(PART_SUFFIX)) finished.push(entry);
    else if (isStalePart(name, st.mtimeMs)) staleParts.push(entry);
    else activeParts++;
  }
  finished.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  return { finished, staleParts, activeParts };
}

/** Deletes stale partial logs, then the oldest finished logs until both limits hold; `keep` (the newest) always stays. */
export function pruneLogs(dir: string, limits: { maxLogs: number; maxTotalBytes: number }, keep: string): void {
  const { finished, staleParts } = listLogs(dir);
  for (const p of staleParts) unlinkQuiet(p.file);
  let count = finished.length;
  let total = finished.reduce((sum, f) => sum + f.size, 0);
  for (const f of finished) {
    if (count <= limits.maxLogs && total <= limits.maxTotalBytes) break;
    if (f.file === keep) continue;
    unlinkQuiet(f.file);
    count--;
    total -= f.size;
  }
}
