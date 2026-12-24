import path from 'node:path';
import { ATLAS_BIN, type StartWords } from '../init/command.js';
import { antigravityHooksPath, parseConfig, upsertBlock, type EngineName, type FilePlan } from '../init/init.js';
import { hasExactHook, hasHook, managedFileEdit, namedHookEvent, removeBlock, setNamedHookEvent, withoutHook } from '../init/ownership.js';
import { defaultScoutEffort, defaultScoutModel } from '../init/scout.js';
import {
  HYGIENE_BLOCK_END,
  HYGIENE_BLOCK_START,
  manualHygieneNote,
  renderAntigravityHygieneBlock,
  renderClaudeHygieneBlock,
  renderLogScoutAgent,
  renderQuietTestsSkill,
} from './assets.js';
import { hookCommand } from '../init/init.js';
import { ANTIGRAVITY_HYGIENE_HOOK_KEY, HYGIENE_HOOK_MARK } from './hook.js';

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
  /** What starts Atlas in this tool: the bare command, or absolute paths for a desktop app. */
  program: StartWords;
}

/** Reads a file as the earlier plans of this run leave it (two plans may edit one file). */
export type PlannedReader = (filePath: string) => string | null;

export const logScoutPath = (home: string) => path.join(home, '.claude', 'agents', 'atlas-log-scout.md');
export const quietTestsSkillPath = (home: string) => path.join(home, '.claude', 'skills', 'atlas-quiet-tests', 'SKILL.md');
export const claudeSettingsFile = (home: string) => path.join(home, '.claude', 'settings.json');

function filePlan(filePath: string, kind: FilePlan['kind'], undo: boolean, content: string, read: PlannedReader, notes: string[]): FilePlan {
  return { filePath, kind, engine: 'claude-code', ...managedFileEdit(filePath, read(filePath), content, undo, notes) };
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
/** The opt-in Bash `PreToolUse` hook in Claude Code's settings: added with `--output-hook`, removed by undo. */
export function editOutputHook(before: string | null, obj: Json, undo: boolean, program: StartWords = [ATLAS_BIN], install = true): string {
  const hooks = isObject(obj.hooks) ? obj.hooks : {};
  const groups = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : [];
  const has = hasHook(groups, HYGIENE_HOOK_MARK);
  const command = hookCommand(HYGIENE_HOOK_MARK, program);
  // Without `--output-hook` an installed hook is only brought up to date (an `npx` entry becomes the global command).
  if (undo ? !has : !has && !install) return before ?? '';
  if (!undo && hasExactHook(groups, HYGIENE_HOOK_MARK, command)) return before ?? '';
  const next = undo
    ? withoutHook(groups, HYGIENE_HOOK_MARK)
    : [...withoutHook(groups, HYGIENE_HOOK_MARK), { matcher: 'Bash', hooks: [{ type: 'command', command, timeout: 10 }] }];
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
  const file = claudeSettingsFile(o.userHome);
  const before = read(file);
  const parsed = parseConfig(before);
  if (parsed === null) {
    if (o.outputHook || o.undo) notes.push(`${file} is not plain JSON, so the Output Hygiene hook was not changed. Add a PreToolUse hook for "Bash" running "${hookCommand(HYGIENE_HOOK_MARK, o.program)}".`);
    return plans;
  }
  const after = editOutputHook(before, parsed, o.undo, o.program, o.outputHook);
  if (!o.outputHook && !o.undo && after === (before ?? '')) return plans;
  plans.push({ filePath: file, kind: 'output-hook', engine: 'claude-code', before, after, changed: (before ?? '') !== after && !(o.undo && before === null) });
  return plans;
}

/** The opt-in Antigravity `PreToolUse` hook for `run_command` in `~/.gemini/config/hooks.json`. */
export function editAntigravityOutputHook(before: string | null, obj: Json, undo: boolean, program: StartWords = [ATLAS_BIN], install = true): string {
  const groups = namedHookEvent(obj, ANTIGRAVITY_HYGIENE_HOOK_KEY, 'PreToolUse');
  // Undo removes the command wherever it is; setup counts it only under the matcher that runs it.
  const present = undo ? groups : groups.filter((g) => isObject(g) && g.matcher === 'run_command');
  const has = hasHook(present, HYGIENE_HOOK_MARK);
  const command = hookCommand(HYGIENE_HOOK_MARK, program);
  if (undo ? !has || before === null : (!has && !install) || hasExactHook(present, HYGIENE_HOOK_MARK, command)) return before ?? '';
  const want = { matcher: 'run_command', hooks: [{ type: 'command', command, timeout: 10 }] };
  // Setup only replaces the command under the matcher that runs it; one under another matcher is left as it is.
  const next = undo
    ? withoutHook(groups, HYGIENE_HOOK_MARK)
    : [...groups.flatMap((g) => (isObject(g) && g.matcher === 'run_command' ? withoutHook([g], HYGIENE_HOOK_MARK) : [g])), want];
  setNamedHookEvent(obj, ANTIGRAVITY_HYGIENE_HOOK_KEY, 'PreToolUse', next);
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
  const file = antigravityHooksPath(o.userHome);
  const before = read(file);
  const parsed = parseConfig(before);
  if (parsed === null) {
    if (o.outputHook || o.undo) {
      notes.push(
        `${file} is not plain JSON, so the Output Hygiene hook was not changed. Add a "${ANTIGRAVITY_HYGIENE_HOOK_KEY}" PreToolUse hook for "run_command" running "${hookCommand(HYGIENE_HOOK_MARK, o.program)}".`,
      );
    }
    return plans;
  }
  const after = editAntigravityOutputHook(before, parsed, o.undo, o.program, o.outputHook);
  if (!o.outputHook && !o.undo && after === (before ?? '')) return plans;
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
