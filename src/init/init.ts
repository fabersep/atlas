import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  antigravityRulesPath,
  claudeScoutFilePath,
  defaultScoutEffort,
  defaultScoutModel,
  removeScoutBlock,
  renderAntigravityScoutBlock,
  renderClaudeScoutAgent,
  upsertScoutBlock,
  type EffortLevel,
  installedAgentSettings,
  installedBlockModel,
  SCOUT_BLOCK_END,
  SCOUT_BLOCK_START,
} from './scout.js';
import { ATLAS_BIN, desktopStart, findGlobalAtlas, MISSING_COMMAND_MESSAGE, quoteProgram, type StartWords } from './command.js';
import { hygienePlans } from '../hygiene/initPlans.js';
import { isHomeOrFsRoot } from '../projectRoot.js';
import { hasExactHook, hasHook, isManagedFile, isMarkedHook, managedFileEdit, markedHooks, namedHookEvent, removeBlock, setNamedHookEvent, withoutHook, writeBackup } from './ownership.js';
import { WHOLE_FILE_KINDS } from './report.js';

export { BACKUP_SUFFIX } from './ownership.js';

export const BLOCK_START = '<!-- faber-atlas:start -->';
export const BLOCK_END = '<!-- faber-atlas:end -->';
/** Claude Code's global instructions (`~/.claude/CLAUDE.md`) get their own block (02/AC-21). */
export const RULES_BLOCK_START = '<!-- faber-atlas-rules:start -->';
export const RULES_BLOCK_END = '<!-- faber-atlas-rules:end -->';
/** The Claude Code permission rule that lets every Atlas tool run without a prompt (02/AC-22). */
export const CLAUDE_ALLOW_RULE = 'mcp__faber-atlas';

export type EngineName = 'claude-code' | 'claude-desktop' | 'antigravity' | 'cursor' | 'codex';

export interface EngineSpec {
  name: EngineName;
  gap: boolean;
  /** The tool's one MCP config file, shared by every project. */
  mcpConfigFile?: (userHome: string) => string;
  /**
   * Claude Desktop has no project folder, so its entry needs `--root`. Every other tool starts the server in the
   * project the user has open, and the server finds the project itself (02/AC-18).
   */
  needsRoot?: boolean;
  /**
   * A desktop app does not start from the user's shell, so its PATH can lack the folder the global command lives in
   * and Node itself (a version manager such as nvm, or Homebrew on macOS). Its entries get absolute paths (02/AC-36, 02/AC-40).
   */
  gui?: boolean;
}

export interface FilePlan {
  filePath: string;
  kind: 'mcp-config' | 'agents-md' | 'scout-agent' | 'scout-rules' | 'rules' | 'permissions' | 'hooks'
    | 'hygiene-rules' | 'log-scout-agent' | 'quiet-tests-skill' | 'output-hook';
  engine: EngineName | 'project';
  before: string | null;
  after: string;
  changed: boolean;
  deleted?: boolean;
  backupPath?: string;
  restoreBackupPath?: string;
}

export interface InitOptions {
  /** Only for Claude Desktop (which has no project folder) and `--agents-md`; default: the project Desktop already maps, else the current folder. */
  root?: string;
  /** Preview changes without writing files (default: false — init applies directly). */
  preview?: boolean;
  /** Backwards-compatible alias; ignored when preview is true. */
  apply?: boolean;
  undo?: boolean;
  engines?: EngineName[];
  /** Include optional general AGENTS.md navigation block. */
  agentsMd?: boolean;
  /** Install default Scout subagent/instructions for supported engines (default: true). */
  scout?: boolean;
  /** Override default Scout model alias. */
  scoutModel?: string;
  /** Override default Scout effort for engines that support it (default: low). */
  scoutEffort?: EffortLevel;
  userHome?: string;
  /** Add the Atlas instruction block to Claude Code's global CLAUDE.md (default: true; `--no-rules`). */
  rules?: boolean;
  /** Let Atlas's read-only tools run without a prompt in Claude Code (default: true; `--no-allow`). */
  allow?: boolean;
  /** Install the Claude Code PreToolUse Grep enrich hook (default: true; `--no-hooks`). */
  hooks?: boolean;
  /** Install the opt-in Output Hygiene Bash hook in Claude Code (default: false; `--output-hook`). */
  outputHook?: boolean;
  /** The PATH to look for the global `faber-atlas` command in (default: this process's PATH). */
  pathEnv?: string;
}

export interface InitResult {
  root: string;
  applied: boolean;
  preview: boolean;
  undo: boolean;
  plans: FilePlan[];
  backups: string[];
  notes: string[];
  /** The global `faber-atlas` command was not found, so setup changed nothing (02/AC-37). */
  missingCommand?: boolean;
}

export function getEngineSpecs(): Record<EngineName, EngineSpec> {
  return {
    'claude-code': {
      name: 'claude-code',
      gap: false,
      mcpConfigFile: (home) => path.join(home, '.claude.json'),
    },
    'claude-desktop': {
      name: 'claude-desktop',
      gap: false,
      gui: true,
      needsRoot: true,
      mcpConfigFile: (home) =>
        process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
          : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    },
    antigravity: {
      name: 'antigravity',
      gap: false,
      gui: true,
      mcpConfigFile: (home) => path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    cursor: {
      name: 'cursor',
      gap: false,
      gui: true,
      mcpConfigFile: (home) => path.join(home, '.cursor', 'mcp.json'),
    },
    codex: {
      name: 'codex',
      gap: true,
    },
  };
}

/** Codex's config is TOML, which Atlas cannot edit safely without a parser; Codex's own command can (02/AC-34). */
const CODEX_MANUAL_NOTE =
  'codex is set up by hand (GAP-02). Run: codex mcp add faber-atlas -- faber-atlas mcp\n' +
  '  Or add this to ~/.codex/config.toml, if it has no faber-atlas server yet:\n' +
  '  [mcp_servers.faber-atlas]\n  command = "faber-atlas"\n  args = ["mcp"]\n' +
  '  Then run this in each project, so that Codex uses Atlas by itself: faber-atlas init --agents-md\n' +
  '  Optional: Codex asks before each Atlas call. The line default_tools_approval_mode = "approve" in the server\'s entry turns that off.\n' +
  '  Atlas can then also read other projects on this computer, and write its index there, without a question.';

export const ALL_ENGINES: EngineName[] = ['claude-code', 'antigravity', 'cursor', 'claude-desktop', 'codex'];

export function detectInstalledEngines(userHome: string): EngineName[] {
  const detected: EngineName[] = [];
  if (fs.existsSync(path.join(userHome, '.claude'))) detected.push('claude-code');
  if (fs.existsSync(path.join(userHome, '.gemini'))) detected.push('antigravity');
  if (fs.existsSync(path.join(userHome, '.cursor'))) detected.push('cursor');
  const desktopFile = getEngineSpecs()['claude-desktop'].mcpConfigFile?.(userHome);
  if (desktopFile && fs.existsSync(path.dirname(desktopFile))) detected.push('claude-desktop');
  if (fs.existsSync(path.join(userHome, '.codex'))) detected.push('codex');
  return detected;
}

export function detectTargetEngines(userHome: string, requested?: EngineName[]): EngineName[] {
  if (requested && requested.length > 0) return requested;
  const detected = detectInstalledEngines(userHome);
  return detected.length > 0 ? detected : ['claude-code'];
}

/**
 * Claude Code shows MCP tools by name only until the model loads them, so without this block it used Atlas in 0 of 4
 * measured questions (2026-11-28). The block says when to reach for Atlas and how to load its tools. Without the Scout
 * (`--no-scout`) it leaves out the sentence that delegates to it (`04/FR-09`).
 */
export function renderClaudeRulesBlock(options: { scout?: boolean } = {}): string {
  // Suite 1.0 on n8n (2026-11-29): with this sentence placed after the tool list, the main model delegated in 0 of 6
  // runs that expected it; placing routing first and trusting Scout's verified pointers avoids both misses and re-greps.
  const scoutParagraph = [
    '**Route first, before any tool call of your own.** For multi-file trace/flow questions (how X works across layers, what happens when Y, a vague bug report) or open-ended, multi-file, cross-layer exploration with unknown entry points — including discovery before implementing or fixing a multi-file task — delegate code discovery to the `atlas-scout` agent first, passing the task or question, then work directly from its report (its `file:line` pointers are already verified; only full-`Read` files you are about to edit, or read narrow line ranges if the Scout flagged an unverified gap). Skip the Scout for a named file or single symbol, exact literal text, a local edit, or context already loaded. When the user names a symbol and asks what changing it breaks, call `impact` on that symbol yourself before any Grep (load it with ToolSearch, query "faber-atlas").',
    '',
  ];
  return [
    RULES_BLOCK_START,
    '## Code Navigation (FaberSEP Atlas)',
    '',
    ...(options.scout === false ? [] : scoutParagraph),
    'To find or understand code in a project, call `faber-atlas` MCP tools before Grep, Glob, or Read (load them with ToolSearch, query "faber-atlas", if not loaded yet): `investigate(query)` for a one-call context pack (search hits + flow/impact chains + budgeted excerpts + related tests), `search(query)` to locate symbols/files/routes/events/jobs, `map` (zoom 0, then zoom 1 on a folder) for layout, `flow` / `impact` for call chains, and `brief` / `neighborhood` for signatures. Reserve full-file `Read` strictly for files you are going to edit; use `brief`, `neighborhood`, or bounded line ranges (`offset`/`limit`) during discovery. Use Grep/Glob only for exact literal text or when Atlas has no answer.',
    RULES_BLOCK_END,
  ].join('\n');
}

export function claudeRulesPath(userHome: string): string {
  return path.join(userHome, '.claude', 'CLAUDE.md');
}

export function claudeSettingsPath(userHome: string): string {
  return path.join(userHome, '.claude', 'settings.json');
}

/** A managed block between two markers: replaced in place, added at the end, or removed. */
export function upsertBlock(existing: string, block: string, start: string, end: string): string {
  const regex = new RegExp(`${escapeRegex(start)}[\\s\\S]*?${escapeRegex(end)}`, 'g');
  if (regex.test(existing)) {
    let first = true;
    const replaced = existing.replace(regex, () => (first ? ((first = false), block) : ''));
    return `${replaced.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  }
  const trimmed = existing.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

/** The Atlas commands the hooks run; a mark also finds the `npx` form of earlier builds (see `isAtlasCommand`). */
export const PRE_GREP_HOOK_MARK = 'pre-grep';
export const PRE_PROMPT_HOOK_MARK = 'pre-prompt';
export const PRE_INVOKE_HOOK_MARK = 'pre-invoke';

/** The hook command line for one of the marks above, started through `program` (the bare command or absolute paths). */
export const hookCommand = (mark: string, program: StartWords = [ATLAS_BIN]): string => `${program.map(quoteProgram).join(' ')} ${mark}`;
export const PRE_GREP_HOOK_COMMAND = hookCommand(PRE_GREP_HOOK_MARK);
export const PRE_PROMPT_HOOK_COMMAND = hookCommand(PRE_PROMPT_HOOK_MARK);
export const PRE_INVOKE_HOOK_COMMAND = hookCommand(PRE_INVOKE_HOOK_MARK);

/**
 * Grep calls and grep/rg shell commands; `if` keeps most other shell commands from starting the hook (02/AC-32). A
 * command with `$` starts every handler, so each one answers only for its own tool.
 */
export function preGrepGroups(program: StartWords = [ATLAS_BIN]) {
  const command = hookCommand(PRE_GREP_HOOK_MARK, program);
  return [
    { matcher: 'Grep', hooks: [{ type: 'command', command, timeout: 15 }] },
    { matcher: 'Bash', hooks: ['grep', 'rg'].map((tool) => ({ type: 'command', command: `${command} --tool ${tool}`, timeout: 15, if: `Bash(${tool} *)` })) },
  ];
}
export const PRE_GREP_HOOK_GROUPS = preGrepGroups();

/** Whether Atlas's search hook is installed exactly as init writes it today: nothing missing, outdated, doubled or started through `npx`. */
export function isPreGrepCurrent(groups: unknown[], program: StartWords = [ATLAS_BIN]): boolean {
  const key = (list: unknown[]) => markedHooks(list, PRE_GREP_HOOK_MARK).map((h) => `${h.matcher} ${h.condition} ${h.command}`).sort().join('\n');
  return key(groups) === key(preGrepGroups(program));
}

export function antigravityHooksPath(userHome: string): string {
  return path.join(userHome, '.gemini', 'config', 'hooks.json');
}

/** Antigravity's global hooks.json: one named "faber-atlas" hook with a PreInvocation handler (02/AC-25). */
function editAntigravityHooks(before: string | null, obj: JsonObject, undo: boolean, program: StartWords): string {
  const handlers = namedHookEvent(obj, 'faber-atlas', 'PreInvocation');
  const isAtlas = (h: unknown) => isObject(h) && typeof h.command === 'string' && isMarkedHook(h, PRE_INVOKE_HOOK_MARK);
  const others = handlers.filter((h) => !isAtlas(h));
  const want = { type: 'command', command: hookCommand(PRE_INVOKE_HOOK_MARK, program), timeout: 15 };
  if (undo) {
    if (others.length === handlers.length || before === null) return before ?? '';
  } else if (before !== null && handlers.length - others.length === 1 && handlers.some((h) => JSON.stringify(h) === JSON.stringify(want))) {
    return before;
  }
  setNamedHookEvent(obj, 'faber-atlas', 'PreInvocation', undo ? others : [...others, want]);
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/**
 * Claude Code's settings: Atlas's allow rule (02/AC-22), its PreToolUse Grep and shell-search enrich hook (02/AC-24, 02/AC-32),
 * and its UserPromptSubmit enrich hook (03/AC-09), added or removed together in one edit of the file;
 * `before` itself when nothing changes.
 */
function editClaudeSettings(
  before: string | null,
  obj: JsonObject,
  opts: { undo: boolean; allow: boolean; hook: boolean; program: StartWords },
): string {
  let changed = false;
  const perms = isObject(obj.permissions) ? obj.permissions : undefined;
  const allow = perms && Array.isArray(perms.allow) ? (perms.allow as unknown[]) : undefined;
  const hasRule = !!allow?.includes(CLAUDE_ALLOW_RULE);
  if (opts.allow) {
    if (opts.undo && hasRule) {
      perms!.allow = allow!.filter((r) => r !== CLAUDE_ALLOW_RULE);
      changed = true;
    } else if (!opts.undo && !hasRule) {
      const nextPerms: JsonObject = perms ?? {};
      nextPerms.allow = [...(allow ?? []), CLAUDE_ALLOW_RULE];
      obj.permissions = nextPerms;
      changed = true;
    }
  }
  if (opts.hook) {
    const hooks = isObject(obj.hooks) ? obj.hooks : undefined;
    const preToolGroups = hooks && Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as unknown[]) : undefined;
    const hasPreGrep = hasHook(preToolGroups ?? [], PRE_GREP_HOOK_MARK);
    if (opts.undo && hasPreGrep) {
      const rest = withoutHook(preToolGroups!, PRE_GREP_HOOK_MARK);
      if (rest.length) hooks!.PreToolUse = rest;
      else delete hooks!.PreToolUse;
      changed = true;
    } else if (!opts.undo && !isPreGrepCurrent(preToolGroups ?? [], opts.program)) {
      // Entries from an earlier build are replaced, never added to.
      const nextHooks: JsonObject = (isObject(obj.hooks) ? obj.hooks : undefined) ?? {};
      nextHooks.PreToolUse = [
        ...withoutHook(preToolGroups ?? [], PRE_GREP_HOOK_MARK),
        ...preGrepGroups(opts.program),
      ];
      obj.hooks = nextHooks;
      changed = true;
    }

    const curHooks = isObject(obj.hooks) ? obj.hooks : undefined;
    const promptGroups =
      curHooks && Array.isArray(curHooks.UserPromptSubmit) ? (curHooks.UserPromptSubmit as unknown[]) : undefined;
    const hasPrePrompt = hasHook(promptGroups ?? [], PRE_PROMPT_HOOK_MARK);
    const promptCommand = hookCommand(PRE_PROMPT_HOOK_MARK, opts.program);
    if (opts.undo && hasPrePrompt) {
      const rest = withoutHook(promptGroups!, PRE_PROMPT_HOOK_MARK);
      if (rest.length) curHooks!.UserPromptSubmit = rest;
      else delete curHooks!.UserPromptSubmit;
      changed = true;
    } else if (!opts.undo && !hasExactHook(promptGroups ?? [], PRE_PROMPT_HOOK_MARK, promptCommand)) {
      // An entry from an earlier build (started through npx) is replaced, never added to.
      const nextHooks: JsonObject = curHooks ?? {};
      nextHooks.UserPromptSubmit = [
        ...withoutHook(promptGroups ?? [], PRE_PROMPT_HOOK_MARK),
        { hooks: [{ type: 'command', command: promptCommand, timeout: 15 }] },
      ];
      obj.hooks = nextHooks;
      changed = true;
    }

    if (opts.undo && isObject(obj.hooks) && Object.keys(obj.hooks).length === 0) {
      delete obj.hooks;
    }
  }
  return changed || before === null ? `${JSON.stringify(obj, null, 2)}\n` : before;
}

export function renderAgentsBlock(): string {
  return [
    BLOCK_START,
    '## Code Navigation (FaberSEP Atlas)',
    '',
    'Use `faber-atlas` MCP tools before Grep, Glob, or reading files during code discovery:',
    '- Start with `investigate(query)` (or `search(query)` / `map(zoom=0)`) to locate modules, symbols, and call chains.',
    '- Use `flow(symbol)` / `impact(symbol)` to trace callers and callees, and `brief` / `neighborhood` for token-budgeted signatures.',
    '- Reserve full-file reads strictly for files you are going to edit; use `brief`, `neighborhood`, or bounded line ranges during exploration.',
    BLOCK_END,
  ].join('\n');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function upsertManagedBlock(existing: string, block: string): string {
  const regex = new RegExp(`${escapeRegex(BLOCK_START)}[\\s\\S]*?${escapeRegex(BLOCK_END)}`, 'g');
  if (regex.test(existing)) {
    let first = true;
    const replaced = existing.replace(regex, () => {
      if (first) {
        first = false;
        return block;
      }
      return '';
    });
    return `${replaced.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  }
  const trimmed = existing.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function removeManagedBlock(existing: string): string {
  return removeBlock(existing, BLOCK_START, BLOCK_END);
}

type JsonObject = Record<string, unknown>;

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses a config file; `null` when it is not a JSON object (comments, a half-written file), so it is never rewritten. */
export function parseConfig(raw: string | null): JsonObject | null {
  if (raw === null || !raw.trim()) return {};
  try {
    const obj = JSON.parse(raw) as unknown;
    return isObject(obj) ? obj : null;
  } catch {
    return null;
  }
}

function serverTable(holder: JsonObject, create: boolean): JsonObject | undefined {
  if (!isObject(holder.mcpServers)) {
    if (!create) return undefined;
    holder.mcpServers = {};
  }
  return holder.mcpServers as JsonObject;
}

/** The project root an existing `faber-atlas` entry is pinned to, if any. */
export function entryRoot(entry: unknown): string | undefined {
  if (!isObject(entry) || !Array.isArray(entry.args)) return undefined;
  const i = entry.args.indexOf('--root');
  return i >= 0 && typeof entry.args[i + 1] === 'string' ? (entry.args[i + 1] as string) : undefined;
}

/**
 * Per-project `faber-atlas` entries an earlier build wrote into `~/.claude.json` (`projects[<root>].mcpServers`).
 * One global entry now serves every project, so these are removed. Returns whether any was found.
 */
function removeProjectEntries(obj: JsonObject): boolean {
  if (!isObject(obj.projects)) return false;
  let found = false;
  for (const project of Object.values(obj.projects)) {
    if (isObject(project) && isObject(project.mcpServers) && 'faber-atlas' in project.mcpServers) {
      delete project.mcpServers['faber-atlas'];
      found = true;
    }
  }
  return found;
}

export function atlasEntry(engine: EngineSpec, root: string, program: StartWords = [ATLAS_BIN]): JsonObject {
  return {
    ...(engine.name === 'claude-code' ? { type: 'stdio' } : {}),
    command: program[0],
    args: [...program.slice(1), 'mcp', ...(engine.needsRoot ? ['--root', root] : [])],
  };
}

function upsertMcpJson(obj: JsonObject, entry: JsonObject): string {
  removeProjectEntries(obj);
  serverTable(obj, true)!['faber-atlas'] = entry;
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/** The file without Atlas's entries; `before` itself when there is none, so an untouched file is never reformatted. */
function removeMcpJson(before: string, obj: JsonObject): string {
  const servers = serverTable(obj, false);
  const top = !!servers && 'faber-atlas' in servers;
  if (top) delete servers['faber-atlas'];
  const projects = removeProjectEntries(obj);
  return top || projects ? `${JSON.stringify(obj, null, 2)}\n` : before;
}

function readOrNull(file: string): string | null {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** A managed Markdown block added to or removed from a file (Antigravity's global rules, a project's AGENTS.md). */
function blockPlan(
  filePath: string,
  kind: FilePlan['kind'],
  engine: FilePlan['engine'],
  undo: boolean,
  edit: (text: string) => string,
): FilePlan {
  const before = readOrNull(filePath);
  const after = undo && before === null ? '' : edit(before ?? '');
  return { filePath, kind, engine, before, after, changed: (before ?? '') !== after && !(undo && before === null) };
}

/**
 * One-time setup (FR-01): every tool gets one global entry, the Scout goes to the user's own folders, and nothing is
 * written into a project unless `--agents-md` asks for it. Running it again in any folder changes nothing.
 */
export function planOrApplyInit(options: InitOptions = {}): InitResult {
  // Only Claude Desktop's entry and --agents-md use a project folder.
  const root = path.resolve(options.root ?? process.cwd());
  const userHome = options.userHome ?? process.env.FABER_USER_HOME ?? os.homedir();
  const preview = options.preview === true;
  const undo = options.undo === true;
  const shouldWrite = !preview;
  const includeScout = options.scout !== false;
  const specs = getEngineSpecs();
  const engines = detectTargetEngines(userHome, options.engines);
  const plans: FilePlan[] = [];
  const backups: string[] = [];
  const notes: string[] = [];
  // Setup needs the global command; undo only removes entries, so it works without it (02/AC-37).
  const globalCommand = findGlobalAtlas(options.pathEnv);
  if (!undo && !globalCommand) {
    return { root, applied: false, preview, undo, plans, backups, notes: [MISSING_COMMAND_MESSAGE], missingCommand: true };
  }
  /** What starts Atlas in one tool: the bare command in a terminal tool, absolute paths in a desktop app. */
  const desktop: StartWords = globalCommand && !undo ? desktopStart(globalCommand, options.pathEnv) : [ATLAS_BIN];
  const programFor = (spec: EngineSpec): StartWords => (spec.gui ? desktop : [ATLAS_BIN]);
  // Output Hygiene plans may edit a file an earlier plan of this run already edits: they start from its result.
  const readPlanned = (file: string): string | null => {
    const prev = plans.filter((p) => p.filePath === file).pop();
    return prev ? (prev.deleted ? null : prev.changed ? prev.after : prev.before) : readOrNull(file);
  };
  const addHygiene = (engine: EngineName) => {
    const h = hygienePlans(engine, {
      userHome, undo, rules: options.rules !== false, scout: includeScout, program: programFor(specs[engine]),
      scoutModel: options.scoutModel, scoutEffort: options.scoutEffort, outputHook: options.outputHook === true,
    }, readPlanned);
    plans.push(...h.plans);
    notes.push(...h.notes);
  };

  for (const engineName of engines) {
    const spec = specs[engineName];
    if (!spec) {
      notes.push(`Unknown engine "${engineName}" skipped.`);
      continue;
    }
    if (spec.gap || !spec.mcpConfigFile) {
      notes.push(
        undo
          ? 'codex is set up by hand. If you added Atlas there, remove its server with "codex mcp remove faber-atlas" and its rules from your AGENTS.md.'
          : CODEX_MANUAL_NOTE,
      );
      addHygiene(engineName);
      continue;
    }
    const filePath = spec.mcpConfigFile(userHome);
    const before = readOrNull(filePath);
    const parsed = parseConfig(before);
    const previous = spec.needsRoot && parsed ? entryRoot(serverTable(parsed, false)?.['faber-atlas']) : undefined;
    // Running init again in another folder keeps the project a pinned entry maps; only --root changes it.
    const keepsPrevious = options.root === undefined && previous !== undefined && !isHomeOrFsRoot(previous, userHome);
    const entryFolder = keepsPrevious ? previous : root;
    const program = programFor(spec);
    const entry = atlasEntry(spec, entryFolder, program);
    if (spec.needsRoot && !undo && isHomeOrFsRoot(entryFolder, userHome)) {
      notes.push(
        `${engineName} was not set up: it needs one project folder, and ${entryFolder} is your home folder or the file system root. ` +
          `Run "faber-atlas init --engine ${engineName} --root <project folder>".`,
      );
      continue;
    }
    if (parsed === null) {
      notes.push(
        `${filePath} is not plain JSON (comments or a half-written file?), so it was left unchanged. ` +
          `Add the server by hand: "faber-atlas": ${JSON.stringify(entry)}`,
      );
    } else {
      if (spec.needsRoot && !undo) {
        notes.push(
          previous && previous !== entryFolder
            ? `${engineName} has no project folder: Atlas now maps ${entryFolder} (it mapped ${previous}).`
            : `${engineName} has no project folder: Atlas maps ${entryFolder}. Run "init --engine ${engineName} --root <folder>" to change it.`,
        );
      }
      const after = undo ? (before !== null ? removeMcpJson(before, parsed) : '') : upsertMcpJson(parsed, entry);
      const changed = (before ?? '') !== after && !(undo && before === null);
      plans.push({ filePath, kind: 'mcp-config', engine: engineName, before, after, changed });
    }

    if (includeScout && engineName === 'claude-code') {
      const scoutFile = claudeScoutFilePath(userHome);
      const current = readOrNull(scoutFile);
      const installed = installedAgentSettings(current);
      const content = renderClaudeScoutAgent(
        options.scoutModel ?? installed.model ?? defaultScoutModel('claude-code'),
        options.scoutEffort ?? installed.effort ?? defaultScoutEffort('claude-code') ?? 'low',
      );
      plans.push({
        filePath: scoutFile,
        kind: 'scout-agent',
        engine: 'claude-code',
        ...managedFileEdit(scoutFile, current, content, undo, notes),
      });
    }

    if (engineName === 'claude-code' && options.rules !== false) {
      const block = renderClaudeRulesBlock({ scout: includeScout });
      plans.push(
        blockPlan(claudeRulesPath(userHome), 'rules', 'claude-code', undo, (text) =>
          undo ? removeBlock(text, RULES_BLOCK_START, RULES_BLOCK_END) : upsertBlock(text, block, RULES_BLOCK_START, RULES_BLOCK_END),
        ),
      );
    }

    const withHook = options.hooks !== false;
    if (engineName === 'claude-code' && (options.allow !== false || withHook)) {
      const settingsFile = claudeSettingsPath(userHome);
      const sBefore = readOrNull(settingsFile);
      const sParsed = parseConfig(sBefore);
      if (sParsed === null) {
        notes.push(
          `${settingsFile} is not plain JSON, so it was left unchanged. To skip Atlas's permission prompts, add "${CLAUDE_ALLOW_RULE}" to permissions.allow; ` +
            `to enrich Grep and grep/rg shell commands with Atlas matches, add these PreToolUse groups to hooks: ${JSON.stringify(preGrepGroups(program))}`,
        );
      } else {
        const sAfter = editClaudeSettings(sBefore, sParsed, { undo, allow: options.allow !== false, hook: withHook, program });
        plans.push({
          filePath: settingsFile,
          kind: 'permissions',
          engine: 'claude-code',
          before: sBefore,
          after: sAfter,
          changed: (sBefore ?? '') !== sAfter && !(undo && sBefore === null),
        });
      }
    }

    if (engineName === 'antigravity' && withHook) {
      const hooksFile = antigravityHooksPath(userHome);
      const hBefore = readOrNull(hooksFile);
      const hParsed = parseConfig(hBefore);
      if (hParsed === null) {
        notes.push(
          `${hooksFile} is not plain JSON, so it was left unchanged. To enrich prompts with Atlas matches, add a "faber-atlas" PreInvocation hook running "${hookCommand(PRE_INVOKE_HOOK_MARK, program)}".`,
        );
      } else {
        const hAfter = editAntigravityHooks(hBefore, hParsed, undo, program);
        plans.push({
          filePath: hooksFile,
          kind: 'hooks',
          engine: 'antigravity',
          before: hBefore,
          after: hAfter,
          changed: (hBefore ?? '') !== hAfter && !(undo && hBefore === null),
        });
      }
    }

    if (engineName === 'antigravity' && !undo) {
      notes.push('Antigravity asks before the first Atlas call in a conversation; choose "Always allow" so it stops asking.');
    }

    if (includeScout && engineName === 'antigravity') {
      plans.push(
        blockPlan(antigravityRulesPath(userHome), 'scout-rules', 'antigravity', undo, (text) => {
          if (undo) return removeScoutBlock(text);
          const model = options.scoutModel ?? installedBlockModel(text, SCOUT_BLOCK_START, SCOUT_BLOCK_END) ?? defaultScoutModel('antigravity');
          return upsertScoutBlock(text, renderAntigravityScoutBlock(model));
        }),
      );
    }
    addHygiene(engineName);
  }

  // Opt-in, per project: a short navigation block in the project's AGENTS.md.
  if (options.agentsMd) {
    plans.push(
      blockPlan(path.join(root, 'AGENTS.md'), 'agents-md', 'project', undo, (text) =>
        undo ? removeManagedBlock(text) : upsertManagedBlock(text, renderAgentsBlock()),
      ),
    );
  }

  if (shouldWrite) {
    // A backup holds the user's own file, never what an earlier plan of this run wrote.
    const written = new Set<string>();
    for (const p of plans) {
      if (!p.changed) continue;
      if (undo && p.before === null) continue;
      if (undo && p.deleted) {
        fs.rmSync(p.filePath, { force: true });
        if (p.restoreBackupPath) fs.rmSync(p.restoreBackupPath, { force: true });
        continue;
      }
      fs.mkdirSync(path.dirname(p.filePath), { recursive: true });
      if (!undo && p.before !== null && !written.has(p.filePath) && !(WHOLE_FILE_KINDS.has(p.kind) && isManagedFile(p.before))) {
        const bakPath = writeBackup(p.filePath, p.before, WHOLE_FILE_KINDS.has(p.kind));
        if (bakPath) {
          p.backupPath = bakPath;
          backups.push(bakPath);
        }
      }
      fs.writeFileSync(p.filePath, p.after, 'utf8');
      if (undo && p.restoreBackupPath) fs.rmSync(p.restoreBackupPath, { force: true });
      written.add(p.filePath);
    }
  }

  return { root, applied: shouldWrite && !undo, preview, undo, plans, backups, notes };
}
