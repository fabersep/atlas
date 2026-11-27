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
  mcpConfigFile?: (userHome: string) => string;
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
      mcpConfigFile: (home) => path.join(home, '.claude.json'),
    },
    'claude-desktop': {
      name: 'claude-desktop',
      gap: false,
      mcpConfigFile: (home) =>
        process.platform === 'darwin'
          ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
          : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    },
    antigravity: {
      name: 'antigravity',
      gap: false,
      mcpConfigFile: (home) => path.join(home, '.gemini', 'config', 'mcp_config.json'),
    },
    cursor: {
      name: 'cursor',
      gap: false,
      mcpConfigFile: (home) => path.join(home, '.cursor', 'mcp.json'),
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

function upsertMcpJson(existingRaw: string | null, root: string): string {
  let obj: Record<string, unknown> = {};
  if (existingRaw && existingRaw.trim()) {
    try {
      obj = JSON.parse(existingRaw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  }
  const servers =
    obj.mcpServers && typeof obj.mcpServers === 'object'
      ? { ...(obj.mcpServers as Record<string, unknown>) }
      : {};
  servers['faber-atlas'] = {
    command: 'npx',
    args: ['-y', '@fabersep/atlas', 'mcp', '--root', root],
  };
  obj.mcpServers = servers;
  return `${JSON.stringify(obj, null, 2)}\n`;
}

function removeMcpJson(existingRaw: string): string {
  let obj: Record<string, unknown> = {};
  try {
    obj = JSON.parse(existingRaw) as Record<string, unknown>;
  } catch {
    return existingRaw;
  }
  if (obj.mcpServers && typeof obj.mcpServers === 'object') {
    const servers = { ...(obj.mcpServers as Record<string, unknown>) };
    delete servers['faber-atlas'];
    obj.mcpServers = servers;
  }
  return `${JSON.stringify(obj, null, 2)}\n`;
}

export function planOrApplyInit(options: InitOptions = {}): InitResult {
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
    const filePath = spec.mcpConfigFile(userHome);
    const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    const after = undo
      ? before !== null
        ? removeMcpJson(before)
        : ''
      : upsertMcpJson(before, root);
    const changed = (before ?? '') !== after;
    plans.push({ filePath, kind: 'mcp-config', engine: engineName, before, after, changed });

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
        const bakPath = `${p.filePath}.bak`;
        if (!fs.existsSync(bakPath)) {
          fs.writeFileSync(bakPath, p.before, 'utf8');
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
