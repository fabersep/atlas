import fs from 'node:fs';

/**
 * What init owns in the user's folders, shared by every setup feature: whole files carry a marker, hook commands
 * carry their command mark. Undo removes only what these rules recognize (02/AC-27, 02/AC-28).
 */

/** Marks a file that Atlas wrote as a whole. */
export const MANAGED_MARKER = '<!-- faber-atlas-managed -->';

/** Scout files written before the marker existed are recognized by their own opening line. */
const UNMARKED_SCOUT = /^name: atlas-scout$[\s\S]*^You are \*\*Atlas Scout\*\*/m;

export const isManagedFile = (content: string): boolean => content.includes(MANAGED_MARKER) || UNMARKED_SCOUT.test(content);

/** Backups get Atlas's own suffix, so they never collide with another tool's `.bak`, and keep the original's permissions. */
export const BACKUP_SUFFIX = '.faber-atlas.bak';

/**
 * Keeps the user's file before Atlas edits it. A shared config keeps its first backup; a file Atlas is about to
 * replace as a whole (`replace`) always backs up the user's current version, over any older backup.
 */
export function writeBackup(filePath: string, content: string, replace = false): string | undefined {
  const bakPath = `${filePath}${BACKUP_SUFFIX}`;
  if (!replace && fs.existsSync(bakPath)) return undefined;
  const mode = fs.statSync(filePath).mode & 0o777;
  fs.writeFileSync(bakPath, content, { encoding: 'utf8', mode });
  fs.chmodSync(bakPath, mode);
  return bakPath;
}

export interface ManagedFileEdit {
  before: string | null;
  after: string;
  changed: boolean;
  deleted?: boolean;
  /** A backup that undo uses up: restored into the file, or removed with it when it only holds an older Atlas file. */
  restoreBackupPath?: string;
}

/** Installs a file Atlas writes as a whole; undo brings back the user's own file, or removes only Atlas's. */
export function managedFileEdit(filePath: string, before: string | null, content: string, undo: boolean, notes: string[]): ManagedFileEdit {
  if (!undo) return { before, after: content, changed: before !== content };
  if (before === null) return { before, after: '', changed: false };
  if (!isManagedFile(before)) {
    notes.push(`Kept ${filePath}: it is not a file Atlas wrote.`);
    return { before, after: before, changed: false };
  }
  const bakPath = `${filePath}${BACKUP_SUFFIX}`;
  if (!fs.existsSync(bakPath)) return { before, after: '', changed: true, deleted: true };
  const backup = fs.readFileSync(bakPath, 'utf8');
  return isManagedFile(backup)
    ? { before, after: '', changed: true, deleted: true, restoreBackupPath: bakPath }
    : { before, after: backup, changed: true, restoreBackupPath: bakPath };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const isMarkedHook = (h: unknown, mark: string): boolean => isObject(h) && typeof h.command === 'string' && h.command.includes(mark);

export const hasHook = (groups: unknown[], mark: string): boolean =>
  groups.some((g) => isObject(g) && Array.isArray(g.hooks) && g.hooks.some((h) => isMarkedHook(h, mark)));

/** Hook groups without Atlas's own command; other commands in the same group stay, a group left empty goes. */
export function withoutHook(groups: unknown[], mark: string): unknown[] {
  return groups.flatMap((g) => {
    if (!isObject(g) || !Array.isArray(g.hooks)) return [g];
    const kept = g.hooks.filter((h) => !isMarkedHook(h, mark));
    if (kept.length === g.hooks.length) return [g];
    return kept.length > 0 ? [{ ...g, hooks: kept }] : [];
  });
}
