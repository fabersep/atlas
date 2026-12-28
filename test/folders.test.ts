import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { McpHandler } from '../src/mcp/server.js';
import { scan } from '../src/scan/scan.js';
import { tempDir, writeFiles } from './helpers.js';

/** `01/AC-83` to `01/AC-85`: the folders a scan leaves out, how to take one back in, and how Atlas names them. */

const CODE = 'export const a = 1;\n';
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'bin.js');
const cli = (...args: string[]) => execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

const withCode = (...folders: string[]) => Object.fromEntries(folders.map((f) => [`${f}/x.ts`, CODE]));
const folderOf = (file: string) => path.posix.dirname(file);
const codeFolders = (files: Array<{ path: string }>) => files.filter((f) => f.path.endsWith('.ts')).map((f) => folderOf(f.path)).sort();

test('01/AC-83 platform and .NET folders are left out only next to the file of their tool', async () => {
  const root = tempDir();
  writeFiles(root, {
    ...withCode('apps/web/src', 'apps/web/public', 'server/src/bin', 'packages/linux', 'mobile/web', 'mobile/ios', 'mobile/lib/web', 'native/ios', 'native/web', 'api/bin', 'api/obj', 'lib/bin', 'lib/obj'),
    'mobile/pubspec.yaml': 'name: mobile\n', 'native/package.json': '{ "name": "native" }', 'api/Api.csproj': '<Project />', 'lib/Lib.fsproj': '<Project />',
    'docs/paths.md': '# Rules\n\n### FR-01: Where\n\nIn `mobile/web/x.ts` and `apps/web/src/x.ts`.\n',
  });
  const out = path.join(tempDir(), 'out');
  const kept = ['apps/web/public', 'apps/web/src', 'mobile/lib/web', 'native/web', 'packages/linux', 'server/src/bin'];
  const first = (await scan({ root, out, packs: PACKS })).map;
  assert.deepEqual(codeFolders(first.files), kept);
  const paths = first.files.find((f) => f.path === 'docs/paths.md')!.specs!.flatMap((s) => s.paths);
  assert.deepEqual(paths.map((p) => [p.path, p.state]), [['mobile/web/x.ts', 'unscanned'], ['apps/web/src/x.ts', 'file']]);

  fs.rmSync(path.join(root, 'mobile/pubspec.yaml'));
  assert.deepEqual(codeFolders((await scan({ root, out, packs: PACKS })).map.files), [...kept, 'mobile/ios', 'mobile/web'].sort());
});

test('01/AC-84 a .contextignore line takes a folder back in, but not what another rule leaves out', async () => {
  const root = tempDir();
  writeFiles(root, {
    ...withCode('build', 'build/node_modules/lib', 'admin/build', 'Vendor', 'dist', 'out', 'web', 'legacy/build'),
    'build/.env': 'KEY=1\n', 'build/credentials.json': '{ "token": "x" }\n', 'pubspec.yaml': 'name: app\n',
    '.gitignore': 'dist/\n', '.contextignore': 'legacy/build/\n!/build/\n!vendor/\n!dist/\n!out/\n!/web/\n', 'legacy/.contextignore': '!build/\n',
  });
  const { map } = await scan({ root, out: path.join(tempDir(), 'map'), exclude: ['out'], packs: PACKS });
  assert.deepEqual(codeFolders(map.files), ['Vendor', 'build', 'web']);
  assert.deepEqual(map.files.filter((f) => f.path.startsWith('build/')).map((f) => f.path), ['build/x.ts']);
});

test('01/AC-85 scan and map at zoom 0 name the folders left out by name', async () => {
  const root = tempDir();
  const named = ['a/build', 'b/vendor', 'c/build', 'd/vendor', 'e/build', 'f/build', 'g/vendor'];
  writeFiles(root, { ...withCode('src', ...named, 'node_modules/lib', 'dist', 'web'), 'pubspec.yaml': 'name: app\n', '.gitignore': 'dist/\n' });
  const line = 'Left out by folder name: a/build, b/vendor, c/build, d/vendor, e/build and 2 more. To scan the first one, add "!/a/build/" to .contextignore.';
  const count = (text: string) => text.split('\n').filter((l) => l.includes('Left out by folder name')).length;
  const out = path.join(root, '.faber-atlas');

  const texts = [cli('scan', root), cli('map', '--zoom', '0', '--out', out)];
  const mcp = await new McpHandler({ cwd: root, userHome: tempDir() }).callTool('map', { zoom: 0 });
  texts.push(mcp.content[0].text);
  for (const text of texts) {
    assert.ok(text.includes(line), text);
    assert.equal(count(text), 1);
  }
  assert.deepEqual(JSON.parse(cli('scan', root, '--json')).summary.leftOut, named);
  assert.equal(count(cli('map', '--zoom', '1', '--out', out)), 0);

  const plain = tempDir();
  writeFiles(plain, withCode('src'));
  assert.equal(count(cli('scan', plain)), 0);
  assert.equal(count(cli('map', '--zoom', '0', '--out', path.join(plain, '.faber-atlas'))), 0);
});
