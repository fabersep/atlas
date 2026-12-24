import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isAtlasCommand } from './command.js';

/**
 * What init owns in the user's folders, shared by every setup feature: whole files carry a marker, hook commands
 * carry their command mark. Undo removes only what these rules recognize (02/AC-27, 02/AC-28).
 */

/** Marks a file that Atlas wrote as a whole. */
export const MANAGED_MARKER = '<!-- faber-atlas-managed -->';

/**
 * The Scout files the releases without a marker wrote (0.1.1, 0.2.0), hashed with model and effort blanked. Any
 * other unmarked file is the user's, also an edited copy of one of these.
 */
const UNMARKED_SCOUTS = new Set([
  '7e7a9d42113785b52d685a9d55589865b0c1624850904fd9ff08eb6fa61a5947',
  '56c008ff15195ed3a882ba264197bf3ef5f45ab063a6c8081dcaee0500858bdf',
]);

function isUnmarkedScout(content: string): boolean {
  const text = content.replace(/\r\n/g, '\n').replace(/^model: .*$/m, 'model:').replace(/^effort: .*$/m, 'effort:');
  return UNMARKED_SCOUTS.has(createHash('sha256').update(text).digest('hex'));
}

export const isManagedFile = (content: string): boolean => content.includes(MANAGED_MARKER) || isUnmarkedScout(content);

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
  // Never write through a link left at the backup path.
  fs.rmSync(bakPath, { force: true });
  fs.writeFileSync(bakPath, content, { encoding: 'utf8', mode, flag: 'wx' });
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

/** `mark` is the Atlas command a hook runs (`pre-grep`, `hygiene hook`); its older `npx` form counts as well. */
export const isMarkedHook = (h: unknown, mark: string): boolean => isObject(h) && typeof h.command === 'string' && isAtlasCommand(h.command, mark);

export const hasHook = (groups: unknown[], mark: string): boolean =>
  groups.some((g) => isObject(g) && Array.isArray(g.hooks) && g.hooks.some((h) => isMarkedHook(h, mark)));

/** Atlas's own handlers in the groups, with what decides when each runs: the group's matcher and the handler's `if`. */
export function markedHooks(groups: unknown[], mark: string): Array<{ matcher: string; condition: string; command: string }> {
  return groups.flatMap((g) => {
    if (!isObject(g) || !Array.isArray(g.hooks)) return [];
    const matcher = String(g.matcher ?? '');
    return g.hooks.filter((h) => isMarkedHook(h, mark)).map((h: Record<string, unknown>) => ({ matcher, condition: String(h.if ?? ''), command: String(h.command) }));
  });
}

/** Whether every Atlas handler for `mark` in the groups is `command`, and there is exactly one: nothing outdated or doubled. */
export function hasExactHook(groups: unknown[], mark: string, command: string): boolean {
  const found = markedHooks(groups, mark);
  return found.length === 1 && found[0].command === command;
}

/** Whether any string inside a parsed config is a command that runs `faber-atlas <sub>`. */
export function anyAtlasCommand(value: unknown, sub: string): boolean {
  if (typeof value === 'string') return isAtlasCommand(value, sub);
  if (Array.isArray(value)) return value.some((v) => anyAtlasCommand(v, sub));
  return isObject(value) && Object.values(value).some((v) => anyAtlasCommand(v, sub));
}

/** Hook groups without Atlas's own command; other commands in the same group stay, a group left empty goes. */
export function withoutHook(groups: unknown[], mark: string): unknown[] {
  return groups.flatMap((g) => {
    if (!isObject(g) || !Array.isArray(g.hooks)) return [g];
    const kept = g.hooks.filter((h) => !isMarkedHook(h, mark));
    if (kept.length === g.hooks.length) return [g];
    return kept.length > 0 ? [{ ...g, hooks: kept }] : [];
  });
}

/** Sets one event's list inside a named hook (Antigravity's hooks.json), dropping what is left empty. */
export function setNamedHookEvent(obj: Record<string, unknown>, key: string, event: string, list: unknown[]): void {
  const named = obj[key];
  const entry = isObject(named) ? named : {};
  if (list.length) entry[event] = list;
  else delete entry[event];
  if (Object.keys(entry).length) obj[key] = entry;
  else delete obj[key];
}

/** The list one event of a named hook holds now. */
export function namedHookEvent(obj: Record<string, unknown>, key: string, event: string): unknown[] {
  const named = obj[key];
  const list = isObject(named) ? named[event] : undefined;
  return Array.isArray(list) ? list : [];
}

/** Takes a managed block out of a Markdown file, leaving every other line as the user wrote it. */
export function removeBlock(existing: string, start: string, end: string): string {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\n*${escape(start)}[\\s\\S]*?${escape(end)}\\n*`, 'g');
  if (!regex.test(existing)) return existing;
  const next = existing.replace(regex, (match: string, offset: number) =>
    offset === 0 || offset + match.length === existing.length ? '' : '\n\n',
  );
  if (!next.trim()) return '';
  return next.endsWith('\n') ? next : `${next}\n`;
}
