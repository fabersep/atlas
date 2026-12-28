import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import type { CodeMap, FileRecord, SymbolNode } from '../src/model.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { isTestFile, renderMap } from '../src/queries/map.js';
import { search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { fixturePaths } from './golden.js';
import { tempDir, writeFiles } from './helpers.js';

const scanned = async (root: string) => (await scan({ root, out: path.join(tempDir(), 'out'), packs: PACKS })).map;
const sample = scanned(fixturePaths('python').project);

async function project(files: Record<string, string>): Promise<CodeMap> {
  const root = tempDir();
  writeFiles(root, files);
  return scanned(root);
}

const fileOf = (map: CodeMap, file: string) => map.files.find((f) => f.path === file) as FileRecord;
const importsOf = (map: CodeMap, file: string) => fileOf(map, file).imports.map((i) => `${i.specifier} -> ${i.kind}:${i.target ?? i.package ?? ''}`);
const symbolOf = (map: CodeMap, file: string, name: string) => fileOf(map, file).symbols.find((s) => s.name === name) as SymbolNode;
const members = (symbol: SymbolNode) => (symbol.members ?? []).map((m) => `${m.kind} ${m.name}${m.static ? ' static' : ''}`);
const exportedNames = (map: CodeMap, file: string) => fileOf(map, file).symbols.filter((s) => s.exported).map((s) => s.name);
const flowText = (map: CodeMap, symbol: string) => renderFlow(flow(map, symbol));
/** The callers of a function, or none when nothing reaches it. */
const impactText = (map: CodeMap, symbol: string) => renderFlow(impact(map, symbol));

test('07/AC-01 declarations are listed with their kind', async () => {
  const map = await sample;
  assert.deepEqual(fileOf(map, 'src/shop/models.py').symbols.map((s) => `${s.kind} ${s.name}`), [
    'variable T', 'variable MAX_LINES', 'variable DEFAULT_CURRENCY', 'type Prices', 'enum OrderStatus', 'class Entity', 'class Order', 'class Page',
  ]);
  assert.deepEqual(members(symbolOf(map, 'src/shop/models.py', 'OrderStatus')), ['enumMember DRAFT', 'enumMember PLACED', 'getter is_open']);
  assert.deepEqual(members(symbolOf(map, 'src/shop/models.py', 'Order')), [
    'field id', 'field status', 'field lines', 'field _notes', 'field table', 'getter total', 'method new_id static', 'method draft static', 'method _is_valid',
  ]);
  assert.deepEqual(members(symbolOf(map, 'src/shop/models.py', 'Page')), ['class Meta', 'constructor __init__', 'field items', 'field _cursor', 'getter cursor', 'setter cursor']);
  assert.match(symbolOf(map, 'src/shop/api/routes.py', 'place_order').signature, /^async def place_order\(order_id: str\) -> float$/);
});

test('07/AC-01 declarations in module-level blocks count and local ones do not', async () => {
  const map = await project({ 'a.py': 'try:\n    import fast\nexcept ImportError:\n    def fallback():\n        LOCAL = 1\n        def inner(): pass\n        class Hidden: pass\n' });
  assert.deepEqual(fileOf(map, 'a.py').symbols.map((s) => s.name), ['fallback']);
});

test('07/AC-01 a field is listed once', async () => {
  const map = await project({ 'a.py': 'class A:\n    x: int = 0\n    def __init__(self):\n        self.x = 1\n        self.y = 1\n        self.y = 2\n' });
  assert.deepEqual(members(symbolOf(map, 'a.py', 'A')), ['field x', 'constructor __init__', 'field y']);
});

test('07/AC-32 bases and declared types are shown', async () => {
  const order = symbolOf(await sample, 'src/shop/models.py', 'Order');
  assert.deepEqual(order.extends, ['Entity']);
  assert.equal(order.members?.find((m) => m.name === 'status')?.type, 'OrderStatus');
});

test('07/AC-23 constant values are not shown', async () => {
  const map = await project({ 'a.py': 'API_KEY = "s3cret-value"\nclass A:\n    token: str = "s3cret-value"\n' });
  assert.ok(!JSON.stringify(fileOf(map, 'a.py')).includes('s3cret-value'));
});

test('07/AC-22 stub files and type aliases are read', async () => {
  const legacy = fileOf(await sample, 'src/shop/legacy.pyi');
  assert.equal(legacy.language, 'python');
  assert.deepEqual(legacy.symbols.map((s) => `${s.kind} ${s.name}`), ['type Payload', 'function load']);
});

test('07/AC-02 underscore names are private', async () => {
  const map = await project({ 'a.py': 'def _hidden(): pass\ndef shown(): pass\nclass A:\n    def _inner(self): pass\n    def __len__(self): return 0\n' });
  assert.deepEqual(exportedNames(map, 'a.py'), ['shown', 'A']);
  assert.equal(symbolOf(map, 'a.py', '_hidden').visibility, 'private');
  assert.deepEqual(symbolOf(map, 'a.py', 'A').members?.map((m) => `${m.name} ${m.visibility}`), ['_inner private', '__len__ public']);
});

test('07/AC-03 a plain export list decides', async () => {
  const map = await project({ 'a.py': '__all__ = [\n    "listed",  # kept\n    "_odd",\n    "router",\n]\nrouter = make()\ndef listed(): pass\ndef _odd(): pass\ndef left_out(): pass\n' });
  assert.deepEqual(exportedNames(map, 'a.py'), ['router', 'listed', '_odd']);
});

test('07/AC-04 a computed export list is ignored', async () => {
  const map = await project({ 'a.py': '__all__ = ["listed"]\n__all__ += other.__all__\ndef listed(): pass\ndef also(): pass\ndef _hidden(): pass\n' });
  assert.deepEqual(exportedNames(map, 'a.py'), ['listed', 'also']);
});

test('07/AC-05 relative imports resolve', async () => {
  const map = await sample;
  assert.deepEqual(importsOf(map, 'src/shop/services/orders.py').slice(2), [
    '.:pricing -> file:src/shop/services/pricing.py', '..tasks:send_receipt -> file:src/shop/tasks.py', '.repository:OrderRepository -> file:src/shop/services/repository.py',
  ]);
  assert.equal(fileOf(map, 'src/shop/services/orders.py').imports.at(-1)?.typeOnly, true);
  const outside = await project({ 'a.py': 'from ..up import x\n' });
  assert.deepEqual(importsOf(outside, 'a.py'), ['..up:x -> unresolved:']);
});

test('07/AC-06 absolute imports resolve in a src layout, a namespace folder and tests', async () => {
  const map = await project({
    'src/shop/__init__.py': '', 'src/shop/cart.py': 'import shop.cart\nimport jobs.nightly\n', 'src/jobs/nightly.py': 'from shop import cart\n',
    'tests/test_cart.py': 'import shop\nfrom shop.cart import Cart\nfrom jobs import nightly\n',
  });
  assert.deepEqual(importsOf(map, 'tests/test_cart.py'), ['shop -> file:src/shop/__init__.py', 'shop.cart:Cart -> file:src/shop/cart.py', 'jobs:nightly -> file:src/jobs/nightly.py']);
  assert.deepEqual(importsOf(map, 'src/shop/cart.py'), ['shop.cart -> file:src/shop/cart.py', 'jobs.nightly -> file:src/jobs/nightly.py']);
  assert.deepEqual(importsOf(map, 'src/jobs/nightly.py'), ['shop:cart -> file:src/shop/cart.py']);
});

test('07/AC-07 standard library and external packages are told apart', async () => {
  const map = await project({ 'app/types.py': '', 'app/a.py': 'import os.path, types\nfrom concurrent.futures import Future\nimport yaml.nodes\nfrom alembic import op\n', 'alembic/env.py': '' });
  assert.deepEqual(importsOf(map, 'app/a.py'), [
    'os.path -> builtin:', 'types -> builtin:', 'concurrent.futures -> builtin:', 'yaml.nodes -> package:yaml', 'alembic:op -> package:alembic',
  ]);
});

test('07/AC-08 a missing project module is unresolved', async () => {
  assert.ok(importsOf(await sample, 'src/shop/api/admin.py').includes('..missing_reports:build_report -> unresolved:'));
  const map = await project({ 'shop/__init__.py': '', 'main.py': 'import shop.missing\nfrom shop.gone import x\n' });
  assert.deepEqual(importsOf(map, 'main.py'), ['shop.missing -> unresolved:', 'shop.gone:x -> unresolved:']);
});

test('07/AC-09 a wrapper does not import itself', async () => {
  assert.deepEqual(importsOf(await sample, 'src/shop/integrations/stripe.py'), ['stripe -> package:stripe']);
  const map = await project({ 'tools/stripe.py': 'import stripe\n' });
  assert.deepEqual(importsOf(map, 'tools/stripe.py'), ['stripe -> package:stripe']);
});

test('07/AC-24, 07/AC-33 a name the package does not bind is unresolved', async () => {
  const map = await project({ 'pkg/__init__.py': 'log("missing")\ndef f():\n    missing = 1\n', 'pkg/there.py': '', 'main.py': 'from pkg import there, missing\n' });
  assert.deepEqual(importsOf(map, 'main.py'), ['pkg:there,missing -> file:pkg/there.py', 'pkg:there,missing -> unresolved:']);
});

test('07/AC-37 to 07/AC-40 star imports are followed to a real binding', async () => {
  const map = await project({
    'pkg/__init__.py': 'from .models import *\nfrom .loop import *\n', 'pkg/models.py': '__all__ = ["Order", "_internal"]\nclass Order: pass\nclass Draft: pass\n_internal = 1\n', 'pkg/loop.py': 'from . import *\n',
    'found.py': 'from pkg import Order\n', 'internal.py': 'from pkg import _internal\n', 'unlisted.py': 'from pkg import Draft\n', 'missing.py': 'from pkg import Invoice\n',
  });
  assert.deepEqual(importsOf(map, 'found.py'), ['pkg:Order -> file:pkg/__init__.py']);
  assert.deepEqual(importsOf(map, 'internal.py'), ['pkg:_internal -> file:pkg/__init__.py']);
  assert.deepEqual(importsOf(map, 'unlisted.py'), ['pkg:Draft -> unresolved:']);
  assert.deepEqual(importsOf(map, 'missing.py'), ['pkg:Invoice -> unresolved:']);
});

test('07/AC-10 flow follows calls into other Python files', async () => {
  const map = await sample;
  assert.ok(importsOf(map, 'src/shop/api/routes.py').includes('..services.orders:OrderService -> file:src/shop/services/orders.py'));
  const text = flowText(map, 'place_order');
  assert.match(text, /place_order \(src\/shop\/api\/routes\.py:9\) \[POST \/\{order_id\}\/place\]/);
  assert.match(text, /\n {2}──calls──▶ OrderService\.place \(src\/shop\/services\/orders\.py:16\)/);
  assert.match(text, /\n {4}──calls──▶ order_total \(src\/shop\/services\/pricing\.py:4\)/);
});

test('07/AC-11 impact finds callers in other Python files', async () => {
  const text = impactText(await sample, 'order_total');
  assert.match(text, /OrderService\.place \(src\/shop\/services\/orders\.py:16\)[^]*place_order \(src\/shop\/api\/routes\.py:9\)/);
});

test('07/AC-12 types stated in the file lead to the right class', async () => {
  const map = await project({
    'stores.py': 'class Disk:\n    def save(self): pass\nclass Cloud:\n    def save(self): pass\n',
    'use.py': [
      'from typing import Optional, Annotated', 'from stores import Disk, Cloud as Remote', '',
      'def typed(store: "Optional[Disk]"): store.save()', 'def union(store: Remote | None): store.save()', 'def noted(store: Annotated[Disk, 1]): store.save()',
      'def local():', '    store = Remote()', '    store.save()', 'def mixed():', '    store = Disk()', '    store = Remote()', '    store.save()',
      'class Job:', '    def __init__(self):', '        self.store = Remote()', '    def run(self): self.store.save()',
      'class Child(Job):', '    def again(self): self.store.save()', '    def run(self): super().run()', '',
    ].join('\n'),
  });
  const reaches = (symbol: string) => ['Disk.save', 'Cloud.save'].filter((m) => flowText(map, symbol).includes(m));
  assert.deepEqual(['typed', 'union', 'noted', 'local', 'mixed', 'Job.run', 'Child.again'].map(reaches), [['Disk.save'], ['Cloud.save'], ['Disk.save'], ['Cloud.save'], [], ['Cloud.save'], ['Cloud.save']]);
  assert.match(flowText(map, 'Child.run'), /──calls──▶ Job\.run/);
});

test('07/AC-13 built-in and standard library calls link to no project code', async () => {
  const map = await project({ 'mine.py': 'def len(x): pass\ndef dumps(x): pass\ndef open(x): pass\ndef callback(): pass\n', 'use.py': 'import json\nfrom json import dumps\ndef run(callback):\n    len([]); dumps(1); json.dumps(2); open("a"); callback()\n' });
  for (const name of ['len', 'dumps', 'open', 'callback']) assert.ok(!impactText(map, `mine.py#${name}`).includes('run'), name);
});

test('07/AC-13 a standard library class does not link to a project class of the same name', async () => {
  const map = await project({ 'mine.py': 'class Queue:\n    def put(self): pass\n', 'use.py': 'import queue\nfrom queue import Queue\nclass A:\n    def __init__(self, given: Queue):\n        self.made = queue.Queue()\n        self.given = given\n    def run(self, other: Queue):\n        self.made.put(); self.given.put(); other.put()\n' });
  assert.ok(!impactText(map, 'Queue.put').includes('run'));
});

test('07/AC-25 an alias does not hide a local function', async () => {
  const map = await project({ 'other.py': 'def create(): pass\n', 'a.py': 'from other import create as make\ndef create(): pass\ndef run(): make()\n' });
  assert.ok(!impactText(map, 'a.py#create').includes('run'));
});

test('07/AC-26 a well-known external call is a boundary', async () => {
  const map = await project({ 'mine.py': 'def get(url): pass\n', 'use.py': 'import requests\nfrom requests import get\ndef run(): requests.get("x")\ndef bare(): get("x")\n' });
  for (const name of ['run', 'bare']) {
    assert.match(flowText(map, name), /get\(\) \[http\]/);
    assert.ok(!flowText(map, name).includes('mine.py'));
  }
});

test('07/AC-14, 07/AC-28 routes are listed with method and path', async () => {
  const map = await sample;
  const entry = (file: string, name: string) => symbolOf(map, file, name).entrypoints;
  assert.deepEqual(entry('src/shop/api/routes.py', 'place_order'), ['POST /{order_id}/place']);
  assert.deepEqual(entry('src/shop/api/admin.py', 'reports'), ['GET /reports', 'POST /reports']);
  assert.deepEqual(entry('src/shop/api/admin.py', 'health'), ['GET /health']);
  assert.deepEqual(entry('src/shop/api/routes.py', 'live'), ['route:/live']);
});

test('07/AC-15, 07/AC-27, 07/AC-34 only a path decorator on a possible router is a route', async () => {
  const map = await project({
    'a.py': 'from shared import cache, router\nlocal = Cache()\n@cache.get("key")\ndef looked_up(): pass\n@local.get("/key")\ndef constructed(): pass\n@router.get("/items")\ndef items(): pass\n@router.get(f"/{x}")\ndef computed(): pass\n',
  });
  assert.deepEqual(fileOf(map, 'a.py').symbols.map((s) => [s.name, s.entrypoints]), [['looked_up', undefined], ['constructed', undefined], ['items', ['GET /items']], ['computed', undefined]]);
});

test('07/AC-16 queuing a Celery task links to the task', async () => {
  assert.match(flowText(await sample, 'OrderService.place'), /──queues──▶ job:send_receipt \[queue\]\n +──handles──▶ send_receipt \(src\/shop\/tasks\.py:6\)/);
});

test('07/AC-35, 07/AC-36 delay links by function name and send_task by the given name', async () => {
  const task = (name: string) => `from celery import shared_task\n@shared_task(name="${name}")\ndef sync(): pass\n`;
  const map = await project({ 'a.py': task('a.sync'), 'b.py': task('b.sync'), 'use.py': 'from a import sync\ndef by_function(): sync.delay()\ndef by_name(app): app.send_task("a.sync")\n' });
  const handlers = (symbol: string) => ['a.py', 'b.py'].filter((f) => flowText(map, symbol).includes(`sync (${f}`));
  assert.deepEqual([handlers('by_function'), handlers('by_name')], [['a.py', 'b.py'], ['a.py']]);
});

test('07/AC-17 raised exception classes are listed', async () => {
  const map = await project({ 'a.py': 'import errors\ndef f():\n    try:\n        raise errors.NotFound("x")\n    except errors.NotFound as error:\n        raise error\n    except Exception:\n        raise\n' });
  assert.deepEqual(symbolOf(map, 'a.py', 'f').throws, ['NotFound']);
  assert.deepEqual(symbolOf(await sample, 'src/shop/services/pricing.py', '_convert').throws, ['ValueError']);
});

test('07/AC-18 Python test files count as tests', async () => {
  const names = ['test_orders.py', 'orders_test.py', 'conftest.py', 'contest.py'];
  assert.deepEqual(names.filter((n) => isTestFile(`src/${n}`)), names.slice(0, 3));
  const map = await project(Object.fromEntries(names.map((n) => [`src/${n}`, 'def f(): pass\n'])));
  const text = renderMap(map, { zoom: 1 });
  assert.deepEqual(names.filter((n) => text.includes(` ${n}`)), ['contest.py']);
});

test('07/AC-19, 07/AC-29 declarations outside a syntax error are kept and the file is partial', async () => {
  const map = await sample;
  assert.deepEqual(fileOf(map, 'src/shop/broken.py').symbols.map((s) => s.name), ['before', 'after']);
  assert.deepEqual(map.summary.partial, [{ path: 'src/shop/broken.py', error: 'Syntax error at line 6' }]);
});

test('07/AC-20 a declaration after an error is not put into the wrong class', async () => {
  const map = await project({ 'a.py': 'class K:\n    def ok(self): pass\n    def m(self):\n        x = (1,\n        return 2\n\ndef two():\n    foo(]\n    return 3\n\ndef three(): pass\n' });
  assert.ok(fileOf(map, 'a.py').partial);
  assert.equal(symbolOf(map, 'a.py', 'three').kind, 'function');
  assert.deepEqual(members(symbolOf(map, 'a.py', 'K')), ['method ok']);
});

test('07/AC-30 search finds a Python function', async () => {
  const [first] = search(await sample, 'order_total').hits;
  assert.deepEqual([first.label, first.file, first.lineStart], ['order_total', 'src/shop/services/pricing.py', 4]);
});

test('07/AC-31 the brief shows a Python function', async () => {
  assert.match(fileOf(await sample, 'src/shop/services/pricing.py').skeleton, /def order_total\(lines: list\[float\], currency: str = "EUR"\) -> float;/);
});

/** Two classes with the same method, and a function, for calls that must reach the right one. */
const STORES = 'class Disk:\n    def save(self): pass\nclass Cloud:\n    def save(self): pass\ndef helper(): pass\n';
const lines = (...text: string[]) => `${text.join('\n')}\n`;

test('07/AC-26 classes of a boundary library never link to a project class', async () => {
  const map = await project({
    'mine.py': 'class Session:\n    def get(self, url): pass\n',
    'use.py': lines('import requests', 'from requests import Session', 'def on_class(): requests.Session.get(None, "x")', 'def dotted():', '    s = requests.Session()', '    s.get("x")', 'def imported(s: Session): s.get("x")',
      'class Client:', '    def __init__(self): self.session = requests.Session()', '    def run(self): self.session.get("x")', 'class Child(Client):', '    def again(self): self.session.get("x")'),
  });
  for (const name of ['on_class', 'dotted', 'imported', 'Client.run']) {
    assert.match(flowText(map, name), /\.get\(\) \[http\]/, name);
    assert.ok(!flowText(map, name).includes('mine.py'), name);
  }
  assert.ok(!flowText(map, 'Child.again').includes('mine.py'));
});

test('07/AC-24 names of a package are read with a BOM, CRLF and continued lines', async () => {
  const map = await project({
    'bom/__init__.py': '\uFEFFfrom .m import Order\n', 'bom/m.py': 'Order = 1\n',
    'crlf/__init__.py': 'from .m import a, \\\r\n    b\r\nimport json, \\\r\n    yaml\r\n', 'crlf/m.py': 'a = b = 1\n',
    'use.py': 'from bom import Order\nfrom crlf import b\nfrom crlf import yaml\n',
  });
  assert.deepEqual(importsOf(map, 'use.py'), ['bom:Order -> file:bom/__init__.py', 'crlf:b -> file:crlf/__init__.py', 'crlf:yaml -> file:crlf/__init__.py']);
});

test('07/AC-33 names inside functions, classes and calls of a conditional block are not bound', async () => {
  const map = await project({
    'pkg/__init__.py': lines('if True:', '    def setup(', '        first,', '    ):', '        secret = 1', '    class Cfg:', '        host = 1', '    made = dict(', '        key=1,', '    )', '    text = "# no comment"; after = 1', 'else:', '    other = 2'),
    ...Object.fromEntries(['setup', 'made', 'other', 'secret', 'host', 'key'].map((n) => [`use_${n}.py`, `from pkg import ${n}\n`])),
  });
  const kind = (name: string) => fileOf(map, `use_${name}.py`).imports[0].kind;
  assert.deepEqual(['setup', 'made', 'other'].map(kind), ['file', 'file', 'file']);
  assert.deepEqual(['secret', 'host', 'key'].map(kind), ['unresolved', 'unresolved', 'unresolved']);
});

test('07/AC-05 more dots than folders are unresolved, however many', async () => {
  const map = await project({ 'pkg/a.py': `from ${'.'.repeat(150_000)} import x\nfrom .. import top\nfrom ... import gone\n`, 'top.py': '' });
  assert.deepEqual(fileOf(map, 'pkg/a.py').imports.map((i) => i.target ?? i.kind), ['unresolved', 'top.py', 'unresolved']);
});

test('07/AC-12, 07/AC-17, 07/AC-24 names with letters of other scripts work', async () => {
  const map = await project({
    'pkg/__init__.py': 'def café(): pass\n__all__ = ["café"]\n',
    'a.py': lines('from pkg import café', 'from pkg import caf', 'class Ölçü:', '    def brew(self): pass', 'def run():', '    c = Ölçü()', '    c.brew()', '    raise ÇayError()'),
  });
  assert.deepEqual(fileOf(map, 'a.py').imports.map((i) => i.kind), ['file', 'unresolved']);
  assert.match(flowText(map, 'run'), /Ölçü\.brew/);
  assert.deepEqual(symbolOf(map, 'a.py', 'run').throws, ['ÇayError']);
});

test('07/AC-12 the first parameter is found after a comment, and *args is not self', async () => {
  const map = await project({
    'stores.py': STORES,
    'a.py': lines('from stores import Disk', 'class A:', '    def __init__(', '        # the receiver', '        self, disk: Disk):', '        self.disk = disk', '    def run(self): self.disk.save()', 'class B:', '    def save(self): pass', '    def call(*args): args.save()'),
  });
  assert.match(flowText(map, 'A.run'), /Disk\.save/);
  assert.ok(!flowText(map, 'B.call').includes('B.save'));
});

test('07/AC-12 *args and **kwargs do not have the annotated class', async () => {
  const map = await project({ 'stores.py': STORES, 'a.py': 'from stores import Disk\ndef f(*args: Disk, **kwargs: Disk):\n    args.save()\n    kwargs.save()\n' });
  assert.ok(!flowText(map, 'f').includes('Disk.save'));
});

test('07/AC-12 a nested function has its own names', async () => {
  const map = await project({
    'stores.py': STORES,
    'a.py': lines(
      'from stores import Disk, Cloud, helper',
      'def parameter(store: Disk):', '    def inner(store: Cloud): store.save()',
      'def variable(store: Disk):', '    def inner():', '        store = Cloud()', '    store.save()',
      'def closure(store: Disk):', '    def inner(): store.save()',
      'def hidden():', '    def inner(helper): helper()',
      'def seen():', '    def inner(): helper()',
      'class A:', '    def save(self): pass', '    def make(self):', '        class Local:', '            def go(self): self.save()',
    ),
  });
  const reaches = (symbol: string) => ['Disk.save', 'Cloud.save', 'helper', 'A.save'].filter((m) => flowText(map, symbol).includes(`▶ ${m} `));
  assert.deepEqual(['parameter', 'variable', 'closure', 'hidden', 'seen', 'A.make'].map(reaches), [['Cloud.save'], ['Disk.save'], ['Disk.save'], [], ['helper'], []]);
});

test('07/AC-12 a field with two classes has none, and a static method does not change fields', async () => {
  const map = await project({
    'stores.py': STORES,
    'a.py': lines(
      'from stores import Disk, Cloud',
      'class Two:', '    def __init__(self, a: Disk, b: Cloud):', '        self.store = a', '        self.store = b', '    def run(self): self.store.save()',
      'class Switched:', '    def __init__(self): self.store = Disk()', '    def switch(self, other: Cloud): self.store = other', '    def run(self): self.store.save()',
      'class Static:', '    def __init__(self): self.store = Disk()', '    @staticmethod', '    def reset(x): x.store = Cloud()', '    def run(self): self.store.save()',
    ),
  });
  const saves = (symbol: string) => ['Disk.save', 'Cloud.save'].filter((m) => flowText(map, symbol).includes(m));
  assert.deepEqual(['Two.run', 'Switched.run', 'Static.run'].map(saves), [[], [], ['Disk.save']]);
});

test('07/AC-13 calls on undeclared fields are kept only when a base class can declare them', async () => {
  const map = await project({ 'a.py': lines('class Alone:', '    def run(self):', '        self.logger.info("x")', '        self.items.append(1)', 'class Child(Base):', '    def run(self): self.store.save()') });
  const callees = (name: string) => (symbolOf(map, 'a.py', name).members?.[0].calls ?? []).map((c) => c.callee);
  assert.deepEqual([callees('Alone'), callees('Child')], [[], ['self.store.save']]);
});

test('07/AC-14, 07/AC-16 objects from a factory function keep their routes and tasks', async () => {
  const map = await project({ 'a.py': lines('app = create_app()', 'celery = make_celery()', '@app.get("/health")', 'def health(): pass', '@celery.task', 'def sync(): pass') });
  assert.deepEqual(fileOf(map, 'a.py').symbols.map((s) => s.entrypoints), [['GET /health'], ['job:sync']]);
});

test('07/AC-41 an empty route path is shown as /', async () => {
  const map = await project({ 'a.py': lines('from fastapi import APIRouter', 'router = APIRouter()', '@router.get("")', 'def items(): pass', '@router.websocket("")', 'def live(): pass') });
  assert.deepEqual(['items', 'live'].map((name) => symbolOf(map, 'a.py', name).entrypoints), [['GET /'], ['route:/']]);
});

test('07/AC-14, 07/AC-36 comments and keyword arguments are read', async () => {
  const map = await project({
    'a.py': lines('@app.route("/r", methods=[', '    "GET",  # read', '    "POST",', '])', 'def r(): pass', '@shared_task(name="a.sync")', 'def sync(): pass',
      'def by_keyword(app): app.send_task(name="a.sync")', 'def after_comment(app):', '    app.send_task(', '        # the task', '        "a.sync")'),
  });
  assert.deepEqual(symbolOf(map, 'a.py', 'r').entrypoints, ['GET /r', 'POST /r']);
  for (const name of ['by_keyword', 'after_comment']) assert.match(flowText(map, name), /handles──▶ sync/, name);
});

test('07/AC-03 a text that mentions the export list does not disable it', async () => {
  const map = await project({ 'a.py': '"""\n__all__ lists the public names.\n"""\n__all__ = ["listed"]\ndef listed(): pass\ndef hidden(): pass\n' });
  assert.deepEqual(exportedNames(map, 'a.py'), ['listed']);
});
