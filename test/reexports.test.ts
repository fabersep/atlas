import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import type { CodeMap } from '../src/model.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { scan } from '../src/scan/scan.js';
import { tempDir, writeFiles } from './helpers.js';

/** `01/AC-79` to `01/AC-82`: a call through a file that passes a name on (`index.ts`, `__init__.py`). */

async function project(files: Record<string, string>): Promise<CodeMap> {
  const root = tempDir();
  writeFiles(root, files);
  return (await scan({ root, out: path.join(tempDir(), 'out'), packs: PACKS })).map;
}

const reaches = (map: CodeMap, from: string) => renderFlow(flow(map, from)).split('\n').slice(1).join('\n');
const possible = (map: CodeMap, symbol: string) => (impact(map, symbol).possibleCallers ?? []).map((c) => c.label);
const lines = (...text: string[]) => `${text.join('\n')}\n`;

const TS_CLIENT = 'export class Client { static ping() {}\n  send() {} }\nexport function create() {}\n';
const PY_CLIENT = 'class Client:\n    def __init__(self): pass\n    @staticmethod\n    def ping(): pass\ndef create(): pass\n';

test('01/AC-79 a TypeScript name passed on by one or two index files links to the file it comes from', async () => {
  const use = (from: string, suffix: string) => lines(
    `import { Client, create } from '${from}';`,
    `export function bare${suffix}() { create(); }`, `export function onClass${suffix}() { Client.ping(); }`,
  );
  const typed = (from: string, suffix: string) => lines(`import type { Client } from '${from}';`, `export function typed${suffix}(c: Client) { c.send(); }`);
  const map = await project({
    'alpha/client.ts': TS_CLIENT, 'pay/client.ts': TS_CLIENT, 'pay/index.ts': "export * from './client';\n", 'api/index.ts': "export { Client, create } from '../pay';\n",
    'one.ts': use('./pay', 'One'), 'two.ts': use('./api', 'Two'), 'typedOne.ts': typed('./pay', 'One'), 'typedTwo.ts': typed('./api', 'Two'),
  });
  for (const [prefix, target] of [['bare', 'create'], ['onClass', 'Client.ping'], ['typed', 'Client.send']]) {
    for (const suffix of ['One', 'Two']) {
      const text = reaches(map, prefix + suffix);
      assert.ok(text.includes(`${target} (pay/client.ts`), `${prefix}${suffix}: ${text}`);
      assert.ok(!text.includes('alpha/'), text);
    }
  }
});

test('01/AC-79 a Python name passed on by a package links to the module it comes from', async () => {
  const map = await project({
    'alpha/__init__.py': '', 'alpha/client.py': PY_CLIENT, 'pay/client.py': PY_CLIENT, 'pay/__init__.py': 'from .client import Client, create\n',
    'use.py': 'from pay import Client, create\ndef bare():\n    create()\ndef construct():\n    Client()\ndef on_class():\n    Client.ping()\n',
  });
  for (const [from, target] of [['bare', 'create'], ['construct', 'Client.__init__'], ['on_class', 'Client.ping']]) {
    const text = reaches(map, from);
    assert.ok(text.includes(`${target} (pay/client.py`), `${from}: ${text}`);
    assert.ok(!text.includes('alpha/'), text);
  }
});

test('01/AC-80 a re-exported name that no imported file defines links to nothing and stays a possible caller', async () => {
  const map = await project({
    'builtins.ts': 'export const { isArray } = Array;\n', 'impl.ts': 'export function make() {}\n', 'renamed.ts': "export { make as create } from './impl';\n",
    'other.ts': 'export function isArray() {}\nexport function create() {}\n',
    'use.ts': "import { isArray } from './builtins';\nimport { create } from './renamed';\nexport function run() { isArray(); create(); }\n",
  });
  assert.equal(reaches(map, 'run'), '');
  for (const name of ['isArray', 'create']) {
    assert.deepEqual(impact(map, `other.ts#${name}`).roots[0].children, []);
    assert.deepEqual(possible(map, `other.ts#${name}`), ['run']);
  }
});

test('01/AC-81 a name passed on from a package of the project itself links only when one file defines it', async () => {
  const map = await project({
    'packages/shared/package.json': '{ "name": "@org/shared", "main": "dist/index.js" }',
    'packages/shared/src/a.ts': 'export function parse() {}\nexport function format() {}\nexport class Reader { static open() {} }\nexport class Writer { static open() {} }\n',
    'packages/other/src/b.ts': 'export function format() {}\nexport class Writer { static open() {} }\n',
    'packages/api/package.json': '{ "name": "@org/api", "dependencies": { "@org/shared": "*" } }',
    'packages/api/src/shared.ts': "export { parse, format, Reader, Writer } from '@org/shared';\n",
    'packages/api/src/use.ts': lines(
      "import { parse, format, Reader, Writer } from './shared';",
      'export function unique() { parse(); }', 'export function uniqueClass() { Reader.open(); }', 'export function several() { format(); Writer.open(); }',
    ),
  });
  assert.match(reaches(map, 'unique'), /parse \(packages\/shared\/src\/a\.ts/);
  assert.match(reaches(map, 'uniqueClass'), /Reader\.open \(packages\/shared\/src\/a\.ts/);
  assert.equal(reaches(map, 'several'), '');
});

test('01/AC-82 several candidates, a long chain, a missing method and a circle link to nothing', async () => {
  const pass = (to: string) => `export * from '${to}';\n`;
  const map = await project({
    'both/a.ts': 'export function create() {}\n', 'both/b.ts': 'export function create() {}\n', 'both/index.ts': pass('./a') + pass('./b'),
    'c0.ts': pass('./c1'), 'c1.ts': pass('./c2'), 'c2.ts': pass('./c3'), 'c3.ts': pass('./c4') + 'export function near() {}\n', 'c4.ts': pass('./c5') + 'export function edge() {}\n', 'c5.ts': 'export function far() {}\n',
    'bare/client.ts': 'export class Bare { static other() {} }\n', 'bare/index.ts': pass('./client'), 'else.ts': 'export class Bare { static lacking() {} }\nexport function missing() {}\n',
    'x.ts': pass('./y'), 'y.ts': pass('./x'),
    'use.ts': lines(
      "import { create } from './both';", "import { far, edge } from './c0';", "import { Bare } from './bare';", "import { missing } from './x';",
      'export function several() { create(); }', 'export function tooFar() { far(); }', 'export function lastStep() { edge(); }', 'export function lacks() { Bare.lacking(); }', 'export function circle() { missing(); }',
    ),
  });
  for (const from of ['several', 'tooFar', 'lacks', 'circle']) assert.equal(reaches(map, from), '', from);
  assert.match(reaches(map, 'lastStep'), /edge \(c4\.ts/);
  assert.deepEqual(impact(map, 'both/a.ts#create').roots[0].children, []);
  assert.deepEqual(possible(map, 'both/a.ts#create'), ['several']);
  assert.deepEqual(possible(map, 'else.ts#Bare.lacking'), []);
});

test('01/AC-82 a Python import counts only for the names it takes', async () => {
  const map = await project({
    'pkg/first.py': 'def foo(): pass\ndef make(): pass\n', 'pkg/second.py': 'def make(): pass\n', 'pkg/__init__.py': 'from .first import foo\nfrom .second import make\n',
    'use.py': 'from pkg import make\ndef run():\n    make()\n',
  });
  assert.match(reaches(map, 'run'), /make \(pkg\/second\.py/);
  assert.ok(!reaches(map, 'run').includes('first.py'));
});
