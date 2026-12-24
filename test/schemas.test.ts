import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { PACKS } from '../packs/index.js';
import { scan } from '../src/scan/scan.js';
import { SCHEMA_VERSION } from '../src/version.js';
import { packFolders, fixturePaths } from './golden.js';
import { read, readJson, REPO, tempDir } from './helpers.js';

const SCHEMAS = ['ast_code_map.schema.json', 'topology.schema.json'];
const schemaFile = (name: string) => path.join(REPO, 'schema', name);

test('CIN-06: every JSON output carries its versions and follows the published schema', async () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = SCHEMAS.map((s) => ajv.compile(readJson(schemaFile(s))));
  for (const pack of packFolders()) {
    const { map, topology } = await scan({ root: fixturePaths(pack).project, out: path.join(tempDir(), 'out'), packs: PACKS });
    for (const [i, doc] of [map, topology].entries()) {
      assert.equal(doc.schemaVersion, SCHEMA_VERSION);
      assert.match(doc.generatorVersion, /^\d+\.\d+\.\d+/);
      assert.ok(validate[i](doc), `${pack} ${SCHEMAS[i]}: ${JSON.stringify(validate[i].errors?.slice(0, 3))}`);
    }
  }
});

test('CIN-06: a schema changes only with a new schema version or a reviewed lock update', () => {
  const lock = readJson<{ schemaVersion: number; sha256: Record<string, string> }>(schemaFile('schema-lock.json'));
  const changed = SCHEMAS.filter((s) => crypto.createHash('sha256').update(read(schemaFile(s))).digest('hex') !== lock.sha256[s]);
  if (SCHEMA_VERSION !== lock.schemaVersion) return;
  assert.deepEqual(changed, [], 'A schema changed but the schema version did not. A breaking change needs a new schema version and a new major release; a change that only adds an optional field updates schema/schema-lock.json in the same pull request.');
});

test('01/AC-64: a call site may carry a non-empty via, and nothing else changes', () => {
  const validate = new Ajv2020({ strict: true }).compile(readJson<object>(schemaFile('ast_code_map.schema.json')));
  const call = { callee: 'f', method: 'f', line: 1, kind: 'calls' };
  const doc = (c: object) => ({
    schemaVersion: SCHEMA_VERSION, generatorVersion: '1.0.0', generatedAt: '', rootName: 'p',
    summary: { files: 1, parsed: 1, reused: 0, failed: [], unsupported: {}, languages: {}, partial: [], symbols: 1, rawTokens: 0, skeletonTokens: 0, durationMs: 0 },
    audit: [],
    files: [{ path: 'a.py', language: 'python', sizeBytes: 0, mtimeMs: 0, symbols: [{ kind: 'function', name: 'f', signature: 'def f()', exported: true, visibility: 'public', lineStart: 1, lineEnd: 1, calls: [c] }], imports: [], skeleton: '', rawTokens: 0, skeletonTokens: 0 }],
  });
  assert.ok(validate(doc(call)), JSON.stringify(validate.errors));
  assert.ok(validate(doc({ ...call, via: 'a:f' })), JSON.stringify(validate.errors));
  assert.ok(!validate(doc({ ...call, via: '' })));
});
