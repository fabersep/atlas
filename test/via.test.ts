import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import type { CodeMap } from '../src/model.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { scan } from '../src/scan/scan.js';
import { tempDir, writeFiles } from './helpers.js';

/** `01/AC-59` to `01/AC-71`: a call goes through the import it names. */

async function project(files: Record<string, string>): Promise<CodeMap> {
  const root = tempDir();
  writeFiles(root, files);
  return (await scan({ root, out: path.join(tempDir(), 'out'), packs: PACKS })).map;
}

const flowText = (map: CodeMap, symbol: string) => renderFlow(flow(map, symbol));
const impactText = (map: CodeMap, symbol: string) => renderFlow(impact(map, symbol));
const reaches = (map: CodeMap, from: string) => flowText(map, from).split('\n').slice(1).join('\n');

test('01/AC-59 a Python call goes to the module it names, also after a rescan', async () => {
  const root = tempDir();
  writeFiles(root, {
    'a.py': 'def create(): pass\n',
    'b.py': 'def create(): pass\n',
    'use.py': 'import a\nfrom b import create as make\ndef first():\n    a.create()\ndef second():\n    make()\n',
  });
  const out = path.join(tempDir(), 'out');
  const before = flowText((await scan({ root, out, packs: PACKS })).map, 'first');
  const map = (await scan({ root, out, packs: PACKS })).map;
  assert.equal(flowText(map, 'first'), before);
  assert.match(reaches(map, 'first'), /create \(a\.py/);
  assert.ok(!reaches(map, 'first').includes('b.py'));
  assert.match(reaches(map, 'second'), /create \(b\.py/);
  assert.ok(!reaches(map, 'second').includes('a.py'));
  assert.match(impactText(map, 'a.py#create'), /calls── first /);
  assert.ok(!impactText(map, 'a.py#create').includes('second'));
  assert.match(impactText(map, 'b.py#create'), /calls── second /);
  assert.ok(!impactText(map, 'b.py#create').includes('first'));
});

test('01/AC-60, 01/AC-65 a Python function imported from a package links to no project function', async () => {
  const map = await project({
    'mine.py': 'def render(): pass\ndef get(): pass\n',
    'use.py': 'from vendor import render\nimport vendor\nfrom vendor import get\ndef run():\n    render()\n    vendor.render()\n',
  });
  assert.equal(reaches(map, 'run'), '');
  assert.ok(!impactText(map, 'mine.py#render').includes('run'));
});

test('01/AC-65 a Python call through an external import keeps its boundary and links to no project function', async () => {
  const map = await project({
    'mine.py': 'def get(url): pass\ndef query(text): pass\n',
    'use.py': 'import requests\nfrom vendor import db\ndef fetch():\n    requests.get("x")\ndef read():\n    db.query("x")\n',
  });
  assert.match(reaches(map, 'fetch'), /requests\.get\(\) \[http\]/);
  assert.match(reaches(map, 'read'), /db\.query\(\) \[db\]/);
  for (const name of ['get', 'query']) assert.ok(!impactText(map, `mine.py#${name}`).includes('use.py'));
});

test('01/AC-65 a call through a built-in import keeps its boundary and links to no project function', async () => {
  const map = await project({
    'mine.ts': 'export function readFile() {}\n',
    'use.ts': "import * as fs from 'node:fs';\nexport function load() { fs.readFile('x'); }\n",
  });
  assert.match(reaches(map, 'load'), /readFile\(\) \[fs\]/);
  assert.ok(!reaches(map, 'load').includes('mine.ts'));
});

test('01/AC-62 a named import never links to a top-level function of the module', async () => {
  const map = await project({ 'b.ts': 'export { Repo } from "./impl";\nexport function lookup() {}\n', 'impl.ts': 'export class Repo {}\n', 'use.ts': "import { Repo } from './b';\nexport function run() { Repo.lookup(); }\n" });
  assert.equal(reaches(map, 'run'), '');
});

test('01/AC-62 a namespace call reaches the function of the module, also when a class has the name of the namespace', async () => {
  const map = await project({
    'a.ts': 'export function create() {}\nexport function open() {}\nexport class Repo { static create() {} }\n',
    'use.ts': "import * as Repo from './a';\nexport function both() { Repo.create(); }\nexport function lacking() { Repo.open(); }\n",
  });
  assert.match(reaches(map, 'both'), /▶ create \(a\.ts/);
  assert.match(reaches(map, 'lacking'), /▶ open \(a\.ts/);
});

test('01/AC-60 dotted imports under one package keep their own module', async () => {
  const map = await project({
    'pkg/__init__.py': '', 'pkg/a.py': 'def create(): pass\n', 'pkg/b.py': 'def create(): pass\n',
    'use.py': 'import pkg.a\nimport pkg.b\ndef first():\n    pkg.a.create()\ndef second():\n    pkg.b.create()\n',
  });
  assert.match(reaches(map, 'first'), /create \(pkg\/a\.py/);
  assert.match(reaches(map, 'second'), /create \(pkg\/b\.py/);
});

test('01/AC-61 a Python class imported from a package links to no project class', async () => {
  const map = await project({
    'mine.py': 'class Client:\n    def __init__(self): pass\n    def connect(self): pass\n',
    'use.py': 'from vendor import Client\ndef run():\n    Client()\n    Client.connect()\n',
  });
  assert.equal(reaches(map, 'run'), '');
  assert.ok(!impactText(map, 'Client.connect').includes('run'));
});

test('01/AC-61 a Python class imported from a project file is found in that file', async () => {
  const map = await project({
    'a.py': 'class Client:\n    def connect(self): pass\n',
    'b.py': 'class Client:\n    def connect(self): pass\n',
    'use.py': 'from a import Client\ndef run():\n    Client.connect()\n    Client()\n',
  });
  assert.match(reaches(map, 'run'), /Client\.connect \(a\.py/);
  assert.ok(!reaches(map, 'run').includes('b.py'));
});

test('01/AC-62 TypeScript calls go through the import they name', async () => {
  const map = await project({
    'a.ts': 'export function create() {}\nexport class Repo { static lookup() {} }\n',
    'b.ts': 'export function create() {}\nexport class Repo { static lookup() {} }\n',
    'mine.ts': 'export function render() {}\nexport class Client { static connect() {} }\n',
    'use.ts': [
      "import * as a from './a';", "import { create } from './b';", "import { Repo } from './b';",
      "import { render } from 'vendor';", "import { Client } from 'vendor';",
      'export function viaNamespace() { a.create(); }', 'export function viaName() { create(); }',
      'export function viaClass() { Repo.lookup(); }', 'export function external() { render(); Client.connect(); }', '',
    ].join('\n'),
  });
  assert.match(reaches(map, 'viaNamespace'), /create \(a\.ts/);
  assert.ok(!reaches(map, 'viaNamespace').includes('b.ts'));
  assert.match(reaches(map, 'viaName'), /create \(b\.ts/);
  assert.match(reaches(map, 'viaClass'), /Repo\.lookup \(b\.ts/);
  assert.equal(reaches(map, 'external'), '');
  const callers = (symbol: string) => ['viaNamespace', 'viaName', 'viaClass', 'external'].filter((c) => impactText(map, symbol).includes(`── ${c} `));
  assert.deepEqual(['a.ts#create', 'b.ts#create', 'a.ts#Repo.lookup', 'b.ts#Repo.lookup', 'mine.ts#render', 'mine.ts#Client.connect'].map(callers), [['viaNamespace'], ['viaName'], [], ['viaClass'], [], []]);
});

test('01/AC-63 a re-exported name and a call without via keep the name lookup', async () => {
  const map = await project({
    'pkg/__init__.py': 'from .impl import build\n',
    'pkg/impl.py': 'def build(): pass\n',
    'use.py': 'from pkg import build\ndef run():\n    build()\n',
  });
  assert.match(reaches(map, 'run'), /build \(pkg\/impl\.py/);
  for (const file of map.files) for (const s of file.symbols) for (const c of s.calls ?? []) delete c.via;
  assert.match(reaches(map, 'run'), /build \(pkg\/impl\.py/);
});

test('01/AC-66 an unresolved import, a class without the method and one name in several files link to nothing', async () => {
  const map = await project({
    'a.py': 'class Client:\n    def other(self): pass\ndef create(): pass\n',
    'b.py': 'class Client:\n    def connect(self): pass\ndef create(): pass\n',
    'only.py': 'def helper(): pass\n',
    'use.py': 'from .missing import helper\nfrom a import Client\nfrom a import create\n\ndef unresolved():\n    helper()\ndef lacking():\n    Client.connect()\n',
    'many.py': 'from . import a, b\ndef both():\n    a.create()\n',
  });
  assert.equal(reaches(map, 'unresolved'), '');
  assert.equal(reaches(map, 'lacking'), '');
  assert.equal(reaches(map, 'both'), '');
});

test('07/GAP-02 a call through an absolute import of a module outside the file folders links', async () => {
  const map = await project({ 'src/shop/__init__.py': '', 'src/shop/services.py': 'def create(): pass\n', 'script.py': 'from shop import services\ndef run():\n    services.create()\n' });
  assert.match(reaches(map, 'run'), /create \(src\/shop\/services\.py/);
});

test('01/AC-67 an import inside a Python function counts only in that function', async () => {
  const map = await project({
    'a.py': 'def create(): pass\nclass Store:\n    def save(self): pass\n',
    'b.py': 'def create(): pass\nclass Other:\n    def save(self): pass\n',
    'use.py': [
      'from a import create', 'def outer():', '    create()', 'def local():', '    from b import create', '    create()',
      'def external():', '    from vendor import create', '    create()', 'def around():', '    from b import create', '    def inner(): create()',
      'class Service:', '    def __init__(self):', '        from a import Store', '        self.store = Store()', '    def run(self): self.store.save()', '',
    ].join('\n'),
  });
  assert.match(reaches(map, 'outer'), /create \(a\.py/);
  assert.match(reaches(map, 'local'), /create \(b\.py/);
  assert.equal(reaches(map, 'external'), '');
  assert.match(reaches(map, 'around'), /create \(b\.py/);
  assert.match(reaches(map, 'Service.run'), /Store\.save \(a\.py/);
});

test('01/AC-68 a method of an imported object links to no function, a function of an imported submodule does', async () => {
  const map = await project({
    'app/__init__.py': '', 'app/services.py': 'from . import tools\nfrom .loop import again\nclient = make()\ndef render(): pass\n', 'app/loop.py': 'from .services import again\n', 'app/client.py': 'client = make()\ndef send(): pass\n',
    'app/tools.py': 'def refresh(): pass\n',
    'app/inside.py': 'from .services import client\ndef near():\n    client.render()\n    client.refresh()\n',
    'script.py': 'from app.services import client\nfrom app.client import client as same\nfrom app import tools\ndef far():\n    client.render()\n    client.refresh()\n    same.send()\ndef module():\n    tools.refresh()\n',
    'both.py': 'from app.services import client, render\ndef mixed():\n    client.render()\ndef function():\n    render()\n',
    'passed.py': 'from app.services import tools, again\ndef passed_on():\n    tools.refresh()\n    again.refresh()\n',
  });
  assert.equal(reaches(map, 'mixed'), '');
  assert.match(reaches(map, 'function'), /render \(app\/services\.py/);
  assert.match(reaches(map, 'passed_on'), /refresh \(app\/tools\.py/);
  assert.equal(reaches(map, 'near'), '');
  assert.equal(reaches(map, 'far'), '');
  assert.match(reaches(map, 'module'), /refresh \(app\/tools\.py/);
});

const MONOREPO = {
  'packages/shared/package.json': '{ "name": "@org/shared", "main": "dist/index.js" }',
  'packages/shared/src/orders.ts': 'export function createOrder() {}\nexport class Client { static connect() {} }\n',
  'packages/shared/src/vendor.ts': 'export function render() {}\n',
};

test('01/AC-69 a call through a package of the project itself keeps the name lookup, an external one links to nothing', async () => {
  const map = await project({
    ...MONOREPO,
    'packages/api/package.json': '{ "name": "@org/api", "dependencies": { "@org/shared": "*", "vendor": "1" } }',
    'packages/api/src/use.ts': "import { createOrder, Client } from '@org/shared';\nimport { createOrder as other } from '@org/shared/sub';\nimport { render } from 'vendor';\nexport function own() { createOrder(); Client.connect(); }\nexport function external() { render(); }\n",
  });
  assert.match(impactText(map, 'createOrder'), /calls── own /);
  assert.match(impactText(map, 'Client.connect'), /calls── own /);
  assert.equal(reaches(map, 'external'), '');
  assert.deepEqual(map.files.find((f) => f.path === 'packages/api/src/use.ts')!.imports.map((i) => [i.package, i.own]), [['@org/shared', true], ['@org/shared', true], ['vendor', undefined]]);
});

test('01/AC-70 an alias of the nearest tsconfig leads to its file, also through a relative extends', async () => {
  const util = 'export function format() {}\n';
  const use = (name: string) => `import { format } from '@/util';\nexport function ${name}() { format(); }\n`;
  const map = await project({
    'tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "#root/*": ["lib/*"] } } }',
    'lib/util.ts': util, 'packages/c/use.ts': "import { format } from '#root/util';\nexport function inC() { format(); }\n",
    'packages/a/tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"], "*": ["./types/*"], "vue": ["./node_modules/vue"] } } }',
    'packages/a/src/util.ts': util, 'packages/a/src/deep/use.ts': `import { ref } from 'vue';\nimport { z } from 'zod';\nimport { gone } from '@/gone';\n${use('inA')}`,
    'packages/b/tsconfig.json': '{ "extends": ["./config/base"] }', 'packages/b/config/base.json': '{ "extends": "./base.json", "compilerOptions": { "paths": { "@/*": ["../src/*"] } } }',
    'packages/b/src/util.ts': util, 'packages/b/src/use.ts': use('inB'),
    'broken/tsconfig.json': '{ "compilerOptions": ', 'broken/package.json': '{ "name": ', 'broken/use.ts': "import { x } from '@/x';\n",
    'odd/tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": null, "~/*": "./src/*" } } }', 'odd/use.ts': "import { x } from '@/x';\n",
  });
  assert.match(reaches(map, 'inA'), /format \(packages\/a\/src\/util\.ts/);
  assert.match(reaches(map, 'inB'), /format \(packages\/b\/src\/util\.ts/);
  assert.match(reaches(map, 'inC'), /format \(lib\/util\.ts/);
  assert.deepEqual(map.files.find((f) => f.path === 'packages/a/src/deep/use.ts')!.imports.map((i) => i.kind), ['package', 'package', 'unresolved', 'file']);
});

test('01/AC-71 a Python import of a sibling package of the project keeps the name lookup', async () => {
  const map = await project({
    'libs/shared/shared/__init__.py': '', 'libs/shared/shared/orders.py': 'session = make()\ndef create_order(): pass\ndef refresh(): pass\n',
    'app/integrations/__init__.py': '', 'app/integrations/stripe.py': 'def charge(): pass\n',
    'app/main.py': 'from shared.orders import create_order, session\nfrom stripe import charge\ndef own():\n    create_order()\ndef on_object():\n    session.refresh()\ndef external():\n    charge()\n',
  });
  assert.match(impactText(map, 'create_order'), /calls── own /);
  assert.equal(reaches(map, 'on_object'), '');
  assert.equal(reaches(map, 'external'), '');
});

test('01/AC-70 an exact alias stands for one specifier, and the most specific pattern wins', async () => {
  const make = 'export function make() {}\n';
  const map = await project({
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@org/one": ["./one.ts"], "@/*": ["./general/*"], "@/near/*": ["./near/*"] } } }',
    'one.ts': make, 'general/near/x.ts': make, 'near/x.ts': make,
    'use.ts': "import { make } from '@org/one';\nimport { a } from '@org/one-extra';\nimport { b } from '@org/one/sub';\nimport { c } from '@/near/x';\n",
  });
  assert.deepEqual(map.files.find((f) => f.path === 'use.ts')!.imports.map((i) => i.target ?? i.package), ['one.ts', '@org/one-extra', '@org/one', 'near/x.ts']);
});

test('01/AC-70 an alias reaches a file whose name holds dollar signs', async () => {
  const map = await project({
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
    'src/$$id.ts': 'export function load() {}\n', 'other/load.ts': 'export function load() {}\n',
    'use.ts': "import { load } from '@/$$id';\nexport function run() { load(); }\n",
  });
  assert.match(reaches(map, 'run'), /load \(src\/\$\$id\.ts/);
});

test('01/AC-70 a manifest that can no longer be read does not stop a rescan', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const root = tempDir();
  writeFiles(root, { 'package.json': '{ "name": "mine" }', 'use.ts': "import { x } from 'vendor';\n" });
  const out = path.join(tempDir(), 'out');
  await scan({ root, out, packs: PACKS });
  fs.chmodSync(path.join(root, 'package.json'), 0o000);
  const { map } = await scan({ root, out, packs: PACKS });
  assert.equal(map.files.find((f) => f.path === 'use.ts')!.imports[0].kind, 'package');
});
