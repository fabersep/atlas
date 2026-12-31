import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { BACKUP_SUFFIX, BLOCK_END, BLOCK_START, CLAUDE_ALLOW_RULE, entryRoot, getEngineSpecs, planOrApplyInit, RULES_BLOCK_START } from '../src/init/init.js';
import { formatInitPlan, initReport } from '../src/init/report.js';
import { pressKey, renderPicker, startPicker, type PickerState } from '../src/init/select.js';
import { claudeScoutFilePath, readCurrentScoutConfigs, renderClaudeScoutAgent, SCOUT_BLOCK_START, setScoutConfig } from '../src/init/scout.js';
import { MANAGED_MARKER } from '../src/init/ownership.js';
import { MCP_TOOLS, McpHandler, projectRootFrom, serveMcp } from '../src/mcp/server.js';
import { runDoctor } from '../src/metrics/doctor.js';
import { appendMetric, metricsPath, readMetrics } from '../src/metrics/log.js';
import { computeStats, formatShareCard, formatStats } from '../src/metrics/stats.js';
import { scan } from '../src/scan/scan.js';
import { PACKS } from '../packs/index.js';
import { startCommandCheck } from '../src/init/startCheck.js';
import { FAKE_BIN, REPO, tempDir, writeFiles } from './helpers.js';

interface ClaudeJson {
  mcpServers: Record<string, unknown>;
  projects?: Record<string, { mcpServers?: Record<string, unknown> }>;
}

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

test('02/AC-01: init --preview inspects changes without modifying files', () => {
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const initial = JSON.stringify({ mcpServers: { existing: { command: 'echo' } } }, null, 2);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(claudeCfg, initial, 'utf8');

  const res = planOrApplyInit({ userHome: home, engines: ['claude-code'], preview: true });
  assert.equal(res.preview, true);
  assert.equal(res.applied, false);
  assert.deepEqual(res.plans.map((p) => p.kind), ['mcp-config', 'scout-agent', 'rules', 'permissions', 'hygiene-rules', 'log-scout-agent', 'quiet-tests-skill']);
  assert.equal(fs.readFileSync(claudeCfg, 'utf8'), initial);
  assert.equal(fs.existsSync(claudeScoutFilePath(home)), false);
});

test('02/AC-02: init applies once for every project, with backup, other servers kept, and the default Scout', () => {
  const root = tempDir();
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const initial = JSON.stringify({ mcpServers: { 'faber-memory': { command: 'npx', args: ['-y', '@fabersep/memory', 'serve'] } } }, null, 2);
  fs.writeFileSync(claudeCfg, initial, 'utf8');

  const res = planOrApplyInit({ root, userHome: home, engines: ['claude-code'] });
  assert.equal(res.applied, true);
  assert.equal(res.backups.length, 1);
  assert.ok(fs.existsSync(`${claudeCfg}${BACKUP_SUFFIX}`));
  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.ok(parsed.mcpServers['faber-memory']);
  assert.deepEqual(parsed.mcpServers['faber-atlas'], { type: 'stdio', command: 'faber-atlas', args: ['mcp'] });

  // The Scout lives in the user's folder; nothing is written into the project.
  const scoutContent = fs.readFileSync(claudeScoutFilePath(home), 'utf8');
  assert.ok(scoutContent.includes('model: haiku'));
  assert.ok(scoutContent.includes('effort: low'));
  assert.deepEqual(fs.readdirSync(root), []);
});

test('02/AC-03: the Antigravity Scout block and --agents-md block are idempotent and keep custom rules', () => {
  const root = tempDir();
  const home = tempDir();
  const rules = path.join(home, '.gemini', 'GEMINI.md');
  const agentsPath = path.join(root, 'AGENTS.md');
  fs.mkdirSync(path.dirname(rules), { recursive: true });
  fs.writeFileSync(rules, '# My global rules\n\nBe brief.\n', 'utf8');
  fs.writeFileSync(agentsPath, '# Custom Rules\n\nKeep tests green.\n', 'utf8');

  planOrApplyInit({ root, userHome: home, engines: ['antigravity'], agentsMd: true });
  planOrApplyInit({ root, userHome: home, engines: ['antigravity'], agentsMd: true });

  const global = fs.readFileSync(rules, 'utf8');
  assert.ok(global.includes('Be brief.'));
  assert.equal(global.split(SCOUT_BLOCK_START).length - 1, 1);
  assert.ok(global.includes('Model: "flash"'));
  const agents = fs.readFileSync(agentsPath, 'utf8');
  assert.ok(agents.includes('Keep tests green.'));
  assert.equal(agents.split(BLOCK_START).length - 1, 1);
  assert.equal(agents.split(BLOCK_END).length - 1, 1);
  assert.ok(agents.includes('investigate(query)'), agents);
  assert.ok(agents.includes('Reserve full-file reads strictly for files you are going to edit'), agents);
  assert.equal(agents.includes(SCOUT_BLOCK_START), false, 'the Scout block is global, not per project');
});

test('02/AC-04: init --undo removes only Atlas MCP, Scout, and managed blocks', () => {
  const root = tempDir();
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const rules = path.join(home, '.gemini', 'GEMINI.md');
  const agentsPath = path.join(root, 'AGENTS.md');
  fs.writeFileSync(claudeCfg, JSON.stringify({ mcpServers: { other: { command: 'node' } } }, null, 2));
  fs.mkdirSync(path.dirname(rules), { recursive: true });
  fs.writeFileSync(rules, '# Mine\n', 'utf8');
  fs.writeFileSync(agentsPath, '# Custom Rules\n', 'utf8');

  planOrApplyInit({ root, userHome: home, engines: ['claude-code', 'antigravity'], agentsMd: true });
  assert.ok(fs.existsSync(claudeScoutFilePath(home)));

  planOrApplyInit({ root, userHome: home, engines: ['claude-code', 'antigravity'], agentsMd: true, undo: true });

  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.ok(parsed.mcpServers.other);
  assert.equal(parsed.mcpServers['faber-atlas'], undefined);
  assert.equal(fs.existsSync(claudeScoutFilePath(home)), false);
  assert.equal(fs.readFileSync(rules, 'utf8').trim(), '# Mine');
  assert.equal(fs.readFileSync(agentsPath, 'utf8').trim(), '# Custom Rules');
});

test('02/AC-44: doctor reports instructions of an older version, and init clears it', () => {
  const home = tempDir();
  const init = (extra = {}) => planOrApplyInit({ root: home, userHome: home, engines: ['claude-code', 'antigravity'], ...extra });
  const check = () => runDoctor(home, undefined, home).checks.find((c) => c.id === 'installed-instructions')!;
  const edit = (file: string, change: (text: string) => string) => fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
  const agents = path.join(home, '.claude', 'agents');
  const claudeRules = path.join(home, '.claude', 'CLAUDE.md');
  const gemini = path.join(home, '.gemini', 'GEMINI.md');
  const logScout = path.join(agents, 'atlas-log-scout.md');
  const skill = path.join(home, '.claude', 'skills', 'atlas-quiet-tests', 'SKILL.md');
  assert.equal(check().status, 'PASS');

  init({ scout: false });
  assert.equal(check().status, 'PASS');
  init();
  setScoutConfig({ userHome: home, engine: 'claude-code', model: 'sonnet', effort: 'high' });
  setScoutConfig({ userHome: home, engine: 'antigravity', model: 'pro' });
  for (const file of [claudeRules, gemini, claudeScoutFilePath(home), logScout, skill]) edit(file, (t) => t.replace(/\n/g, '\r\n'));
  assert.equal(check().status, 'PASS');

  init();
  const older: Array<[string, string, RegExp]> = [
    [claudeRules, '## Code Navigation (FaberSEP Atlas)', /in Claude Code are/],
    [claudeRules, '## Command Output Hygiene (FaberSEP Atlas)', /in Claude Code are/],
    [claudeScoutFilePath(home), '## Protocol', /in Claude Code are/],
    [logScout, 'Never edit files', /in Claude Code are/],
    [skill, '# Atlas Quiet Tests', /in Claude Code are/],
    [gemini, '## Atlas Scout (Code Discovery)', /in Antigravity are/],
    [gemini, '## Command Output Hygiene (FaberSEP Atlas)', /in Antigravity are/],
  ];
  for (const [file, text, message] of older) {
    edit(file, (t) => t.replace(text, 'older text'));
    const before = fs.readFileSync(file, 'utf8');
    assert.equal(check().status, 'WARN', text);
    assert.match(check().message, message);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    init();
    assert.equal(check().status, 'PASS', text);
  }

  edit(claudeRules, (t) => t + t);
  edit(gemini, (t) => t.replace('## Atlas Scout', '## Old Scout'));
  assert.match(check().message, /in Claude Code and Antigravity are/);
  init();
  fs.writeFileSync(claudeScoutFilePath(home), '---\nname: atlas-scout\n---\nMine\n');
  fs.rmSync(logScout);
  assert.equal(check().status, 'PASS');
});

test('02/AC-43: running init again keeps the chosen Scout model and effort', () => {
  const home = tempDir();
  const engines = ['claude-code', 'antigravity'] as const;
  const init = (extra = {}) => planOrApplyInit({ root: home, userHome: home, engines: [...engines], ...extra });
  const scoutFile = claudeScoutFilePath(home);
  const logScout = path.join(home, '.claude', 'agents', 'atlas-log-scout.md');
  const gemini = path.join(home, '.gemini', 'GEMINI.md');
  const read = (file: string) => fs.readFileSync(file, 'utf8');
  const agyModels = () => [...read(gemini).matchAll(/Model: "([^"]+)"/g)].map((m) => m[1]);

  init();
  setScoutConfig({ userHome: home, engine: 'claude-code', model: 'sonnet', effort: 'high' });
  setScoutConfig({ userHome: home, engine: 'antigravity', model: 'flash_lite' });
  // An older text, with Windows line endings, is replaced and its settings stay.
  fs.writeFileSync(scoutFile, read(scoutFile).replace('## Protocol', '## Old').replace(/\n/g, '\r\n'));
  init();
  assert.equal(read(scoutFile), renderClaudeScoutAgent('sonnet', 'high'));
  assert.match(read(logScout), /^model: haiku\neffort: low$/m);
  assert.deepEqual(agyModels(), ['flash_lite', 'flash']);
  assert.ok(init().plans.every((p) => !p.changed));

  init({ scoutModel: 'opus', scoutEffort: 'medium' });
  assert.equal(read(scoutFile), renderClaudeScoutAgent('opus', 'medium'));
  assert.deepEqual(agyModels(), ['opus', 'opus']);

  fs.writeFileSync(scoutFile, '---\nname: atlas-scout\nmodel: mine\n---\n');
  init();
  assert.equal(read(scoutFile), renderClaudeScoutAgent());
});

test('02/AC-11: scout command updates model & effort per environment cleanly', () => {
  const home = tempDir();
  setScoutConfig({ userHome: home, engine: 'claude-code', model: 'sonnet', effort: 'medium' });
  setScoutConfig({ userHome: home, engine: 'antigravity', model: 'flash_lite' });

  const configs = readCurrentScoutConfigs(home);
  const claude = configs.find((c) => c.engine === 'claude-code')!;
  const agy = configs.find((c) => c.engine === 'antigravity')!;
  assert.equal(claude.installed, true);
  assert.equal(claude.model, 'sonnet');
  assert.equal(claude.effort, 'medium');
  assert.equal(agy.installed, true);
  assert.equal(agy.model, 'flash_lite');

  const cliOut = execFileSync('node', [CLI, 'scout', '--engine', 'claude-code', '--model', 'haiku', '--effort', 'low'], {
    encoding: 'utf8',
    env: { ...process.env, FABER_USER_HOME: home },
  });
  assert.ok(cliOut.includes('model: haiku, effort: low'), cliOut);
});

test('02/AC-12: one init serves every project; per-project entries from an earlier build are removed', () => {
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  fs.writeFileSync(claudeCfg, JSON.stringify({
    mcpServers: {},
    projects: { '/work/a': { mcpServers: { 'faber-atlas': { command: 'npx', args: ['--root', '/work/a'] }, keep: { command: 'x' } } } },
  }));

  const first = planOrApplyInit({ root: tempDir(), userHome: home, engines: ['claude-code', 'cursor', 'antigravity'], scout: false });
  const again = planOrApplyInit({ root: tempDir(), userHome: home, engines: ['claude-code', 'cursor', 'antigravity'], scout: false });
  assert.ok(first.plans.every((p) => p.changed));
  assert.ok(again.plans.every((p) => !p.changed), 'running init again in another folder changes nothing');

  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.equal(parsed.projects?.['/work/a']?.mcpServers?.['faber-atlas'], undefined);
  assert.ok(parsed.projects?.['/work/a']?.mcpServers?.keep);
  for (const file of [path.join(home, '.cursor', 'mcp.json'), path.join(home, '.gemini', 'config', 'mcp_config.json')]) {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as ClaudeJson;
    assert.equal(entryRoot(cfg.mcpServers['faber-atlas']), undefined, `${file} has no project pinned`);
  }
});

test('02/AC-12: Claude Desktop, which has no project folder, maps --root and says so', () => {
  const home = tempDir();
  const first = fs.realpathSync(tempDir());
  const second = fs.realpathSync(tempDir());
  planOrApplyInit({ root: first, userHome: home, engines: ['claude-desktop'], scout: false });
  const res = planOrApplyInit({ root: second, userHome: home, engines: ['claude-desktop'], scout: false });
  assert.ok(res.notes.some((n) => n.includes(`now maps ${second}`) && n.includes(`it mapped ${first}`)), res.notes.join('\n'));
});

test('02/AC-13: a config that is not plain JSON is left untouched', () => {
  const home = tempDir();
  const cfg = path.join(home, '.gemini', 'config', 'mcp_config.json');
  const jsonc = '// my servers\n{ "mcpServers": { "mine": { "command": "x" } } }\n';
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, jsonc);

  const res = planOrApplyInit({ userHome: home, engines: ['antigravity'], scout: false });
  assert.equal(fs.readFileSync(cfg, 'utf8'), jsonc);
  assert.equal(fs.existsSync(`${cfg}${BACKUP_SUFFIX}`), false);
  assert.ok(res.notes.some((n) => n.includes('left unchanged') && n.includes('"faber-atlas"')));
});

test('02/AC-14: the backup has its own name and keeps the original file permissions', () => {
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  fs.writeFileSync(claudeCfg, '{"numStartups":1}', { mode: 0o600 });
  fs.chmodSync(claudeCfg, 0o600);
  fs.writeFileSync(`${claudeCfg}.bak`, 'another tool\'s backup');

  planOrApplyInit({ userHome: home, engines: ['claude-code'], scout: false });
  assert.equal(fs.statSync(`${claudeCfg}${BACKUP_SUFFIX}`).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(`${claudeCfg}.bak`, 'utf8'), 'another tool\'s backup');
});

test('02/AC-18: the MCP server maps the project the tool has open', async () => {
  const home = tempDir();
  const repo = fs.realpathSync(tempDir());
  writeFiles(repo, { '.git/HEAD': 'ref: refs/heads/main\n', 'src/deep/a.ts': 'export const a = 1;\n' });

  // Started in a subfolder: the git root above it.
  assert.equal(new McpHandler({ cwd: path.join(repo, 'src', 'deep'), userHome: home }).root, repo);
  assert.equal(projectRootFrom(path.join(repo, 'src')), repo);

  // A reported root inside a repository (Claude Code reports the folder it was opened in) goes up to the git root.
  const sub = new McpHandler({ cwd: home, userHome: home });
  sub.setClientRoots({ roots: [{ uri: pathToFileURL(path.join(repo, 'src')).href }] });
  assert.equal(sub.root, repo);

  // A client that reports its workspace through roots/list wins over the start folder.
  const other = fs.realpathSync(tempDir());
  writeFiles(other, { 'b.ts': 'export const b = 2;\n' });
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: Array<{ id?: unknown; method?: string; result?: { content?: Array<{ text: string }> } }> = [];
  output.on('data', (d: Buffer) => d.toString().split('\n').filter(Boolean).forEach((l) => lines.push(JSON.parse(l))));
  const served = serveMcp({ input, output, cwd: home, userHome: home });
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: { listChanged: true } } } })}\n`);
  input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'map', arguments: { zoom: 1 } } })}\n`);
  await new Promise((r) => setTimeout(r, 50));
  const ask = lines.find((l) => l.method === 'roots/list');
  assert.ok(ask, 'the server asks the client for its roots');
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: ask.id, result: { roots: [{ uri: pathToFileURL(other).href }] } })}\n`);
  input.end();
  await served;
  const answer = lines.find((l) => l.id === 2);
  assert.ok(answer?.result?.content?.[0].text.includes('b.ts'), JSON.stringify(answer));
  assert.ok(fs.existsSync(path.join(other, '.faber-atlas', 'ast_code_map.json')));
});

test('02/AC-19: the server never maps the whole home folder', async () => {
  const home = tempDir();
  const handler = new McpHandler({ cwd: home, userHome: home });
  const res = await handler.callTool('map', { zoom: 0 });
  assert.equal(res.isError, true);
  assert.ok(res.content[0].text.includes('not a project folder'), res.content[0].text);
  assert.equal(fs.existsSync(path.join(home, '.faber-atlas')), false);
});

test('02/AC-05: doctor reports PASS on a healthy, freshly scanned repository', async () => {
  const root = tempDir();
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    '.gitignore': '.faber-atlas/\n',
    'src/index.ts': 'export function hello(): string { return "hi"; }\n',
  });
  await scan({ root, packs: PACKS });

  const report = runDoctor(root, undefined, tempDir());
  assert.equal(report.ok, true);
  assert.ok(report.checks.every((c) => c.status === 'PASS'), JSON.stringify(report.checks));
});

test('02/AC-06: doctor WARNs when the index is not built yet or stale, FAILs when it is unreadable', async () => {
  const root = tempDir();
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/app.ts': 'export const a = 1;\n',
  });

  const missing = runDoctor(root);
  assert.equal(missing.ok, true, 'right after init the index does not exist yet; that is not a failure');
  assert.ok(missing.checks.some((c) => c.id === 'index-present' && c.status === 'WARN' && c.message.includes('first MCP call')));
  assert.ok(missing.checks.some((c) => c.id === 'gitignore-hygiene' && c.status === 'PASS'), 'the index will ignore itself');

  fs.mkdirSync(path.join(root, '.faber-atlas'));
  fs.writeFileSync(path.join(root, '.faber-atlas', 'ast_code_map.json'), JSON.stringify({ schemaVersion: 99 }));
  const unreadable = runDoctor(root);
  assert.equal(unreadable.ok, false);
  assert.ok(unreadable.checks.some((c) => c.id === 'index-present' && c.status === 'FAIL'));
  assert.ok(unreadable.checks.some((c) => c.id === 'gitignore-hygiene' && c.status === 'WARN'), 'an index folder from an older build, not ignored');
  fs.rmSync(path.join(root, '.faber-atlas'), { recursive: true });

  await scan({ root, packs: PACKS });
  fs.writeFileSync(path.join(root, 'src/app.ts'), 'export const a = 2;\nexport const b = 3;\n');
  const stale = runDoctor(root);
  assert.equal(stale.ok, true);
  assert.ok(stale.checks.some((c) => c.id === 'index-freshness' && c.status === 'WARN'));
});

test('02/AC-07: scan and MCP calls record numeric-only local metrics with zero paths or symbol names', async () => {
  const root = tempDir('secret-project-xyz-');
  writeFiles(root, {
    'src/superSecretBillingEngine.ts': 'export class UltraConfidentialInvoiceProcessor { chargeCustomer(): void {} }\n',
  });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });

  const handler = new McpHandler({ root, out, fresh: false });
  await handler.callTool('map', { zoom: 1 });

  const rawLog = fs.readFileSync(metricsPath(out), 'utf8');
  assert.ok(!rawLog.includes('superSecretBillingEngine'));
  assert.ok(!rawLog.includes('UltraConfidentialInvoiceProcessor'));
  assert.ok(!rawLog.includes('secret-project-xyz'));

  const events = readMetrics(out, 30);
  assert.ok(events.some((e) => e.event === 'scan'));
  assert.ok(events.some((e) => e.event === 'mcp_call' && e.tool === 'map'));
});

test('02/AC-08: metrics log prunes entries older than 90 days', () => {
  const out = tempDir();
  const now = Date.parse('2026-11-27T12:00:00Z');
  const oldIso = new Date(now - 100 * 24 * 60 * 60 * 1000).toISOString();
  const recentIso = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();

  fs.writeFileSync(
    metricsPath(out),
    `${JSON.stringify({ ts: oldIso, event: 'mcp_call', tool: 'map', durationMs: 5, responseTokens: 100, ok: true })}\n`,
  );
  appendMetric(out, { ts: recentIso, event: 'mcp_call', tool: 'flow', durationMs: 8, responseTokens: 120, ok: true }, now);

  const lines = fs.readFileSync(metricsPath(out), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes('"tool":"flow"'));
});

test('02/AC-09 & 02/AC-10: stats reports compression/runtime and stats --share contains strictly anonymized metrics', async () => {
  const root = tempDir('private-repo-name-999-');
  writeFiles(root, {
    'src/topSecretModule.ts': `
      export class SecretVaultController {
        unlockVault(passphrase: string): boolean {
          return passphrase.length > 10;
        }
      }
    `,
  });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });
  const handler = new McpHandler({ root, out, fresh: false });
  await handler.callTool('map', { zoom: 0 });

  const stats = computeStats(out);
  assert.equal(stats.index.files, 1);
  assert.ok(stats.index.rawTokens > 0);
  assert.ok(stats.index.mcpSchemaTokens > 0);
  assert.equal(stats.runtime.mcpCallsTotal, 1);

  const card = formatShareCard(stats);
  assert.ok(card.includes('FaberSEP Atlas Benchmark Card'));
  assert.ok(card.includes('zero telemetry'));
  assert.ok(card.includes(`(${MCP_TOOLS.length} tools)`) && formatStats(stats).includes(`(${MCP_TOOLS.length} tools)`), 'the tool count follows the server');
  assert.ok(!card.includes('private-repo-name-999'));
  assert.ok(!card.includes('topSecretModule'));
  assert.ok(!card.includes('SecretVaultController'));

  // CLI smoke check
  const cliCard = execFileSync('node', [CLI, 'stats', '--out', out, '--share'], { encoding: 'utf8' });
  assert.ok(cliCard.includes('FaberSEP Atlas Benchmark Card'));
});

test('02/AC-15: the index folder ignores itself and doctor accepts that', async () => {
  const root = tempDir();
  writeFiles(root, { '.git/HEAD': 'ref: refs/heads/main\n', 'src/a.ts': 'export const a = 1;\n' });
  await scan({ root, packs: PACKS });
  assert.ok(fs.readFileSync(path.join(root, '.faber-atlas', '.gitignore'), 'utf8').split('\n').includes('*'));
  const report = runDoctor(root);
  assert.ok(report.checks.some((c) => c.id === 'gitignore-hygiene' && c.status === 'PASS'), JSON.stringify(report.checks));
});

test('02/AC-16: a tool name Atlas does not know is logged as "unknown"', async () => {
  const root = tempDir();
  writeFiles(root, { 'src/a.ts': 'export const a = 1;\n' });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });
  const handler = new McpHandler({ root, out, fresh: false });
  const res = await handler.callTool('customerInvoices_2026', {});
  assert.equal(res.isError, true);
  const rawLog = fs.readFileSync(metricsPath(out), 'utf8');
  assert.ok(!rawLog.includes('customerInvoices_2026'));
  assert.ok(readMetrics(out, 30).some((e) => e.event === 'mcp_call' && e.tool === 'unknown'));
});

test('02/AC-17: --version prints the package version', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { version: string };
  assert.equal(execFileSync('node', [CLI, '--version'], { encoding: 'utf8' }).trim(), pkg.version);
});

test('02/AC-20: a call can name its project with "root" when the server starts outside it', async () => {
  const home = tempDir();
  const repo = fs.realpathSync(tempDir());
  writeFiles(repo, { '.git/HEAD': 'ref: refs/heads/main\n', 'src/a.ts': 'export function alpha(): number { return 1; }\n' });
  const handler = new McpHandler({ cwd: '/', userHome: home });

  const refused = await handler.callTool('map', { zoom: 1 });
  assert.equal(refused.isError, true);
  assert.ok(refused.content[0].text.includes('call this tool again with "root"'), refused.content[0].text);

  const named = await handler.callTool('map', { zoom: 1, root: path.join(repo, 'src') });
  assert.equal(named.isError, undefined, named.content[0].text);
  assert.ok(named.content[0].text.includes('a.ts'));
  assert.ok(fs.existsSync(path.join(repo, '.faber-atlas', 'ast_code_map.json')), 'the index goes to the git root');

  for (const bad of ['src', home, '/']) {
    const res = await handler.callTool('map', { zoom: 0, root: bad });
    assert.equal(res.isError, true, `root ${bad} is refused`);
  }
  assert.ok(MCP_TOOLS.every((t) => 'root' in t.inputSchema.properties), 'every tool takes root');
});

test('02/AC-20: roots that arrive empty at first are asked for again on the next call', async () => {
  const home = tempDir();
  const repo = fs.realpathSync(tempDir());
  writeFiles(repo, { 'b.ts': 'export const b = 2;\n' });
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: Array<{ id?: unknown; method?: string; result?: { content?: Array<{ text: string }> } }> = [];
  const logs: string[] = [];
  output.on('data', (d: Buffer) => d.toString().split('\n').filter(Boolean).forEach((l) => lines.push(JSON.parse(l))));
  const served = serveMcp({ input, output, cwd: '/', userHome: home, log: (m) => logs.push(m) });
  const send = (m: unknown) => input.write(`${JSON.stringify(m)}\n`);
  const tick = () => new Promise((r) => setTimeout(r, 50));
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  await tick();
  const first = lines.filter((l) => l.method === 'roots/list');
  assert.equal(first.length, 1);
  send({ jsonrpc: '2.0', id: first[0].id, result: { roots: [] } });
  await tick();
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'map', arguments: { zoom: 1 } } });
  await tick();
  const again = lines.filter((l) => l.method === 'roots/list');
  assert.equal(again.length, 2, 'asked again when the call could not find a project');
  send({ jsonrpc: '2.0', id: again[1].id, result: { roots: [{ uri: pathToFileURL(repo).href }] } });
  input.end();
  await served;
  assert.ok(lines.find((l) => l.id === 2)?.result?.content?.[0].text.includes('b.ts'));
  assert.ok(logs.some((m) => m.startsWith('started in /')) && logs.some((m) => m.includes('client workspace roots')), logs.join('\n'));
});

test('02/AC-21: Claude Code gets one Atlas block in its global CLAUDE.md, kept on re-run and removed by undo', () => {
  const home = tempDir();
  const rules = path.join(home, '.claude', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(rules), { recursive: true });
  fs.writeFileSync(rules, '# My rules\n\nUse Turkish.\n');

  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  const text = fs.readFileSync(rules, 'utf8');
  assert.ok(text.includes('Use Turkish.'));
  assert.equal(text.split(RULES_BLOCK_START).length - 1, 1);
  assert.ok(text.includes('ToolSearch') && text.includes('atlas-scout'));

  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.equal(fs.readFileSync(rules, 'utf8'), '# My rules\n\nUse Turkish.\n');

  const skipped = tempDir();
  planOrApplyInit({ userHome: skipped, engines: ['claude-code'], rules: false });
  assert.equal(fs.existsSync(path.join(skipped, '.claude', 'CLAUDE.md')), false);
});

test('02/AC-22: Claude Code allows Atlas tools without a prompt; other rules are kept; undo and --no-allow', () => {
  const home = tempDir();
  const settings = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(ls:*)'], deny: ['Read(.env)'] } }));

  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  const second = planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.ok(!second.plans.find((p) => p.kind === 'permissions')!.changed, 'idempotent');
  const parsed = JSON.parse(fs.readFileSync(settings, 'utf8')) as { model: string; permissions: { allow: string[]; deny: string[] } };
  assert.deepEqual(parsed.permissions.allow, ['Bash(ls:*)', CLAUDE_ALLOW_RULE]);
  assert.deepEqual(parsed.permissions.deny, ['Read(.env)']);
  assert.equal(parsed.model, 'opus');

  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  const undone = JSON.parse(fs.readFileSync(settings, 'utf8')) as { permissions: { allow: string[] } };
  assert.deepEqual(undone.permissions.allow, ['Bash(ls:*)']);

  const skipped = tempDir();
  planOrApplyInit({ userHome: skipped, engines: ['claude-code'], allow: false, hooks: false });
  assert.equal(fs.existsSync(path.join(skipped, '.claude', 'settings.json')), false);

  const agy = planOrApplyInit({ userHome: tempDir(), engines: ['antigravity'], preview: true });
  assert.ok(agy.notes.some((n) => n.includes('Always allow')));
});

/** Every file under a folder with its content, to prove that a command wrote nothing. */
function snapshot(dir: string): Record<string, string> {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  return Object.fromEntries(files.map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [f, fs.readFileSync(f, 'utf8')]));
}

const desktopConfig = (home: string) => getEngineSpecs()['claude-desktop'].mcpConfigFile!(home);

function runCli(home: string, args: string[], cwd = home) {
  return spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, FABER_USER_HOME: home } });
}

test('02/AC-26: --root never makes the server map the home folder or the file system root', async () => {
  const home = tempDir();
  fs.writeFileSync(path.join(home, 'private.ts'), 'export function homeSecret() {}\n');
  const link = path.join(tempDir(), 'home-link');
  fs.symlinkSync(home, link);
  for (const root of [home, link, '/']) {
    const res = await new McpHandler({ root, userHome: home }).callTool('map', { zoom: 2 });
    assert.equal(res.isError, true, root);
    assert.ok(res.content[0].text.includes('Set --root to one project folder'), res.content[0].text);
    assert.ok(!res.content[0].text.includes('homeSecret'));
  }
  assert.equal(fs.existsSync(path.join(home, '.faber-atlas')), false, 'a refused call leaves no index');

  const project = path.join(home, 'project');
  writeFiles(project, { 'a.ts': 'export function inProject() {}\n' });
  const ok = await new McpHandler({ root: project, userHome: home }).callTool('map', { zoom: 2 });
  assert.ok(ok.content[0].text.includes('inProject'), ok.content[0].text);
});

test('02/AC-26: init never pins Claude Desktop to the home folder, and keeps a project it already maps', () => {
  const home = tempDir();
  const refused = planOrApplyInit({ root: home, userHome: home, engines: ['claude-desktop'] });
  assert.equal(fs.existsSync(desktopConfig(home)), false);
  assert.ok(refused.notes.some((n) => n.includes('was not set up') && n.includes('--root <project folder>')), refused.notes.join());

  const project = tempDir();
  planOrApplyInit({ root: project, userHome: home, engines: ['claude-desktop'] });
  const again = planOrApplyInit({ userHome: home, engines: ['claude-desktop'] });
  assert.ok(again.plans.every((p) => !p.changed), 'only --root changes the mapped project');
});

test('02/AC-27: undo brings back the user\'s own Scout file and keeps later user hooks, also when run twice', () => {
  const home = tempDir();
  const scoutFile = claudeScoutFilePath(home);
  const settings = path.join(home, '.claude', 'settings.json');
  writeFiles(home, { '.claude/agents/atlas-scout.md': '---\nname: atlas-scout\n---\nMy own explorer.\n' });

  // Undo without a prior setup touches nothing.
  const untouched = snapshot(home);
  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.deepEqual(snapshot(home), untouched);

  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.ok(fs.readFileSync(scoutFile, 'utf8').includes('model: haiku'));
  const cfg = JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: Record<string, Array<{ matcher?: string; hooks: unknown[] }>> };
  const mine = { type: 'command', command: 'my-own-check' };
  cfg.hooks.PreToolUse[0].hooks.push(mine);
  cfg.hooks.UserPromptSubmit[0].hooks.push(mine);
  fs.writeFileSync(settings, JSON.stringify(cfg));

  for (const run of ['first', 'second']) {
    planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
    assert.equal(fs.readFileSync(scoutFile, 'utf8'), untouched[scoutFile], `${run} undo`);
    const after = JSON.parse(fs.readFileSync(settings, 'utf8')) as typeof cfg;
    assert.deepEqual(after.hooks, { PreToolUse: [{ matcher: 'Grep', hooks: [mine] }], UserPromptSubmit: [{ hooks: [mine] }] }, `${run} undo`);
  }
});

/** What releases before the marker wrote (0.2.0 template, without MANAGED_MARKER). */
const releasedScout = (model = 'haiku') => [
  '---',
  'name: atlas-scout',
  'description: Fast, read-only codebase explorer powered by FaberSEP Atlas MCP. Delegate open-ended, multi-file, cross-layer exploration with unknown entry points here before editing.',
  `model: ${model}`,
  'effort: low',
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
].join('\n');

test('02/AC-27: an edited copy of an older Scout is the user\'s: backed up, and brought back by undo', () => {
  const home = tempDir();
  const scoutFile = claudeScoutFilePath(home);
  const edited = `${releasedScout()}\n## My own rules\n`;
  writeFiles(home, { '.claude/agents/atlas-scout.md': edited });
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.equal(fs.readFileSync(`${scoutFile}${BACKUP_SUFFIX}`, 'utf8'), edited);
  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.equal(fs.readFileSync(scoutFile, 'utf8'), edited);
});

test('02/AC-27: undo leaves rules files without an Atlas block byte for byte, and keeps the lines around a block', () => {
  const home = tempDir();
  const project = tempDir();
  const mine = '    indented code\n\n\n\nlast line';
  const files = { '.gemini/GEMINI.md': mine, '.claude/CLAUDE.md': mine };
  writeFiles(home, files);
  writeFiles(project, { 'AGENTS.md': mine });
  const options = { userHome: home, root: project, engines: ['claude-code' as const, 'antigravity' as const], agentsMd: true };
  planOrApplyInit({ ...options, undo: true });
  for (const file of Object.keys(files)) assert.equal(fs.readFileSync(path.join(home, file), 'utf8'), mine, file);
  assert.equal(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8'), mine);
  planOrApplyInit(options);
  planOrApplyInit({ ...options, undo: true });
  for (const file of Object.keys(files)) assert.equal(fs.readFileSync(path.join(home, file), 'utf8'), `${mine}\n`, file);
});

test('02/AC-27: user commands in Antigravity\'s Atlas hooks survive a second setup and undo', () => {
  const home = tempDir();
  const file = path.join(home, '.gemini', 'config', 'hooks.json');
  const options = { userHome: home, engines: ['antigravity' as const] };
  planOrApplyInit(options);
  type Hooks = Record<string, Record<string, unknown[]>>;
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')) as Hooks;
  const mine = { type: 'command', command: 'my-own-check' };
  const cfg = read();
  cfg['faber-atlas'].PreInvocation.push(mine);
  writeFiles(home, { '.gemini/config/hooks.json': JSON.stringify(cfg) });
  planOrApplyInit(options);
  assert.deepEqual(read(), cfg, 'a second setup changes nothing');
  planOrApplyInit({ ...options, undo: true });
  assert.deepEqual(read(), { 'faber-atlas': { PreInvocation: [mine] } });
});

test('02/AC-27: a link at the backup path is replaced, never written through', { skip: process.platform === 'win32' }, () => {
  const home = tempDir();
  const other = path.join(tempDir(), 'other.txt');
  fs.writeFileSync(other, 'keep me');
  writeFiles(home, { '.claude/agents/atlas-scout.md': 'My own explorer.\n' });
  fs.symlinkSync(other, `${claudeScoutFilePath(home)}${BACKUP_SUFFIX}`);
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.equal(fs.readFileSync(other, 'utf8'), 'keep me');
  assert.equal(fs.readFileSync(`${claudeScoutFilePath(home)}${BACKUP_SUFFIX}`, 'utf8'), 'My own explorer.\n');
});

test('02/AC-14: a shared file that mentions the Atlas marker is still backed up', () => {
  const home = tempDir();
  const mine = `# Mine\n\nAtlas marks its files with ${MANAGED_MARKER}.\n`;
  writeFiles(home, { '.claude/CLAUDE.md': mine });
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.equal(fs.readFileSync(path.join(home, '.claude', `CLAUDE.md${BACKUP_SUFFIX}`), 'utf8'), mine);
});

test('02/AC-27: an older Atlas Scout in the backup is not mistaken for the user\'s file', () => {
  const home = tempDir();
  const scoutFile = claudeScoutFilePath(home);
  const older = releasedScout();
  writeFiles(home, { '.claude/agents/atlas-scout.md': older, [`.claude/agents/atlas-scout.md${BACKUP_SUFFIX}`]: older });
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.equal(fs.existsSync(scoutFile), false);
  assert.equal(fs.existsSync(`${scoutFile}${BACKUP_SUFFIX}`), false);
});

test('02/AC-27: a Scout file the user writes after setup is backed up over an older backup', () => {
  const home = tempDir();
  const scoutFile = claudeScoutFilePath(home);
  writeFiles(home, { '.claude/agents/atlas-scout.md': 'First version.\n' });
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  fs.writeFileSync(scoutFile, 'Second version.\n');
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.equal(fs.readFileSync(scoutFile, 'utf8'), 'Second version.\n');
});

test('02/AC-27: the scout command backs up a Scout file the user wrote', () => {
  const home = tempDir();
  writeFiles(home, { '.claude/agents/atlas-scout.md': 'My own explorer.\n' });
  setScoutConfig({ userHome: home, engine: 'claude-code', model: 'haiku' });
  assert.equal(fs.readFileSync(`${claudeScoutFilePath(home)}${BACKUP_SUFFIX}`, 'utf8'), 'My own explorer.\n');
});

test('02/AC-28: setup and undo pick the same tools, also when only Claude Desktop is installed', () => {
  const home = tempDir();
  const project = tempDir();
  fs.mkdirSync(path.dirname(desktopConfig(home)), { recursive: true });
  planOrApplyInit({ root: project, userHome: home });
  assert.ok(fs.readFileSync(desktopConfig(home), 'utf8').includes('faber-atlas'));
  assert.equal(fs.existsSync(path.join(home, '.claude')), false, 'a tool that is not installed is not set up');
  planOrApplyInit({ userHome: home, undo: true });
  assert.ok(!fs.readFileSync(desktopConfig(home), 'utf8').includes('faber-atlas'));
});

test('02/AC-29: no output of init shows values from the user\'s config files', () => {
  const marker = 'synthetic-marker-value';
  const engines = ['--engine', 'claude-code', '--engine', 'antigravity', '--output-hook'];
  for (const mode of [['--preview'], [], ['--undo', '--preview'], ['--undo']]) {
    for (const format of [[], ['--details'], ['--json']]) {
      const home = tempDir();
      writeFiles(home, {
        '.claude.json': JSON.stringify({ mcpServers: { other: { env: { TOKEN: marker } }, 'faber-atlas': { command: 'x', env: { TOKEN: marker } } } }),
        '.claude/settings.json': JSON.stringify({ env: { API_KEY: marker }, hooks: { PreToolUse: [{ matcher: 'Grep', hooks: [{ type: 'command', command: `check ${marker}` }] }] } }),
        '.claude/CLAUDE.md': `    key ${marker}\n\n# Mine   `,
        '.claude/agents/atlas-scout.md': `mine ${marker}\n`,
        '.gemini/GEMINI.md': `    key ${marker}\n`,
      });
      if (mode.includes('--undo')) assert.equal(runCli(home, ['init', ...engines]).status, 0);
      const before = snapshot(home);
      const res = runCli(home, ['init', ...engines, ...mode, ...format]);
      const run = [...mode, ...format].join(' ');
      assert.equal(res.status, 0, res.stderr);
      assert.ok(!`${res.stdout}${res.stderr}`.includes(marker), `${run}\n${res.stdout}`);
      if (!mode.includes('--preview')) assert.notDeepEqual(snapshot(home), before, `${run} changes files`);
      const kept = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')) as { mcpServers: Record<string, unknown> };
      assert.deepEqual(kept.mcpServers.other, { env: { TOKEN: marker } }, 'the value itself stays in the file');
    }
  }
});

test('02/AC-29: init output is short by default and lists every Atlas change with --details', () => {
  const home = tempDir();
  const res = planOrApplyInit({ userHome: home, engines: ['claude-code'], preview: true });
  const short = formatInitPlan(res);
  assert.match(short, /claude-code: 6 files would change/);
  assert.ok(!short.includes('Route first') && short.includes('--details'), short);
  const details = formatInitPlan(res, { details: true });
  for (const line of ['+ mcpServers.faber-atlas', '+ permissions.allow: mcp__faber-atlas', '+ hooks.PreToolUse: faber-atlas pre-grep']) assert.ok(details.includes(line), details);
  const report = initReport(res);
  assert.ok(report.plans.every((p) => !('before' in p) && !('after' in p)));
  assert.deepEqual(report.plans[0].changes, ['+ mcpServers.faber-atlas']);
});

test('02/AC-29: --details never prints a line the user added inside an Atlas block', () => {
  const home = tempDir();
  const file = path.join(home, '.claude', 'CLAUDE.md');
  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(RULES_BLOCK_START, `${RULES_BLOCK_START}\nsynthetic-marker-value`));
  for (const undo of [false, true]) {
    const res = planOrApplyInit({ userHome: home, engines: ['claude-code'], undo, preview: true });
    const out = `${formatInitPlan(res, { details: true })}${JSON.stringify(initReport(res))}`;
    assert.ok(!out.includes('synthetic-marker-value') && out.includes('of the Atlas block'), out);
  }
});

test('02/AC-30: --help and options Atlas does not know write nothing', () => {
  const home = tempDir();
  writeFiles(home, { '.claude/settings.json': '{}', '.claude.json': '{}' });
  const before = snapshot(home);
  for (const command of ['init', 'scout', 'scan', 'mcp', 'doctor', 'hygiene']) {
    for (const help of ['--help', '-h']) {
      const res = runCli(home, [command, help]);
      assert.equal(res.status, 0, `${command} ${help}: ${res.stderr}`);
      assert.match(res.stdout, /^Usage: faber-atlas/);
    }
  }
  const bad = [['init', '--udno'], ['init', '-x'], ['init', '--engine', 'clade'], ['init', '--root', '--undo'], ['init', '--root', '-x'], ['init', '--root', ''], ['scout', '--model', '-x'], ['init', '--engine'], ['scout', '--modle', 'opus']];
  for (const args of bad) {
    const res = runCli(home, args);
    assert.equal(res.status, 2, args.join(' '));
    assert.match(res.stderr, /No files were modified/);
  }
  assert.deepEqual(snapshot(home), before);
});

test('02/AC-31: the tool picker starts with every detected tool and toggles with Space', () => {
  const start = startPicker(['claude-code', 'codex']);
  assert.deepEqual(renderPicker(start), ['> [x] claude-code', '  [x] codex']);
  const moved = pressKey(start, { name: 'down' }) as PickerState;
  const toggled = pressKey(moved, { name: 'space' }) as PickerState;
  assert.deepEqual(renderPicker(toggled), ['  [x] claude-code', '> [ ] codex']);
  assert.deepEqual(renderPicker(pressKey(toggled, { name: 'space' }) as PickerState), ['  [x] claude-code', '> [x] codex']);
  assert.equal((pressKey(start, { name: 'up' }) as PickerState).cursor, 1);
  assert.equal(pressKey(start, { name: 'return' }), 'confirm');
  for (const key of [{ name: 'q' }, { name: 'escape' }, { name: 'c', ctrl: true }]) assert.equal(pressKey(start, key), 'cancel');
});

// --- Start through the global command (02/AC-36 to 02/AC-39) ---

const GLOBAL = path.join(FAKE_BIN, 'faber-atlas');
const NPX_HOOKS = {
  'pre-grep': 'npx -y @fabersep/atlas pre-grep',
  'pre-prompt': 'npx -y @fabersep/atlas pre-prompt',
  'pre-invoke': 'npx -y @fabersep/atlas pre-invoke',
  'hygiene hook': 'npx -y @fabersep/atlas hygiene hook',
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>;

/** The home folder an 0.3.0 setup left: every tool starts Atlas through npx, next to the user's own entries and hooks. */
function oldSetup(): string {
  const home = tempDir();
  const npxServer = { command: 'npx', args: ['-y', '@fabersep/atlas', 'mcp'] };
  const mine = { type: 'command', command: 'my-own-hook' };
  writeFiles(home, {
    '.claude.json': JSON.stringify({ mcpServers: { other: { command: 'x' }, 'faber-atlas': { type: 'stdio', ...npxServer } } }),
    '.gemini/config/mcp_config.json': JSON.stringify({ mcpServers: { 'faber-atlas': npxServer } }),
    '.cursor/mcp.json': JSON.stringify({ mcpServers: { 'faber-atlas': npxServer } }),
    '.claude/settings.json': JSON.stringify({
      permissions: { allow: [CLAUDE_ALLOW_RULE] },
      hooks: {
        PreToolUse: [
          { matcher: 'Grep', hooks: [{ type: 'command', command: NPX_HOOKS['pre-grep'], timeout: 15 }, mine] },
          { matcher: 'Bash', hooks: [{ type: 'command', command: NPX_HOOKS['hygiene hook'], timeout: 10 }] },
        ],
        UserPromptSubmit: [{ hooks: [mine] }, { hooks: [{ type: 'command', command: NPX_HOOKS['pre-prompt'], timeout: 15 }] }],
      },
    }),
    '.gemini/config/hooks.json': JSON.stringify({
      'faber-atlas': { PreInvocation: [mine, { type: 'command', command: NPX_HOOKS['pre-invoke'], timeout: 15 }] },
      'faber-atlas-hygiene': { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: NPX_HOOKS['hygiene hook'], timeout: 10 }] }] },
    }),
  });
  return home;
}

test('02/AC-36: a fresh setup starts Atlas through the global command, never npx', () => {
  const home = tempDir();
  for (const dir of ['.claude', '.gemini', '.cursor']) fs.mkdirSync(path.join(home, dir));
  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity', 'cursor'], outputHook: true });

  // A terminal tool finds the command on its PATH; a desktop app gets the absolute path, whatever its PATH is.
  assert.deepEqual(readJson(path.join(home, '.claude.json')).mcpServers['faber-atlas'], { type: 'stdio', command: 'faber-atlas', args: ['mcp'] });
  for (const file of ['.gemini/config/mcp_config.json', '.cursor/mcp.json']) {
    assert.deepEqual(readJson(path.join(home, file)).mcpServers['faber-atlas'], { command: GLOBAL, args: ['mcp'] });
  }
  const settings = readJson(path.join(home, '.claude', 'settings.json'));
  const commands = JSON.stringify(settings.hooks);
  for (const sub of ['pre-grep', 'pre-prompt', 'hygiene hook']) assert.ok(commands.includes(`"faber-atlas ${sub}"`), sub);
  const agy = readJson(path.join(home, '.gemini', 'config', 'hooks.json'));
  assert.equal(agy['faber-atlas'].PreInvocation[0].command, `${GLOBAL} pre-invoke`);

  for (const file of ['.claude.json', '.gemini/config/mcp_config.json', '.cursor/mcp.json', '.claude/settings.json', '.gemini/config/hooks.json', '.claude/CLAUDE.md', '.gemini/GEMINI.md']) {
    assert.ok(!/npx/.test(fs.readFileSync(path.join(home, file), 'utf8')), `${file} mentions npx`);
  }
  // The Desktop entry keeps --root after the program.
  const desktop = tempDir();
  fs.mkdirSync(path.dirname(desktopConfig(desktop)), { recursive: true });
  planOrApplyInit({ userHome: desktop, engines: ['claude-desktop'], root: tempDir() });
  const entry = readJson(desktopConfig(desktop)).mcpServers['faber-atlas'];
  assert.equal(entry.command, GLOBAL);
  assert.equal(entry.args[0], 'mcp');
  assert.equal(entry.args[1], '--root');

  // A second setup changes nothing.
  assert.ok(planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity', 'cursor'], outputHook: true }).plans.every((p) => !p.changed));
});

test('02/AC-36: a command path with spaces is quoted in hooks and still recognised as Atlas\'s', () => {
  const spaced = path.join(tempDir(), 'my tools');
  fs.mkdirSync(spaced);
  fs.writeFileSync(path.join(spaced, 'faber-atlas'), '#!/bin/sh\n', { mode: 0o755 });
  const home = tempDir();
  fs.mkdirSync(path.join(home, '.gemini'));
  planOrApplyInit({ userHome: home, engines: ['antigravity'], pathEnv: spaced });
  const hooks = path.join(home, '.gemini', 'config', 'hooks.json');
  assert.equal(readJson(hooks)['faber-atlas'].PreInvocation[0].command, `"${path.join(spaced, 'faber-atlas')}" pre-invoke`);
  planOrApplyInit({ userHome: home, engines: ['antigravity'], pathEnv: spaced });
  assert.equal(readJson(hooks)['faber-atlas'].PreInvocation.length, 1);
  planOrApplyInit({ userHome: home, engines: ['antigravity'], undo: true });
  assert.equal(readJson(hooks)['faber-atlas'], undefined);
});

test('02/AC-37: without the global command, setup stops and changes nothing', () => {
  const home = oldSetup();
  const before = snapshot(home);
  const npxCache = path.join(tempDir(), '_npx', 'abc', 'node_modules', '.bin');
  fs.mkdirSync(npxCache, { recursive: true });
  fs.writeFileSync(path.join(npxCache, 'faber-atlas'), '#!/bin/sh\n', { mode: 0o755 });
  const pathEnv = `${tempDir()}${path.delimiter}${npxCache}`;

  const res = planOrApplyInit({ userHome: home, engines: ['claude-code', 'cursor'], pathEnv });
  assert.equal(res.missingCommand, true);
  assert.equal(res.applied, false);
  assert.deepEqual(res.plans, []);
  assert.match(res.notes[0], /npm install -g @fabersep\/atlas/);
  assert.deepEqual(snapshot(home), before);

  const cli = spawnSync(process.execPath, [CLI, 'init', '--engine', 'claude-code'], { cwd: home, encoding: 'utf8', env: { ...process.env, PATH: pathEnv, HOME: home, FABER_USER_HOME: home } });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /npm install -g @fabersep\/atlas/);
  assert.deepEqual(snapshot(home), before);

  // Undo only removes entries, so it works without the command.
  const undo = planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true, pathEnv });
  assert.equal(undo.missingCommand, undefined);
  assert.equal(readJson(path.join(home, '.claude.json')).mcpServers['faber-atlas'], undefined);
});

test('02/AC-38: running init on 0.3.0 entries replaces them without duplicates and keeps the user\'s own hooks', () => {
  const home = oldSetup();
  const options = { userHome: home, engines: ['claude-code', 'antigravity', 'cursor'] as Array<'claude-code' | 'antigravity' | 'cursor'> };
  const before = planOrApplyInit({ ...options, preview: true });
  assert.ok(formatInitPlan(before, { details: true }).includes('~ hooks.PreToolUse: faber-atlas pre-grep'), 'an upgraded hook shows as updated');
  planOrApplyInit(options);
  const mine = { type: 'command', command: 'my-own-hook' };
  const settings = readJson(path.join(home, '.claude', 'settings.json'));
  const text = JSON.stringify(settings);
  assert.ok(!text.includes('npx'));
  assert.equal(text.split('faber-atlas pre-grep').length - 1, 3, 'one Grep handler and two shell-search handlers');
  assert.equal(text.split('faber-atlas pre-prompt').length - 1, 1);
  assert.equal(text.split('faber-atlas hygiene hook').length - 1, 1, 'an installed output hook is upgraded, not dropped');
  assert.deepEqual(settings.hooks.PreToolUse.filter((g: any) => g.matcher === 'Grep').map((g: any) => g.hooks), [[mine], [{ type: 'command', command: 'faber-atlas pre-grep', timeout: 15 }]]);
  assert.deepEqual(settings.hooks.UserPromptSubmit[0], { hooks: [mine] });
  const agy = readJson(path.join(home, '.gemini', 'config', 'hooks.json'));
  assert.deepEqual(agy['faber-atlas'].PreInvocation, [mine, { type: 'command', command: `${GLOBAL} pre-invoke`, timeout: 15 }]);
  assert.equal(agy['faber-atlas-hygiene'], undefined, 'the Antigravity output hook is removed (05/AC-48)');
  assert.equal(readJson(path.join(home, '.claude.json')).mcpServers['faber-atlas'].command, 'faber-atlas');
  assert.equal(readJson(path.join(home, '.cursor', 'mcp.json')).mcpServers['faber-atlas'].command, GLOBAL);
  // The details line shows an upgraded hook as updated, not as added.
  const preview = planOrApplyInit({ ...options, preview: true });
  assert.ok(preview.plans.every((p) => !p.changed), 'a second run changes nothing');

  planOrApplyInit({ ...options, undo: true });
  const after = readJson(path.join(home, '.claude', 'settings.json'));
  assert.ok(!JSON.stringify(after).includes('atlas pre-') && !JSON.stringify(after).includes('hygiene hook'));
  assert.deepEqual(after.hooks.UserPromptSubmit, [{ hooks: [mine] }]);
  assert.deepEqual(after.hooks.PreToolUse[0].hooks, [mine]);
  assert.deepEqual(readJson(path.join(home, '.gemini', 'config', 'hooks.json')), { 'faber-atlas': { PreInvocation: [mine] } });
});

test('02/AC-38: undo removes the 0.3.0 npx entries and hooks too', () => {
  const home = oldSetup();
  const mine = { type: 'command', command: 'my-own-hook' };
  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity', 'cursor'], undo: true });
  assert.equal(readJson(path.join(home, '.claude.json')).mcpServers['faber-atlas'], undefined);
  assert.ok(readJson(path.join(home, '.claude.json')).mcpServers.other);
  assert.equal(readJson(path.join(home, '.cursor', 'mcp.json')).mcpServers['faber-atlas'], undefined);
  const settings = readJson(path.join(home, '.claude', 'settings.json'));
  assert.ok(!JSON.stringify(settings).includes('@fabersep/atlas'));
  assert.deepEqual(settings.hooks.PreToolUse[0].hooks, [mine]);
  assert.deepEqual(settings.hooks.UserPromptSubmit, [{ hooks: [mine] }]);
  assert.deepEqual(readJson(path.join(home, '.gemini', 'config', 'hooks.json')), { 'faber-atlas': { PreInvocation: [mine] } });
});

test('02/AC-38: a user\'s own command that only looks like Atlas\'s is not taken for it', async () => {
  const { isAtlasCommand } = await import('../src/init/command.js');
  for (const command of ['faber-atlas pre-grep', 'npx -y @fabersep/atlas pre-grep', '/opt/x/bin/faber-atlas pre-grep', '"/a b/faber-atlas" pre-grep', '/x/node /x/faber-atlas pre-grep', '"/a b/node" "/a b/faber-atlas" pre-grep', 'faber-atlas pre-grep --x']) {
    assert.equal(isAtlasCommand(command, 'pre-grep'), true, command);
  }
  for (const command of ['my-faber-atlas pre-grep', 'echo faber-atlas pre-grep', 'my-hook /x/faber-atlas pre-grep', 'node my-hook.js faber-atlas pre-grep', 'faber-atlas pre-grepper', 'echo faber-atlas-pre-grep', 'my-hook --atlas pre-grep', 'faber-atlas pre-prompt']) {
    assert.equal(isAtlasCommand(command, 'pre-grep'), false, command);
  }
});

test('02/AC-39: doctor reports an npx entry, a missing absolute path and a command that is not on the PATH', () => {
  const check = (home: string) => runDoctor(tempDir(), undefined, home).checks.find((c) => c.id === 'start-command')!;
  const old = oldSetup();
  assert.equal(check(old).status, 'WARN');
  assert.match(check(old).message, /npx/);

  const home = tempDir();
  fs.mkdirSync(path.join(home, '.cursor'));
  planOrApplyInit({ userHome: home, engines: ['cursor', 'claude-code'] });
  assert.equal(check(home).status, 'PASS');
  fs.rmSync(GLOBAL);
  try {
    // The Cursor entry holds the absolute path, which is gone now.
    assert.equal(check(home).status, 'FAIL');
    assert.match(check(home).message, /no longer exists/);
  } finally {
    fs.writeFileSync(GLOBAL, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  // A bare command that is not on this PATH is a warning; an absolute path with spaces that exists is fine.
  assert.equal(startCommandCheck(home, tempDir()).status, 'WARN');
  const spaced = path.join(tempDir(), 'my tools');
  fs.mkdirSync(spaced);
  fs.writeFileSync(path.join(spaced, 'faber-atlas'), '#!/bin/sh\n', { mode: 0o755 });
  const guiHome = tempDir();
  fs.mkdirSync(path.join(guiHome, '.cursor'));
  planOrApplyInit({ userHome: guiHome, engines: ['cursor'], pathEnv: spaced });
  assert.equal(startCommandCheck(guiHome, tempDir()).status, 'PASS');
  const cursor = path.join(home, '.cursor', 'mcp.json');
  fs.rmSync(cursor);
  assert.equal(runDoctor(tempDir(), undefined, home).checks.find((c) => c.id === 'start-command')?.status, 'PASS');
});

test('02/AC-40: a desktop app starts Atlas without Node on its PATH', () => {
  // The command as npm installs it: a link to a Node script, here in a folder with a space.
  const bin = path.join(tempDir(), 'my tools');
  fs.mkdirSync(bin);
  const command = path.join(bin, 'faber-atlas');
  fs.symlinkSync(path.join(path.dirname(CLI), 'bin.js'), command);
  const node = path.join(bin, 'node');
  fs.symlinkSync(process.execPath, node);
  const home = tempDir();
  for (const dir of ['.gemini', '.cursor', path.dirname(path.relative(home, desktopConfig(home)))]) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const cursor = path.join(home, '.cursor', 'mcp.json');
  const hooks = path.join(home, '.gemini', 'config', 'hooks.json');
  // An entry and a hook that hold only the command's path are replaced, not doubled.
  writeFiles(home, {
    '.cursor/mcp.json': JSON.stringify({ mcpServers: { 'faber-atlas': { command, args: ['mcp'] } } }),
    '.gemini/config/hooks.json': JSON.stringify({ 'faber-atlas': { PreInvocation: [{ type: 'command', command: `"${command}" pre-invoke`, timeout: 15 }] } }),
  });
  const options = { userHome: home, engines: ['antigravity', 'cursor', 'claude-desktop'] as Array<'antigravity' | 'cursor' | 'claude-desktop'>, root: tempDir(), outputHook: true, pathEnv: bin };
  planOrApplyInit(options);

  assert.deepEqual(readJson(cursor).mcpServers['faber-atlas'], { command: node, args: [command, 'mcp'] });
  const desktop = readJson(desktopConfig(home)).mcpServers['faber-atlas'];
  assert.deepEqual([desktop.command, ...desktop.args.slice(0, 3)], [node, command, 'mcp', '--root']);
  const agy = readJson(hooks);
  assert.deepEqual(agy['faber-atlas'].PreInvocation.map((h: any) => h.command), [`"${node}" "${command}" pre-invoke`]);
  assert.ok(planOrApplyInit(options).plans.every((p) => !p.changed), 'a second run changes nothing');

  // Started as the app does it, with no Node on the PATH; the command's path alone fails there.
  const env = { HOME: home, FABER_USER_HOME: home, PATH: tempDir() };
  const entry = readJson(cursor).mcpServers['faber-atlas'];
  const initialize = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })}\n`;
  const started = spawnSync(entry.command, entry.args, { cwd: home, env, input: initialize, encoding: 'utf8', timeout: 20000 });
  assert.match(started.stdout, /"serverInfo"/, started.stderr);
  const hook = spawnSync('/bin/sh', ['-c', agy['faber-atlas'].PreInvocation[0].command], { cwd: home, env, input: '{}', encoding: 'utf8', timeout: 20000 });
  assert.equal(hook.status, 0, hook.stderr);

  // Doctor checks both paths.
  assert.equal(startCommandCheck(home, '').status, 'PASS');
  for (const [file, target] of [[node, process.execPath], [command, path.join(path.dirname(CLI), 'bin.js')]]) {
    fs.rmSync(file);
    const check = startCommandCheck(home, '');
    assert.equal(check.status, 'FAIL');
    assert.ok(check.message.includes(file));
    fs.symlinkSync(target, file);
  }

  planOrApplyInit({ ...options, undo: true });
  assert.equal(readJson(cursor).mcpServers['faber-atlas'], undefined);
  assert.equal(readJson(hooks)['faber-atlas'], undefined);
  assert.equal(readJson(hooks)['faber-atlas-hygiene'], undefined);
});

test('02/AC-36: starting the server makes no request to the npm registry', async () => {
  const { createServer } = await import('node:http');
  let requests = 0;
  const server = createServer((_req, res) => { requests++; res.statusCode = 500; res.end(); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  try {
    const home = tempDir();
    const run = spawnSync('node', [CLI, 'mcp', '--root', home], {
      cwd: home, input: '', encoding: 'utf8', timeout: 20000,
      env: { ...process.env, HOME: home, FABER_USER_HOME: home, npm_config_registry: url, NPM_CONFIG_REGISTRY: url, HTTP_PROXY: url, HTTPS_PROXY: url },
    });
    assert.notEqual(run.status, null);
    assert.equal(requests, 0);
  } finally {
    server.close();
  }
});
