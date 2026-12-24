import { isAtlasCommand } from './command.js';
import type { FilePlan, InitResult } from './init.js';

/**
 * What init prints. Config files can hold tokens and other private values, so nothing here shows file contents:
 * JSON files are described by the Atlas entries that changed, Markdown files by Atlas's own lines (02/AC-29).
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const ATLAS_COMMAND = 'faber-atlas';
const HOOK_NAMES = ['pre-grep', 'pre-prompt', 'hygiene hook'];

function parse(text: string | null): Json {
  try {
    const doc = JSON.parse(text || '{}') as unknown;
    return isObject(doc) ? doc : {};
  } catch {
    return {};
  }
}

/** The Atlas entries of a JSON config as fixed labels, each with a fingerprint that is compared but never printed. */
function atlasEntries(text: string | null): Map<string, string> {
  const doc = parse(text);
  const found = new Map<string, string>();
  const servers = (holder: unknown) => (isObject(holder) && isObject(holder.mcpServers) ? holder.mcpServers : {});
  const entry = servers(doc)['faber-atlas'];
  if (entry !== undefined) found.set('mcpServers.faber-atlas', JSON.stringify(entry));
  const pinned = Object.values(isObject(doc.projects) ? doc.projects : {}).filter((p) => 'faber-atlas' in servers(p)).length;
  if (pinned) found.set('old per-project faber-atlas entries', String(pinned));
  const allow = isObject(doc.permissions) && Array.isArray(doc.permissions.allow) ? doc.permissions.allow : [];
  if (allow.includes('mcp__faber-atlas')) found.set('permissions.allow: mcp__faber-atlas', '');
  for (const [event, groups] of Object.entries(isObject(doc.hooks) ? doc.hooks : {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of isObject(group) && Array.isArray(group.hooks) ? group.hooks : []) {
        const command = isObject(hook) && typeof hook.command === 'string' ? hook.command : '';
        const name = HOOK_NAMES.find((n) => isAtlasCommand(command, n));
        if (!name) continue;
        // Matchers and conditions are compared, never printed, so an upgraded entry shows as updated.
        const label = `hooks.${event}: ${ATLAS_COMMAND} ${name}`;
        found.set(label, `${found.get(label) ?? ''}${JSON.stringify([group.matcher, hook.if, command])}`);
      }
    }
  }
  for (const key of ['faber-atlas', 'faber-atlas-hygiene']) if (key in doc) found.set(`hook "${key}"`, JSON.stringify(doc[key]));
  return found;
}

const JSON_KINDS = new Set<FilePlan['kind']>(['mcp-config', 'permissions', 'hooks', 'output-hook']);

/** One line per change Atlas makes in a file: `+` added, `-` removed, `~` updated. */
export function describeChanges(plan: FilePlan): string[] {
  if (!plan.changed) return [];
  if (plan.deleted) return ['- Atlas file removed'];
  if (plan.restoreBackupPath) return ['~ your own file restored from its backup'];
  if (JSON_KINDS.has(plan.kind)) {
    const before = atlasEntries(plan.before);
    const after = atlasEntries(plan.after);
    const lines: string[] = [];
    for (const [label, print] of after) {
      if (!before.has(label)) lines.push(`+ ${label}`);
      else if (before.get(label) !== print) lines.push(`~ ${label}`);
    }
    for (const label of before.keys()) if (!after.has(label)) lines.push(`- ${label}`);
    return lines;
  }
  if (WHOLE_FILE_KINDS.has(plan.kind)) return [plan.before === null ? '+ Atlas file added' : '~ replaced with the Atlas file'];
  // Trailing spaces are ignored: a line of the user's that only lost them is not Atlas's to show.
  const linesOf = (text: string) => new Set(text.split('\n').map((l) => l.trimEnd()).filter(Boolean));
  const before = linesOf(plan.before ?? '');
  const after = linesOf(plan.after);
  // Removed lines are only counted: the user may have added their own lines inside an Atlas block.
  const removed = [...before].filter((l) => !after.has(l)).length;
  return [
    ...(removed ? [`- ${removed} line${removed === 1 ? '' : 's'} of the Atlas block`] : []),
    ...[...after].filter((l) => !before.has(l)).map((l) => `+ ${l}`),
  ];
}

/** Files Atlas writes as a whole, unlike the configs and rules files it only adds entries to. */
export const WHOLE_FILE_KINDS = new Set<FilePlan['kind']>(['scout-agent', 'log-scout-agent', 'quiet-tests-skill']);

/** The `--json` report: what changed and where, never what the files hold. */
export function initReport(result: InitResult) {
  return {
    root: result.root,
    applied: result.applied,
    preview: result.preview,
    undo: result.undo,
    plans: result.plans.map((p) => ({
      engine: p.engine,
      kind: p.kind,
      filePath: p.filePath,
      changed: p.changed,
      changes: describeChanges(p),
      ...(p.backupPath ? { backupPath: p.backupPath } : {}),
    })),
    backups: result.backups,
    notes: result.notes,
  };
}

function engineLine(name: string, plans: FilePlan[], result: InitResult): string {
  const files = new Set(plans.filter((p) => p.changed).map((p) => p.filePath)).size;
  const count = `${files} file${files === 1 ? '' : 's'}`;
  if (!files) return `  ${name}: ${result.undo ? 'nothing to remove' : 'already up to date'}`;
  if (result.preview) return `  ${name}: ${count} would change`;
  return `  ${name}: ${result.undo ? `Atlas removed from ${count}` : `set up (${count})`}`;
}

export function formatInitPlan(result: InitResult, options: { details?: boolean } = {}): string {
  const mode = result.preview ? 'preview, no files modified' : result.undo ? 'undo complete' : 'done';
  const lines: string[] = [`FaberSEP Atlas init: ${mode}`, ''];

  for (const engine of new Set(result.plans.map((p) => p.engine))) {
    const plans = result.plans.filter((p) => p.engine === engine);
    lines.push(engineLine(engine, plans, result));
    if (!options.details) continue;
    for (const plan of plans.filter((p) => p.changed)) {
      lines.push(`    ${plan.filePath}`);
      for (const change of describeChanges(plan)) lines.push(`      ${change}`);
      if (plan.backupPath) lines.push(`      backup: ${plan.backupPath}`);
    }
  }
  if (result.plans.length) lines.push('');
  if (result.backups.length && !options.details) lines.push(`Backups: ${result.backups.length} (next to each file, as <file>.faber-atlas.bak)`);
  for (const note of result.notes) lines.push(`Note: ${note}`);
  if (result.preview) {
    if (!options.details) lines.push('See every change: add --details.');
    lines.push(`Apply: run the same command without --preview.`);
  } else if (!result.undo) {
    lines.push('Next: open a new chat in your AI tool. Change the Scout with "faber-atlas scout", revert with "faber-atlas init --undo".');
  }
  return lines.join('\n').trimEnd();
}
