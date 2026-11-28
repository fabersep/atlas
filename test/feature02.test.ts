import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BLOCK_END, BLOCK_START, entryRoot, planOrApplyInit } from '../src/init/init.js';
import { claudeScoutFilePath, readCurrentScoutConfigs, SCOUT_BLOCK_START, setScoutConfig } from '../src/init/scout.js';
import { McpHandler } from '../src/mcp/server.js';
import { runDoctor } from '../src/metrics/doctor.js';
import { appendMetric, metricsPath, readMetrics } from '../src/metrics/log.js';
import { computeStats, formatShareCard } from '../src/metrics/stats.js';
import { scan } from '../src/scan/scan.js';
import { PACKS } from '../packs/index.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

interface ClaudeJson {
  mcpServers: Record<string, unknown>;
  projects?: Record<string, { mcpServers?: Record<string, unknown> }>;
}

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

test('02/AC-01: init --preview inspects changes without modifying files', () => {
  const root = tempDir();
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const initial = JSON.stringify({ mcpServers: { existing: { command: 'echo' } } }, null, 2);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(claudeCfg, initial, 'utf8');

  const res = planOrApplyInit({ root, userHome: home, engines: ['claude-code'], preview: true });
  assert.equal(res.preview, true);
  assert.equal(res.applied, false);
  assert.equal(res.plans.length, 2); // mcp-config + claude-code scout agent
  assert.equal(fs.readFileSync(claudeCfg, 'utf8'), initial);
  assert.equal(fs.existsSync(claudeScoutFilePath(root)), false);
});

test('02/AC-02: init applies directly with backup, preserves other servers, and installs default Scout', () => {
  const root = tempDir();
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const initial = JSON.stringify({ mcpServers: { 'faber-memory': { command: 'npx', args: ['-y', '@fabersep/memory', 'serve'] } } }, null, 2);
  fs.writeFileSync(claudeCfg, initial, 'utf8');

  const res = planOrApplyInit({ root, userHome: home, engines: ['claude-code'] });
  assert.equal(res.applied, true);
  assert.equal(res.backups.length, 1);
  assert.ok(fs.existsSync(`${claudeCfg}.bak`));
  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.ok(parsed.mcpServers['faber-memory']);
  assert.equal(parsed.mcpServers['faber-atlas'], undefined, 'never a global entry pinned to one project');
  assert.deepEqual(parsed.projects?.[res.root]?.mcpServers?.['faber-atlas'], {
    type: 'stdio', command: 'npx', args: ['-y', '@fabersep/atlas', 'mcp', '--root', res.root],
  });

  // Default Claude Code Scout agent created with haiku + low effort
  const scoutFile = claudeScoutFilePath(root);
  assert.ok(fs.existsSync(scoutFile));
  const scoutContent = fs.readFileSync(scoutFile, 'utf8');
  assert.ok(scoutContent.includes('model: haiku'));
  assert.ok(scoutContent.includes('effort: low'));
});

test('02/AC-03: init --agents-md and Antigravity Scout block are idempotent and preserve custom rules', () => {
  const root = tempDir();
  const home = tempDir();
  const agentsPath = path.join(root, 'AGENTS.md');
  fs.writeFileSync(agentsPath, '# Custom Rules\n\nKeep tests green.\n', 'utf8');

  planOrApplyInit({ root, userHome: home, engines: ['antigravity'], agentsMd: true });
  planOrApplyInit({ root, userHome: home, engines: ['antigravity'], agentsMd: true });

  const content = fs.readFileSync(agentsPath, 'utf8');
  assert.ok(content.includes('Keep tests green.'));
  assert.equal(content.split(BLOCK_START).length - 1, 1);
  assert.equal(content.split(BLOCK_END).length - 1, 1);
  assert.equal(content.split(SCOUT_BLOCK_START).length - 1, 1);
  assert.ok(content.includes('Model: "flash"'));
});

test('02/AC-04: init --undo removes only Atlas MCP, Scout agent, and managed blocks', () => {
  const root = tempDir();
  const home = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  const agentsPath = path.join(root, 'AGENTS.md');
  fs.writeFileSync(claudeCfg, JSON.stringify({ mcpServers: { other: { command: 'node' } } }, null, 2));
  fs.writeFileSync(agentsPath, '# Custom Rules\n', 'utf8');

  planOrApplyInit({ root, userHome: home, engines: ['claude-code', 'antigravity'], agentsMd: true });
  assert.ok(fs.existsSync(claudeScoutFilePath(root)));

  planOrApplyInit({ root, userHome: home, engines: ['claude-code', 'antigravity'], agentsMd: true, undo: true });

  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.ok(parsed.mcpServers.other);
  assert.equal(parsed.mcpServers['faber-atlas'], undefined);
  assert.equal(parsed.projects?.[fs.realpathSync(root)]?.mcpServers?.['faber-atlas'], undefined);
  assert.equal(fs.existsSync(claudeScoutFilePath(root)), false);
  const agents = fs.readFileSync(agentsPath, 'utf8');
  assert.equal(agents.trim(), '# Custom Rules');
});

test('02/AC-11: scout command updates model & effort per environment cleanly', () => {
  const root = tempDir();
  setScoutConfig({ root, engine: 'claude-code', model: 'sonnet', effort: 'medium' });
  setScoutConfig({ root, engine: 'antigravity', model: 'flash_lite' });

  const configs = readCurrentScoutConfigs(root);
  const claude = configs.find((c) => c.engine === 'claude-code')!;
  const agy = configs.find((c) => c.engine === 'antigravity')!;
  assert.equal(claude.installed, true);
  assert.equal(claude.model, 'sonnet');
  assert.equal(claude.effort, 'medium');
  assert.equal(agy.installed, true);
  assert.equal(agy.model, 'flash_lite');

  const cliOut = execFileSync('node', [CLI, 'scout', '--root', root, '--engine', 'claude-code', '--model', 'haiku', '--effort', 'low'], {
    encoding: 'utf8',
  });
  assert.ok(cliOut.includes('model: haiku, effort: low'), cliOut);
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

test('02/AC-12: Claude Code and Cursor get a per-project server, so a second project never repoints the first', () => {
  const home = tempDir();
  const first = fs.realpathSync(tempDir());
  const second = fs.realpathSync(tempDir());
  const claudeCfg = path.join(home, '.claude.json');
  // A top-level entry from an earlier build is moved into the project.
  fs.writeFileSync(claudeCfg, JSON.stringify({ mcpServers: { 'faber-atlas': { command: 'npx', args: ['old'] } } }));

  planOrApplyInit({ root: first, userHome: home, engines: ['claude-code', 'cursor'], scout: false });
  planOrApplyInit({ root: second, userHome: home, engines: ['claude-code', 'cursor'], scout: false });

  const parsed = JSON.parse(fs.readFileSync(claudeCfg, 'utf8')) as ClaudeJson;
  assert.equal(parsed.mcpServers['faber-atlas'], undefined);
  for (const root of [first, second]) {
    assert.equal(entryRoot(parsed.projects?.[root]?.mcpServers?.['faber-atlas']), root);
    const cursor = JSON.parse(fs.readFileSync(path.join(root, '.cursor', 'mcp.json'), 'utf8')) as ClaudeJson;
    assert.equal(entryRoot(cursor.mcpServers['faber-atlas']), root);
  }
});

test('02/AC-12: an engine with one global config says which project Atlas now maps', () => {
  const home = tempDir();
  const first = fs.realpathSync(tempDir());
  const second = fs.realpathSync(tempDir());
  planOrApplyInit({ root: first, userHome: home, engines: ['antigravity'], scout: false });
  const res = planOrApplyInit({ root: second, userHome: home, engines: ['antigravity'], scout: false });
  assert.ok(res.notes.some((n) => n.includes(`now maps ${second}`) && n.includes(`it mapped ${first}`)), res.notes.join('\n'));
});

test('02/AC-13: a config that is not plain JSON is left untouched', () => {
  const home = tempDir();
  const root = tempDir();
  const cfg = path.join(home, '.gemini', 'config', 'mcp_config.json');
  const jsonc = '// my servers\n{ "mcpServers": { "mine": { "command": "x" } } }\n';
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, jsonc);

  const res = planOrApplyInit({ root, userHome: home, engines: ['antigravity'], scout: false });
  assert.equal(fs.readFileSync(cfg, 'utf8'), jsonc);
  assert.equal(fs.existsSync(`${cfg}.bak`), false);
  assert.ok(res.notes.some((n) => n.includes('left unchanged') && n.includes('"faber-atlas"')));
});

test('02/AC-14: the backup keeps the original file permissions', () => {
  const home = tempDir();
  const root = tempDir();
  const claudeCfg = path.join(home, '.claude.json');
  fs.writeFileSync(claudeCfg, '{"numStartups":1}', { mode: 0o600 });
  fs.chmodSync(claudeCfg, 0o600);

  planOrApplyInit({ root, userHome: home, engines: ['claude-code'], scout: false });
  assert.equal(fs.statSync(`${claudeCfg}.bak`).mode & 0o777, 0o600);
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
