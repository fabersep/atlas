import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { BACKUP_SUFFIX, BLOCK_END, BLOCK_START, CLAUDE_ALLOW_RULE, entryRoot, planOrApplyInit, RULES_BLOCK_START } from '../src/init/init.js';
import { claudeScoutFilePath, readCurrentScoutConfigs, SCOUT_BLOCK_START, setScoutConfig } from '../src/init/scout.js';
import { MCP_TOOLS, McpHandler, projectRootFrom, serveMcp } from '../src/mcp/server.js';
import { runDoctor } from '../src/metrics/doctor.js';
import { appendMetric, metricsPath, readMetrics } from '../src/metrics/log.js';
import { computeStats, formatShareCard } from '../src/metrics/stats.js';
import { scan } from '../src/scan/scan.js';
import { sessionContext } from '../src/context/session.js';
import { PACKS } from '../packs/index.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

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
  assert.deepEqual(res.plans.map((p) => p.kind), ['mcp-config', 'scout-agent', 'rules', 'permissions']);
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
  assert.deepEqual(parsed.mcpServers['faber-atlas'], { type: 'stdio', command: 'npx', args: ['-y', '@fabersep/atlas', 'mcp'] });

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

  const report = runDoctor(root);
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
  const hookOnly = tempDir();
  planOrApplyInit({ userHome: hookOnly, engines: ['claude-code'], allow: false });
  const hookOnlyCfg = JSON.parse(fs.readFileSync(path.join(hookOnly, '.claude', 'settings.json'), 'utf8')) as { permissions?: unknown };
  assert.equal(hookOnlyCfg.permissions, undefined);

  const agy = planOrApplyInit({ userHome: tempDir(), engines: ['antigravity'], preview: true });
  assert.ok(agy.notes.some((n) => n.includes('Always allow')));
});

test('02/AC-23: the MCP server sends instructions and keeps map, flow and impact loaded', async () => {
  const handler = new McpHandler({ cwd: tempDir(), userHome: tempDir() });
  const init = (await handler.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })) as { result: { instructions: string } };
  assert.ok(init.result.instructions.includes('before Grep'));
  const loaded = MCP_TOOLS.filter((t) => (t as { _meta?: Record<string, unknown> })._meta?.['anthropic/alwaysLoad'] === true).map((t) => t.name);
  assert.deepEqual(loaded, ['map', 'flow', 'impact']);
});

test('02/AC-24: the session-start hook shows the project map, in each tool format, and nothing outside a project', async () => {
  const home = tempDir();
  const repo = fs.realpathSync(tempDir());
  writeFiles(repo, { '.git/HEAD': 'ref: refs/heads/main\n', 'src/orders/service.ts': 'export function placeOrder(): void {}\n' });

  const claude = JSON.parse(await sessionContext('claude-code', { cwd: path.join(repo, 'src') }, home)) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string };
  };
  assert.equal(claude.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(claude.hookSpecificOutput.additionalContext.includes('orders/'));
  assert.ok(claude.hookSpecificOutput.additionalContext.includes('ToolSearch'));

  const agy = JSON.parse(await sessionContext('antigravity', { cwd: '/', workspacePaths: [repo] }, home)) as {
    injectSteps: Array<{ systemMessage: { systemMessage: string } }>;
  };
  const text = agy.injectSteps[0].systemMessage.systemMessage;
  assert.ok(text.includes('orders/') && text.includes(`root="${repo}"`));

  assert.equal(await sessionContext('claude-code', { cwd: home }, home), '{}');
  assert.equal(await sessionContext('antigravity', { cwd: '/' }, home), '{}');
});

test('02/AC-24: init installs the session hooks once, keeps other hooks, and undo removes only them', () => {
  const home = tempDir();
  const settings = path.join(home, '.claude', 'settings.json');
  const agyHooks = path.join(home, '.gemini', 'config', 'hooks.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.mkdirSync(path.dirname(agyHooks), { recursive: true });
  const mine = { hooks: [{ type: 'command', command: 'echo mine' }] };
  fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [mine] } }));
  fs.writeFileSync(agyHooks, JSON.stringify({ linter: { PostToolUse: [] } }));

  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'] });
  const again = planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'] });
  assert.ok(again.plans.every((p) => !p.changed), 'idempotent');
  const cfg = JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: { SessionStart: Array<{ hooks: Array<{ command: string }> }> } };
  assert.equal(cfg.hooks.SessionStart.length, 2);
  assert.ok(cfg.hooks.SessionStart[1].hooks[0].command.includes('@fabersep/atlas context --hook claude-code'));
  const agy = JSON.parse(fs.readFileSync(agyHooks, 'utf8')) as Record<string, { SessionStart?: Array<{ command: string }> }>;
  assert.ok(agy.linter);
  assert.ok(agy['faber-atlas'].SessionStart![0].command.includes('--hook antigravity'));

  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'], undo: true });
  assert.deepEqual((JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: unknown }).hooks, { SessionStart: [mine] });
  assert.deepEqual(JSON.parse(fs.readFileSync(agyHooks, 'utf8')), { linter: { PostToolUse: [] } });

  const none = tempDir();
  planOrApplyInit({ userHome: none, engines: ['antigravity'], hooks: false });
  assert.equal(fs.existsSync(path.join(none, '.gemini', 'config', 'hooks.json')), false);
});
