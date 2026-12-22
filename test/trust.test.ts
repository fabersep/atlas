import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { McpHandler } from '../src/mcp/server.js';
import { impact, renderFlow } from '../src/queries/flow.js';
import { investigate, renderInvestigate } from '../src/queries/investigate.js';
import { renderSearch, search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { estimateTokens } from '../src/tokens.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

function longLineProject(): Record<string, string> {
  const blob = 'x'.repeat(200_000);
  return {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/blob.ts': `export function loadBlob(): string { return '${blob}'; }\nexport function otherBlob(): string { return 1; }\n`,
    'src/caller.ts': `import { loadBlob } from './blob';\nexport function useBlob(): string { return loadBlob(); }\n`,
  };
}

test('03/AC-12: the rendered investigate response stays within the budget, also with one very long line', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, longLineProject());
  const out = path.join(root, '.faber-atlas');
  const { map } = await scan({ root, out, maxFileBytes: 1_000_000, packs: PACKS });
  for (const budget of [400, 3000, undefined]) {
    const result = investigate(map, root, 'loadBlob', { budget });
    const text = renderInvestigate(result);
    const limit = budget ?? 3000;
    assert.ok(estimateTokens(text) <= limit, `budget ${limit}: got ${estimateTokens(text)} tokens, ${text.length} chars`);
    assert.ok(result.excerpts.length > 0 || result.cut, 'a cut is said when nothing fits');
  }
  const cliText = execFileSync('node', [CLI, 'investigate', 'loadBlob', '--budget', '400', '--out', out, '--root', root], { encoding: 'utf8' });
  assert.ok(estimateTokens(cliText) <= 400, `cli: ${cliText.length} chars`);
  const mcp = await new McpHandler({ root, fresh: false }).callTool('investigate', { query: 'loadBlob', budget: 400 });
  assert.ok(estimateTokens(mcp.content[0].text) <= 400, `mcp: ${mcp.content[0].text.length} chars`);
});

test('03/AC-12: a pack cut to fit the budget says what was left out', async () => {
  const root = fs.realpathSync(tempDir());
  const files: Record<string, string> = { '.git/HEAD': 'ref: refs/heads/main\n' };
  for (let i = 0; i < 20; i++) files[`src/handler${i}.ts`] = `export function handleOrder${i}(order: string, options: string): string { return order + options; }\n`;
  writeFiles(root, files);
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });
  const result = investigate(map, root, 'handleOrder', { budget: 400, limit: 20 });
  const text = renderInvestigate(result);
  assert.ok(estimateTokens(text) <= 400, `${estimateTokens(text)} tokens`);
  assert.match(text, /cut to fit the 400-token budget/);
});

test('03/AC-14: a truncated or invalid ast_code_map.json is rebuilt by the next scan, and no temporary file is left', async () => {
  const root = tempDir();
  writeFiles(root, { 'src/a.ts': 'export const a = 1;\n' });
  const out = path.join(tempDir(), 'out');
  await scan({ root, out, packs: PACKS });
  const file = path.join(out, 'ast_code_map.json');
  const whole = fs.readFileSync(file, 'utf8');
  for (const damaged of [whole.slice(0, whole.length / 2), '', 'null', '{"schemaVersion": 1}']) {
    fs.writeFileSync(file, damaged);
    const again = await scan({ root, out, packs: PACKS });
    assert.equal(again.map.files.length, 1);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).files.length, 1);
  }
  assert.deepEqual(fs.readdirSync(out).filter((f) => f.endsWith('.tmp')), []);
});

test('03/AC-13: search, impact and investigate name partial and unparsed files', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/ok.ts': 'export function target(): number { return 1; }\nexport function caller(): number { return target(); }\n',
    'src/half.ts': 'export function halfCaller(): number { return target(); }\n\nexport function broken( { return ;\n',
    'src/huge.ts': `export const huge = '${'y'.repeat(300)}';\n`,
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), maxFileBytes: 200, packs: PACKS });
  assert.ok(map.files.find((f) => f.path === 'src/huge.ts')!.skipped);
  const half = map.files.find((f) => f.path === 'src/half.ts')!;
  assert.equal(half.partial, true);

  const note = /Coverage is partial: 1 not parsed \(src\/huge\.ts\); 1 partial, with a syntax error \(src\/half\.ts\)\./;
  assert.match(renderFlow(impact(map, 'target')), note);
  assert.match(renderSearch(search(map, 'nothingmatchesthis')), note);
  assert.match(renderInvestigate(investigate(map, root, 'target')), note);
  assert.match(renderInvestigate(investigate(map, root, 'nothingmatchesthis')), note);
  assert.doesNotMatch(renderFlow(impact(map, 'target')).split('\n').slice(0, -1).join('\n'), /Coverage/);
});

test('03/AC-14: Atlas scans its own src/ without a dropped file', async () => {
  const { map } = await scan({ root: path.join(REPO, 'src'), out: path.join(tempDir(), 'out'), packs: PACKS });
  assert.deepEqual(map.summary.failed, [], 'no file of src/ is dropped; a grammar gap leaves it partial, not empty');
  const audit = map.files.find((f) => f.path === 'scan/audit.ts')!;
  assert.ok(audit.symbols.length > 0, 'the declarations outside the broken part are kept');
});
