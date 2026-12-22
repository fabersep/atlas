import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { preGrepEnrich } from '../src/context/pre-grep.js';
import { preInvokeEnrich } from '../src/context/pre-invoke.js';
import { prePromptEnrich } from '../src/context/pre-prompt.js';
import { health } from '../src/health/health.js';
import type { CodeMap, FileRecord } from '../src/model.js';
import { investigate, renderInvestigate, type InvestigateOptions } from '../src/queries/investigate.js';
import { renderMap } from '../src/queries/map.js';
import { renderSearch, search } from '../src/queries/search.js';
import type { SpecMatch } from '../src/queries/specs.js';
import { scan } from '../src/scan/scan.js';
import { briefsText } from '../src/text/briefs.js';
import { estimateTokens } from '../src/tokens.js';
import { stableMap, stableTopology, tempDir, writeFiles } from './helpers.js';

/** Spec links (Feature 06): what documents declare and name, and how search and investigate use it. */

const CODE_PACKS = PACKS.filter((p) => p.id !== 'markdown');
const row = (id: string, text: string) => `| \`${id}\` | ${text} |\n`;
const criteria = (rows: string) => `# Scenarios\n\n| ID | Summary |\n| :--- | :--- |\n${rows}`;
const fn = (name: string) => `export function ${name}(): number { return 1; }\n`;
const testCall = (name: string) => `test('${name}', () => {});\n`;

function project(files: Record<string, string>): string {
  const root = fs.realpathSync(tempDir('specs-'));
  writeFiles(root, { '.git/HEAD': 'ref: refs/heads/main\n', ...files });
  return root;
}

const scanned = async (root: string, packs = PACKS): Promise<CodeMap> => (await scan({ root, packs })).map;
const mapOf = async (files: Record<string, string>, packs = PACKS) => scanned(project(files), packs);
const record = (map: CodeMap, file: string): FileRecord => map.files.find((f) => f.path === file)!;
const matches = (map: CodeMap, query: string): SpecMatch[] => search(map, query).specs?.matches ?? [];
const testsOf = (map: CodeMap, query: string) => matches(map, query).map((m) => [m.feature, m.tests.map((t) => t.name)]);

const REPORTS = 'docs/features/04-reports/acceptance_criteria.md';
const EXPORTS = 'docs/features/05-exports/acceptance_criteria.md';

/** Two features that repeat IDs, with code, tests and an architecture document. */
const SHOP: Record<string, string> = {
  'docs/architecture.md': `# Architecture\n\n| ID | Rule | Where |\n| --- | --- | --- |\n| ARC-01 | Totals live in one place | \`src/orders/total.ts\` |\n`,
  [REPORTS]: criteria(row('AC-02', 'A report lists every order, `src/orders/report.ts`') + row('AC-27', 'A report is complete')),
  'docs/features/04-reports/prd.md': '# Reports\n\n### FR-01: Report\n\nAn order report.\n\n- **AC-02** is the main case.\n',
  [EXPORTS]: criteria(row('AC-02', 'An export has a header') + row('AC-27', 'An export is complete') + row('AC-30', 'An export has a date')),
  'src/orders/total.ts': fn('orderTotal'),
  'src/orders/report.ts': fn('orderReport'),
  'test/orders.test.ts': testCall('04 AC-02, AC-27: the report is complete') + testCall('05/AC-02: the export has a header') + testCall('AC-02: which one'),
};

test('06/AC-01: the brief of a document is its heading outline', async () => {
  const map = await mapOf({ 'docs/a.md': '# Top\n\ntext\n\n## Part ##\n\nmore\n\n## Last\n' });
  assert.match(briefsText(map, ['docs/a.md']), /# Top \(1-9\)\n## Part \(5-8\)\n## Last \(9-9\)/);
});

test('06/AC-02: a heading declares an ID with its section', async () => {
  const map = await mapOf({ 'docs/a.md': '# A\n\n#### Scenario AC-01: Total\n\nSee `src/a.ts:3`.\n\n#### Other\n\n`src/b.ts`\n', 'src/a.ts': fn('a'), 'src/b.ts': fn('b') });
  assert.deepEqual(record(map, 'docs/a.md').specs, [
    { id: 'AC-01', kind: 'heading', text: '#### Scenario AC-01: Total', lineStart: 3, lineEnd: 6, paths: [{ path: 'src/a.ts', line: 5, state: 'file' }] },
  ]);
});

test('06/AC-03: the first cell of a table row declares an ID', async () => {
  const [entry] = record(await mapOf(SHOP), 'docs/architecture.md').specs!;
  assert.deepEqual([entry.id, entry.kind, entry.lineStart, entry.lineEnd, entry.paths], ['ARC-01', 'row', 5, 5, [{ path: 'src/orders/total.ts', line: 5, state: 'file' }]]);
});

test('06/AC-04: a bold list item declares an ID', async () => {
  const map = await mapOf({ 'docs/a.md': '- **FR-01 (Total):** one\n  two `src/a.ts`\n- plain FR-02\n', 'src/a.ts': fn('a') });
  assert.deepEqual(record(map, 'docs/a.md').specs!.map((s) => [s.id, s.kind, s.lineStart, s.lineEnd, s.paths.length]), [['FR-01', 'item', 1, 2, 1]]);
});

test('06/AC-05: fenced code declares nothing', async () => {
  const map = await mapOf({ 'docs/a.md': '# FR-01: A\n\n~~~md\n### AC-01: x\n```\n`src/a.ts`\n~~~\n', 'src/a.ts': fn('a') });
  assert.deepEqual(record(map, 'docs/a.md').specs!.map((s) => [s.id, s.paths]), [['FR-01', []]]);
});

test('06/AC-04: a table after a list item is not part of it', async () => {
  const map = await mapOf({ 'docs/a.md': '- **FR-01:** one\n\n| `AC-01` | `src/a.ts` |\nText on `src/b.ts`\n', 'src/a.ts': fn('a'), 'src/b.ts': fn('b') });
  assert.deepEqual(record(map, 'docs/a.md').specs!.map((s) => [s.id, s.lineStart, s.lineEnd, s.paths.map((p) => p.path)]), [['FR-01', 1, 1, []], ['AC-01', 3, 3, ['src/a.ts']]]);
});

test('06/AC-05: frontmatter and documents in test folders declare nothing', async () => {
  const map = await mapOf({ 'docs/a.md': '---\n# FR-01: comment\n---\n# AC-01: x\n', 'test/fixtures/prd.md': '# AC-02: `src/fake.ts`\n' });
  assert.deepEqual([record(map, 'docs/a.md').specs!.map((s) => s.id), record(map, 'test/fixtures/prd.md').specs], [['AC-01'], undefined]);
});

test('06/AC-06: only whole standard names are left out', async () => {
  const map = await mapOf({ 'docs/a.md': '# H-01: a\n# MD-01: b\n# CP-01: c\n# SHA-256: d\n# ISO-8601: e\n' });
  assert.deepEqual(record(map, 'docs/a.md').specs!.map((s) => s.id), ['H-01', 'MD-01', 'CP-01']);
});

test('06/AC-06: references and standards are not declarations', async () => {
  const map = await mapOf({ 'docs/a.md': '# UTF-8 names\n\n| AC-01, AC-02 | both |\n\nSee AC-03 and **AC-04**.\n' });
  assert.equal(record(map, 'docs/a.md').specs, undefined);
});

test('06/AC-07: code health ignores documents', async () => {
  const root = project(SHOP);
  const { map, topology } = await scan({ root, packs: PACKS });
  const report = health(map, topology, root, { maxFileLines: 1, maxFunctionLines: 1, hardFunctionLines: 2, maxNestingDepth: 1, minDuplicateLines: 3 }, PACKS);
  assert.ok(![...report.files, ...report.notMeasured].some((f) => f.path.endsWith('.md')), JSON.stringify(report.notMeasured));
});

test('06/AC-08: the same ID in two features stays apart', async () => {
  assert.deepEqual(testsOf(await mapOf(SHOP), 'AC-02'), [
    ['docs/features/04-reports', ['04 AC-02, AC-27: the report is complete']],
    ['docs/features/05-exports', ['05/AC-02: the export has a header']],
  ]);
});

test('06/AC-09: one feature with an ID in two documents is one result', async () => {
  const found = matches(await mapOf(SHOP), '04 AC-02');
  assert.deepEqual(found.map((m) => m.places.map((p) => `${p.file}:${p.lineStart}`)), [[`${REPORTS}:5`, 'docs/features/04-reports/prd.md:7']]);
});

test('06/AC-10: another feature\'s number is not a declaration', async () => {
  const map = await mapOf({ 'docs/features/03-a/prd.md': '- **04/AC-01:** elsewhere\n- **03/AC-02:** here\n' });
  assert.deepEqual(record(map, 'docs/features/03-a/prd.md').specs!.map((s) => s.id), ['AC-02']);
});

test('06/AC-11: an unnumbered test name of a repeated ID is ambiguous', async () => {
  const map = await mapOf(SHOP);
  const { unlinked } = search(map, 'AC-02').specs!;
  assert.deepEqual(unlinked.map((t) => [t.name, t.reason, t.candidates]), [['AC-02: which one', 'ambiguous', ['docs/features/04-reports', 'docs/features/05-exports']]]);
  assert.match(renderSearch(search(map, 'AC-02')), /not linked, ambiguous between docs\/features\/04-reports, docs\/features\/05-exports: test\/orders\.test\.ts:3 "AC-02: which one"/);
});

test('06/AC-12: an unnumbered test name of a unique ID links', async () => {
  const map = await mapOf({ ...SHOP, 'test/date.test.ts': testCall('AC-30: the date') });
  assert.deepEqual(testsOf(map, 'AC-30'), [['docs/features/05-exports', ['AC-30: the date']]]);
});

test('06/AC-13: a feature number holds for its whole list', async () => {
  assert.deepEqual(testsOf(await mapOf(SHOP), '04 AC-27'), [['docs/features/04-reports', ['04 AC-02, AC-27: the report is complete']]]);
});

test('06/AC-14: a new number in a list replaces the one before', async () => {
  const rows = criteria(row('AC-05', 'a') + row('AC-06', 'b') + row('AC-07', 'c'));
  const map = await mapOf({ 'docs/features/03-a/ac.md': rows, 'docs/features/04-b/ac.md': rows, 'test/a.test.ts': testCall('03/AC-05, 04/AC-06 & AC-07: both reports') });
  assert.deepEqual([testsOf(map, '04 AC-07')[0][1], testsOf(map, '03 AC-07')[0][1], testsOf(map, '03 AC-05')[0][1].length], [['03/AC-05, 04/AC-06 & AC-07: both reports'], [], 1]);
});

test('06/AC-14: every list form keeps the number of each entry', async () => {
  const rows = criteria(row('AC-02', 'a') + row('AC-03', 'b'));
  for (const name of ['04 AC-02 / 05 AC-03: both', '04 AC-02, and 05 AC-03: both', '04 AC-02 and 05 AC-03: both', '04/AC-02/05/AC-03: both', '04 AC-02 & 05 AC-03', '04 AC-02 + 05/AC-03']) {
    const map = await mapOf({ 'docs/features/04-a/ac.md': rows, 'docs/features/05-b/ac.md': rows, 'test/a.test.ts': testCall(name) });
    assert.deepEqual([testsOf(map, '04 AC-02')[0][1], testsOf(map, '05 AC-03')[0][1], testsOf(map, '04 AC-03')[0][1]], [[name], [name], []], name);
  }
});

test('06/AC-15: part of an ID is not the ID', async () => {
  const map = await mapOf({ 'docs/a.md': '# AC-1: one\n', 'test/a.test.ts': testCall('AC-12: totals') + testCall('XAC-1: totals') });
  assert.deepEqual([testsOf(map, 'AC-1'), search(map, 'AC-1').specs!.unlinked], [[['docs/a.md', []]], []]);
});

test('06/AC-16: two folders with one number are ambiguous', async () => {
  const map = await mapOf({ 'a/features/05-x/ac.md': '# AC-01: x\n', 'b/features/05-y/ac.md': '# AC-01: y\n', 'test/a.test.ts': testCall('05/AC-01: x') });
  const { unlinked } = search(map, 'AC-01').specs!;
  assert.deepEqual([testsOf(map, 'AC-01').flatMap(([, names]) => names), unlinked.map((t) => t.candidates)], [[], [['a/features/05-x', 'b/features/05-y']]]);
});

test('06/AC-17: a deleted file is shown as missing', async () => {
  const root = project(SHOP);
  await scanned(root);
  fs.rmSync(path.join(root, 'src/orders/total.ts'));
  assert.match(renderSearch(search(await scanned(root), 'ARC-01')), /names src\/orders\/total\.ts \(MISSING\), in backticks at docs\/architecture\.md:5/);
});

test('06/AC-18: a file that is added is found without editing the spec', async () => {
  const root = project({ 'docs/a.md': '# ARC-01: `src/new.ts`\n' });
  assert.equal(matches(await scanned(root), 'ARC-01')[0].files[0].state, 'missing');
  writeFiles(root, { 'src/new.ts': fn('fresh') });
  assert.equal(matches(await scanned(root), 'ARC-01')[0].files[0].state, 'file');
});

test('06/AC-19: a path the scan leaves out is not called missing', async () => {
  const map = await mapOf({ '.gitignore': 'generated/\n', 'docs/a.md': '# ARC-01: `dist/app.js`, `generated/x.ts`, `config/server.pem`\n', 'config/a.json': '{}' });
  assert.deepEqual(matches(map, 'ARC-01')[0].files.map((f) => f.state), ['unscanned', 'unscanned', 'unscanned']);
  assert.match(renderSearch(search(map, 'ARC-01')), /dist\/app\.js \(not scanned\)/);
});

test('06/AC-19: an empty folder is a folder, and a file is not one', async () => {
  const map = await mapOf({ 'docs/a.md': '# ARC-01: `docs/decisions/` `src/a.ts/`\n', 'docs/decisions/.gitkeep': '', 'src/a.ts': fn('a') });
  assert.deepEqual(matches(map, 'ARC-01')[0].files.map((f) => f.state), ['folder', 'missing']);
});

test('06/AC-20: a link in the file system is never followed by a scan', { skip: process.platform === 'win32' }, async () => {
  const outside = tempDir();
  writeFiles(outside, { 'secret.ts': fn('secret') });
  const root = project({ 'docs/a.md': '# ARC-01: `linked/secret.ts` and `linked/none.ts`\n' });
  fs.symlinkSync(outside, path.join(root, 'linked'));
  assert.deepEqual(matches(await scanned(root), 'ARC-01')[0].files.map((f) => f.state), ['unscanned', 'unscanned']);
});

test('06/AC-21: an excerpt is never read through a link', { skip: process.platform === 'win32' }, async () => {
  const root = project({ 'docs/a.md': '# ARC-01: `src/a.ts` and `src/b.ts`\n', 'src/a.ts': fn('a'), 'src/b.ts': fn('b'), '.env': 'INSIDE_SECRET=1\n' });
  const map = await scanned(root);
  const outside = path.join(tempDir(), 'x.txt');
  fs.writeFileSync(outside, 'OUTSIDE_SECRET');
  for (const [file, target] of [['src/a.ts', outside], ['src/b.ts', path.join(root, '.env')]]) {
    fs.rmSync(path.join(root, file));
    fs.symlinkSync(target, path.join(root, file));
  }
  const text = renderInvestigate(investigate(map, root, 'ARC-01'));
  assert.match(text, /ARC-01 in docs\/a\.md/);
  assert.doesNotMatch(text, /SECRET/);
});

test('06/AC-21: a path outside the project in a damaged index is never read', async () => {
  const root = project({ 'proj/docs/a.md': '# ARC-01: `src/a.ts`\n', 'proj/src/a.ts': fn('a'), 'outside.txt': 'OUTSIDE_SECRET' });
  const map = await scanned(path.join(root, 'proj'));
  record(map, 'docs/a.md').specs![0].paths[0].path = '../outside.txt';
  record(map, 'src/a.ts').path = '../outside.txt';
  for (const query of ['ARC-01', 'outside.txt']) assert.doesNotMatch(renderInvestigate(investigate(map, path.join(root, 'proj'), query)), /OUTSIDE_SECRET/);
});

test('06/AC-22: positions and headings are not part of a path', async () => {
  const map = await mapOf({ 'docs/a.md': '# ARC-01: `` `x` `` `src/a.ts:12:5` `src/b.ts:3-9` `docs/a.md#rules` `src/c.ts#L4-L6` `file:src/a.ts`\n', 'src/a.ts': fn('a'), 'src/b.ts': fn('b'), 'src/c.ts': fn('c') });
  assert.deepEqual(matches(map, 'ARC-01')[0].files.map((f) => [f.path, f.state]), [['src/a.ts', 'file'], ['src/b.ts', 'file'], ['docs/a.md', 'file'], ['src/c.ts', 'file']]);
});

test('06/AC-22: text that is not a repository path is left out', async () => {
  const map = await mapOf({ 'docs/a.md': '# ARC-01: `https://example.com/a.html` `example.com/a.html` `src/*.ts` `docs/<name>.md` `and/or` `../x/a.ts` `npm run a/b.ts`\n', 'src/a.ts': fn('a') });
  assert.deepEqual(matches(map, 'ARC-01')[0].files, []);
});

test('06/AC-23: test names are read in every code language', async () => {
  const map = await mapOf({
    'test/a.test.ts': `test('AC-01: ts', () => {\n});\ntest.each([1])('AC-02: each', () => {});\ndescribe('AC-03: group', () => {});\n/x/.test('AC-04');\ntest('no id', () => {});\n`,
    'test/a_test.dart': "void main() {\n  group('AC-01: dart group', () {\n    testWidgets('AC-02: widget', (t) async {});\n  });\n}\n",
    'ATests.cs': 'class ATests {\n  [Fact(DisplayName = "AC-01: xunit")]\n  public void A() { }\n  [TestMethod("AC-02: mstest")]\n  public void B() { }\n  [Trait("a", "AC-03")]\n  public void C() { }\n}\n',
  });
  const names = (file: string) => record(map, file).tests!.map((t) => [t.name, t.lineStart, t.lineEnd, t.group === true]);
  assert.deepEqual(names('test/a.test.ts'), [['AC-01: ts', 1, 2, false], ['AC-02: each', 3, 3, false], ['AC-03: group', 4, 4, true]]);
  assert.deepEqual(names('test/a_test.dart'), [['AC-01: dart group', 2, 4, true], ['AC-02: widget', 3, 3, false]]);
  assert.deepEqual(names('ATests.cs'), [['AC-01: xunit', 2, 3, false], ['AC-02: mstest', 4, 5, false]]);
});

test('06/AC-23: every listed call and attribute is read, a name built at run time is not', async () => {
  const map = await mapOf({
    'test/a.test.ts': ['it', 'specify', 't.test', 'it.only', 'test.skip', 'suite', 'context', 'test.describe'].map((call) => `${call}('AC-01: ${call}', () => {});\n`).join('') + 'test(`AC-01: literal`, () => {});\ntest(`${feature}/AC-01: built`, () => {});\n',
    'test/a_test.dart': "void main() {\n  test('AC-01: d', () {});\n  testGoldens('AC-01: g', (t) async {});\n  blocTest('AC-01: b', build: x);\n  test('$feature/AC-01: built', () {});\n  test('${f}/AC-01: built', () {});\n}\n",
    'T.cs': 'class T {\n  [TestCase(1, TestName = "AC-01: empty")]\n  [TestCase(2, TestName = "AC-01: full")]\n  public void A(int a) { }\n}\n',
    'docs/a.md': '# AC-01: x\n',
  });
  assert.deepEqual(record(map, 'test/a.test.ts').tests!.map((t) => [t.name.slice(7), t.group === true]), [
    ['it', false], ['specify', false], ['t.test', false], ['it.only', false], ['test.skip', false], ['suite', true], ['context', true], ['test.describe', true], ['literal', false],
  ]);
  assert.deepEqual(record(map, 'test/a_test.dart').tests!.map((t) => t.name), ['AC-01: d', 'AC-01: g', 'AC-01: b']);
  assert.deepEqual(matches(map, 'AC-01')[0].tests.filter((t) => t.file === 'T.cs').map((t) => t.name), ['AC-01: empty', 'AC-01: full']);
});

test('06/AC-23: a test name in the broken part of a file is left out', async () => {
  const map = await mapOf({ 'test/a.test.ts': `${testCall('AC-01: fine')}test('AC-02: broken', () => { const = ; });\n` });
  const file = record(map, 'test/a.test.ts');
  assert.deepEqual([file.partial, file.tests!.map((t) => t.name)], [true, ['AC-01: fine']]);
});

test('06/AC-24: a damaged spec entry is rebuilt', async () => {
  const root = project(SHOP);
  const before = stableMap(await scanned(root));
  const file = path.join(root, '.faber-atlas', 'ast_code_map.json');
  for (const damage of [{ specs: [{ id: 'AC-02' }] }, { specs: [null] }, { tests: [{ name: 1 }] }, { tests: {} },
    { specs: [{ id: 'AC-02', kind: 'bad', text: '', lineStart: 1, lineEnd: 1, paths: [] }] }, { specs: [{ id: 'AC-02', kind: 'row', text: '', lineStart: 0, lineEnd: 1, paths: [] }] },
    { tests: [{ name: 'AC-02', lineStart: 1, lineEnd: 1, group: 'yes' }] }]) {
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as CodeMap;
    Object.assign(stored.files.find((f) => f.path === REPORTS)!, damage);
    fs.writeFileSync(file, JSON.stringify(stored));
    assert.deepEqual(stableMap(await scanned(root)), before, JSON.stringify(damage));
  }
});

test('06/AC-25: an ID gives its spec line with its place', async () => {
  const map = await mapOf(SHOP);
  assert.match(renderSearch(search(map, '05-exports/AC-02')), /AC-02 in docs\/features\/05-exports\n {2}docs\/features\/05-exports\/acceptance_criteria\.md:5 \| `AC-02` \| An export has a header \|/);
  assert.equal(matches(map, '05 ac-02').length, 1, 'lower case is read when the query is only an ID');
});

test('06/AC-26: an ID gives the files it names', async () => {
  assert.match(renderSearch(search(await mapOf(SHOP), '04 AC-02')), /names src\/orders\/report\.ts, in backticks at docs\/features\/04-reports\/acceptance_criteria\.md:5/);
});

test('06/AC-27: an ID gives its tests', async () => {
  assert.match(renderSearch(search(await mapOf(SHOP), '05 AC-02')), /test name holds the ID: test\/orders\.test\.ts:2 "05\/AC-02: the export has a header"/);
});

test('06/AC-28: only an ID gets no keyword matches', async () => {
  const map = await mapOf({ ...SHOP, 'src/ac.ts': fn('ac02') });
  assert.deepEqual(search(map, 'AC-02').hits, []);
  assert.doesNotMatch(renderSearch(search(map, 'AC-02')), /src\/ac\.ts/);
});

test('06/AC-29: other words keep their matches', async () => {
  const result = search(await mapOf(SHOP), 'orderTotal and 04/AC-02');
  assert.deepEqual([result.specs!.matches.length, result.hits[0].label], [1, 'orderTotal']);
  assert.match(renderSearch(result), /AC-02 in docs\/features\/04-reports[\s\S]*- orderTotal/);
});

test('06/AC-30: an ID the asked feature does not declare', async () => {
  assert.match(renderSearch(search(await mapOf(SHOP), '04 AC-30')), /04 does not declare AC-30\. Declared in: docs\/features\/05-exports\./);
});

test('06/AC-31: filters do not settle an ambiguity', async () => {
  const map = await mapOf(SHOP);
  for (const options of [{ folder: 'docs/features/04-reports' }, { includeTests: true }]) {
    assert.deepEqual(search(map, 'AC-02', options).specs, search(map, 'AC-02').specs);
  }
});

const investigated = async (files: Record<string, string>, query: string, options: InvestigateOptions = {}) => {
  const root = project(files);
  const result = investigate(await scanned(root), root, query, options);
  return { result, text: renderInvestigate(result) };
};

test('06/AC-32: a code question shows the spec line that names the file', async () => {
  const { text } = await investigated(SHOP, 'orderTotal');
  assert.match(text, /## Specs\n- ARC-01 \(docs\/architecture\.md:5\) names src\/orders\/total\.ts at line 5: \| ARC-01/);
});

test('06/AC-33: the most specific spec line comes first', async () => {
  const { result } = await investigated({ ...SHOP, 'docs/a.md': '# ARC-10: `src/`\n# ARC-11: `src/orders/`\n# ARC-12: `src/orders/total.ts`\n', 'docs/architecture.md': '# A\n' }, 'orderTotal', { limit: 1 });
  assert.deepEqual(result.specLines!.map((l) => l.id), ['ARC-12', 'ARC-11', 'ARC-10']);
});

test('06/AC-34: an ID gives excerpts of its test and file', async () => {
  const { result, text } = await investigated(SHOP, '04 AC-02');
  assert.deepEqual(result.excerpts.map((e) => e.file), ['test/orders.test.ts', 'src/orders/report.ts']);
  assert.ok(text.includes("test('04 AC-02, AC-27") && text.includes('function orderReport'), text);
});

test('06/AC-33: depth counts, not the length of the name', async () => {
  const { result } = await investigated({ 'docs/a.md': '# ARC-10: `src/a-very-long-folder-name-here/`\n# ARC-11: `src/a/b/c/`\n', 'src/a-very-long-folder-name-here/x.ts': fn('payOne'), 'src/a/b/c/y.ts': fn('payTwo') }, 'pay');
  assert.deepEqual(result.specLines!.map((l) => l.id), ['ARC-11', 'ARC-10']);
});

const LONG = 'very long rule text '.repeat(30);

test('06/AC-35: a code question stays within the budget', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(`ARC-${i + 10}`, `${LONG} \`src/orders/total.ts\``)).join('');
  for (const budget of [400, 3000]) {
    const { result, text } = await investigated({ ...SHOP, 'docs/long.md': criteria(rows) }, 'orderTotal', { budget });
    assert.ok(estimateTokens(text) <= budget, `${estimateTokens(text)} of ${budget}`);
    assert.ok((result.specLines ?? []).length <= 5);
    if (budget === 3000) assert.equal(result.specLines!.length, 5);
    else assert.match(text, /cut to fit the 400-token budget/);
  }
});

test('06/AC-36: an ID question stays within the budget', async () => {
  const tests = Array.from({ length: 60 }, (_, i) => testCall(`05/AC-30: case ${i} ${LONG}`)).join('');
  for (const query of ['05 AC-30', 'orderTotal 05/AC-30']) {
    const { text } = await investigated({ ...SHOP, 'test/many.test.ts': tests }, query, { budget: 400 });
    assert.ok(estimateTokens(text) <= 400, `${query}: ${estimateTokens(text)}`);
    assert.match(text, /An export has a date/, query);
    assert.match(text, /cut to fit/, query);
  }
});

test('06/AC-37: an ID whose files are all missing still answers', async () => {
  const { text } = await investigated({ 'docs/a.md': '# ARC-01: `src/gone.ts` and `src/lost.ts`\n' }, 'ARC-01', { budget: 400 });
  assert.ok(estimateTokens(text) <= 400);
  assert.match(text, /# ARC-01:[\s\S]*src\/gone\.ts \(MISSING\)[\s\S]*src\/lost\.ts \(MISSING\)/);
});

/** A function with callers, spec lines that name its file, and enough text to go over a small budget. */
const CHAINED: Record<string, string> = {
  'docs/a.md': criteria(Array.from({ length: 5 }, (_, i) => row(`ARC-1${i}`, `rule ${i} \`src/pay.ts\` ${LONG}`)).join('')),
  'src/pay.ts': `export function payOrder(): number { return 1; }\n${Array.from({ length: 12 }, (_, i) => `export function callerNumber${i}(): number { return payOrder(); }\n`).join('')}`,
};

test('06/AC-38: spec lines are cut after the excerpts and before the chains', async () => {
  const root = project(CHAINED);
  const map = await scanned(root);
  const full = investigate(map, root, 'payOrder', { budget: 16000, limit: 1 });
  assert.ok(full.excerpts.length && full.specLines!.length === 5 && full.chains.length, 'the full pack has every part');
  let cut = 0;
  for (let budget = 400; budget < full.estimatedTokens + 50; budget += 7) {
    const pack = investigate(map, root, 'payOrder', { budget, limit: 1 });
    const lines = pack.specLines?.length ?? 0;
    if (lines < 5) {
      cut++;
      assert.equal(pack.excerpts.length, 0, `budget ${budget}: spec lines were dropped while an excerpt was left`);
    }
    if (!pack.chains.length) assert.equal(lines, 0, `budget ${budget}: a chain was dropped while a spec line was left`);
  }
  assert.ok(cut > 0, 'some budget cuts spec lines');
});

test('06/AC-38: a spec line that did not fit is not replaced by an excerpt', async () => {
  const dir = 'src/modules/orders/checkout/steps';
  const root = project({
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${dir}/calculateTotalForOrder${i}.ts`, fn(`calculateTotal${i}`)])),
    'docs/features/06-a-rather-long-feature-name/acceptance_criteria.md': row('ARC-01', `\`${dir}/calculateTotalForOrder0.ts\` ${'w '.repeat(100)}`),
  });
  const map = await scanned(root);
  let dropped = 0;
  for (let budget = 400; budget < 600; budget++) {
    const pack = investigate(map, root, 'calculateTotal', { budget });
    if (pack.specLines?.length) continue;
    dropped++;
    assert.equal(pack.excerpts.length, 0, `budget ${budget}`);
  }
  assert.ok(dropped > 0);
});

test('06/AC-48: the extra places and paths of an ID go before the chains', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `\`src/some/long/folder/name/file${i}.ts\``).join(' ');
  const files = { 'docs/features/01-a/a.md': `# ARC-01: ${names} ${LONG}\n`, 'docs/features/01-a/b.md': `# ARC-01: ${LONG}\n`, 'docs/features/01-a/c.md': `# ARC-01: ${LONG}\n`, 'src/pay.ts': `${fn('payOrder')}export function useIt(): number { return payOrder(); }\n` };
  const mixed = await investigated(files, 'payOrder ARC-01', { budget: 400 });
  assert.ok(mixed.result.chains.length > 0 && mixed.result.specs!.matches[0].places.length === 1, mixed.text);
  const alone = await investigated(files, 'ARC-01', { budget: 400 });
  assert.match(alone.result.cut ?? '', /spec entries/);
  for (const { text } of [mixed, alone]) assert.ok(estimateTokens(text) <= 400 && /ARC-01 in docs\/features\/01-a\n/.test(text));
});

const DOCUMENTS = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`docs/note${i}.md`, `# orderTotal\n\norderTotal orderTotal\n\n## orderTotal again\n`]));

test('06/AC-39: a code search is not crowded by documents', async () => {
  const files = { ...SHOP, ...DOCUMENTS };
  const [read, unread] = [await mapOf(files), await mapOf(files, CODE_PACKS)];
  assert.deepEqual(search(read, 'orderTotal'), search(unread, 'orderTotal'));
  assert.ok(search(read, 'orderTotal').hits.every((h) => !h.file.endsWith('.md')));
});

const PLAIN = { ...DOCUMENTS, 'src/orders/total.ts': fn('orderTotal'), 'src/abc.ts': fn('abc12'), 'test/a.test.ts': testCall('ABC-12: x') };

test('06/AC-40: an unknown ID is searched as before', async () => {
  const [read, unread] = [await mapOf(PLAIN), await mapOf(PLAIN, CODE_PACKS)];
  assert.deepEqual(search(read, 'ABC-12'), search(unread, 'ABC-12'));
  assert.ok(search(read, 'ABC-12').hits.length > 0);
});

test('06/AC-41: investigate answers as before without specs', async () => {
  const root = project(PLAIN);
  const answer = async (packs: typeof PACKS) => investigate((await scan({ root, packs, full: true })).map, root, 'orderTotal');
  assert.deepEqual(await answer(PACKS), await answer(CODE_PACKS));
});

test('06/AC-42: a very large document adds no note to a code answer', async () => {
  const root = project({ 'src/a.ts': fn('alpha'), 'docs/big.md': `# ARC-01: x\n${'text\n'.repeat(100)}` });
  const { map } = await scan({ root, packs: PACKS, maxDataFileBytes: 100 });
  assert.ok(record(map, 'docs/big.md').skipped);
  assert.doesNotMatch(renderSearch(search(map, 'alpha')), /big\.md|Coverage/);
});

test('06/AC-43: the map grows by the file entry only', async () => {
  const map = await mapOf(SHOP);
  for (const options of [{ zoom: 1 as const }, { zoom: 2 as const }, { full: true }]) {
    const lines = renderMap(map, options).split('\n').filter((l) => /architecture|ARC-/.test(l));
    assert.deepEqual(lines.map((l) => l.replace(/^[^\w]+/, '')), ['architecture.md']);
  }
});

test('06/AC-44: the same files give the same output', async () => {
  const root = project(SHOP);
  const first = await scan({ root, packs: PACKS });
  const second = await scan({ root, packs: PACKS });
  const full = await scan({ root, packs: PACKS, full: true });
  assert.deepEqual(stableMap(second.map), stableMap(first.map));
  assert.deepEqual(stableMap(full.map), stableMap(first.map));
  assert.deepEqual(stableTopology(full.topology), stableTopology(first.topology));
  assert.equal(renderSearch(search(second.map, 'AC-02')), renderSearch(search(first.map, 'AC-02')));
});

test('06/AC-45: hook answers do not change', async () => {
  const root = project(SHOP);
  await scanned(root);
  const [prompt, userHome] = ['why does orderReport break 04/AC-02', tempDir()];
  const answers = {
    prompt: await prePromptEnrich({ prompt, cwd: root }, { userHome }),
    invoke: await preInvokeEnrich({ lastUserInput: prompt, cwd: root }, { userHome, stateDir: tempDir() }),
    grep: await preGrepEnrich({ tool_name: 'Grep', tool_input: { pattern: 'orderReport AC-02' }, cwd: root }, userHome),
  };
  for (const [hook, answer] of Object.entries(answers)) {
    assert.match(answer, /orderReport/, hook);
    assert.doesNotMatch(answer, /Spec links/, hook);
  }
});

test('06/AC-46: a bare root file name is a link only while the file exists', async () => {
  const doc = { 'docs/a.md': '# ARC-01: `package.json` and `./setup.json`\n' };
  assert.deepEqual(matches(await mapOf(doc), 'ARC-01')[0].files.map((f) => [f.path, f.state]), [['setup.json', 'missing']]);
  assert.equal(matches(await mapOf({ ...doc, 'package.json': '{}' }), 'ARC-01')[0].files[0].state, 'file');
});

test('06/AC-47: Atlas\'s own output is not a linked file', async () => {
  const root = project({ 'docs/a.md': '# ARC-01: `index/project_structure.md`\n', 'index/.gitignore': '!*\n' });
  const options = { root, out: path.join(root, 'index'), packs: PACKS };
  await scan(options);
  assert.equal(matches((await scan(options)).map, 'ARC-01')[0].files[0].state, 'unscanned');
});

test('06/AC-48: the first spec line of an ID outlives a call chain', async () => {
  const { result, text } = await investigated({ ...CHAINED, 'docs/b.md': `# ARC-90: kept ${LONG}\n` }, 'payOrder ARC-90', { budget: 400 });
  assert.ok(estimateTokens(text) <= 400);
  assert.match(text, /ARC-90 in docs\/b\.md/);
  assert.match(result.cut ?? '', /\d+ chains/);
});
