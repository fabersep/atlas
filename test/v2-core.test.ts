import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { preGrepEnrich } from '../src/context/pre-grep.js';
import { renderClaudeRulesBlock } from '../src/init/init.js';
import { MCP_TOOLS, McpHandler, SERVER_INSTRUCTIONS } from '../src/mcp/server.js';
import { cleanTypeName } from '../src/packs/calls.js';
import { diffImpact, parseGitDiffLines, renderDiffImpact } from '../src/queries/diffImpact.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { readTarget, renderReadTarget } from '../src/queries/read.js';
import { search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { stemWord } from '../src/search/stemmer.js';
import { estimateTokens } from '../src/tokens.js';
import { OUTPUT_FILES } from '../src/version.js';
import { readCodeMap } from '../src/outputs.js';
import { lookupOccurrences, REFS_INDEX_FILE, TEXT_INDEX_FILE, TEXT_INDEX_META_FILE } from '../src/search/textIndex.js';
import { tempDir, writeFiles } from './helpers.js';

test('v2: 0-change short-circuit skips rewriting all output files on unchanged repo', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/calc.ts': 'export function add(a: number, b: number): number { return a + b; }\n',
  });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });

  const files = [
    OUTPUT_FILES.codeMap,
    OUTPUT_FILES.topology,
    OUTPUT_FILES.topologyText,
    OUTPUT_FILES.structure,
    TEXT_INDEX_FILE,
    REFS_INDEX_FILE,
    TEXT_INDEX_META_FILE,
  ];
  const mtimesBefore = files.map((f) => fs.statSync(path.join(out, f)).mtimeMs);
  await new Promise((r) => setTimeout(r, 25));

  const second = await scan({ root, out, packs: PACKS });
  assert.equal(second.map.summary.parsed, 0);
  const mtimesAfter = files.map((f) => fs.statSync(path.join(out, f)).mtimeMs);
  assert.deepEqual(mtimesAfter, mtimesBefore, 'unchanged rescan must not rewrite any index artifact on disk');
});

test('v2: MCP RAM cache serves warm queries with 0 disk writes and parallel execution', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/auth.ts': 'export class AuthService {\n  /** Validates incoming bearer tokens. */\n  private checkSecret(tok: string): boolean { return tok.startsWith("sk_"); }\n  verify(tok: string): boolean { return this.checkSecret(tok); }\n}\n',
    'src/api.ts': 'import { AuthService } from "./auth";\nexport class ApiHandler {\n  constructor(private readonly auth: Readonly<AuthService>) {}\n  handle(t: string): boolean { return this.auth.verify(t); }\n}\n',
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: root });

  const out = path.join(root, '.faber-atlas');
  const handler = new McpHandler({ root, out, fresh: true });

  // Cold call builds index
  const first = await handler.callToolQueued('search', { query: 'bearer tokens' });
  assert.ok(!first.isError);
  assert.ok(first.content[0].text.includes('AuthService.checkSecret'), 'full-text comment/body match should find checkSecret');

  const codeMapMtime = fs.statSync(path.join(out, OUTPUT_FILES.codeMap)).mtimeMs;
  await new Promise((r) => setTimeout(r, 25));

  // Parallel warm calls hit RAM cache with zero disk writes
  const [r1, r2, r3] = await Promise.all([
    handler.callToolQueued('read', { target: 'src/auth.ts:3' }),
    handler.callToolQueued('impact', { symbol: 'AuthService.verify' }),
    handler.callToolQueued('search', { query: 'sk_' }),
  ]);
  assert.ok(!r1.isError && r1.content[0].text.includes('Validates incoming bearer tokens'), r1.content[0].text);
  assert.ok(!r2.isError && r2.content[0].text.includes('ApiHandler.handle'), 'Readonly<AuthService> must resolve via cleanTypeName');
  assert.ok(!r3.isError && r3.content[0].text.includes('AuthService.checkSecret'), 'literal string match in body should find checkSecret');
  assert.equal(fs.statSync(path.join(out, OUTPUT_FILES.codeMap)).mtimeMs, codeMapMtime);
});

test('v2: read tool returns complete enclosing declaration with leading docstrings and line numbers', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/retry.ts': [
      'export class RetryPolicy {',
      '  /** Computes exponential backoff delay in ms. */',
      '  private computeDelay(attempt: number): number {',
      '    const base = 250;',
      '    return base * Math.pow(2, attempt);',
      '  }',
      '}',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  const byLine = readTarget(map, root, 'src/retry.ts:5');
  assert.equal(byLine.label, 'RetryPolicy.computeDelay');
  assert.equal(byLine.lineStart, 2);
  assert.equal(byLine.lineEnd, 6);
  assert.ok(renderReadTarget(byLine).includes('5:     return base * Math.pow(2, attempt);'));

  const bySym = readTarget(map, root, 'RetryPolicy.computeDelay');
  assert.equal(bySym.file, 'src/retry.ts');
  assert.ok(bySym.code.includes('exponential backoff'));
});

test('v2: impact --diff traces changed symbols, callers, type/test references, and affected tests', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/billing.ts': [
      'export interface ChargeRequest { amount: number; }',
      'export function chargeCustomer(req: ChargeRequest): number {',
      '  return req.amount * 100;',
      '}',
    ].join('\n'),
    'src/checkout.ts': [
      'import { chargeCustomer, type ChargeRequest } from "./billing";',
      'export function runCheckout(req: ChargeRequest): number {',
      '  return chargeCustomer(req);',
      '}',
    ].join('\n'),
    'test/billing.test.ts': [
      'import { chargeCustomer } from "../src/billing";',
      'it("charges cents", () => {',
      '  expect(chargeCustomer({ amount: 5 })).toBe(500);',
      '});',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  const fakeDiff = [
    'diff --git a/src/billing.ts b/src/billing.ts',
    '+++ b/src/billing.ts',
    '@@ -3,1 +3,1 @@',
    '+  return Math.round(req.amount * 100);',
  ].join('\n');

  assert.deepEqual(parseGitDiffLines(fakeDiff).get('src/billing.ts'), [3]);
  const res = diffImpact(map, root, { diffText: fakeDiff });
  assert.equal(res.symbols.length, 1);
  assert.equal(res.symbols[0].label, 'chargeCustomer');
  assert.ok(res.symbols[0].callers.some((c) => c.file === 'src/checkout.ts' && c.confidence === 'resolved'));
  assert.ok(res.affectedTests.some((t) => t.file === 'test/billing.test.ts'));
  const text = renderDiffImpact(res);
  assert.ok(text.includes('TARGET  src/billing.ts:2-4  chargeCustomer'));
  assert.ok(text.includes('AFFECTED TESTS'));
  assert.ok(text.includes('test/billing.test.ts'));
});

test('v2: stemmer, cleanTypeName generic unwrapping, and pre-grep path scoping', async () => {
  assert.equal(stemWord('policies'), stemWord('policy'));
  assert.equal(stemWord('retries'), stemWord('retry'));
  assert.equal(stemWord('running'), stemWord('run'));
  assert.equal(stemWord('expiry'), stemWord('expired'));
  assert.equal(stemWord('jobs'), stemWord('job'));

  assert.equal(cleanTypeName('Readonly<IOrderRepository> | null'), 'IOrderRepository');
  assert.equal(cleanTypeName('Promise<Readonly<AuthClient>>'), undefined);
  assert.equal(cleanTypeName('Partial<UserService>'), 'UserService');

  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/a/alpha.ts': 'export function writeBackup(): void {}\n',
    'src/b/beta.ts': 'export function writeBackup(): void {}\n',
  });
  await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  // Grepping inside src/a must NOT inject hits from src/b
  const enriched = await preGrepEnrich({
    cwd: root,
    tool_name: 'Grep',
    tool_input: { pattern: 'writeBackup', path: 'src/a' },
  }, tempDir());
  assert.ok(enriched.includes('src/a/alpha.ts'), enriched);
  assert.ok(!enriched.includes('src/b/beta.ts'), 'pre-grep must respect scoped path filter');

  // Prose query with "test button" must not flood results with unit tests
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });
  const r = search(map, 'writeBackup');
  assert.equal(r.hits.length, 2);
});

test('v2: monorepo workspace packages resolve exports/module/main/dist to kind:file while keeping 01/AC-69 fallback', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'packages/core/package.json': JSON.stringify({
      name: '@acme/core',
      exports: {
        '.': { import: './dist/esm/index.js', types: './dist/esm/index.d.ts' },
        './common': { default: './dist/cjs/common/index.js' },
        './utils/*': './dist/utils/*.js',
      },
    }),
    'packages/core/src/index.ts': "export { formatId } from './format';\n",
    'packages/core/src/format.ts': 'export function formatId(id: string): string { return id.trim(); }\n',
    'packages/core/src/common/index.ts': 'export function commonHelper(): number { return 1; }\n',
    'packages/core/src/utils/hash.ts': 'export function hashKey(k: string): string { return k; }\n',
    'packages/nodes/package.json': JSON.stringify({ name: 'acme-nodes', main: 'dist/index.js' }),
    'packages/nodes/nodes/Db/constants.ts': 'export const DB_PORT = 5432;\n',
    'packages/ghost/package.json': JSON.stringify({ name: '@acme/ghost', main: 'dist/index.js' }),
    'packages/ghost/src/only.ts': 'export function ghostFn(): void {}\n',
    'packages/app/package.json': JSON.stringify({ name: '@acme/app' }),
    'packages/app/src/main.ts': [
      "import { formatId } from '@acme/core';",
      "import { commonHelper } from '@acme/core/common';",
      "import { hashKey } from '@acme/core/utils/hash';",
      "import { DB_PORT } from 'acme-nodes/dist/nodes/Db/constants';",
      "import { ghostFn } from '@acme/ghost';",
      'export function boot(id: string) { ghostFn(); return [formatId(id), commonHelper(), hashKey(id), DB_PORT]; }',
      '',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });
  const mainRec = map.files.find((f) => f.path === 'packages/app/src/main.ts')!;
  const bySpec = new Map(mainRec.imports.map((i) => [i.specifier, { kind: i.kind, target: i.target, package: i.package, own: i.own }]));
  assert.deepEqual(bySpec.get('@acme/core'), { kind: 'file', target: 'packages/core/src/index.ts', package: undefined, own: undefined });
  assert.deepEqual(bySpec.get('@acme/core/common'), { kind: 'file', target: 'packages/core/src/common/index.ts', package: undefined, own: undefined });
  assert.deepEqual(bySpec.get('@acme/core/utils/hash'), { kind: 'file', target: 'packages/core/src/utils/hash.ts', package: undefined, own: undefined });
  assert.deepEqual(bySpec.get('acme-nodes/dist/nodes/Db/constants'), { kind: 'file', target: 'packages/nodes/nodes/Db/constants.ts', package: undefined, own: undefined });
  assert.deepEqual(bySpec.get('@acme/ghost'), { kind: 'package', target: undefined, package: '@acme/ghost', own: true });

  // Cross-package impact resolves directly through workspace barrel re-export
  const up = renderFlow(impact(map, 'formatId'));
  assert.match(up, /◀──calls── boot \(packages\/app\/src\/main\.ts/);
});

test('v2: impact supports non-callable interfaces/types and includeTests surfaces JS/TS test callers', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/contract.ts': [
      'export interface PaymentIntent { id: string; amount: number; }',
      'export type CurrencyCode = "USD" | "EUR";',
      'export function settlePayment(intent: PaymentIntent, cur: CurrencyCode): number { return intent.amount; }',
    ].join('\n'),
    'src/checkout.ts': [
      "import { settlePayment, type PaymentIntent, type CurrencyCode } from './contract';",
      'export function pay(p: PaymentIntent, c: CurrencyCode) { return settlePayment(p, c); }',
    ].join('\n'),
    'test/contract.test.ts': [
      "import { settlePayment } from '../src/contract';",
      'describe("settlePayment", () => {',
      '  it("settles USD", () => {',
      '    expect(settlePayment({ id: "1", amount: 10 }, "USD")).toBe(10);',
      '  });',
      '});',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  const ifaceImpact = impact(map, 'PaymentIntent');
  assert.equal(ifaceImpact.roots[0].label, 'PaymentIntent');
  assert.ok((ifaceImpact.possibleCallers ?? []).some((c) => c.file === 'src/checkout.ts'), JSON.stringify(ifaceImpact));

  const typeImpact = impact(map, 'CurrencyCode');
  assert.equal(typeImpact.roots[0].label, 'CurrencyCode');
  assert.ok((typeImpact.possibleCallers ?? []).some((c) => c.file === 'src/checkout.ts'), JSON.stringify(typeImpact));

  const withoutTests = impact(map, 'settlePayment', { includeTests: false });
  assert.ok(!(withoutTests.possibleCallers ?? []).some((c) => c.file === 'test/contract.test.ts'));

  const withTests = impact(map, 'settlePayment', { includeTests: true });
  assert.ok((withTests.possibleCallers ?? []).some((c) => c.file === 'test/contract.test.ts' && c.line === 4), JSON.stringify(withTests));
});

test('v2: TypeScript aliased and default imports resolve accurately and block external false links', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/a.ts': 'export function create() {}\nexport class Store { static lookup() {} save() {} }\nexport function express() {}\n',
    'src/b.ts': 'export function create() {}\nexport class Store { static lookup() {} save() {} }\n',
    'src/repo.ts': 'export default class OrderRepo { static save() {} }\n',
    'src/use.ts': [
      "import express from 'express';",
      "import { create as make, Store as Renamed } from './b';",
      "import OrderRepo from './repo';",
      "import { Container } from 'typedi';",
      'export function runAliasedFn() { make(); }',
      'export function runAliasedStatic() { Renamed.lookup(); }',
      'export function runAliasedTyped(s: Renamed) { s.save(); }',
      'export function runAliasedContainer() { Container.get(Renamed).save(); }',
      'export function runLocalDefault() { OrderRepo.save(); }',
      'export function runExternalDefault() { express(); express.json(); }',
      '',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });
  const reaches = (sym: string) => renderFlow(flow(map, sym)).split('\n').slice(1).join('\n');

  assert.match(reaches('runAliasedFn'), /create \(src\/b\.ts/);
  assert.ok(!reaches('runAliasedFn').includes('src/a.ts'));
  assert.match(reaches('runAliasedStatic'), /Store\.lookup \(src\/b\.ts/);
  assert.ok(!reaches('runAliasedStatic').includes('src/a.ts'));
  assert.match(reaches('runAliasedTyped'), /Store\.save \(src\/b\.ts/);
  assert.match(reaches('runAliasedContainer'), /Store\.save \(src\/b\.ts/);
  assert.match(reaches('runLocalDefault'), /OrderRepo\.save \(src\/repo\.ts/);
  assert.equal(reaches('runExternalDefault'), '', 'default import from external package must not link to local express()');
  assert.ok(!renderFlow(impact(map, 'src/a.ts#express')).includes('runExternalDefault'));
});

test('v2: flow.ts gates ambiguous containers and unimported global bare functions behind possibleCallers instead of false-linking', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'src/a.ts': 'export class Cache { clear() {} }\nexport function uniqueFormatter() {}\n',
    'src/b.ts': 'export class Cache { clear() {} }\n',
    'src/unlinked.ts': [
      'export function useUnknownCache(cache: any) { cache.clear(); }',
      'export function useGlobalFormatter() { uniqueFormatter(); }',
    ].join('\n'),
    'src/imported.ts': [
      "import { uniqueFormatter } from './a';",
      'export function useImportedFormatter() { uniqueFormatter(); }',
    ].join('\n'),
  });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  // Ambiguous Cache: must NOT silently link to src/a.ts#Cache (candidates[0])
  const cacheImpact = impact(map, 'src/a.ts#Cache.clear');
  assert.equal(cacheImpact.roots[0].children.length, 0);
  assert.ok((cacheImpact.possibleCallers ?? []).some((c) => c.label === 'useUnknownCache'));

  // Unimported bare function: must NOT silently link as a resolved caller; must appear in possibleCallers
  const fmtImpact = impact(map, 'uniqueFormatter');
  assert.deepEqual(fmtImpact.roots[0].children.map((c) => c.label), ['useImportedFormatter']);
  assert.ok((fmtImpact.possibleCallers ?? []).some((c) => c.label === 'useGlobalFormatter'));
});

test('v2: pre-grep suppresses repo-wide coverage noise when clean scoped folder or repo-wide Grep runs, keeping HOOK_MARK', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/clean/worker.ts': 'export function processOrder(): void {}\n',
    'src/broken/bad.ts': 'export function bad( { return ;\n',
  });
  await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  const scopedClean = await preGrepEnrich({
    cwd: root,
    tool_name: 'Grep',
    tool_input: { pattern: 'processOrder', path: 'src/clean' },
  }, tempDir());
  assert.ok(scopedClean.includes('processOrder'));
  assert.ok(scopedClean.includes('use mcp__faber-atlas__flow(symbol)'), 'HOOK_MARK must stay intact for usage.mjs');
  assert.ok(!scopedClean.includes('Coverage is partial'), 'clean scoped folder must not emit coverage noise');

  const repoWide = await preGrepEnrich({
    cwd: root,
    tool_name: 'Grep',
    tool_input: { pattern: 'processOrder' },
  }, tempDir());
  assert.ok(repoWide.includes('processOrder'));
  assert.ok(!repoWide.includes('Coverage is partial'), 'repo-wide pre-grep enrichment must not repeat coverage footer on every Grep');
});

test('v2 Phase B: slimmed MCP alwaysLoad + instructions + Arm B rules stay under 800 tokens and hubs/depth bounds hold', async () => {
  const alwaysLoaded = MCP_TOOLS.filter(
    (t) => '_meta' in t && (t._meta as Record<string, unknown>)['anthropic/alwaysLoad'] === true,
  );
  const armBRules = renderClaudeRulesBlock({ scout: false });
  assert.ok(armBRules.includes('<25-file') && armBRules.includes('named single-file'), 'rules must include tiny-repo and named single-file bypass');
  const loadedFixedTokens =
    estimateTokens(JSON.stringify(alwaysLoaded)) +
    estimateTokens(SERVER_INSTRUCTIONS) +
    estimateTokens(armBRules);
  assert.ok(loadedFixedTokens < 800, `expected loaded fixed token overhead < 800, got ${loadedFixedTokens}`);

  // DATA-03: verify server-side hubs clamping (max 100, min 1) even without schema min/max constraints
  const root = fs.realpathSync(tempDir());
  const files: Record<string, string> = { '.git/HEAD': 'ref: refs/heads/main\n' };
  for (let i = 0; i < 105; i++) files[`src/m${i}.ts`] = `export const v${i} = ${i};\n`;
  writeFiles(root, files);
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });
  const handler = new McpHandler({ root, out, fresh: false });
  const capped = await handler.callTool('hubs', { top: 500 });
  assert.equal(capped.isError, undefined);
  assert.equal(capped.content[0].text.split('\n').filter(Boolean).length, 100);
  const floor = await handler.callTool('hubs', { top: 0 });
  assert.equal(floor.isError, undefined);
  assert.equal(floor.content[0].text.split('\n').filter(Boolean).length, 1);
});

test('v2 Phase B: readTarget accepts file:Symbol, trailing (), and absolute paths inside root while rejecting outside root', async () => {
  const root = fs.realpathSync(tempDir());
  const outside = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/sync.ts': [
      'export class SyncService {',
      '  sync(): void {',
      '    console.log("ok");',
      '  }',
      '}',
    ].join('\n') + '\n',
  });
  writeFiles(outside, { 'secret.ts': 'export const secret = 1;\n' });
  const { map } = await scan({ root, out: path.join(root, '.faber-atlas'), packs: PACKS });

  // file:Class.method (colon separator) and trailing ()
  const byColon = readTarget(map, root, 'src/sync.ts:SyncService.sync');
  assert.equal(byColon.label, 'SyncService.sync');
  assert.ok(byColon.code.includes('console.log("ok")'));

  const withParens = readTarget(map, root, 'src/sync.ts:SyncService.sync()');
  assert.equal(withParens.label, 'SyncService.sync');

  // Absolute path inside root (line range and :Symbol)
  const absRange = readTarget(map, root, `${path.join(root, 'src/sync.ts')}:1-5`);
  assert.equal(absRange.file, 'src/sync.ts');
  assert.ok(absRange.code.includes('export class SyncService'));

  const absSym = readTarget(map, root, `${path.join(root, 'src/sync.ts')}:SyncService.sync`);
  assert.equal(absSym.label, 'SyncService.sync');

  // Absolute path outside root must still fail (SEC-06)
  assert.throws(() => readTarget(map, root, `${path.join(outside, 'secret.ts')}:1`), /File not in code map/);
});

test('v2: lazy FlowGraph preserves canonical edge order across mixed impact/flow calls and interface impls', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/repo.ts': [
      'export interface IStore { save(id: string): void; }',
      'export class SqlStore implements IStore {',
      '  save(id: string): void { audit(id); }',
      '}',
      'export function audit(id: string): void {}',
    ].join('\n') + '\n',
    'src/service.ts': [
      'import { IStore } from "./repo";',
      'export function firstStep(): void {}',
      'export function secondStep(): void {}',
      'export class OrderService {',
      '  constructor(private readonly store: IStore) {}',
      '  place(id: string): void {',
      '    firstStep();',
      '    secondStep();',
      '    this.store.save(id);',
      '  }',
      '}',
      'export function untypedCaller(x: any): void { x.save("1"); }',
    ].join('\n') + '\n',
  });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });

  // Order A: call impact on secondStep & SqlStore.save first, then flow on OrderService.place and IStore.save
  const mapA = readCodeMap(out);
  const impSecondA = renderFlow(impact(mapA, 'secondStep', { depth: 4 }));
  const impSqlA = renderFlow(impact(mapA, 'SqlStore.save', { depth: 4 }));
  const flowPlaceA = renderFlow(flow(mapA, 'OrderService.place', { depth: 4 }));
  const flowIfaceA = renderFlow(flow(mapA, 'IStore.save', { depth: 4 }));

  // Order B: fresh CodeMap, call flow first, then impact
  const mapB = readCodeMap(out);
  const flowPlaceB = renderFlow(flow(mapB, 'OrderService.place', { depth: 4 }));
  const flowIfaceB = renderFlow(flow(mapB, 'IStore.save', { depth: 4 }));
  const impSecondB = renderFlow(impact(mapB, 'secondStep', { depth: 4 }));
  const impSqlB = renderFlow(impact(mapB, 'SqlStore.save', { depth: 4 }));

  assert.equal(flowPlaceA, flowPlaceB, 'flow sibling order must not depend on earlier impact queries');
  assert.equal(flowIfaceA, flowIfaceB, 'direct flow on interface method must resolve impl edges identically');
  assert.equal(impSecondA, impSecondB);
  assert.equal(impSqlA, impSqlB);
  assert.ok(flowIfaceB.includes('SqlStore.save'), 'interface flow must include implementing method');
  assert.ok(impSqlB.includes('OrderService.place'), 'impl impact must traverse through interface to caller');
  assert.ok(impSqlB.includes('untypedCaller'), 'impl impact must preserve untyped possibleCallers');
});

test('v2: compact RefsIndex serves impact/tests without loading search_index.json, updates incrementally, and recovers on deletion', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/core.ts': 'export function formatOrder(id: string): string { return id; }\n',
    'src/use.ts': 'import { formatOrder } from "./core";\nexport function run(): string { return formatOrder("a"); }\n',
    'src/core.test.ts': 'import { formatOrder } from "./core";\ndescribe("core", () => { it("works", () => { formatOrder("x"); }); });\n',
  });
  const out = path.join(root, '.faber-atlas');
  await scan({ root, out, packs: PACKS });

  // 1. Delete search_index.json while keeping refs_index.json: readCodeMap + impact(includeTests:true) must still find test calls!
  fs.rmSync(path.join(out, TEXT_INDEX_FILE));
  const mapWithoutText = readCodeMap(out);
  const imp = impact(mapWithoutText, 'formatOrder', { includeTests: true });
  assert.ok((imp.possibleCallers ?? []).some((c) => c.file === 'src/core.test.ts'), 'impact must read refs_index.json without requiring search_index.json');
  assert.deepEqual(lookupOccurrences(mapWithoutText, 'toString'), [], 'prototype property names must not leak occurrences');
  assert.deepEqual(lookupOccurrences(mapWithoutText, 'constructor'), [], 'constructor name must not leak Object.prototype');

  // 2. Restore via 0-change scan (meta is stale because search_index.json was removed) and verify incremental update
  await scan({ root, out, packs: PACKS });
  assert.ok(fs.existsSync(path.join(out, TEXT_INDEX_FILE)));
  assert.ok(fs.existsSync(path.join(out, TEXT_INDEX_META_FILE)));

  // Modify src/use.ts to add a second call and add a new test file
  await new Promise((r) => setTimeout(r, 25));
  writeFiles(root, {
    'src/extra.test.ts': 'import { formatOrder } from "./core";\nit("extra", () => { formatOrder("y"); });\n',
  });
  const updated = await scan({ root, out, packs: PACKS });
  const occsAfterAdd = lookupOccurrences(updated.map, 'formatOrder', { includeTests: true });
  assert.ok(occsAfterAdd.some((o) => o.file === 'src/core.test.ts'), 'unchanged file refs must carry over incrementally');
  assert.ok(occsAfterAdd.some((o) => o.file === 'src/extra.test.ts'), 'new file refs must appear after incremental scan');

  // 3. Delete refs_index.json (ERR-02 recovery): next scan must rebuild refs instead of fabricating an empty index
  fs.rmSync(path.join(out, REFS_INDEX_FILE));
  const recovered = await scan({ root, out, packs: PACKS });
  assert.ok(fs.existsSync(path.join(out, REFS_INDEX_FILE)));
  const occsRecovered = lookupOccurrences(recovered.map, 'formatOrder', { includeTests: true });
  assert.ok(occsRecovered.some((o) => o.file === 'src/core.test.ts') && occsRecovered.some((o) => o.file === 'src/extra.test.ts'));
});

test('v2: pre-inverted search_index updates incrementally on edit/delete and ranks full multi-term matches above partial symbol names', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/partial.ts': 'export type PolicyRefusalType = { reason: string };\n',
    'src/exec.ts': [
      'export function executeErrorWorkflow(err: Error): void {',
      '  // Handle administrative policy refusal inside error workflow lifecycle',
      '  const msg = "policy refusal";',
      '  if (!msg) throw err;',
      '}',
    ].join('\n') + '\n',
    'src/obsolete.ts': 'export function deprecatedZombieToken(): void {}\n',
  });
  const out = path.join(root, '.faber-atlas');
  const first = await scan({ root, out, packs: PACKS });

  // Multi-term query: full-coverage executable function beats partial-coverage type alias
  const ranked = search(first.map, 'error workflow policy refusal', { limit: 5 });
  assert.equal(ranked.hits[0]?.file, 'src/exec.ts', `expected full-coverage function first, got ${ranked.hits[0]?.file}`);

  // Incremental update: delete src/obsolete.ts, edit src/partial.ts, keep src/exec.ts untouched
  await new Promise((r) => setTimeout(r, 25));
  fs.rmSync(path.join(root, 'src/obsolete.ts'));
  writeFiles(root, {
    'src/added.ts': 'export function brandNewSentinelHelper(): number { return 42; }\n',
  });
  const second = await scan({ root, out, packs: PACKS });
  assert.equal(search(second.map, 'deprecatedZombieToken').hits.length, 0, 'deleted file postings must be pruned');
  assert.ok(search(second.map, 'brandNewSentinelHelper').hits.some((h) => h.file === 'src/added.ts'), 'new file postings must appear');
  assert.ok(search(second.map, 'executeErrorWorkflow').hits.some((h) => h.file === 'src/exec.ts'), 'unchanged file postings must survive remap');
});

function fixtureGit(root: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

test('v2: diff rejects invalid base refs and reports working tree changes relative to the merge base', async () => {
  const root = fs.realpathSync(tempDir());
  fixtureGit(root, 'init', '-q');
  fixtureGit(root, 'config', 'diff.noprefix', 'true');
  fixtureGit(root, 'config', 'diff.mnemonicPrefix', 'true');
  const file = 'café "source".ts';
  const pkg = path.join(root, 'pkg');
  writeFiles(pkg, {
    [file]: 'export function current() { return 1; }\nexport function neighbor() {}\n',
    'gone.ts': 'export function gone() {}\n',
    'consumer.test.ts': 'import { gone } from "./gone";\ngone();\n',
    'one.ts': 'export function removed() {}\nexport function neighbor() {}\n',
  });
  fixtureGit(root, 'add', '.');
  fixtureGit(root, 'commit', '-qm', 'base');
  const base = fixtureGit(root, 'rev-parse', 'HEAD');
  writeFiles(pkg, { [file]: 'export function current() { return 2; }\nexport function neighbor() {}\n' });
  fixtureGit(root, 'commit', '-qam', 'change current');
  writeFiles(pkg, {
    [file]: '\n\nexport function current() { return 2; }\nexport function neighbor() {}\n',
    'one.ts': 'export function neighbor() {}\n',
    'new.ts': 'export function added() {}\n',
  });
  fs.unlinkSync(path.join(pkg, 'gone.ts'));
  const { map } = await scan({ root: pkg, packs: PACKS });
  assert.throws(() => diffImpact(map, pkg, { base: '-invalid-ref' }), /Invalid Git base ref/);
  assert.throws(() => diffImpact(map, pkg, { base: 'missing-revision' }), /revision|commit/i);
  const result = diffImpact(map, pkg, { base, packs: PACKS });
  assert.deepEqual(new Set(result.changedFiles), new Set([file, 'gone.ts', 'new.ts', 'one.ts']));
  assert.deepEqual(result.symbols.map(({ label }) => label), ['current']);
  assert.deepEqual(result.deletedFiles, [{ file: 'gone.ts', importers: ['consumer.test.ts'] }]);
  assert.ok(result.affectedTests.some(({ file }) => file === 'consumer.test.ts'));
  assert.match(renderDiffImpact(result), /CHANGED  new\.ts/);
});

test('v2: diff in a repository before its first commit includes staged and untracked files', async () => {
  const root = fs.realpathSync(tempDir());
  fixtureGit(root, 'init', '-q');
  writeFiles(root, { 'staged.ts': 'export function staged() {}\n', 'untracked.ts': 'export function untracked() {}\n' });
  fixtureGit(root, 'add', 'staged.ts');
  const { map } = await scan({ root, packs: PACKS });
  const result = diffImpact(map, root);
  assert.deepEqual(result.changedFiles, ['staged.ts', 'untracked.ts']);
});

test('v2: fresh MCP sees repeated subdirectory edits and changes outside Git status', async () => {
  const repo = fs.realpathSync(tempDir());
  fixtureGit(repo, 'init', '-q');
  writeFiles(repo, {
    '.gitignore': '.contextignore\n',
    'pkg/index.ts': 'export function initialTracked() {}\n',
    'pkg/excluded.ts': 'export function initialExcluded() {}\n',
    'pkg/hidden.ts': 'export function hiddenBeforeIgnore() {}\n',
    'pkg/nested/file.ts': 'export function initialNested() {}\n',
  });
  fixtureGit(path.join(repo, 'pkg/nested'), 'init', '-q');
  fs.appendFileSync(path.join(repo, '.git/info/exclude'), '\npkg/excluded.ts\n');
  fixtureGit(repo, 'add', '.gitignore', 'pkg/index.ts', 'pkg/hidden.ts');
  fixtureGit(repo, 'commit', '-qm', 'initial');
  const root = path.join(repo, 'pkg');
  const handler = new McpHandler({ root });
  const getMap = async () => {
    const result = await handler.callToolQueued('map', { zoom: 2 });
    assert.ok(!result.isError, result.content[0].text);
    return result.content[0].text;
  };
  assert.match(await getMap(), /initialTracked/);
  writeFiles(root, { 'index.ts': 'export function afterFirstTrackedEdit() {}\n' });
  assert.match(await getMap(), /afterFirstTrackedEdit/);
  writeFiles(root, {
    'index.ts': 'export function afterSecondTrackedEdit() {}\n',
    'excluded.ts': 'export function afterExcludedEdit() {}\n',
    'nested/file.ts': 'export function afterNestedEdit() {}\n',
    '.contextignore': '/hidden.ts\n',
  });
  const updated = await getMap();
  assert.match(updated, /afterSecondTrackedEdit/);
  assert.match(updated, /afterExcludedEdit/);
  assert.match(updated, /afterNestedEdit/);
  assert.doesNotMatch(updated, /hiddenBeforeIgnore/);
});

test('v2: MCP no-fresh reloads indexes produced by an explicit scan', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, { 'index.ts': 'export function beforeManualScan() {}\n' });
  await scan({ root, packs: PACKS });
  const handler = new McpHandler({ root, fresh: false });
  const getMap = async () => (await handler.callToolQueued('map', { zoom: 2 })).content[0].text;
  assert.match(await getMap(), /beforeManualScan/);
  writeFiles(root, { 'index.ts': 'export function afterManualScanWithNewName() {}\n' });
  assert.match(await getMap(), /beforeManualScan/);
  await scan({ root, packs: PACKS });
  assert.match(await getMap(), /afterManualScanWithNewName/);
});

test('v2: search handles constructor and filename-only records and excludes named env files', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'class.ts': 'export class Greeter { constructor() {} }\n',
    'theme.css': '',
    'deploy.sh': 'echo install\n',
    'oversized.ts': ' '.repeat(250_001),
    'config/prod.env': 'PASSWORD="SyntheticFixtureOnly"\n',
  });
  const { map, out } = await scan({ root, packs: PACKS });
  assert.ok(search(map, 'constructor').hits.some(({ file }) => file === 'class.ts'));
  for (const name of ['theme.css', 'deploy.sh', 'oversized.ts']) {
    assert.ok(search(map, name).hits.some(({ file }) => file === name), name);
  }
  assert.ok(!map.files.some(({ path }) => path.endsWith('.env')));
  assert.doesNotMatch(fs.readFileSync(path.join(out, TEXT_INDEX_FILE), 'utf8'), /syntheticfixtureonly/i);
});

test('v2: scan tracks unsupported file changes and newly created empty folders in docs', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'docs/features/01-example/prd.md': '## Requirements\n\n- **FR-01:** Use `src/generated/`.\n',
    'schema.sql': 'SELECT previousSentinel;\n',
  });
  const first = await scan({ root, packs: PACKS });
  const state = (map: typeof first.map) => map.files.find((file) => file.document)?.specs?.[0]?.paths[0]?.state;
  assert.equal(state(first.map), 'missing');
  fs.mkdirSync(path.join(root, 'src/generated'), { recursive: true });
  const next = await scan({ root, packs: PACKS });
  assert.equal(state(next.map), 'folder');
  writeFiles(root, { 'schema.sql': 'SELECT updatedSchemaSentinel;\n' });
  assert.ok(search((await scan({ root, packs: PACKS })).map, 'updatedSchemaSentinel').hits.some(({ file }) => file === 'schema.sql'));
  fs.unlinkSync(path.join(root, 'schema.sql'));
  writeFiles(root, { 'schema-new.sql': 'SELECT replacementSchemaSentinel;\n' });
  const replaced = await scan({ root, packs: PACKS });
  assert.ok(replaced.map.files.some(({ path }) => path === 'schema-new.sql'));
  assert.ok(!replaced.map.files.some(({ path }) => path === 'schema.sql'));
});

test('v2: scan repairs references and topology left behind by an interrupted write', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, { 'source.ts': 'export function run() { oldReference(); }\n' });
  const first = await scan({ root, packs: PACKS });
  const refs = path.join(first.out, REFS_INDEX_FILE);
  const topo = path.join(first.out, OUTPUT_FILES.topology);
  const oldRefs = fs.readFileSync(refs);
  const oldTopo = fs.readFileSync(topo);
  writeFiles(root, { 'source.ts': 'export function run() { updatedReferenceName(); }\n' });
  await scan({ root, packs: PACKS });
  fs.writeFileSync(refs, oldRefs);
  fs.writeFileSync(topo, oldTopo);
  fs.unlinkSync(path.join(first.out, TEXT_INDEX_META_FILE));
  const recovered = await scan({ root, packs: PACKS });
  assert.equal(recovered.topology.generatedAt, recovered.map.generatedAt);
  assert.deepEqual(lookupOccurrences(recovered.map, 'oldReference'), []);
  assert.deepEqual(lookupOccurrences(recovered.map, 'updatedReferenceName'), [{ file: 'source.ts', line: 1, kind: 'call' }]);
});

test('v2: reference lookup includes more than 400 occurrences and is stable after incremental scans', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'a.ts': 'export function a() { sharedReference(); }\n',
    'b.ts': Array.from({ length: 405 }, () => 'sharedReference();\n').join(''),
  });
  const first = await scan({ root, packs: PACKS });
  assert.equal(lookupOccurrences(first.map, 'sharedReference').length, 406);
  writeFiles(root, { 'a.ts': 'export function alpha() { sharedReference(); }\n' });
  const incremental = await scan({ root, packs: PACKS });
  const full = await scan({ root, packs: PACKS, full: true });
  assert.deepEqual(lookupOccurrences(incremental.map, 'sharedReference'), lookupOccurrences(full.map, 'sharedReference'));
});

test('v2: impact distinguishes static callers from same-file name matches and reports omissions', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'source.ts': [
      'export class First {',
      '  saveEntry() { return 1; }',
      '}',
      'export class Second { saveEntry() { return 2; } }',
      'export function invokeOther(s: Second) { return s.saveEntry(); }',
    ].join('\n'),
    'consumers.ts': 'import { First } from "./source";\n'
      + Array.from({ length: 14 }, (_, i) => `export function consume${i}(owner: First) { return owner.saveEntry(); }\n`).join(''),
  });
  const { map } = await scan({ root, packs: PACKS });
  const diffText = 'diff --git a/source.ts b/source.ts\n+++ b/source.ts\n@@ -2 +2 @@\n';
  const result = diffImpact(map, root, { diffText });
  const symbol = result.symbols.find(({ label }) => label === 'First.saveEntry');
  assert.ok(symbol);
  assert.equal(symbol.callers.length, 12);
  assert.equal(symbol.omittedCallers, 2);
  assert.ok(symbol.references.some(({ file, line, confidence }) => file === 'source.ts' && line === 5 && confidence === 'possible'));
  assert.match(renderDiffImpact(result), /\+2 more callers/);
});

test('v2: search reports total matches beyond its display cap and grep sees both folders', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/a/unrelated.ts': 'export function unrelated() {}\n',
    'src/b/target.ts': 'export function writeBackup() {}\n',
    'many.ts': Array.from({ length: 230 }, (_, i) => `export function repeatedSentinel${i}() {}\n`).join(''),
  });
  const { map } = await scan({ root, packs: PACKS });
  assert.ok(search(map, 'repeated sentinel', { limit: 1 }).totalMatches >= 230);
  const enriched = await preGrepEnrich({
    cwd: root,
    tool_name: 'Bash',
    tool_input: { command: 'rg writeBackup src/a src/b' },
  }, tempDir(), { tool: 'rg' });
  assert.match(enriched, /src\/b\/target\.ts/);
});

test('v2: read prefers source definitions and includes a requested line in a long declaration', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'a.test.ts': 'export function readSentinel() {}\n',
    'z.ts': 'export function readSentinel() {\n' + '  void 0;\n'.repeat(100) + '}\n',
  });
  const { map } = await scan({ root, packs: PACKS });
  assert.equal(readTarget(map, root, 'readSentinel').file, 'z.ts');
  assert.match(readTarget(map, root, 'z.ts:95', { maxLines: 20 }).code, /^95:/m);
  assert.throws(() => readTarget(map, root, 'z.ts:999'), /past the end/);
});

test('v2: workspace exports support string roots, condition roots, and repeating wildcard targets', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'app/index.ts': 'import { a } from "string-root";\nimport { b } from "condition-root";\nimport { c } from "wildcard-root/widget";\n',
    'packages/a/package.json': JSON.stringify({ name: 'string-root', exports: './src/actual.ts', main: 'src/index.ts' }),
    'packages/a/src/index.ts': 'export function a() {}',
    'packages/a/src/actual.ts': 'export function a() {}',
    'packages/b/package.json': JSON.stringify({ name: 'condition-root', exports: { import: './src/actual.ts' }, main: 'src/index.ts' }),
    'packages/b/src/index.ts': 'export function b() {}',
    'packages/b/src/actual.ts': 'export function b() {}',
    'packages/c/package.json': JSON.stringify({ name: 'wildcard-root', exports: { './*': './src/*/actual-*.ts' } }),
    'packages/c/src/widget/actual-widget.ts': 'export function c() {}',
  });
  const { map } = await scan({ root, packs: PACKS });
  assert.deepEqual(map.files.find(({ path }) => path === 'app/index.ts')?.imports.map(({ target }) => target), [
    'packages/a/src/actual.ts', 'packages/b/src/actual.ts', 'packages/c/src/widget/actual-widget.ts',
  ]);
});

test('v2: aliased default calls link to the local name, while promise receiver calls stay unlinked', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'api.ts': 'export default class Api { static connect() {} saveEntry() {} }\n',
    'work.ts': [
      'import { default as Api } from "./api";',
      'export function invokeStatic() { Api.connect(); }',
      'export function tryPromise(value: Promise<Api>) { value.saveEntry(); }',
      'export function tryReadonly(value: Readonly<Api>) { value.saveEntry(); }',
    ].join('\n'),
  });
  const { map } = await scan({ root, packs: PACKS });
  assert.match(renderFlow(impact(map, 'Api.connect')), /invokeStatic/);
  const callers = impact(map, 'Api.saveEntry').roots.flatMap((node) => node.children.map(({ label }) => label));
  assert.ok(callers.includes('tryReadonly'));
  assert.ok(!callers.includes('tryPromise'));
});

test('v2: unresolved workspace imports do not make unrelated tests into private symbol consumers', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'source.ts': 'function privateHelper() { return 1; }\n',
    'ghost/package.json': '{"name":"ghost"}',
    'ghost/unrelated.ts': 'export function unrelated() {}\n',
    'consumer.test.ts': 'import { unrelated } from "ghost";\nprivateHelper();\n',
  });
  const { map } = await scan({ root, packs: PACKS });
  const diffText = 'diff --git a/source.ts b/source.ts\n+++ b/source.ts\n@@ -1 +1 @@\n';
  const result = diffImpact(map, root, { diffText });
  assert.equal(result.symbols.length, 1);
  assert.deepEqual(result.affectedTests, []);
});

test('v2: using in a broken TypeScript class is a syntax error', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, { 'broken.ts': 'export class Broken { using foo }\n' });
  const { map } = await scan({ root, packs: PACKS });
  assert.ok(map.files[0].partial);
  assert.match(map.files[0].error ?? '', /Syntax error/);
});

test('v2: flow prints a single root for overloaded methods with the same symbol ID', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    'Lookup.cs': 'public class Lookup {\n  public void Run(int value) {}\n  public void Run(string value) {}\n}\n',
  });
  const { map } = await scan({ root, packs: PACKS });
  assert.equal(flow(map, 'Lookup.Run').roots.length, 1);
});
