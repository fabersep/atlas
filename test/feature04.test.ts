import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { planOrApplyInit, RULES_BLOCK_START } from '../src/init/init.js';
import { tempDir } from './helpers.js';

function rulesAfterInit(scout: boolean | undefined): string {
  const home = tempDir();
  planOrApplyInit({ userHome: home, engines: ['claude-code'], ...(scout === undefined ? {} : { scout }) });
  return fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8');
}

test('04/AC-24: init --no-scout writes Atlas rules that do not delegate to the Scout', () => {
  const text = rulesAfterInit(false);
  assert.ok(text.includes(RULES_BLOCK_START) && text.includes('ToolSearch'));
  assert.ok(!text.includes('atlas-scout'), text);
  assert.ok(text.includes('Use Grep/Glob only for exact literal text'), text);
  assert.ok(text.includes('Reserve full-file `Read` strictly for files you are going to edit'), text);
});

test('04/AC-25: default init writes Atlas rules that delegate multi-file exploration to the Scout', () => {
  const text = rulesAfterInit(undefined);
  assert.ok(text.includes('delegate code discovery to the `atlas-scout` agent first'), text);
});

test('03/AC-10: the Scout routing paragraph comes before the Atlas tool list', () => {
  const text = rulesAfterInit(undefined);
  const route = text.indexOf('delegate code discovery to the `atlas-scout` agent first');
  assert.ok(route > 0 && route < text.indexOf('investigate(query)'), text);
  assert.ok(text.includes('pointers are already verified'), text);
  assert.ok(text.includes('call `impact` on that symbol yourself before any Grep'), text);
  assert.ok(!rulesAfterInit(false).includes('Route first'));
});
