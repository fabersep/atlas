import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import type { CodeMap } from '../src/model.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { scan } from '../src/scan/scan.js';
import { tempDir, writeFiles } from './helpers.js';

/** `01/AC-59` to `01/AC-66`: a call goes through the import it names. */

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
  assert.ok(!impactText(map, 'a.py#create').includes('second'));
});

test('01/AC-60, 01/AC-65 a Python function imported from a package links to no project function', async () => {
  const map = await project({
    'mine.py': 'def render(): pass\ndef get(): pass\n',
    'use.py': 'from vendor import render\nimport vendor\nfrom vendor import get\ndef run():\n    render()\n    vendor.render()\n',
  });
  assert.equal(reaches(map, 'run'), '');
  assert.ok(!impactText(map, 'mine.py#render').includes('run'));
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
