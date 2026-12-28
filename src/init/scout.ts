import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { isManagedFile, MANAGED_MARKER, removeBlock, writeBackup } from './ownership.js';

export const SCOUT_BLOCK_START = '<!-- faber-atlas-scout:start -->';
export const SCOUT_BLOCK_END = '<!-- faber-atlas-scout:end -->';

export type ScoutEngine = 'claude-code' | 'antigravity';
export type EffortLevel = 'low' | 'medium' | 'high';

export interface ScoutTierOption {
  id: string;
  label: string;
  recommended?: boolean;
}

export const CLAUDE_SCOUT_TIERS: readonly ScoutTierOption[] = [
  { id: 'haiku', label: 'haiku — fastest & cheapest (tracks latest Haiku)', recommended: true },
  { id: 'sonnet', label: 'sonnet — balanced reasoning for complex repos' },
  { id: 'opus', label: 'opus — maximum capability (highest cost)' },
  { id: 'inherit', label: 'inherit — match the primary session model' },
];

export const ANTIGRAVITY_SCOUT_TIERS: readonly ScoutTierOption[] = [
  { id: 'flash', label: 'flash — fast & cheap read-only explorer', recommended: true },
  { id: 'flash_lite', label: 'flash_lite — lightest & fastest for simple lookups' },
  { id: 'pro', label: 'pro — larger model for dense architectures' },
  { id: 'inherit', label: 'inherit — match the primary session model' },
];

export const EFFORT_OPTIONS: readonly EffortLevel[] = ['low', 'medium', 'high'];

export interface ScoutConfig {
  engine: ScoutEngine;
  model: string;
  effort?: EffortLevel;
  filePath: string;
  installed: boolean;
}

export function defaultScoutModel(engine: ScoutEngine): string {
  return engine === 'claude-code' ? 'haiku' : 'flash';
}

export function defaultScoutEffort(engine: ScoutEngine): EffortLevel | undefined {
  return engine === 'claude-code' ? 'low' : undefined;
}

/** The Scout lives in the user's own folders, so one setup serves every project. */
export function claudeScoutFilePath(userHome: string): string {
  return path.join(userHome, '.claude', 'agents', 'atlas-scout.md');
}

/** Antigravity's global rules file, read in every workspace. */
export function antigravityRulesPath(userHome: string): string {
  return path.join(userHome, '.gemini', 'GEMINI.md');
}

export const defaultUserHome = (): string => process.env.FABER_USER_HOME ?? os.homedir();

export function renderClaudeScoutAgent(model = 'haiku', effort: EffortLevel = 'low'): string {
  return [
    '---',
    'name: atlas-scout',
    'description: Fast, read-only codebase explorer powered by FaberSEP Atlas MCP. Delegate open-ended, multi-file, cross-layer exploration with unknown entry points here before editing.',
    `model: ${model}`,
    `effort: ${effort}`,
    'tools: mcp__faber-atlas__investigate, mcp__faber-atlas__search, mcp__faber-atlas__map, mcp__faber-atlas__brief, mcp__faber-atlas__neighborhood, mcp__faber-atlas__flow, mcp__faber-atlas__impact, mcp__faber-atlas__hubs, mcp__faber-atlas__health, Read, Grep, Glob',
    '---',
    '',
    'You are **Atlas Scout**, a read-only codebase explorer. Your job is to locate exact `file:line` targets, call/event chains, and affected tests for the primary model using minimal turns and tokens.',
    '',
    '## Protocol',
    '1. Start with `investigate(query)` for open-ended questions (returns search hits, flow/impact chains, budgeted code excerpts, and related tests in one call), or `search(query)` / `map(zoom=0)` when you need a layout overview.',
    '2. Trace remaining gaps with `flow(symbol)` (downstream) or `impact(symbol)` (upstream callers & entrypoints).',
    '3. Fetch signatures via `brief(files)` or `neighborhood(files, budget=...)` before reading raw files; `Read` only the lines you must verify.',
    '4. If a tool answers that the folder is not a project, call it again with `root` set to the absolute path of the project.',
    '5. Never edit files.',
    '',
    '## Execution & Budget',
    '- Batch independent tool calls in parallel in the same turn (e.g., multiple `flow`, `impact`, or `Read` calls at once).',
    '- Target at most 4 tool-calling turns (hard stop at 5). Never spiral into single-file sequential reads.',
    '- Use `Grep`/`Glob` as a fallback for literal strings, config keys, or dynamic event/registry wiring that Atlas does not index.',
    '- Keep the final report <= 400 words: verified `file:line` pointers, call/event chains, affected tests, and a 1-line **Coverage** note listing what you searched and any dynamic links you could not statically verify.',
    '',
    MANAGED_MARKER,
    '',
  ].join('\n');
}

export function renderAntigravityScoutBlock(model = 'flash'): string {
  return [
    SCOUT_BLOCK_START,
    '## Atlas Scout (Code Discovery)',
    '',
    `**Route first, before any tool call of your own.** For multi-file trace/flow questions (how X works across layers, what happens when Y, a vague bug report) or open-ended, multi-file, cross-layer exploration with unknown entry points — including discovery before implementing or fixing a multi-file task — delegate code discovery to a read-only \`atlas-scout\` subagent with MCP access (built-in \`research\` has no MCP tools): call \`define_subagent\` once with \`Name: "atlas-scout"\`, \`EnableMCPTools: true\`, \`EnableWriteTools: false\`, then call \`invoke_subagent\` with \`TypeName: "atlas-scout"\` and \`Model: "${model}"\` (passing the task/question and workspace \`root\`), and work directly from its report (its \`file:line\` pointers are already verified). Skip the Scout for a named file or single symbol, exact literal text, a local edit, or context already loaded. **Never full-read files just to explore:** reserve full-file \`read_file\` strictly for files you are going to edit; use \`faber-atlas\` (\`investigate\`, \`search\`, \`brief\`, \`neighborhood\`) or bounded line ranges during discovery. When the user names a symbol and asks what changing it breaks, call \`faber-atlas\` \`impact\` yourself first (\`call_mcp_tool\` with \`ServerName: "faber-atlas"\`, \`ToolName: "impact"\`, and \`root\`) before any grep or \`run_command\`.`,
    '',
    'SystemPrompt / instructions for `atlas-scout`:',
    '1. Start with `call_mcp_tool(ServerName: "faber-atlas", ToolName: "investigate", Arguments: {query, root})` (or `search` / `map` zoom=0) and batch independent `flow`/`impact`/`read_file` calls in parallel — target at most 4 turns (hard stop at 5).',
    '2. Use `Grep`/`Glob` only as a fallback for literal strings, config keys, or dynamic event/registry wiring that Atlas does not index.',
    '3. Return a report <= 400 words with verified `file:line` pointers, call/event chains, affected tests, and a 1-line **Coverage** note.',
    '4. Antigravity starts the `faber-atlas` server outside the workspace, so pass `root` (the absolute path of the workspace you are working in) on every `faber-atlas` call.',
    SCOUT_BLOCK_END,
  ].join('\n');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function upsertScoutBlock(existing: string, block: string): string {
  const regex = new RegExp(`${escapeRegex(SCOUT_BLOCK_START)}[\\s\\S]*?${escapeRegex(SCOUT_BLOCK_END)}`, 'g');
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

export function removeScoutBlock(existing: string): string {
  return removeBlock(existing, SCOUT_BLOCK_START, SCOUT_BLOCK_END);
}

/** The model and effort in an agent file Atlas wrote, so that init keeps the user's choice (02/AC-43); empty for any other file. */
export function installedAgentSettings(content: string | null): { model?: string; effort?: EffortLevel } {
  if (content === null || !isManagedFile(content)) return {};
  return {
    model: content.match(/^model:[ \t]*(\S.*)$/m)?.[1]?.trim(),
    effort: content.match(/^effort:[ \t]*(low|medium|high)\s*$/m)?.[1] as EffortLevel | undefined,
  };
}

/** The subagent model named in one of Atlas's blocks in Antigravity's global rules (02/AC-43). */
export function installedBlockModel(content: string | null, start: string, end: string): string | undefined {
  const block = content?.match(new RegExp(`${escapeRegex(start)}[\\s\\S]*?${escapeRegex(end)}`))?.[0];
  return block?.match(/Model:\s*"([^"]+)"/)?.[1]?.trim();
}

export function readCurrentScoutConfigs(userHome: string = defaultUserHome()): ScoutConfig[] {
  const results: ScoutConfig[] = [];

  // Claude Code
  const claudeFile = claudeScoutFilePath(userHome);
  if (fs.existsSync(claudeFile)) {
    const raw = fs.readFileSync(claudeFile, 'utf8');
    const model = raw.match(/^model:\s*(.+)$/m)?.[1]?.trim() ?? defaultScoutModel('claude-code');
    const effortRaw = raw.match(/^effort:\s*(low|medium|high)$/m)?.[1] as EffortLevel | undefined;
    results.push({ engine: 'claude-code', model, effort: effortRaw ?? 'low', filePath: claudeFile, installed: true });
  } else {
    results.push({ engine: 'claude-code', model: defaultScoutModel('claude-code'), effort: 'low', filePath: claudeFile, installed: false });
  }

  // Antigravity (managed block in its global rules)
  const agentsFile = antigravityRulesPath(userHome);
  if (fs.existsSync(agentsFile)) {
    const raw = fs.readFileSync(agentsFile, 'utf8');
    const hasBlock = raw.includes(SCOUT_BLOCK_START);
    const block = raw.slice(raw.indexOf(SCOUT_BLOCK_START));
    const model = (hasBlock ? block.match(/Model:\s*"([^"]+)"/)?.[1]?.trim() : undefined) ?? defaultScoutModel('antigravity');
    results.push({ engine: 'antigravity', model, filePath: agentsFile, installed: hasBlock });
  } else {
    results.push({ engine: 'antigravity', model: defaultScoutModel('antigravity'), filePath: agentsFile, installed: false });
  }

  return results;
}

export function setScoutConfig(options: {
  userHome?: string;
  engine: ScoutEngine;
  model: string;
  effort?: EffortLevel;
}): ScoutConfig {
  const userHome = options.userHome ?? defaultUserHome();
  if (options.engine === 'claude-code') {
    const filePath = claudeScoutFilePath(userHome);
    const effort = options.effort ?? 'low';
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const own = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
    if (own !== null && !isManagedFile(own)) writeBackup(filePath, own, true);
    fs.writeFileSync(filePath, renderClaudeScoutAgent(options.model, effort), 'utf8');
    return { engine: 'claude-code', model: options.model, effort, filePath, installed: true };
  }

  const filePath = antigravityRulesPath(userHome);
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  const updated = upsertScoutBlock(existing, renderAntigravityScoutBlock(options.model));
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, updated, 'utf8');
  return { engine: 'antigravity', model: options.model, filePath, installed: true };
}

/** Optional live model discovery for Antigravity (`agy models`), with safe offline fallback. */
export function discoverLiveAgyModels(timeoutMs = 4000): { ok: boolean; lines: string[]; note?: string } {
  try {
    const out = execFileSync('agy', ['models'], { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
    return { ok: true, lines };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      lines: [],
      note: `Could not query "agy models" (${msg.split('\n')[0]}). Using stable tier aliases instead.`,
    };
  }
}

export function formatScoutStatus(configs: ScoutConfig[]): string {
  const lines: string[] = ['FaberSEP Atlas — Scout Configuration', ''];
  for (const cfg of configs) {
    const state = cfg.installed ? 'configured' : 'not configured';
    const effortStr = cfg.engine === 'claude-code'
      ? ` | effort: ${cfg.effort ?? 'low'}`
      : ' | effort: n/a (subagent uses tier alias only)';
    lines.push(`  [${cfg.engine}] ${state} — model: ${cfg.model}${effortStr}`);
    lines.push(`    file: ${cfg.filePath}`);
  }
  lines.push('');
  lines.push('Change anytime:');
  lines.push('  faber-atlas scout --engine claude-code --model haiku --effort low');
  lines.push('  faber-atlas scout --engine antigravity --model flash');
  return lines.join('\n');
}

export async function runInteractiveScout(userHome: string, preferredEngine?: ScoutEngine): Promise<ScoutConfig> {
  const rl = readline.createInterface({ input, output });
  try {
    let engine = preferredEngine;
    if (!engine) {
      output.write('\nSelect target environment:\n  1) claude-code (subagent: .claude/agents/atlas-scout.md)\n  2) antigravity (Scout rules in ~/.gemini/GEMINI.md)\n');
      const ans = (await rl.question('Choice [1]: ')).trim();
      engine = ans === '2' ? 'antigravity' : 'claude-code';
    }

    const tiers = engine === 'claude-code' ? CLAUDE_SCOUT_TIERS : ANTIGRAVITY_SCOUT_TIERS;
    output.write(`\nAvailable Scout models for ${engine}:\n`);
    tiers.forEach((t, i) => {
      output.write(`  ${i + 1}) ${t.label}${t.recommended ? ' [recommended]' : ''}\n`);
    });
    output.write(`  ${tiers.length + 1}) Custom model name\n`);

    const modelChoice = (await rl.question('Choice [1]: ')).trim();
    const idx = modelChoice ? Number(modelChoice) - 1 : 0;
    let model = tiers[0].id;
    if (idx >= 0 && idx < tiers.length) {
      model = tiers[idx].id;
    } else if (idx === tiers.length) {
      const custom = (await rl.question('Enter model name: ')).trim();
      if (custom) model = custom;
    }

    let effort: EffortLevel | undefined;
    if (engine === 'claude-code') {
      output.write('\nSelect reasoning effort (low is fastest and recommended for Scout):\n  1) low [recommended]\n  2) medium\n  3) high\n');
      const effChoice = (await rl.question('Choice [1]: ')).trim();
      effort = effChoice === '2' ? 'medium' : effChoice === '3' ? 'high' : 'low';
    }

    const saved = setScoutConfig({ userHome, engine, model, effort });
    output.write(`\nSaved ${saved.engine} Scout -> model: ${saved.model}${saved.effort ? `, effort: ${saved.effort}` : ''} (${saved.filePath})\n`);
    return saved;
  } finally {
    rl.close();
  }
}
