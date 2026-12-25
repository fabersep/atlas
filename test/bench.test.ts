import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO, tempDir } from './helpers.js';

const SUITE = path.join(REPO, 'bench', 'suite');
const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(SUITE, file), 'utf8')) as T;

test('04/AC-37: retrieval scores the first distinct file of the key and how many were found', async () => {
  const { scoreFiles, summarize } = (await import(pathToFileURL(path.join(SUITE, 'retrieval.mjs')).href)) as {
    scoreFiles: (files: string[], key: string[]) => { found: number; first: number };
    summarize: (rows: object[]) => { top: number; meanReciprocalRank: number };
  };
  assert.deepEqual(scoreFiles(['a.ts', 'a.ts', 'b.ts', 'c.ts'], ['b.ts', 'z.ts']), { found: 1, first: 2 });
  assert.deepEqual(scoreFiles(['a.ts'], ['z.ts']), { found: 0, first: 0 });
  const total = summarize([{ first: 2, found: 1, of: 2 }, { first: 6, found: 1, of: 1 }, { first: 0, found: 0, of: 1 }]);
  assert.equal(total.top, 1, 'the sixth file is outside the first five');
  assert.equal(total.meanReciprocalRank.toFixed(3), ((1 / 2 + 1 / 6) / 3).toFixed(3));
});

test('04/AC-38: every task has its fixed query forms', () => {
  const { queries } = readJson<{ queries: Record<string, Record<string, { short?: string; plain?: string }>> }>('retrieval.json');
  for (const [project, byTask] of Object.entries(queries)) {
    const { tasks } = readJson<{ tasks: Array<{ id: string; category: string }> }>(`tasks/${project}.json`);
    assert.deepEqual(Object.keys(byTask).sort(), tasks.map((t) => t.id).sort());
    for (const t of tasks) {
      assert.ok(byTask[t.id].short, t.id);
      assert.equal(Boolean(byTask[t.id].plain), t.category === 'b' || t.category === 'e', t.id);
    }
  }
});

test('04/AC-39: retrieval stops on a project at another commit', () => {
  const root = tempDir();
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  const r = spawnSync('node', [path.join(SUITE, 'retrieval.mjs'), 'n8n', root], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^project is at [0-9a-f]{40}, expected [0-9a-f]{40}/);
  assert.deepEqual(fs.readdirSync(root), ['.git']);
});

test('04/AC-45: the real-use check counts the sessions Atlas took part in', () => {
  const dir = tempDir();
  const project = (name: string, indexed: boolean) => {
    const root = path.join(dir, name);
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    if (indexed) {
      fs.mkdirSync(path.join(root, '.faber-atlas'));
      fs.writeFileSync(path.join(root, '.faber-atlas', 'ast_code_map.json'), '{}');
    }
    return root;
  };
  const indexed = project('indexed', true);
  // A worktree without an index inside an indexed project is a project of its own.
  const plain = project('indexed/worktree', false);
  const timestamp = '2026-01-10T10:00:00.000Z';
  const search = (id: string, sessionId: string, cwd: string) => ({
    type: 'assistant', timestamp, sessionId, cwd, message: { content: [{ type: 'tool_use', id, name: 'Grep', input: { pattern: 'x' } }] },
  });
  const matches = { type: 'attachment', timestamp, attachment: { type: 'hook_additional_context', toolUseID: 's1', content: ['Tip: use mcp__faber-atlas__flow(symbol) or more'] } };
  const sessions = path.join(dir, 'sessions');
  fs.mkdirSync(sessions);
  const write = (name: string, events: object[]) => fs.writeFileSync(path.join(sessions, name), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  write('one.jsonl', [search('s1', 'one', indexed), matches]);
  write('one-subagent.jsonl', [search('s2', 'one', indexed)]);
  write('two.jsonl', [search('s3', 'two', indexed)]);
  write('three.jsonl', [search('s4', 'three', plain)]);

  const out = execFileSync('node', [path.join(SUITE, 'usage.mjs'), '--since', '2026-01-01', '--projects', sessions], { encoding: 'utf8' });
  assert.match(out, /all projects: +1 of 3\n/);
  assert.match(out, /projects with an index now: +1 of 2\n/);
});

test('04/AC-40, 04/AC-41: the real-use check counts each call once and prints counts only', () => {
  const dir = tempDir();
  const timestamp = '2026-01-10T10:00:00.000Z';
  const use = (id: string, name: string, input: object) => ({ type: 'assistant', timestamp, message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id: string, content: string) => ({ type: 'user', timestamp, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const first = [
    { type: 'user', timestamp, message: { content: 'secretPrompt' } },
    use('s1', 'Bash', { command: 'cd app && grep -rn secretSymbol src/secret.ts' }),
    { type: 'attachment', timestamp, attachment: { type: 'hook_additional_context', toolUseID: 's1', content: ['Tip: use mcp__faber-atlas__flow(symbol) or more'] } },
    result('s1', 'x'.repeat(300)),
    use('s2', 'Grep', { pattern: 'other' }),
    result('s2', 'x'.repeat(100)),
    use('a1', 'mcp__faber-atlas__search', { query: 'secretSymbol' }),
  ];
  const lines = (events: object[]) => `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
  fs.writeFileSync(path.join(dir, 'one.jsonl'), lines(first));
  fs.writeFileSync(path.join(dir, 'resumed.jsonl'), `${lines(first.slice(0, 4))}{"half`);

  const out = execFileSync('node', [path.join(SUITE, 'usage.mjs'), '--since', '2026-01-01', '--projects', dir], { encoding: 'utf8' });
  assert.match(out, /2 transcripts, 3 tool calls/);
  assert.match(out, /Searches .*: +2\n/);
  assert.match(out, /with Atlas matches added: +1\n/);
  assert.match(out, /Atlas tools or Scout called: +1\n/);
  assert.match(out, /\| code search \| 2 \| 100\.0% \|/);
  assert.doesNotMatch(out, /secret/);
});
