import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { MAX_ANSWER_TOKENS } from '../src/mcp/fit.js';
import { McpHandler } from '../src/mcp/server.js';
import { impact, renderFlow } from '../src/queries/flow.js';
import { search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { estimateTokens } from '../src/tokens.js';
import { tempDir, writeFiles } from './helpers.js';

async function project(files: Record<string, string>) {
  const root = tempDir();
  writeFiles(root, { '.git/HEAD': '', ...files });
  return { root, map: (await scan({ root, packs: PACKS })).map };
}

type Map = Awaited<ReturnType<typeof project>>['map'];
const callers = (map: Map, symbol: string) => impact(map, symbol, { depth: 1 }).roots.flatMap((r) => r.children.map((c) => c.label)).sort();

test('01/AC-72 TypeScript: a call on a typed parameter or local variable links to the method', async () => {
  const { map } = await project({
    'a.ts': 'export class Store { save(): void {} find(): void {} }\nexport class Other { save(): void {} }\n',
    'b.ts': [
      "import type { Store } from './a.js';",
      "import { Store as Renamed, Other } from './a.js';",
      'export function param(store: Store): void { store.save(); store.find(); }',
      'export const arrow = (store: Store, n?: number) => store.save();',
      "export function closure(app: any, store?: Store): void { app.on('x', () => { store.save(); }); }",
      'export function created(): void { const s = new Store(); s.save(); }',
      'export function annotated(x: any): void { const s: Store = x; s.save(); }',
      'export function other(store: Other): void { store.save(); }',
      'export function twoTypes(a: any): void { { const s = new Store(); s.save(); } { const s = new Other(); s.save(); } }',
    ].join('\n'),
  });
  assert.deepEqual(callers(map, 'Store.save'), ['annotated', 'arrow', 'closure', 'created', 'param']);
  assert.deepEqual(callers(map, 'Store.find'), ['param'], 'a collection method name counts when the type is known');
  assert.deepEqual(callers(map, 'Other.save'), ['other']);
});

test('01/AC-72 TypeScript: a call on what a container returns for a class links to that class', async () => {
  const { map } = await project({
    'a.ts': 'export class Store { save(): void {} }\n',
    'b.ts': "import { Container } from 'typedi';\nimport { Store } from './a.js';\nexport async function run() { await Container.get(Store).save(); }\n",
  });
  assert.deepEqual(callers(map, 'Store.save'), ['run']);
});

test('01/AC-72 TypeScript: a type from a package or a global one never links to a project class of that name', async () => {
  const { map } = await project({
    'a.ts': 'export class Request { json(): void {} }\nexport class Client { send(): void {} }\n',
    'b.ts': "import { Client } from 'vendor';\nexport function one(request: Request): void { request.json(); }\nexport function two(client: Client): void { client.send(); }\n",
  });
  assert.deepEqual(callers(map, 'Request.json'), []);
  assert.deepEqual(callers(map, 'Client.send'), []);
});

test('01/AC-72 Dart and C#: typed parameters, locals and loop variables link; a local hides a field of the same name', async () => {
  const { map } = await project({
    'a.dart': 'class Store { void save() {} }\nclass Other { void save() {} }\n',
    'b.dart': [
      "import 'a.dart';",
      'void param(Store store, {Other? other}) { store.save(); }',
      'void created() { final s = Store(); s.save(); }',
      'void typed() { Store s = make(); s.save(); }',
      'void loop(List<Store> all) { for (final Store s in all) { s.save(); } }',
      'class Holder { final Store store; void hidden() { final store = Other(); store.save(); } void field() { store.save(); } }',
    ].join('\n'),
  });
  assert.deepEqual(callers(map, 'Store.save'), ['Holder.field', 'created', 'loop', 'param', 'typed']);
  assert.deepEqual(callers(map, 'Other.save'), ['Holder.hidden']);

  const cs = await project({
    'A.cs': 'namespace A;\npublic class Store { public void Save() {} }\npublic class Use {\n  public void Param(Store store) { store.Save(); }\n  public void Created() { var s = new Store(); s.Save(); }\n  public void Typed() { Store s = Make(); s.Save(); }\n  public void Loop(Store[] all) { foreach (Store s in all) { s.Save(); } }\n}\n',
  });
  assert.deepEqual(callers(cs.map, 'Store.Save'), ['Use.Created', 'Use.Loop', 'Use.Param', 'Use.Typed']);
});

test('01/AC-72 a local of unknown type or a member of another object never takes the type of a field', async () => {
  const { map } = await project({
    'a.dart': 'class Store { void save() {} }\nclass Holder { final Store store; void hidden(dynamic store) { store.save(); } void other(dynamic d) { d.store.save(); } void own() { store.save(); this.store.save(); } }\n',
    'A.cs': 'public class CsStore { public void Save() {} }\npublic class CsHolder { private readonly CsStore store; public void Hidden() { var store = Make(); store.Save(); } public void Other(dynamic d) { d.store.Save(); } public void Own() { store.Save(); } }\n',
    'a.ts': 'export class TsStore { put(): void {} }\nexport class TsHolder { private store: TsStore; hidden(store: any): void { store.put(); } other(d: any): void { d.store.put(); } two(): void { { const store = new TsStore(); store.put(); } { const store = new Map(); store.put(); } } own(): void { this.store.put(); } }\n',
  });
  const possible = (symbol: string) => (impact(map, symbol).possibleCallers ?? []).map((c) => c.label).sort();
  assert.deepEqual(callers(map, 'Store.save'), ['Holder.own']);
  assert.deepEqual(possible('Store.save'), ['Holder.hidden', 'Holder.other']);
  assert.deepEqual(callers(map, 'CsStore.Save'), ['CsHolder.Own']);
  assert.deepEqual(possible('CsStore.Save'), ['CsHolder.Hidden', 'CsHolder.Other']);
  assert.deepEqual(callers(map, 'TsStore.put'), ['TsHolder.own']);
  assert.deepEqual(possible('TsStore.put'), ['TsHolder.hidden', 'TsHolder.other', 'TsHolder.two']);
});

test('01/AC-72 a name declared in a closure counts only inside it', async () => {
  const { map } = await project({
    'a.ts': 'export class Store { saveAll(): void {} dropAll(): void {} }\nexport function run(store: Store, xs: any[]) { store.saveAll(); xs.forEach(store => store.dropAll()); xs.forEach(({ store }) => store.dropAll()); for (const x of xs) x.dropAll(); }\n',
    'A.cs': 'public class S1 { public void Save() {} }\npublic class S2 { public void Save() {} }\npublic class User { readonly S1 store; void Run(List<S2> xs) { store.Save(); xs.ForEach((S2 store) => store.Save()); } }\n',
    'a.dart': 'class D1 { void save() {} }\nclass D2 { void save() {} }\nclass Page { final D1 store; void run(xs) { store.save(); xs.forEach((D2 store) { store.save(); }); } void plain(xs) { xs.forEach((store) => store.save()); } }\n',
  });
  assert.deepEqual(callers(map, 'Store.saveAll'), ['run']);
  assert.deepEqual(callers(map, 'Store.dropAll'), []);
  assert.deepEqual([callers(map, 'S1.Save'), callers(map, 'S2.Save')], [['User.Run'], ['User.Run']]);
  assert.deepEqual([callers(map, 'D1.save'), callers(map, 'D2.save')], [['Page.run'], ['Page.run']]);
});

test('01/AC-73 impact names the callers it cannot link, and an empty answer is not read as "no callers"', async () => {
  const { map } = await project({
    'a.ts': 'export class Store { save(): void {} alone(): void {} }\nexport function save(): void {}\n',
    'b.ts': "import type { Deps } from './deps.js';\nexport function viaDeps(deps: Deps): void { deps.store.save(); }\n",
    'deps.ts': "import type { Store } from './a.js';\nexport interface Deps { store: Store }\n",
  });
  const text = (symbol: string) => renderFlow(impact(map, symbol));
  assert.match(text('Store.save'), /Possible callers \(same name, the type they call it on is not known\): viaDeps \(b\.ts:2\)/);
  assert.match(text('Store.alone'), /No callers found\. Calls at the top level of a file, and test files unless included, are not listed/);
  assert.doesNotMatch(text('a.ts#save'), /viaDeps/, 'a call on an object is not a call of a function');

  const chained = await project({
    'a.dart': 'class Notifier { void saveName() {} void setAll() {} }\nvoid tap(ref) { ref.read(provider.notifier).saveName(); }\nvoid both(ref) { ref.a(1).b(2).setAll(3); }\n',
    'a.ts': 'export class Repo { loadAll(): void {} min(): void {} }\n',
    'b.ts': "import { make } from '@missing/alias';\nimport { Repo } from './missing.js';\nexport function chain(): void { make().loadAll(); z.string().min(1); }\nexport function alias(repo: Repo): void { repo.loadAll(); }\n",
  });
  const possible = (symbol: string) => (impact(chained.map, symbol).possibleCallers ?? []).map((c) => c.label);
  assert.deepEqual(possible('Notifier.saveName'), ['tap']);
  assert.deepEqual(possible('Notifier.setAll'), ['both']);
  assert.deepEqual(possible('Repo.loadAll').sort(), ['alias', 'chain'], 'also through an import that resolves to nothing');
  assert.deepEqual(possible('Repo.min'), [], 'one-word names in a chain are mostly builders');
  assert.ok(!search(chained.map, 'tap').hits[0].calls?.some((c) => c.includes('()')), 'search does not show them');

  const many = await project({
    'a.ts': 'export class Store { save(): void {} }\n',
    'b.ts': Array.from({ length: 9 }, (_, i) => `export function f${i}(d: any): void { d.save(); }`).join('\n'),
  });
  const result = impact(many.map, 'Store.save');
  assert.equal(result.possibleCallers?.length, 9);
  assert.match(renderFlow(result), /f5 \(b\.ts:6\), \+3 more$/);
});

test('01/AC-74 MCP answers stay under the limit on a large project and say what they leave out', async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 12; j++) files[`src/area${i}/part${j}/a-rather-long-folder-name-for-a-test/file.ts`] = `export function work${i}x${j}(): void {}\n`;
  }
  const calls = Object.keys(files).map((f, n) => ({ n, f }));
  const names = calls.map(({ f }) => f.replace(/^src\/area(\d+)\/part(\d+).*$/, 'work$1x$2'));
  files['src/hub.ts'] = `${calls.map(({ f }, n) => `import { ${names[n]} } from './${f.slice(4, -3)}.js';`).join('\n')}\nexport class Hub {\n  all(): void { ${names.map((n) => `${n}();`).join(' ')} }\n  again(): void { this.all(); }\n  third(): void { this.again(); }\n}\n`;
  const { root } = await project(files);
  const server = new McpHandler({ root });
  const ask = async (tool: string, args: Record<string, unknown>) => (await server.callTool(tool, args)).content[0].text;

  const map = await ask('map', { zoom: 0 });
  assert.match(map, /area39\//, 'every top folder is still there');
  assert.match(map, /deeper folders left out/);
  const flow = await ask('flow', { symbol: 'Hub' });
  assert.match(flow, /shown to depth 1 of 4|more lines left out/);
  const neighborhood = await ask('neighborhood', { files: ['src/hub.ts'] });
  assert.match(neighborhood, /more lines left out .*list=true/);
  for (const answer of [map, flow, neighborhood]) assert.ok(estimateTokens(answer) <= MAX_ANSWER_TOKENS + 60, String(estimateTokens(answer)));

  const small = await ask('map', { zoom: 0, folder: 'src/area1' });
  assert.doesNotMatch(small, /left out/);
});

test('01/AC-74 a very wide project keeps its folders, and other cut answers keep what matters', async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 900; i++) files[`folder-with-a-long-name-${i}/deep/file${i}.ts`] = `import { target } from '../../target.js';\nexport function caller${i}(): void { target(); }\n`;
  const { root } = await project({ ...files, 'target.ts': 'export function target(): void {}\n' });
  const server = new McpHandler({ root });
  const ask = async (tool: string, args: Record<string, unknown>) => (await server.callTool(tool, args)).content[0].text;

  const map = await ask('map', { zoom: 0 });
  assert.match(map, /more lines left out/);
  assert.doesNotMatch(map, /deep\//, 'folders of the first level only');
  const impactText = await ask('impact', { symbol: 'target' });
  assert.match(impactText, /caller0 .*[^]*more lines left out .*Class\.method/);
  const brief = await ask('brief', { files: Object.keys(files) });
  assert.match(brief, /more lines left out .*fewer files/);
  const health = await ask('health', { maxFileLines: 1, maxFunctionLines: 100, hardFunctionLines: 200, maxNestingDepth: 5, minDuplicateLines: 50 });
  assert.match(health, /^\{\s+"totals"/);
  assert.match(health, /more lines left out/);
  for (const answer of [map, impactText, brief, health]) assert.ok(estimateTokens(answer) <= MAX_ANSWER_TOKENS, String(estimateTokens(answer)));
  assert.ok(estimateTokens(await ask('neighborhood', { files: ['target.ts'], budget: 9000 })) > MAX_ANSWER_TOKENS, 'a larger budget raises the limit');
});

test('01/AC-75 search puts the class of the searched name before the fields that hold it', async () => {
  const { map } = await project({
    'a.ts': "import type { OrderService } from './z.js';\nexport interface Context { orderService: OrderService }\nexport class Page { constructor(private readonly orderService: OrderService) {} open(): void { this.orderService.place(); } }\n",
    'z.ts': 'export class OrderService { place(): void {} }\n',
  });
  assert.equal(search(map, 'OrderService').hits[0].label, 'OrderService');
});
