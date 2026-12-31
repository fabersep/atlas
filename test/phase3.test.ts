import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { McpHandler } from '../src/mcp/server.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

test('Phase 3: MCP handler exposes all 9 tools and auto-refreshes when a file changes', async () => {
  const root = tempDir();
  writeFiles(root, {
    'src/repo.ts': 'export class OrderRepo { save(): void {} }\n',
    'src/service.ts': `
      import { OrderRepo } from './repo';
      export class OrderService {
        constructor(private repo: OrderRepo) {}
        place(): void { this.repo.save(); }
      }
    `,
  });
  const out = path.join(root, '.faber-atlas');
  const handler = new McpHandler({ root, out, fresh: true });

  // Handshake & tool listing
  const init = await handler.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal((init?.result as { protocolVersion: string }).protocolVersion, '2025-03-26');
  const listed = await handler.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const toolNames = (listed?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
  assert.deepEqual(toolNames, ['investigate', 'search', 'map', 'brief', 'neighborhood', 'flow', 'impact', 'read', 'hubs', 'health']);

  // Calling search works without a prior manual scan (auto-freshness scans on demand)
  const searchRes = await handler.callTool('search', { query: 'OrderService place' });
  assert.ok(!searchRes.isError);
  assert.ok(searchRes.content[0].text.includes('OrderService.place'), searchRes.content[0].text);

  // Calling map works without a prior manual scan (auto-freshness scans on demand)
  const mapRes = await handler.callTool('map', { zoom: 1 });
  assert.ok(!mapRes.isError);
  assert.ok(mapRes.content[0].text.includes('service.ts: class OrderService'));

  // Flow & impact & brief & neighborhood & hubs & health
  const flowRes = await handler.callTool('flow', { symbol: 'OrderService.place' });
  assert.ok(flowRes.content[0].text.includes('OrderRepo.save'), flowRes.content[0].text);

  const impactRes = await handler.callTool('impact', { symbol: 'OrderRepo.save' });
  assert.ok(impactRes.content[0].text.includes('OrderService.place'), impactRes.content[0].text);

  const briefRes = await handler.callTool('brief', { files: ['src/service.ts'] });
  assert.ok(briefRes.content[0].text.includes('place(): void;'));

  const nbRes = await handler.callTool('neighborhood', { files: ['src/service.ts'], list: true });
  assert.ok(nbRes.content[0].text.includes('src/repo.ts'));

  const hubsRes = await handler.callTool('hubs', { top: 5 });
  assert.ok(hubsRes.content[0].text.includes('src/repo.ts'));

  const healthRes = await handler.callTool('health', {
    maxFileLines: 300, maxFunctionLines: 25, hardFunctionLines: 40, maxNestingDepth: 4, minDuplicateLines: 6,
  });
  assert.ok(!healthRes.isError);
  assert.equal(JSON.parse(healthRes.content[0].text).totals.files, 2);

  // Modify a file on disk: next MCP call automatically sees the new method without manual rescan
  fs.writeFileSync(path.join(root, 'src/service.ts'), `
    import { OrderRepo } from './repo';
    export class OrderService {
      constructor(private repo: OrderRepo) {}
      place(): void { this.repo.save(); }
      cancel(): void {}
    }
  `);
  const updatedBrief = await handler.callTool('brief', { files: ['src/service.ts'] });
  assert.ok(updatedBrief.content[0].text.includes('cancel(): void;'), updatedBrief.content[0].text);
});

test('Phase 3: CLI --fresh auto-rescans changed files and faber-atlas mcp speaks JSON-RPC over stdio', async () => {
  const root = tempDir();
  writeFiles(root, { 'src/a.ts': 'export function first(): void {}\n' });
  const out = path.join(root, '.faber-atlas');

  // --fresh works even before any manual `faber-atlas scan`
  const m1 = execFileSync('node', [CLI, 'map', '--zoom', '1', '--fresh', '--root', root, '--out', out], { encoding: 'utf8' });
  assert.ok(m1.includes('a.ts: first()'), m1);

  // Edit file -> --fresh picks it up immediately
  fs.writeFileSync(path.join(root, 'src/a.ts'), 'export function first(): void {}\nexport function second(): void {}\n');
  const m2 = execFileSync('node', [CLI, 'map', '--zoom', '1', '--fresh', '--root', root, '--out', out], { encoding: 'utf8' });
  assert.ok(m2.includes('first(), second()'), m2);

  // Spawn `faber-atlas mcp` over real stdio and send initialize + tools/call
  const responses = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
    const child = spawn('node', [CLI, 'mcp', '--root', root, '--out', out], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`mcp exited with ${code}: ${stderr}`));
      else resolve(stdout.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>));
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'map', arguments: { zoom: 0 } } }) + '\n');
    child.stdin.end();
  });

  assert.equal(responses.length, 2);
  assert.equal(responses[0].id, 1);
  assert.equal(responses[1].id, 2);
  const text = ((responses[1].result as { content: Array<{ text: string }> }).content[0]).text;
  assert.ok(text.includes('src/ (1 file)'), text);
});

test('01/AC-39: hubs rank files by centrality score, then PageRank, and --top limits the list', async () => {
  const root = tempDir();
  // core is imported by three files, side by one: both beat a file that only imports.
  writeFiles(root, {
    'core.ts': 'export const core = 1;\n',
    'side.ts': 'export const side = 1;\n',
    'a.ts': "import { core } from './core';\nimport { side } from './side';\nexport const a = core + side;\n",
    'b.ts': "import { core } from './core';\nexport const b = core;\n",
    'c.ts': "import { core } from './core';\nexport const c = core;\n",
  });
  const run = (...args: string[]) => execFileSync('node', [CLI, ...args], { cwd: root, encoding: 'utf8' });
  run('scan', '.');
  const hubs = JSON.parse(run('hubs', '--json')) as Array<{ path: string; inDegree: number; outDegree: number; centralityScore: number; pageRank: number }>;
  assert.deepEqual(hubs.map((h) => [h.path, h.inDegree, h.outDegree, h.centralityScore]), [
    ['core.ts', 3, 0, 6], ['side.ts', 1, 0, 2], ['a.ts', 0, 2, 2], ['b.ts', 0, 1, 1], ['c.ts', 0, 1, 1],
  ]);
  assert.ok(hubs[1].pageRank > hubs[2].pageRank, 'side and a have the same score; PageRank decides');
  const text = run('hubs', '--top', '2').trim().split('\n');
  assert.equal(text.length, 2);
  assert.match(text[0], /^#1 {2}core\.ts {2}score 6 {2}in 3 {2}out 0 {2}pagerank 0\.\d+$/);
  assert.match(text[1], /^#2 {2}side\.ts /);
});

test('01/AC-54: mcp --no-fresh answers from the stored index', () => {
  const root = tempDir();
  writeFiles(root, { 'src/a.ts': 'export class Stored {}\n' });
  execFileSync('node', [CLI, 'scan', root]);
  const index = path.join(root, '.faber-atlas', 'ast_code_map.json');
  const stored = fs.readFileSync(index, 'utf8');
  writeFiles(root, { 'src/a.ts': 'export class Stored {}\nexport class Added {}\n' });
  const ask = (...flags: string[]): string => {
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'map', arguments: { zoom: 1 } } };
    const run = spawnSync('node', [CLI, 'mcp', '--root', root, ...flags], { input: `${JSON.stringify(call)}\n`, encoding: 'utf8', timeout: 20000 });
    return (JSON.parse(run.stdout) as { result: { content: Array<{ text: string }> } }).result.content[0].text;
  };
  const answer = ask('--no-fresh');
  assert.ok(answer.includes('Stored') && !answer.includes('Added'), answer);
  assert.equal(fs.readFileSync(index, 'utf8'), stored, 'no scan ran');
  assert.ok(ask().includes('Added'), 'without the flag the same server scans first');
});
