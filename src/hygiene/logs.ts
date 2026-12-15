import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectRootFrom } from '../projectRoot.js';
import { SELF_IGNORE } from '../version.js';

/** Where offloaded logs live and how they are named, finished and pruned (05/FR-01, FR-04). */

export const PART_SUFFIX = '.part';
const STALE_PART_MS = 60 * 60 * 1000;
const NAME = /^\d{8}T\d{9}Z-(\d+)-\d+-/;
const ATLAS_LOG_NAME = /^\d{8}T\d{9}Z-\d+-\d+-[a-z0-9-]+(?:\.stderr)?\.[a-z0-9]+$/;
const SAFE_SUBCOMMAND = /^[a-z][a-z0-9-]{0,20}$/i;

const realPath = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p));

/** The git root above `cwd`, else `cwd` itself; null when that is the user's home folder (never write `~/.faber-atlas/`). */
export function hygieneProjectRoot(cwd: string, userHome = process.env.FABER_USER_HOME ?? os.homedir()): string | null {
  const root = projectRootFrom(cwd);
  return realPath(root) === realPath(userHome) ? null : root;
}

export const atlasDir = (root: string) => path.join(root, '.faber-atlas');
export const logsDir = (root: string) => path.join(atlasDir(root), 'logs');

function assertSafeDir(dir: string, allowedRoot: string): void {
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing to use unsafe directory (symlink or non-directory): ${dir}`);
  }
  const rel = path.relative(allowedRoot, fs.realpathSync(dir));
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to write outside project root: ${dir}`);
  }
}

/** Checks that `<atlasDir>/.gitignore` effectively ignores logs (and is not negated by a later `!` rule). */
export function isGitIgnoredByAtlas(out: string): boolean {
  const ignore = path.join(out, '.gitignore');
  try {
    const st = fs.lstatSync(ignore);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    let ignored = false;
    for (const raw of fs.readFileSync(ignore, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (line === '*' || line === 'logs' || line === 'logs/' || line === '/logs' || line === '/logs/') ignored = true;
      else if (line.startsWith('!')) {
        const target = line.slice(1).trim();
        if (target === '*' || target === 'logs' || target === 'logs/' || target === '/logs' || target === '/logs/' || target.startsWith('logs/')) {
          ignored = false;
        }
      }
    }
    return ignored;
  } catch {
    return false;
  }
}

/** Creates `.faber-atlas/` with its self-ignoring `.gitignore` before any log is written, then the logs folder. */
export function ensureLogsDir(root: string): string {
  const realRoot = fs.realpathSync(root);
  const out = atlasDir(root);
  if (fs.existsSync(out)) assertSafeDir(out, realRoot);
  else fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  assertSafeDir(out, realRoot);
  const ignore = path.join(out, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, SELF_IGNORE, { mode: 0o600 });
  else if (!isGitIgnoredByAtlas(out)) {
    throw new Error(`${ignore} does not ignore logs; refusing to write logs to disk`);
  }
  const logs = logsDir(root);
  if (fs.existsSync(logs)) assertSafeDir(logs, realRoot);
  else fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
  assertSafeDir(logs, realRoot);
  return logs;
}

let sequence = 0;

/** `FABER_ATLAS_NOW` (an ISO time) makes names deterministic in tests. */
function timestamp(): string {
  const now = process.env.FABER_ATLAS_NOW ? new Date(process.env.FABER_ATLAS_NOW) : new Date();
  return now.toISOString().replace(/[-:]/g, '').replace('.', '');
}

export function commandSlug(argv: string[]): string {
  const exe = path.basename(argv[0] ?? 'cmd');
  const sub = argv[1] && SAFE_SUBCOMMAND.test(argv[1]) ? argv[1] : null;
  const words = sub ? [exe, sub] : [exe];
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

function lstatOrNull(file: string): fs.Stats | null {
  try {
    return fs.lstatSync(file);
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

/** A `.part` file whose writer is gone (dead process id), or older than an hour when no valid PID is present. */
export function isStalePart(name: string, mtimeMs: number, nowMs = Date.now()): boolean {
  const pid = Number(NAME.exec(name)?.[1]);
  if (Number.isInteger(pid) && pid > 0) return pid !== process.pid && !isAlive(pid);
  return nowMs - mtimeMs > STALE_PART_MS;
}

export interface LogEntry {
  name: string;
  file: string;
  size: number;
  mtimeMs: number;
}

/** Finished logs, oldest first, and stale partial logs. Non-Atlas files and symlinks are ignored. */
export function listLogs(dir: string): { finished: LogEntry[]; staleParts: LogEntry[]; activeParts: number } {
  const finished: LogEntry[] = [];
  const staleParts: LogEntry[] = [];
  let activeParts = 0;
  const dirStat = lstatOrNull(dir);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) return { finished, staleParts, activeParts };
  const names = fs.readdirSync(dir);
  for (const name of names) {
    if (!ATLAS_LOG_NAME.test(name)) continue;
    const file = path.join(dir, name);
    const st = lstatOrNull(file);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    const entry = { name, file, size: st.size, mtimeMs: st.mtimeMs };
    if (!name.endsWith(PART_SUFFIX)) finished.push(entry);
    else if (isStalePart(name, st.mtimeMs)) staleParts.push(entry);
    else activeParts++;
  }
  finished.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  return { finished, staleParts, activeParts };
}

/** Deletes stale partial logs, then the oldest finished logs until both limits hold; `keep` paths always stay. */
export function pruneLogs(dir: string, limits: { maxLogs: number; maxTotalBytes: number }, keep: string | string[]): void {
  const keepSet = new Set(Array.isArray(keep) ? keep : [keep]);
  const { finished, staleParts } = listLogs(dir);
  for (const p of staleParts) unlinkQuiet(p.file);
  let count = finished.length;
  let total = finished.reduce((sum, f) => sum + f.size, 0);
  for (const f of finished) {
    if (count <= limits.maxLogs && total <= limits.maxTotalBytes) break;
    if (keepSet.has(f.file)) continue;
    unlinkQuiet(f.file);
    count--;
    total -= f.size;
  }
}
