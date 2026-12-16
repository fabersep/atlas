import fs from 'node:fs';
import path from 'node:path';
import { antigravityHooksPath, BACKUP_SUFFIX, parseConfig, removeBlock, upsertBlock, type EngineName, type FilePlan } from '../init/init.js';
import { defaultScoutEffort, defaultScoutModel } from '../init/scout.js';
import {
  HYGIENE_BLOCK_END,
  HYGIENE_BLOCK_START,
  HYGIENE_MANAGED_MARKER,
  manualHygieneNote,
  renderAntigravityHygieneBlock,
  renderClaudeHygieneBlock,
  renderLogScoutAgent,
  renderQuietTestsSkill,
} from './assets.js';
import { ANTIGRAVITY_HYGIENE_HOOK_KEY, HYGIENE_HOOK_COMMAND, HYGIENE_HOOK_MARK } from './hook.js';

/** Output Hygiene wiring per engine (05/FR-07 matrix). Undo removes every piece, whatever flags it is given. */

export interface HygieneInitOptions {
  userHome: string;
  undo: boolean;
  rules: boolean;
  scout: boolean;
  /** The Scout's model and effort, shared by the log scout (05/OQ-05); engine defaults when not given. */
  scoutModel?: string;
  scoutEffort?: string;
  outputHook: boolean;
}

/** Reads a file as the earlier plans of this run leave it (two plans may edit one file). */
export type PlannedReader = (filePath: string) => string | null;

export const logScoutPath = (home: string) => path.join(home, '.claude', 'agents', 'atlas-log-scout.md');
export const quietTestsSkillPath = (home: string) => path.join(home, '.claude', 'skills', 'atlas-quiet-tests', 'SKILL.md');
export const claudeSettingsFile = (home: string) => path.join(home, '.claude', 'settings.json');

function filePlan(filePath: string, kind: FilePlan['kind'], undo: boolean, content: string, read: PlannedReader, notes: string[]): FilePlan {
  const before = read(filePath);
  if (!undo) {
    return { filePath, kind, engine: 'claude-code', before, after: content, changed: before !== content };
  }
  if (before === null) {
    return { filePath, kind, engine: 'claude-code', before: null, after: '', changed: false };
  }
  const bakPath = `${filePath}${BACKUP_SUFFIX}`;
  if (fs.existsSync(bakPath)) {
    const restored = fs.readFileSync(bakPath, 'utf8');
    return { filePath, kind, engine: 'claude-code', before, after: restored, changed: before !== restored, restoreBackupPath: bakPath };
  }
  if (before.includes(HYGIENE_MANAGED_MARKER)) {
    return { filePath, kind, engine: 'claude-code', before, after: '', changed: true, deleted: true };
  }
  notes.push(`Kept ${filePath} during undo because it is not managed by Atlas and has no backup.`);
  return { filePath, kind, engine: 'claude-code', before, after: before, changed: false };
}

function blockPlan(filePath: string, engine: EngineName, undo: boolean, block: string, read: PlannedReader): FilePlan {
  const before = read(filePath);
  const after = undo
    ? (before === null ? '' : removeBlock(before, HYGIENE_BLOCK_START, HYGIENE_BLOCK_END))
    : upsertBlock(before ?? '', block, HYGIENE_BLOCK_START, HYGIENE_BLOCK_END);
  return { filePath, kind: 'hygiene-rules', engine, before, after, changed: (before ?? '') !== after && !(undo && before === null) };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isHygieneHookEntry = (h: unknown) => isObject(h) && typeof h.command === 'string' && h.command.includes(HYGIENE_HOOK_MARK);
const isHygieneGroup = (g: unknown) => isObject(g) && Array.isArray(g.hooks) && g.hooks.some(isHygieneHookEntry);

/** The opt-in Bash `PreToolUse` hook in Claude Code's settings: added with `--output-hook`, removed by undo. */
export function editOutputHook(before: string | null, obj: Json, undo: boolean): string {
  const hooks = isObject(obj.hooks) ? obj.hooks : {};
  const groups = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : [];
  const has = groups.some(isHygieneGroup);
  if (undo ? !has : has) return before ?? '';
  const next = undo
    ? groups.flatMap((g) => {
        if (!isObject(g) || !Array.isArray(g.hooks)) return [g];
        const kept = g.hooks.filter((h) => !isHygieneHookEntry(h));
        if (kept.length === g.hooks.length) return [g];
        return kept.length > 0 ? [{ ...g, hooks: kept }] : [];
      })
    : [...groups, { matcher: 'Bash', hooks: [{ type: 'command', command: HYGIENE_HOOK_COMMAND, timeout: 10 }] }];
  if (next.length) hooks.PreToolUse = next;
  else delete hooks.PreToolUse;
  if (Object.keys(hooks).length) obj.hooks = hooks;
  else delete obj.hooks;
  return `${JSON.stringify(obj, null, 2)}\n`;
}

function claudePlans(o: HygieneInitOptions, read: PlannedReader, notes: string[]): FilePlan[] {
  const plans: FilePlan[] = [];
  if (o.rules || o.undo) plans.push(blockPlan(path.join(o.userHome, '.claude', 'CLAUDE.md'), 'claude-code', o.undo, renderClaudeHygieneBlock({ scout: o.scout }), read));
  if (o.scout || o.undo) plans.push(filePlan(logScoutPath(o.userHome), 'log-scout-agent', o.undo, renderLogScoutAgent(o.scoutModel ?? defaultScoutModel('claude-code'), o.scoutEffort ?? defaultScoutEffort('claude-code')), read, notes));
  plans.push(filePlan(quietTestsSkillPath(o.userHome), 'quiet-tests-skill', o.undo, renderQuietTestsSkill(), read, notes));
  if (!o.outputHook && !o.undo) return plans;
  const file = claudeSettingsFile(o.userHome);
  const before = read(file);
  const parsed = parseConfig(before);
  if (parsed === null) {
    notes.push(`${file} is not plain JSON, so the Output Hygiene hook was not changed. Add a PreToolUse hook for "Bash" running "${HYGIENE_HOOK_COMMAND}".`);
    return plans;
  }
  const after = editOutputHook(before, parsed, o.undo);
  plans.push({ filePath: file, kind: 'output-hook', engine: 'claude-code', before, after, changed: (before ?? '') !== after && !(o.undo && before === null) });
  return plans;
}

/** The opt-in Antigravity `PreToolUse` hook for `run_command` in `~/.gemini/config/hooks.json`. */
export function editAntigravityOutputHook(before: string | null, obj: Json, undo: boolean): string {
  if (undo) {
    if (!(ANTIGRAVITY_HYGIENE_HOOK_KEY in obj) || before === null) return before ?? '';
    delete obj[ANTIGRAVITY_HYGIENE_HOOK_KEY];
    return `${JSON.stringify(obj, null, 2)}\n`;
  }
  const want = {
    PreToolUse: [
      {
        matcher: 'run_command',
        hooks: [{ type: 'command', command: HYGIENE_HOOK_COMMAND, timeout: 10 }],
      },
    ],
  };
  if (before !== null && JSON.stringify(obj[ANTIGRAVITY_HYGIENE_HOOK_KEY]) === JSON.stringify(want)) return before;
  obj[ANTIGRAVITY_HYGIENE_HOOK_KEY] = want;
  return `${JSON.stringify(obj, null, 2)}\n`;
}

function antigravityPlans(o: HygieneInitOptions, read: PlannedReader, notes: string[]): FilePlan[] {
  const plans: FilePlan[] = [
    blockPlan(
      path.join(o.userHome, '.gemini', 'GEMINI.md'),
      'antigravity',
      o.undo,
      renderAntigravityHygieneBlock(o.scoutModel ?? defaultScoutModel('antigravity')),
      read,
    ),
  ];
  if (!o.outputHook && !o.undo) return plans;
  const file = antigravityHooksPath(o.userHome);
  const before = read(file);
  const parsed = parseConfig(before);
  if (parsed === null) {
    notes.push(
      `${file} is not plain JSON, so the Output Hygiene hook was not changed. Add a "${ANTIGRAVITY_HYGIENE_HOOK_KEY}" PreToolUse hook for "run_command" running "${HYGIENE_HOOK_COMMAND}".`,
    );
    return plans;
  }
  const after = editAntigravityOutputHook(before, parsed, o.undo);
  plans.push({
    filePath: file,
    kind: 'output-hook',
    engine: 'antigravity',
    before,
    after,
    changed: (before ?? '') !== after && !(o.undo && before === null),
  });
  return plans;
}

export function hygienePlans(engine: EngineName, o: HygieneInitOptions, read: PlannedReader): { plans: FilePlan[]; notes: string[] } {
  const notes: string[] = [];
  if (engine === 'claude-code') return { plans: claudePlans(o, read, notes), notes };
  if (engine === 'antigravity') return { plans: antigravityPlans(o, read, notes), notes };
  if ((engine === 'cursor' || engine === 'codex') && !o.undo) notes.push(manualHygieneNote(engine));
  return { plans: [], notes };
}
