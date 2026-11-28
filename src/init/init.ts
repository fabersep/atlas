import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  claudeScoutFilePath,
  defaultScoutEffort,
  defaultScoutModel,
  removeScoutBlock,
  renderAntigravityScoutBlock,
  renderClaudeScoutAgent,
  upsertScoutBlock,
  type EffortLevel,
} from './scout.js';

export const BLOCK_START = '<!-- faber-atlas:start -->';
export const BLOCK_END = '<!-- faber-atlas:end -->';

export type EngineName = 'claude-code' | 'claude-desktop' | 'antigravity' | 'cursor' | 'codex';

export interface EngineSpec {
  name: EngineName;
  gap: boolean;
  /** The MCP config file this engine reads. */
  mcpConfigFile?: (userHome: string, root: string) => string;
  /**
   * Where the server entry goes: `project` (a per-project file, or Claude Code's per-project entry in
   * `~/.claude.json`), or `global` (one config for every project, so it maps the last project init ran in).
   */
  scope?: 'project' | 'global';
  /** Claude Code keeps per-project ("local" scope) servers under `projects[<root>].mcpServers` in `~/.claude.json`. */
  projectKeyed?: boolean;
}

export interface FilePlan {
  filePath: string;
  kind: 'mcp-config' | 'agents-md' | 'scout-agent';
  engine: EngineName | 'project';
  before: string | null;
  after: string;
  changed: boolean;
  deleted?: boolean;
  backupPath?: string;
}

export interface InitOptions {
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
}

export interface InitResult {
  root: string;
  applied: boolean;
  preview: boolean;
  undo: boolean;
  plans: FilePlan[];
  backups: string[];
  notes: string[];
}

export function getEngineSpecs(): Record<EngineName, EngineSpec> {
  return {
    'claude-code': {
      name: 'claude-code',
      gap: false,
      scope: 'project',
      projectKeyed: true,
      mcpConfigFile: (home) => path.join(home, '.claude.json'),
    },
    'claude-desktop': {
      name: 'claude-desktop',
      gap: false,
      scope: 'global',
      mcpConfigFile: (home) =>
        process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
          : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    },
    antigravity: {
      name: 'antigravity',
      gap: false,
      scope: 'global',
      mcpConfigFile: (home) => path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    cursor: {
      name: 'cursor',
      gap: false,
      scope: 'project',
      mcpConfigFile: (_home, root) => path.join(root, '.cursor', 'mcp.json'),
    },
    codex: {
      name: 'codex',
      gap: true,
    },
  };
}

export function detectTargetEngines(userHome: string, requested?: EngineName[]): EngineName[] {
  if (requested && requested.length > 0) return requested;
  const detected: EngineName[] = [];
  if (fs.existsSync(path.join(userHome, '.claude'))) detected.push('claude-code');
  if (fs.existsSync(path.join(userHome, '.gemini'))) detected.push('antigravity');
  if (fs.existsSync(path.join(userHome, '.cursor'))) detected.push('cursor');
  if (detected.length === 0) detected.push('claude-code');
  return detected;
}

export function renderAgentsBlock(): string {
  return [
    BLOCK_START,
    '## Code Navigation (FaberSEP Atlas)',
    '',
    'When exploring this repository, prefer the `faber-atlas` MCP tools before broad grep/file reads:',
    '- Start with `map(zoom=0)` to locate modules, then `map(folder=..., zoom=1)` for files and top-level symbols.',
    '- Use `flow(symbol)` / `impact(symbol)` to trace call chains, implementations, and events, and `brief` / `neighborhood` for token-budgeted signatures.',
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
  const regex = new RegExp(`\\n?${escapeRegex(BLOCK_START)}[\\s\\S]*?${escapeRegex(BLOCK_END)}\\n?`, 'g');
  const next = existing.replace(regex, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return next ? `${next}\n` : '';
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

/** The `mcpServers` object that holds the entry: top level, or `projects[<root>]` for Claude Code's local scope. */
function serverTable(obj: JsonObject, projectKey: string | undefined, create: boolean): JsonObject | undefined {
  let holder: JsonObject = obj;
  if (projectKey !== undefined) {
    if (!isObject(obj.projects)) {
      if (!create) return undefined;
      obj.projects = {};
    }
    const projects = obj.projects as JsonObject;
    if (!isObject(projects[projectKey])) {
      if (!create) return undefined;
      projects[projectKey] = {};
    }
    holder = projects[projectKey] as JsonObject;
  }
  if (!isObject(holder.mcpServers)) {
    if (!create) return undefined;
    holder.mcpServers = {};
  }
  return holder.mcpServers as JsonObject;
}

/** The project root an existing `faber-atlas` entry points at, if any. */
export function entryRoot(entry: unknown): string | undefined {
  if (!isObject(entry) || !Array.isArray(entry.args)) return undefined;
  const i = entry.args.indexOf('--root');
  return i >= 0 && typeof entry.args[i + 1] === 'string' ? (entry.args[i + 1] as string) : undefined;
}

/** A top-level `faber-atlas` entry in `~/.claude.json` written by an earlier build; init moves it to the project. */
function removeLegacyTopLevel(obj: JsonObject): void {
  if (isObject(obj.mcpServers) && 'faber-atlas' in obj.mcpServers) {
    const servers = { ...obj.mcpServers };
    delete servers['faber-atlas'];
    obj.mcpServers = servers;
  }
}

function upsertMcpJson(obj: JsonObject, root: string, projectKey?: string): string {
  if (projectKey !== undefined) removeLegacyTopLevel(obj);
  const servers = serverTable(obj, projectKey, true)!;
  servers['faber-atlas'] = {
    ...(projectKey !== undefined ? { type: 'stdio' } : {}),
    command: 'npx',
    args: ['-y', '@fabersep/atlas', 'mcp', '--root', root],
  };
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/** The file without Atlas's entry; `before` itself when there is none, so an untouched file is never reformatted. */
function removeMcpJson(before: string, obj: JsonObject, projectKey?: string): string {
  const legacy = projectKey !== undefined && isObject(obj.mcpServers) && 'faber-atlas' in obj.mcpServers;
  const servers = serverTable(obj, projectKey, false);
  if (!legacy && !(servers && 'faber-atlas' in servers)) return before;
  if (legacy) removeLegacyTopLevel(obj);
  if (servers) delete servers['faber-atlas'];
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/** Writes a backup once, with the same permissions as the original (`~/.claude.json` is private). */
function writeBackup(filePath: string, content: string): string | undefined {
  const bakPath = `${filePath}.bak`;
  if (fs.existsSync(bakPath)) return undefined;
  const mode = fs.statSync(filePath).mode & 0o777;
  fs.writeFileSync(bakPath, content, { encoding: 'utf8', mode });
  fs.chmodSync(bakPath, mode);
  return bakPath;
}

export function planOrApplyInit(options: InitOptions = {}): InitResult {
  const resolved = path.resolve(options.root ?? process.cwd());
  // Claude Code keys projects by the real path (macOS /tmp is /private/tmp).
  const root = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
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

  for (const engineName of engines) {
    const spec = specs[engineName];
    if (!spec) {
      notes.push(`Unknown engine "${engineName}" skipped.`);
      continue;
    }
    if (spec.gap || !spec.mcpConfigFile) {
      notes.push(
        `Engine "${engineName}" requires manual MCP wiring (GAP-02). Run: npx -y @fabersep/atlas mcp --root "${root}"`,
      );
      continue;
    }
    const filePath = spec.mcpConfigFile(userHome, root);
    const projectKey = spec.projectKeyed ? root : undefined;
    const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    const parsed = parseConfig(before);
    if (parsed === null) {
      notes.push(
        `${filePath} is not plain JSON (comments or a half-written file?), so it was left unchanged. ` +
          `Add the server by hand: "faber-atlas": { "command": "npx", "args": ["-y", "@fabersep/atlas", "mcp", "--root", "${root}"] }`,
      );
    } else {
      if (spec.scope === 'global' && !undo) {
        const previous = entryRoot(serverTable(parsed, undefined, false)?.['faber-atlas']);
        notes.push(
          previous && previous !== root
            ? `${engineName} has one MCP config for every project: Atlas now maps ${root} (it mapped ${previous}).`
            : `${engineName} has one MCP config for every project: Atlas maps ${root}. Run init in another project to point it there.`,
        );
      }
      const after = undo ? (before !== null ? removeMcpJson(before, parsed, projectKey) : '') : upsertMcpJson(parsed, root, projectKey);
      const changed = (before ?? '') !== after && !(undo && before === null);
      plans.push({ filePath, kind: 'mcp-config', engine: engineName, before, after, changed });
    }

    // Claude Code Scout subagent (.claude/agents/atlas-scout.md)
    if (includeScout && engineName === 'claude-code') {
      const scoutFile = claudeScoutFilePath(root);
      const sBefore = fs.existsSync(scoutFile) ? fs.readFileSync(scoutFile, 'utf8') : null;
      if (undo) {
        plans.push({
          filePath: scoutFile,
          kind: 'scout-agent',
          engine: 'claude-code',
          before: sBefore,
          after: '',
          changed: sBefore !== null,
          deleted: sBefore !== null,
        });
      } else {
        const model = options.scoutModel ?? defaultScoutModel('claude-code');
        const effort = options.scoutEffort ?? defaultScoutEffort('claude-code') ?? 'low';
        const sAfter = renderClaudeScoutAgent(model, effort);
        plans.push({
          filePath: scoutFile,
          kind: 'scout-agent',
          engine: 'claude-code',
          before: sBefore,
          after: sAfter,
          changed: (sBefore ?? '') !== sAfter,
        });
      }
    }
  }

  // Project AGENTS.md: handles Antigravity Scout block (when antigravity is targeted & scout enabled)
  // and/or optional general navigation block (--agents-md).
  const needsAntigravityScout = includeScout && engines.includes('antigravity');
  if (needsAntigravityScout || options.agentsMd) {
    const filePath = path.join(root, 'AGENTS.md');
    const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    let after = before ?? '';
    if (undo) {
      if (before !== null) {
        if (needsAntigravityScout) after = removeScoutBlock(after);
        if (options.agentsMd) after = removeManagedBlock(after);
      } else {
        after = '';
      }
    } else {
      if (needsAntigravityScout) {
        const model = options.scoutModel ?? defaultScoutModel('antigravity');
        after = upsertScoutBlock(after, renderAntigravityScoutBlock(model));
      }
      if (options.agentsMd) {
        after = upsertManagedBlock(after, renderAgentsBlock());
      }
    }
    plans.push({
      filePath,
      kind: 'agents-md',
      engine: needsAntigravityScout && !options.agentsMd ? 'antigravity' : 'project',
      before,
      after,
      changed: (before ?? '') !== after,
    });
  }

  if (shouldWrite) {
    for (const p of plans) {
      if (!p.changed) continue;
      if (undo && p.before === null) continue;
      if (undo && p.deleted) {
        if (fs.existsSync(p.filePath)) fs.unlinkSync(p.filePath);
        continue;
      }
      fs.mkdirSync(path.dirname(p.filePath), { recursive: true });
      if (!undo && p.before !== null) {
        const bakPath = writeBackup(p.filePath, p.before);
        if (bakPath) {
          p.backupPath = bakPath;
          backups.push(bakPath);
        }
      }
      fs.writeFileSync(p.filePath, p.after, 'utf8');
    }
  }

  return { root, applied: shouldWrite && !undo, preview, undo, plans, backups, notes };
}

export function formatInitPlan(result: InitResult): string {
  const mode = result.undo
    ? 'UNDO COMPLETE'
    : result.preview
      ? 'PREVIEW (no files modified)'
      : 'READY (applied)';
  const lines: string[] = [`FaberSEP Atlas init — ${mode}`, `Project root: ${result.root}`, ''];

  for (const plan of result.plans) {
    lines.push(`[${plan.engine}] ${plan.kind} — ${plan.filePath}`);
    if (!plan.changed) {
      lines.push('  (already up to date)');
    } else if (plan.deleted) {
      lines.push('  - (removed file)');
    } else {
      const beforeLines = (plan.before ?? '').split('\n');
      const afterLines = plan.after.split('\n');
      const removed = beforeLines.filter((l) => l && !afterLines.includes(l));
      const added = afterLines.filter((l) => l && !beforeLines.includes(l));
      for (const l of removed) lines.push(`  - ${l}`);
      for (const l of added) lines.push(`  + ${l}`);
      if (plan.backupPath) lines.push(`  backup: ${plan.backupPath}`);
    }
    lines.push('');
  }

  for (const note of result.notes) lines.push(`Note: ${note}`);
  if (result.preview) {
    lines.push('Run "faber-atlas init" (without --preview) to apply these changes.');
  } else if (!result.undo) {
    lines.push('Next: change Scout model/effort anytime with "faber-atlas scout", or revert with "faber-atlas init --undo".');
  }
  return lines.join('\n').trimEnd();
}
