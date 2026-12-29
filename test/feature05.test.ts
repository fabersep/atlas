import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { preInvokeEnrich } from '../src/context/pre-invoke.js';
import { prePromptEnrich } from '../src/context/pre-prompt.js';
import { HYGIENE_HOOK_REMINDER, manualHygieneNote } from '../src/hygiene/assets.js';
import { HygieneConfigError, loadHygieneConfig } from '../src/hygiene/config.js';
import { ANTIGRAVITY_HYGIENE_HOOK_KEY, hygieneHookOutput, shouldWrap } from '../src/hygiene/hook.js';
import { logScoutPath, quietTestsSkillPath } from '../src/hygiene/initPlans.js';
import { commandSlug, isStalePart, listLogs, pruneLogs } from '../src/hygiene/logs.js';
import { Redactor } from '../src/hygiene/redact.js';
import { resolveWindowsCmdShim } from '../src/hygiene/run.js';
import { antigravityHooksPath, BACKUP_SUFFIX, planOrApplyInit } from '../src/init/init.js';
import { runDoctor } from '../src/metrics/doctor.js';
import { metricsPath, readMetrics } from '../src/metrics/log.js';
import { computeStats, formatShareCard, formatStats } from '../src/metrics/stats.js';
import { scan } from '../src/scan/scan.js';
import { PACKS } from '../packs/index.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

const BIN = path.join(REPO, 'dist', 'src', 'bin.js');
const NODE = process.execPath;

/** A git project (a `.git` folder is enough for root detection) with a fixture generator and fake tools on PATH. */
function project(files: Record<string, string> = {}): { root: string; home: string; bin: string } {
  const root = tempDir('faber-hygiene-');
  const home = tempDir('faber-hygiene-home-');
  writeFiles(root, { '.git/HEAD': 'ref: refs/heads/main\n', ...files });
  const bin = path.join(root, 'fakebin');
  fs.mkdirSync(bin);
  return { root, home, bin };
}

/** A fake executable that prints `lines` lines and exits with `code`. */
function fakeTool(dir: string, name: string, lines: number, code = 0): void {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\ni=1\nwhile [ $i -le ${lines} ]; do echo "ok $i - a passing test case with some padding text"; i=$((i+1)); done\nexit ${code}\n`);
  fs.chmodSync(file, 0o755);
}

interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

function hygiene(p: { root: string; home: string; bin: string }, args: string[], cwd = p.root): Result {
  const r = spawnSync(NODE, [BIN, 'hygiene', 'run', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, FABER_USER_HOME: p.home, PATH: `${p.bin}${path.delimiter}${process.env.PATH}` },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Runs `node gen.mjs` where gen.mjs is the given script. */
function gen(p: { root: string; home: string; bin: string }, script: string, args: string[] = [], cwd = p.root): Result {
  fs.writeFileSync(path.join(p.root, 'gen.mjs'), script);
  return hygiene(p, [...args, '--', NODE, path.join(p.root, 'gen.mjs')], cwd);
}

const logsOf = (root: string) => {
  const dir = path.join(root, '.faber-atlas', 'logs');
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => path.join(dir, f)) : [];
};
const savedPath = (out: string) => /(?:saved|log): (\S+)$/m.exec(out.split('\n')[0])?.[1];
const lines = (n: number, f: (i: number) => string) => `for (let i = 1; i <= ${n}; i++) console.log((${f.toString()})(i));`;

test('05/AC-01, AC-02: small output passes through cleaned, interleaved in order, exit code kept, nothing written', () => {
  const p = project();
  const r = gen(
    p,
    `process.stdout.write('\\x1b[32mone\\x1b[0m\\n');
     setTimeout(() => {
       process.stderr.write('two\\n');
       setTimeout(() => {
         console.log('\\x1b[1mthree\\x1b[22m');
         console.log('four');
         console.log('five');
         process.exitCode = 2;
       }, 25);
     }, 25);`,
  );
  assert.equal(r.status, 2);
  assert.deepEqual(r.stdout.trim().split('\n'), ['one', 'two', 'three', 'four', 'five']);
  assert.ok(!r.stdout.includes('\x1b'));
  assert.equal(fs.existsSync(path.join(p.root, '.faber-atlas')), false);
});

test('05/AC-16: small pass-through output is redacted in memory with zero disk writes', () => {
  const p = project();
  const r = gen(p, `console.log('start'); console.log('API_KEY=secret123'); console.log('end');`);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('API_KEY=[REDACTED]'));
  assert.ok(!r.stdout.includes('secret123'));
  assert.equal(fs.existsSync(path.join(p.root, '.faber-atlas')), false);
});

test('05/AC-03: a nested folder of a fresh repo logs to the git root, which ignores itself', () => {
  const p = project({ 'packages/app/README.md': '# app\n' });
  execFileSync('git', ['init', '-q', p.root]);
  const r = gen(p, lines(100, (i) => `row ${i}`), [], path.join(p.root, 'packages', 'app'));
  assert.equal(r.status, 0);
  assert.equal(logsOf(p.root).length, 1);
  assert.equal(fs.readFileSync(path.join(p.root, '.faber-atlas', '.gitignore'), 'utf8').split('\n')[1], '*');
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: p.root, encoding: 'utf8' });
  assert.ok(!status.includes('.faber-atlas'), status);
});

test('05/AC-05, AC-35: a large passing npm test prints one PASS line and records a privacy-safe metric', async () => {
  const p = project({ 'src/a.ts': 'export const a = 1;\n' });
  await scan({ root: p.root, packs: PACKS });
  fakeTool(p.bin, 'npm', 500);
  const r = hygiene(p, ['--', 'npm', 'test']);
  assert.equal(r.status, 0);
  const out = r.stdout.trim().split('\n');
  assert.equal(out.length, 1, r.stdout);
  assert.match(out[0], /^PASS \| exit=0 \| 500 lines \| [\d.]+ KB \| \d+ ms \| npm test \| log: /);
  const saved = savedPath(r.stdout)!;
  assert.equal(fs.readFileSync(saved, 'utf8').split('\n').length, 501);

  const events = readMetrics(path.join(p.root, '.faber-atlas')).filter((e) => e.event === 'hygiene');
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0]).sort(), ['durationMs', 'emittedBytes', 'emittedLines', 'event', 'kind', 'mode', 'outcome', 'rawBytes', 'rawLines', 'redactions', 'ts']);
  const raw = fs.readFileSync(metricsPath(path.join(p.root, '.faber-atlas')), 'utf8');
  assert.ok(!raw.includes('npm') && !raw.includes(p.root) && !raw.includes('passing'), 'no command, path or output in metrics');
  const stats = computeStats(path.join(p.root, '.faber-atlas'));
  assert.equal(stats.hygiene.runs, 1);
  assert.equal(stats.hygiene.rawLines, 500);
  assert.match(formatStats(stats), /Output Hygiene: +1 offloaded runs \(1 one-line PASS\)/);
});

test('05/AC-06: a large plain-text query prints a head/tail Preview Card', () => {
  const p = project();
  const r = gen(p, lines(300, (i) => `entry ${i} ${'x'.repeat(160)}`));
  assert.equal(r.status, 0);
  const out = r.stdout;
  assert.match(out.split('\n')[0], /^OUTPUT OFFLOADED \| exit=0 \| kind=text \| 300 lines \| [\d.]+ KB \|.*saved: .*\.log$/);
  assert.ok(out.includes('--- first 5 lines ---\nentry 1 '));
  assert.ok(out.includes('--- 290 lines omitted ---'));
  assert.ok(out.includes('--- last 5 lines ---\nentry 296 '));
  assert.ok(out.includes('log-scout'));
  assert.ok(fs.existsSync(savedPath(out)!));
});

test('05/AC-07: a large failure shows matching error lines and a 10-line tail', () => {
  const p = project();
  const r = gen(p, `${lines(400, (i) => (i === 210 || i === 215 ? `AssertionError: expected ${i}` : `ok ${i}`))} process.exitCode = 1;`);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^FAIL \(OFFLOADED\) \| exit=1 \| kind=text \| 400 lines/);
  assert.ok(r.stdout.includes('L210: AssertionError: expected 210\nL215: AssertionError: expected 215'));
  assert.ok(r.stdout.includes('--- last 10 lines ---\nok 391\n'));
});

/** `count` lines of text that are exactly `bytes` long together. */
function textFile(count: number, bytes: number, special: Record<number, string> = {}): string {
  const all = Array.from({ length: count }, (_, i) => special[i + 1] ?? `# Part ${i + 1} `.padEnd(Math.floor(bytes / count) - 1, 'x'));
  const text = `${all.join('\n')}\n`;
  return `${text.slice(0, -1)}${'y'.repeat(bytes - text.length)}\n`;
}

test('05/AC-49: a file read is printed unchanged and not saved, whatever its number of lines', () => {
  const file = textFile(300, 20_000, { 120: 'API_KEY=abc123def456', 130: '\u001b[31mred\u001b[0m' });
  const p = project({ 'notes.md': file });
  const cat = fs.existsSync('/bin/cat') ? '/bin/cat' : 'cat';
  for (const command of [['sed', '-n', '100,250p'], ['cat'], ['head', '-n', '200'], ['tail', '-n', '200'], ['nl'], [cat]]) {
    const direct = execFileSync(command[0], [...command.slice(1), 'notes.md'], { cwd: p.root, encoding: 'utf8' });
    const r = hygiene(p, ['--', ...command, 'notes.md']);
    // `nl` puts a number in front, so its line is no assignment at a line start; the redaction rule itself is AC-10's.
    const expected = direct.replace('\u001b[31mred\u001b[0m', 'red').replace(/^API_KEY=.*$/m, 'API_KEY=[REDACTED]');
    assert.equal(r.stdout, expected, command.join(' '));
    assert.equal(r.status, 0);
  }
  assert.deepEqual(logsOf(p.root), []);
});

test('05/AC-50: a file read above the limit, or of a binary file, gets a Preview Card', () => {
  const p = project({ 'fits.txt': textFile(300, 30_000), 'over.txt': textFile(300, 30_001) });
  fs.writeFileSync(path.join(p.root, 'image.png'), Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(10_000)]));
  assert.equal(hygiene(p, ['--', 'cat', 'fits.txt']).stdout, fs.readFileSync(path.join(p.root, 'fits.txt'), 'utf8'));
  assert.deepEqual(logsOf(p.root), []);
  for (const name of ['over.txt', 'image.png']) {
    const r = hygiene(p, ['--', 'cat', name]);
    assert.match(r.stdout, /^OUTPUT OFFLOADED/);
    assert.deepEqual(fs.readFileSync(savedPath(r.stdout)!), fs.readFileSync(path.join(p.root, name)));
  }
});

test('05/AC-51: max_read_bytes moves the limit for file reads, and a larger max_bytes wins', () => {
  const p = project({ 'small.txt': textFile(300, 20_000), 'large.txt': textFile(300, 50_000), '.faber-atlas.json': '{ "max_read_bytes": 5000 }' });
  assert.match(hygiene(p, ['--', 'cat', 'small.txt']).stdout, /^OUTPUT OFFLOADED/);
  assert.equal(hygiene(p, ['--max-bytes', '60000', '--', 'cat', 'large.txt']).stdout, fs.readFileSync(path.join(p.root, 'large.txt'), 'utf8'));
  assert.equal(hygiene(p, ['--max-read-bytes', '20000', '--', 'cat', 'small.txt']).stdout, fs.readFileSync(path.join(p.root, 'small.txt'), 'utf8'));
});

test('05/AC-52: an explicit mode turns the rule for file reads off', () => {
  const p = project({ 'notes.txt': textFile(300, 20_000) });
  for (const [mode, start] of [['general', /^OUTPUT OFFLOADED/], ['check', /^PASS/]] as const) {
    const r = hygiene(p, ['--mode', mode, '--', 'cat', 'notes.txt']);
    assert.match(r.stdout, start);
    assert.equal(fs.readFileSync(savedPath(r.stdout)!, 'utf8'), fs.readFileSync(path.join(p.root, 'notes.txt'), 'utf8'));
  }
});

test('05/AC-47: a failing TAP run shows its failed tests, not an outline of its # lines', () => {
  const p = project();
  const r = gen(p, `for (let i = 1; i <= 300; i++) {
    console.log('# Subtest: reports error ' + i);
    console.log((i === 210 ? 'not ok ' : 'ok ') + i + ' - reports error ' + i);
    if (i <= 20) console.log('\\u2714 rejects a failed login ' + i);
  }
  process.exitCode = 1;`);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^FAIL \(OFFLOADED\) \| exit=1 \| kind=text/);
  assert.ok(r.stdout.includes('--- matching error lines (1) ---\nL440: not ok 210 - reports error 210\n'));
  assert.ok(!r.stdout.includes('markdown outline'));
});

/** The lines of the error section of a card. */
const errorSection = (card: string): string[] => card.split(/--- matching error lines \(\d+\) ---\n/)[1].split('\n---')[0].split('\n');

test('05/AC-53: real errors come before lines that only mention a failure', () => {
  const p = project();
  const r = gen(p, `for (let i = 1; i <= 30; i++) console.log(' > suite ' + i + ' (7 tests | 7 failed)');
    for (let i = 1; i <= 100; i++) console.log('    at step ' + i);
    console.log('TypeError: take is not a number'); console.log('src/a.ts(3,4): error TS2322: wrong type');
    process.exitCode = 1;`);
  const shown = errorSection(r.stdout);
  assert.ok(shown.includes('L131: TypeError: take is not a number'));
  assert.ok(shown.includes('L132: src/a.ts(3,4): error TS2322: wrong type'));
});

test('05/AC-54: a repeated error is shown once with its count, before rarer ones', () => {
  const p = project();
  const r = gen(p, `for (let i = 1; i <= 15; i++) console.log('AssertionError: case ' + i);
    for (let i = 1; i <= 104; i++) { console.log('Error: record is not valid'); console.log('    at read'); }
    process.exitCode = 1;`);
  const shown = errorSection(r.stdout);
  assert.deepEqual(shown.filter((l) => l.includes('record is not valid')), ['L16: (104x) Error: record is not valid']);
  assert.equal(shown.length, 10);
});

test('05/AC-55: an indented error is shown below its heading, equal findings of two files stay apart', () => {
  const p = project();
  const r = gen(p, `for (let f = 1; f <= 60; f++) {
    console.log('/repo/src/file' + f + '.ts');
    console.log('  30:14  warning  No magic number');
    if (f === 20 || f === 40) console.log('  291:1  error  File has too many lines');
    console.log('');
  }
  process.exitCode = 1;`);
  assert.deepEqual(errorSection(r.stdout), [
    'L58: /repo/src/file20.ts', 'L60:   291:1  error  File has too many lines',
    'L119: /repo/src/file40.ts', 'L121:   291:1  error  File has too many lines',
  ]);
});

test('05/AC-57: an error is shown below the failed test named right above it', () => {
  const p = project();
  const r = gen(p, `for (let i = 1; i <= 7; i++) {
    console.log(' FAIL  test/a.test.ts > case ' + i); console.log('AssertionError: expected ' + (i < 3 ? 'same' : i));
    for (let l = 1; l <= 20; l++) console.log('- line ' + l);
  }
  process.exitCode = 1;`);
  const shown = errorSection(r.stdout);
  assert.deepEqual(shown.slice(0, 5), ['L1:  FAIL  test/a.test.ts > case 1', 'L2: (2x) AssertionError: expected same', 'L23:  FAIL  test/a.test.ts > case 2', 'L45:  FAIL  test/a.test.ts > case 3', 'L46: AssertionError: expected 3']);
  assert.deepEqual(shown.slice(-2), ['L133:  FAIL  test/a.test.ts > case 7', 'L134: AssertionError: expected 7']);
});

test('05/AC-56: the last matching line, often the summary, is kept', () => {
  const p = project();
  const r = gen(p, `for (let i = 1; i <= 50; i++) console.log('Error: problem ' + i);
    console.log(' Tests  50 failed | 377 passed');
    for (let i = 1; i <= 20; i++) console.log('notice ' + i);
    process.exitCode = 1;`);
  const shown = errorSection(r.stdout);
  assert.equal(shown.length, 10);
  assert.equal(shown[9], 'L51:  Tests  50 failed | 377 passed');
});

test('05/AC-08: large JSON on stdout gets a shape and sample card, stderr warnings still saved', () => {
  const p = project();
  const r = gen(p, `console.error('DeprecationWarning: old api'); console.error('  use the new one');
    console.log(JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: i, name: 'item ' + i, tags: ['a', 'b'], meta: { ok: true } }))));`);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /kind=json/);
  const shape = r.stdout.split('--- json shape ---\n')[1].split('\n--- sample')[0].split('\n');
  assert.ok(shape.length <= 30);
  assert.equal(shape[0], 'array[200] of:');
  assert.ok(r.stdout.includes('--- sample (first item) ---\n{\n  "id": 0,'));
  const saved = fs.readFileSync(savedPath(r.stdout)!, 'utf8');
  assert.ok(saved.includes('DeprecationWarning') && saved.includes('"name":"item 199"'));
  assert.ok(savedPath(r.stdout)!.endsWith('.json'));
});

test('05/AC-09: large NDJSON gets the first record shape and the record count', () => {
  const p = project();
  const r = gen(p, lines(500, (i) => JSON.stringify({ seq: i, level: 'info', msg: 'event number ' + i })));
  assert.match(r.stdout, /^OUTPUT OFFLOADED \| exit=0 \| kind=ndjson/);
  assert.ok(r.stdout.includes('--- ndjson: 500 records; shape of the first record ---'));
  assert.ok(r.stdout.includes('  seq: number'));
});

test('05/AC-10: large Markdown gets a heading outline and opening snippet', () => {
  const p = project();
  const body = `# Guide\\n\\nIntro paragraph.\\n\\n\`\`\`\\n# not a heading\\n\`\`\`\\n\\n## Install\\n${'text line\\n'.repeat(700)}## Usage\\nmore\\n`;
  const r = gen(p, `process.stdout.write("${body}");`);
  assert.match(r.stdout, /kind=markdown/);
  assert.ok(r.stdout.includes('--- markdown outline (3 headings) ---\n# Guide\n  ## Install\n  ## Usage\n--- opening ---\n# Guide'));
  assert.ok(savedPath(r.stdout)!.endsWith('.md'));
});

test('05/AC-11: binary stdout is saved verbatim with a binary card', () => {
  const p = project();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(12 * 1024, 7)]);
  fs.writeFileSync(path.join(p.root, 'img.bin'), png);
  const r = gen(p, `import fs from 'node:fs'; process.stdout.write(fs.readFileSync('img.bin'));`);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^OUTPUT OFFLOADED \| exit=0 \| kind=binary \(image\/png\) \| 12\.0 KB/);
  assert.ok(!r.stdout.includes('\x89PNG'));
  const saved = savedPath(r.stdout)!;
  assert.ok(saved.endsWith('.png'));
  assert.ok(fs.readFileSync(saved).equals(png));
});

test('05/AC-12: a stray Latin-1 byte stays text, previewed with a replacement char, saved raw', () => {
  const p = project();
  const r = gen(p, `const out = []; for (let i = 1; i <= 100; i++) out.push(Buffer.from('caf' + (i === 1 ? '\\xe9' : 'e') + ' ' + i + '\\n', 'latin1')); process.stdout.write(Buffer.concat(out));`);
  assert.match(r.stdout, /kind=text/);
  assert.ok(r.stdout.includes('caf� 1'));
  assert.ok(fs.readFileSync(savedPath(r.stdout)!).includes(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20])));
});

test('05/AC-13: --mode check turns an unknown script into a PASS line', () => {
  const p = project();
  fakeTool(path.join(p.root, 'scripts'), 'verify.sh', 200);
  const r = hygiene(p, ['--mode', 'check', '--', './scripts/verify.sh']);
  assert.match(r.stdout, /^PASS \| exit=0 \| 200 lines/);
  assert.equal(r.stdout.trim().split('\n').length, 1);
});

test('05/AC-14: preview lines are clamped to 200 chars, saved lines stay whole', () => {
  const p = project();
  const r = gen(p, lines(60, (i) => String(i % 10).repeat(500)));
  const shown = r.stdout.split('--- first 5 lines ---\n')[1].split('\n')[0];
  assert.equal(shown.length, 200);
  assert.ok(shown.endsWith(' …[truncated]'));
  assert.equal(fs.readFileSync(savedPath(r.stdout)!, 'utf8').split('\n')[0].length, 500);
});

test('05/AC-15, AC-18: offloaded logs and cards redact secrets, count them, and keep ordinary identifiers', () => {
  const p = project();
  const r = gen(p, `console.log('Authorization: Bearer abcdefghijklmnop123456'); console.log('API_KEY=secret123'); console.log('cache_key=abc123'); console.log('PRIMARY_KEY=id');
    ${lines(96, (i) => `line ${i}`)} console.log('API_KEY=secret123');`);
  assert.match(r.stdout.split('\n')[0], /redacted=3/);
  const saved = fs.readFileSync(savedPath(r.stdout)!, 'utf8');
  for (const text of [saved, r.stdout]) {
    assert.ok(!text.includes('secret123') && !text.includes('abcdefghijklmnop123456'));
    assert.ok(text.includes('cache_key=abc123') && text.includes('PRIMARY_KEY=id'));
  }
  assert.ok(saved.includes('API_KEY=[REDACTED]') && saved.includes('Bearer [REDACTED]'));
});

test('05/AC-19: --no-redact keeps secrets verbatim', () => {
  const p = project();
  const r = gen(p, `console.log('API_KEY=literal123'); ${lines(99, (i) => `line ${i}`)}`, ['--no-redact']);
  assert.ok(fs.readFileSync(savedPath(r.stdout)!, 'utf8').includes('API_KEY=literal123'));
});

test('05/AC-20, AC-42, AC-21: token-based check-command matching', () => {
  const p = project({ '.faber-atlas.json': JSON.stringify({ check_commands: ['my-verify', 'test'] }) });
  fakeTool(path.join(p.root, 'scripts'), 'my-verify', 200);
  for (const name of ['npx', 'cargo', 'npm', 'git']) fakeTool(p.bin, name, 200);
  for (const argv of [['./scripts/my-verify'], ['npx', 'vitest'], ['cargo', 'test'], ['npm', 'run', 'test:unit']]) {
    const r = hygiene(p, ['--', ...argv]);
    assert.match(r.stdout, /^PASS \| exit=0 \| 200 lines/, argv.join(' '));
  }
  const general = hygiene(p, ['--', 'git', 'log', '--grep=test']);
  assert.match(general.stdout, /^OUTPUT OFFLOADED/);
});

test('05/AC-22: retention prunes the oldest finished logs past max_logs and max_total_mb', () => {
  const dir = tempDir();
  const old = Date.now() / 1000 - 1000;
  for (let i = 0; i < 20; i++) {
    const file = path.join(dir, `20261201T0000000${String(i).padStart(2, '0')}Z-1-1-old.log`);
    fs.writeFileSync(file, Buffer.alloc(90 * 1024));
    fs.utimesSync(file, old + i, old + i);
  }
  const newest = path.join(dir, '20261215T000000000Z-1-1-new.log');
  fs.writeFileSync(newest, Buffer.alloc(512 * 1024));
  pruneLogs(dir, { maxLogs: 20, maxTotalBytes: 2 * 1024 * 1024 }, newest);
  const left = fs.readdirSync(dir).sort();
  const total = left.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(left.length <= 20 && total <= 2 * 1024 * 1024);
  assert.ok(left.includes(path.basename(newest)));
  assert.ok(!left.includes('20261201T000000000Z-1-1-old.log'), 'oldest went first');
});

test('05/AC-23: config precedence is CLI > project > global > defaults', () => {
  const p = project();
  fs.mkdirSync(path.join(p.home, '.faber', 'atlas'), { recursive: true });
  fs.writeFileSync(path.join(p.home, '.faber', 'atlas', 'config.json'), JSON.stringify({ max_lines: 15 }));
  const script = lines(20, (i) => `n${i}`);
  assert.match(gen(p, script).stdout, /^OUTPUT OFFLOADED/);
  fs.writeFileSync(path.join(p.root, '.faber-atlas.json'), JSON.stringify({ max_lines: 25 }));
  assert.ok(gen(p, script).stdout.startsWith('n1\n'));
  assert.match(gen(p, script, ['--max-lines', '10']).stdout, /^OUTPUT OFFLOADED/);
});

test('05/AC-24, AC-40, AC-41: capture cap follows max_total_mb; invalid values fail fast without running', () => {
  const p = project({ '.faber-atlas.json': JSON.stringify({ max_total_mb: 5 }) });
  assert.equal(loadHygieneConfig(p.root).max_capture_mb, 5);
  const ok = hygiene(p, ['--', 'echo', 'hello']);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, 'hello\n');

  const marker = path.join(p.root, 'ran');
  const touch = ['--', NODE, '-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`];
  fs.writeFileSync(path.join(p.root, '.faber-atlas.json'), JSON.stringify({ max_lines: -10 }));
  const negative = hygiene(p, touch);
  assert.equal(negative.status, 2);
  assert.match(negative.stderr, /max_lines must be a positive integer/);
  fs.writeFileSync(path.join(p.root, '.faber-atlas.json'), JSON.stringify({ max_capture_mb: 30, max_total_mb: 20 }));
  const capped = hygiene(p, touch);
  assert.equal(capped.status, 2);
  assert.match(capped.stderr, /max_capture_mb .*max_total_mb/);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(fs.existsSync(path.join(p.root, '.faber-atlas')), false);
  assert.throws(() => loadHygieneConfig(p.root), HygieneConfigError);
});

test('05/AC-25: output past max_capture_mb is drained, capped on disk, and keeps its tail and exit code', () => {
  const p = project();
  const r = gen(p, `const line = 'y'.repeat(1023) + '\\n'; let n = 0;
    const write = () => { while (n < 3 * 1024) { n++; if (!process.stdout.write(line)) return process.stdout.once('drain', write); }
      process.stdout.write('FINAL_ERROR_LINE\\n'); process.exitCode = 1; }; write();`, ['--max-capture-mb', '1']);
  assert.equal(r.status, 1);
  assert.match(r.stdout.split('\n')[0], /TRUNCATED_AT_CAPTURE_CAP/);
  assert.ok(r.stdout.includes('\nFINAL_ERROR_LINE\n'));
  assert.equal(fs.statSync(savedPath(r.stdout)!).size, 1024 * 1024);
});

/** Peak resident memory (KB) of a process, polled until it exits (Linux /proc). */
function peakRss(args: string[], p: { root: string; home: string }): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(NODE, [BIN, 'hygiene', 'run', ...args], { cwd: p.root, env: { ...process.env, FABER_USER_HOME: p.home }, stdio: 'ignore' });
    let peak = 0;
    const timer = setInterval(() => {
      const m = /VmHWM:\s+(\d+)/.exec(fs.existsSync(`/proc/${child.pid}/status`) ? fs.readFileSync(`/proc/${child.pid}/status`, 'utf8') : '');
      if (m) peak = Math.max(peak, Number(m[1]));
    }, 5);
    child.on('close', () => {
      clearInterval(timer);
      resolve(peak);
    });
  });
}

test('05/AC-26: a 20 MB single-line valid JSON keeps memory bounded, caps the log, and falls back to a text card', async () => {
  const p = project();
  fs.writeFileSync(
    path.join(p.root, 'big.mjs'),
    `const chunk = '"' + '1'.repeat(1000) + '",'; let n = 0; process.stdout.write('{"items":[');
    const w = () => { while (n < 20 * 1024 * 1024) { n += chunk.length; if (!process.stdout.write(chunk)) return process.stdout.once('drain', w); } process.stdout.end('"end"]}'); }; w();`,
  );
  const r = hygiene(p, ['--max-capture-mb', '1', '--', NODE, 'big.mjs']);
  assert.match(r.stdout.split('\n')[0], /kind=text \| 1 lines \| 20\.0 MB .*TRUNCATED_AT_CAPTURE_CAP/);
  assert.ok(r.stdout.split('\n').every((l) => l.length < 400), 'clamped preview');
  assert.equal(fs.statSync(savedPath(r.stdout)!).size, 1024 * 1024);
  if (process.platform !== 'linux') return;
  // The absolute peak depends on the Node build (an idle Node process is ~40 MB); what streaming adds must stay small.
  fs.writeFileSync(path.join(p.root, 'idle.mjs'), 'setTimeout(() => {}, 300);');
  const idle = await peakRss(['--', NODE, 'idle.mjs'], p);
  const busy = await peakRss(['--max-capture-mb', '1', '--', NODE, 'big.mjs'], p);
  assert.ok(busy - idle < 16 * 1024, `streaming 20 MB added ${busy - idle} KB over an idle run (${idle} KB)`);
});

function startRun(p: { root: string; home: string }, script: string, args: string[] = []) {
  const file = path.join(p.root, `run-${Math.random().toString(36).slice(2)}.mjs`);
  fs.writeFileSync(file, script);
  const child = spawn(NODE, [BIN, 'hygiene', 'run', ...args, '--', NODE, file], { cwd: p.root, env: { ...process.env, FABER_USER_HOME: p.home } });
  let stdout = '';
  child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string }>((resolve) =>
    child.on('close', (code, signal) => resolve({ code, signal, stdout })));
  return { child, done };
}

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const STREAMING = `let i = 0; process.on('SIGTERM', () => process.exit(143));
  setInterval(() => { for (let k = 0; k < 20; k++) console.log('tick ' + (++i)); }, 10);`;

test('05/AC-04: SIGTERM is forwarded, the partial log finalized, an INTERRUPTED card printed, exit 143', async () => {
  const p = project();
  const run = startRun(p, STREAMING);
  await waitFor(() => logsOf(p.root).some((f) => f.endsWith('.part')));
  run.child.kill('SIGTERM');
  const r = await run.done;
  assert.equal(r.code, 143);
  assert.match(r.stdout, /^INTERRUPTED \| exit=143 \| kind=text/);
  const saved = savedPath(r.stdout)!;
  assert.ok(fs.existsSync(saved) && saved.endsWith('.log'));
  assert.ok(!logsOf(p.root).some((f) => f.endsWith('.part')));
});

test('05/AC-17: SIGKILL mid-stream leaves no unredacted secret on disk', async () => {
  const p = project();
  const run = startRun(p, `process.stdout.write('API_KEY=top'); setTimeout(() => { console.log('secret999'); ${STREAMING} }, 100);`);
  await waitFor(() => logsOf(p.root).some((f) => fs.statSync(f).size > 5000));
  run.child.kill('SIGKILL');
  await run.done;
  const files = logsOf(p.root);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes('secret999'));
});

test('05/AC-27, AC-28: pruning keeps a live run\'s partial log and removes a dead run\'s', async () => {
  const p = project();
  const dir = path.join(p.root, '.faber-atlas', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const dead = path.join(dir, '20261201T000000000Z-999999-1-dead.part');
  fs.writeFileSync(dead, 'partial');
  const a = startRun(p, `${STREAMING} setTimeout(() => process.exit(0), 1500);`, ['--max-logs', '2']);
  await waitFor(() => logsOf(p.root).some((f) => f.endsWith('.part') && f !== dead));
  for (let i = 0; i < 3; i++) assert.match(gen(p, lines(100, (n) => `b${n}`), ['--max-logs', '2']).stdout, /^OUTPUT OFFLOADED/);
  assert.ok(logsOf(p.root).some((f) => f.endsWith('.part') && f !== dead), 'run A is still being written');
  assert.equal(fs.existsSync(dead), false);
  const r = await a.done;
  assert.ok(fs.existsSync(savedPath(r.stdout)!));
});

test('05/AC-37, AC-38: a missing command exits 2, an unknown binary 127, neither writes a log', () => {
  const p = project();
  const missing = hygiene(p, []);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Usage: faber-atlas hygiene run/);
  const unknown = hygiene(p, ['--', 'nonexistent_binary_xyz']);
  assert.equal(unknown.status, 127);
  assert.equal(unknown.stderr.trim().split('\n').length, 1);
  assert.match(unknown.stderr, /nonexistent_binary_xyz/);
  assert.equal(fs.existsSync(path.join(p.root, '.faber-atlas')), false);
});

test('05/AC-39: an unwritable logs folder still prints the card with a warning and keeps the exit code', () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, '.faber-atlas'));
  fs.writeFileSync(path.join(p.root, '.faber-atlas', 'logs'), 'not a folder');
  const r = gen(p, `${lines(100, (i) => `row ${i}`)} process.exitCode = 1;`);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^FAIL \(OFFLOADED\) .*saved: \(not saved\)/);
  assert.match(r.stdout, /WARNING: The log could not be saved to disk/);
  assert.ok(r.stdout.includes('row 100'));
});

test('05/AC-43: in the home folder without git, large output gets an in-memory card and nothing is written', () => {
  const home = tempDir('faber-hygiene-bare-home-');
  const r = spawnSync(NODE, [BIN, 'hygiene', 'run', '--', NODE, '-e', 'for (let i = 1; i <= 100; i++) console.log("row " + i)'], {
    cwd: home, encoding: 'utf8', env: { ...process.env, FABER_USER_HOME: home },
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^OUTPUT OFFLOADED .*saved: \(not saved\)/);
  assert.match(r.stdout, /WARNING: No project root found/);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('05/AC-34: the opt-in hook wraps only plain commands (Claude Code Bash)', () => {
  assert.equal(shouldWrap('npm test'), true);
  assert.equal(shouldWrap('npm --prefix /repo test'), true);
  for (const cmd of ['faber-atlas hygiene run -- npm test', 'FOO=1 npm test', 'cd apps/web && npm test', 'cat a.txt | grep foo > out.txt']) {
    assert.equal(shouldWrap(cmd), false, cmd);
    assert.equal(hygieneHookOutput({ tool_name: 'Bash', tool_input: { command: cmd } }), '');
  }
  const out = JSON.parse(hygieneHookOutput({ tool_name: 'Bash', tool_input: { command: 'npm test', description: 'run tests' } }));
  assert.deepEqual(out.hookSpecificOutput.updatedInput, { command: 'faber-atlas hygiene run -- npm test', description: 'run tests' });

  assert.equal(JSON.stringify(out).includes('allow'), false);
  assert.equal(hygieneHookOutput({ tool_name: 'Read', tool_input: { file_path: '/tmp/a.txt' } }), '');
});

test('05/AC-45: a hook left in Antigravity by an older setup rewrites and approves nothing', () => {
  for (const cmd of ['npm test', 'pytest -q', 'rm -rf build']) {
    const input = { toolCall: { name: 'run_command', args: { CommandLine: cmd } } };
    assert.equal(hygieneHookOutput(input), '{}', cmd);
  }
  const run = spawnSync(NODE, [BIN, 'hygiene', 'hook'], { input: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } }), encoding: 'utf8' });
  assert.deepEqual([run.status, run.stdout], [0, '{}\n']);
});

test('05/AC-48: setup removes the Antigravity command hook of an older Atlas and keeps the user\'s hooks', () => {
  const forms = ['faber-atlas hygiene hook', '"/opt/my node/bin/node" "/opt/my node/bin/faber-atlas" hygiene hook', 'npx -y @fabersep/atlas hygiene hook'];
  for (const command of forms) {
    for (const outputHook of [false, true]) {
      const home = tempDir();
      const file = antigravityHooksPath(home);
      const mine = { type: 'command', command: 'my-own-check' };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({
        'my-user-hook': { Stop: [mine] },
        [ANTIGRAVITY_HYGIENE_HOOK_KEY]: { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command, timeout: 10 }, mine] }] },
      }));
      assert.equal(runDoctor(home, undefined, home).checks.find((c) => c.id === 'hygiene-hook')?.status, 'WARN');

      const options = { userHome: home, engines: ['antigravity' as const], outputHook };
      const res = planOrApplyInit(options);
      assert.equal(res.notes.some((n) => n.includes('--output-hook does not apply')), outputHook);
      const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.deepEqual(cfg['my-user-hook'], { Stop: [mine] });
      assert.deepEqual(cfg[ANTIGRAVITY_HYGIENE_HOOK_KEY], { PreToolUse: [{ matcher: 'run_command', hooks: [mine] }] });
      assert.ok(cfg['faber-atlas'].PreInvocation);
      assert.equal(runDoctor(home, undefined, home).checks.find((c) => c.id === 'hygiene-hook')?.status, 'PASS');
      assert.ok(planOrApplyInit(options).plans.every((p) => !p.changed), 'a second run changes nothing');
    }
  }
});

test('05/AC-31, AC-32, AC-33, AC-29, AC-30: init previews, wires per engine without the hook, and undo removes everything', () => {
  const home = tempDir();
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
  const settings = path.join(home, '.claude', 'settings.json');
  const agyHooks = antigravityHooksPath(home);
  fs.writeFileSync(settings, JSON.stringify({ theme: 'dark', hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'mine' }] }] } }, null, 2));
  fs.writeFileSync(agyHooks, JSON.stringify({ 'my-user-hook': { Stop: [{ type: 'command', command: 'echo done' }] } }, null, 2));
  const before = fs.readFileSync(settings, 'utf8');
  const agyBefore = fs.readFileSync(agyHooks, 'utf8');

  const preview = planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity', 'cursor'], preview: true, outputHook: true });
  const kinds = preview.plans.map((p) => p.kind);
  for (const k of ['hygiene-rules', 'log-scout-agent', 'quiet-tests-skill', 'output-hook']) assert.ok(kinds.includes(k as never), k);
  assert.equal(preview.plans.filter((p) => p.kind === 'output-hook').length, 1);
  assert.ok(preview.notes.some((n) => n.includes('Cursor') && n.includes('hygiene run')));
  assert.equal(fs.existsSync(logScoutPath(home)), false);
  const listed = spawnSync(NODE, [BIN, 'init', '--engine', 'claude-code', '--output-hook', '--preview', '--details'], {
    cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, FABER_USER_HOME: home },
  }).stdout;
  for (const line of ['faber-atlas-hygiene', 'atlas-log-scout.md', 'hygiene hook']) assert.ok(listed.includes(line), listed);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  assert.equal(fs.readFileSync(agyHooks, 'utf8'), agyBefore);

  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'] });
  const claudeMd = fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(claudeMd.includes('faber-atlas-rules:start') && claudeMd.includes('hygiene run --'));
  assert.ok(fs.readFileSync(path.join(home, '.gemini', 'GEMINI.md'), 'utf8').includes('atlas-log-scout'));
  assert.ok(!fs.readFileSync(settings, 'utf8').includes('hygiene hook'), 'the Claude hook is opt-in');
  assert.ok(!fs.readFileSync(agyHooks, 'utf8').includes('hygiene hook'), 'Antigravity gets no command hook');
  const scout = fs.readFileSync(logScoutPath(home), 'utf8');
  assert.match(scout, /tools: Read, Grep, Glob\n/);
  assert.match(scout, /at most 200 words.*root cause.*`file:line`.*log line ranges/s);
  const skill = fs.readFileSync(quietTestsSkillPath(home), 'utf8');
  assert.match(skill, /Detect.*Propose.*wait for the user's yes before editing/s);

  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'], outputHook: true });
  assert.ok(fs.readFileSync(settings, 'utf8').includes('faber-atlas hygiene hook'));
  const agyWithHook = JSON.parse(fs.readFileSync(agyHooks, 'utf8'));
  assert.ok(agyWithHook['faber-atlas']?.PreInvocation);
  assert.equal(agyWithHook[ANTIGRAVITY_HYGIENE_HOOK_KEY], undefined, 'also not with --output-hook');
  assert.ok(agyWithHook['my-user-hook']?.Stop);

  planOrApplyInit({ userHome: home, engines: ['claude-code', 'antigravity'], undo: true });
  assert.equal(fs.existsSync(logScoutPath(home)), false);
  assert.equal(fs.existsSync(quietTestsSkillPath(home)), false);
  assert.ok(!fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8').includes('hygiene'));
  assert.ok(!fs.readFileSync(path.join(home, '.gemini', 'GEMINI.md'), 'utf8').includes('hygiene'));
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(after.theme, 'dark');
  assert.deepEqual(after.hooks.PreToolUse, [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'mine' }] }]);
  const agyAfter = JSON.parse(fs.readFileSync(agyHooks, 'utf8'));
  assert.equal(agyAfter['faber-atlas'], undefined);
  assert.equal(agyAfter[ANTIGRAVITY_HYGIENE_HOOK_KEY], undefined);
  assert.deepEqual(agyAfter['my-user-hook'], { Stop: [{ type: 'command', command: 'echo done' }] });
});

test('05/AC-36: doctor checks Output Hygiene config, log .gitignore, retention and hook', () => {
  const p = project();
  gen(p, lines(100, (i) => `row ${i}`));
  const prev = process.env.FABER_USER_HOME;
  process.env.FABER_USER_HOME = p.home;
  try {
    const ok = runDoctor(p.root);
    for (const id of ['hygiene-config', 'hygiene-gitignore', 'hygiene-logs', 'hygiene-hook']) {
      assert.equal(ok.checks.find((c) => c.id === id)?.status, 'PASS', id);
    }
    assert.match(ok.checks.find((c) => c.id === 'hygiene-hook')?.message ?? '', /is off/);
    planOrApplyInit({ userHome: p.home, engines: ['claude-code'], outputHook: true });
    assert.match(runDoctor(p.root).checks.find((c) => c.id === 'hygiene-hook')?.message ?? '', /on for Claude Code/);
    fs.writeFileSync(path.join(p.root, '.faber-atlas.json'), JSON.stringify({ max_lines: -1 }));
    fs.writeFileSync(path.join(p.root, '.faber-atlas', 'logs', '20261201T000000000Z-999999-1-dead.part'), 'x');
    const bad = runDoctor(p.root);
    assert.equal(bad.ok, false);
    assert.equal(bad.checks.find((c) => c.id === 'hygiene-config')?.status, 'FAIL');
    assert.equal(bad.checks.find((c) => c.id === 'hygiene-logs')?.status, 'WARN');
  } finally {
    if (prev === undefined) delete process.env.FABER_USER_HOME;
    else process.env.FABER_USER_HOME = prev;
  }
});

test('05/AC-44: pre-invoke and pre-prompt inject a fresh hygiene reminder when hygiene rules are installed', async () => {
  const p = project({ 'src/app.ts': 'export function runApp(): void {}\n' });
  const stateDir = tempDir('faber-preinvoke-state-');
  await scan({ root: p.root, out: path.join(p.root, '.faber-atlas'), packs: PACKS });

  // Without hygiene rules, non-matching prompt produces {}
  assert.equal(await preInvokeEnrich({ conversationId: 'c1', workspacePaths: [p.root], lastUserInput: 'push changes' }, { userHome: p.home, stateDir }), '{}');
  assert.equal(await prePromptEnrich({ cwd: p.root, prompt: 'push changes' }, { userHome: p.home }), '{}');

  // With full init (Scout + Hygiene), both hooks append the single-line reminder
  planOrApplyInit({ userHome: p.home, engines: ['antigravity', 'claude-code'] });
  const agyOut = JSON.parse(
    await preInvokeEnrich({ conversationId: 'c2', workspacePaths: [p.root], lastUserInput: 'push changes' }, { userHome: p.home, stateDir }),
  ) as { injectSteps: Array<{ systemMessage: { systemMessage: string } }> };
  const agyMsg = agyOut.injectSteps[0].systemMessage.systemMessage;
  assert.ok(agyMsg.includes('atlas-scout') && agyMsg.includes(HYGIENE_HOOK_REMINDER));
  assert.ok(!agyMsg.includes('\n'), 'Antigravity routing + hygiene reminder stays single line');

  const claudeOut = JSON.parse(
    await prePromptEnrich({ cwd: p.root, prompt: 'push changes' }, { userHome: p.home }),
  ) as { hookSpecificOutput: { additionalContext: string } };
  const claudeMsg = claudeOut.hookSpecificOutput.additionalContext;
  assert.ok(!claudeMsg.includes('atlas-scout') && claudeMsg.includes(HYGIENE_HOOK_REMINDER), '03/AC-11: no Scout sentence, hygiene reminder stays');
  assert.ok(!claudeMsg.includes('\n'), 'hygiene reminder stays single line');

  // Without Scout (only hygiene rules), even a non-matching prompt still emits the hygiene reminder
  const homeOnlyHygiene = tempDir('faber-hygiene-only-home-');
  planOrApplyInit({ userHome: homeOnlyHygiene, engines: ['antigravity', 'claude-code'], scout: false });
  const agyOnly = JSON.parse(
    await preInvokeEnrich({ conversationId: 'c3', workspacePaths: [p.root], lastUserInput: 'push changes' }, { userHome: homeOnlyHygiene, stateDir }),
  ) as { injectSteps: Array<{ systemMessage: { systemMessage: string } }> };
  assert.equal(agyOnly.injectSteps[0].systemMessage.systemMessage, `FaberSEP Atlas: ${HYGIENE_HOOK_REMINDER}`);
  const claudeOnly = JSON.parse(
    await prePromptEnrich({ cwd: p.root, prompt: 'push changes' }, { userHome: homeOnlyHygiene }),
  ) as { hookSpecificOutput: { additionalContext: string } };
  assert.equal(claudeOnly.hookSpecificOutput.additionalContext, `FaberSEP Atlas: ${HYGIENE_HOOK_REMINDER}`);
});

test('05/security: F-1 symlinked logs/ rejected and non-Atlas files never pruned', () => {
  const p = project();
  const outside = tempDir();
  const keepFile = path.join(outside, 'important.txt');
  fs.writeFileSync(keepFile, 'precious');
  fs.mkdirSync(path.join(p.root, '.faber-atlas'), { recursive: true });
  fs.writeFileSync(path.join(p.root, '.faber-atlas', '.gitignore'), '*\n');
  fs.symlinkSync(outside, path.join(p.root, '.faber-atlas', 'logs'));
  const r = gen(p, lines(80, (i) => `line ${i}`));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /WARNING: The log could not be saved to disk/);
  assert.equal(fs.existsSync(keepFile), true);
  assert.equal(listLogs(path.join(p.root, '.faber-atlas', 'logs')).finished.length, 0);

  const realLogs = tempDir();
  const unrelated = path.join(realLogs, 'user-note.txt');
  fs.writeFileSync(unrelated, 'keep me');
  const atlasLog = path.join(realLogs, '20261201T000000000Z-1-1-node.log');
  fs.writeFileSync(atlasLog, 'old');
  pruneLogs(realLogs, { maxLogs: 0, maxTotalBytes: 0 }, '');
  assert.equal(fs.existsSync(unrelated), true);
  assert.equal(fs.existsSync(atlasLog), false);
});

test('05/security: F-2 long-line secret split across 16 KB segment boundary is still redacted', () => {
  const p = project();
  const r = gen(p, `console.log('x'.repeat(16120) + ' Bearer ' + 'S'.repeat(600) + ' tail'); ${lines(60, (i) => `row ${i}`)}`);
  const saved = fs.readFileSync(savedPath(r.stdout)!, 'utf8');
  assert.ok(!saved.includes('S'.repeat(50)), 'secret continuation across segment must not leak');
  assert.ok(saved.includes('Bearer [REDACTED]'));
});

test('05/security: F-3 CLI argument secrets stay out of log filenames and Preview Cards', () => {
  assert.equal(commandSlug(['curl', 'https://alice:supersecret@example.com', '--token', 'sk-ant-123456789012345678901234']), 'curl');
  const redactor = new Redactor(true);
  const cleaned = redactor.redactArgs(['cmd', 'API_KEY=topsecret', '--password', 'hunter2', '--token=tok123', 'https://u:p@host']).join(' ');
  assert.ok(!cleaned.includes('topsecret') && !cleaned.includes('hunter2') && !cleaned.includes('tok123') && !cleaned.includes(':p@'));
  const p = project();
  const script = path.join(p.root, 'emit.mjs');
  fs.writeFileSync(script, lines(80, (i) => `row ${i}`));
  const r = hygiene(p, ['--mode', 'general', '--', NODE, script, 'API_KEY=secretarg999', '--password', 'pass999']);
  assert.ok(!r.stdout.includes('secretarg999') && !r.stdout.includes('pass999'));
  assert.ok(!savedPath(r.stdout)!.includes('secretarg999') && !savedPath(r.stdout)!.includes('pass999'));
});

test('05/security: F-4 resolveWindowsCmdShim resolves Node shims directly and rejects raw batch files', () => {
  const dir = tempDir();
  const js = path.join(dir, 'node_modules', 'tool', 'cli.js');
  fs.mkdirSync(path.dirname(js), { recursive: true });
  fs.writeFileSync(js, 'console.log("ok");');
  const shim = path.join(dir, 'tool.cmd');
  fs.writeFileSync(shim, '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\tool\\cli.js" %*\r\n');
  assert.equal(resolveWindowsCmdShim(shim), js);
  const rawBat = path.join(dir, 'raw.bat');
  fs.writeFileSync(rawBat, '@echo off\r\necho hello\r\n');
  assert.equal(resolveWindowsCmdShim(rawBat), null);
});

test('05/security: F-5 & F-6 weak .gitignore blocks disk writes and logs use 0700/0600 permissions', () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, '.faber-atlas'), { recursive: true });
  fs.writeFileSync(path.join(p.root, '.faber-atlas', '.gitignore'), '*\n!logs/\n');
  const blocked = gen(p, lines(80, (i) => `row ${i}`));
  assert.equal(blocked.status, 0);
  assert.match(blocked.stdout, /WARNING: The log could not be saved to disk/);

  const p2 = project();
  const ok = gen(p2, lines(80, (i) => `row ${i}`));
  const file = savedPath(ok.stdout)!;
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test('05/correctness: F-9, F-16, OQ-2 heavy stderr before PNG stdout keeps binary intact and saves redacted stderr log', () => {
  const p = project();
  const r = gen(
    p,
    `for (let i = 1; i <= 80; i++) process.stderr.write('err ' + i + ' Bearer mysecret1234567890\\n');
     setTimeout(() => { process.stdout.write(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])); }, 25);`,
  );
  assert.match(r.stdout.split('\n')[0], /kind=binary \(image\/png\)/);
  const binPath = savedPath(r.stdout)!;
  assert.ok(binPath.endsWith('.png'));
  assert.deepEqual(fs.readFileSync(binPath).subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const stderrMatch = /--- stderr \(saved: ([^)]+)\) ---/.exec(r.stdout);
  assert.ok(stderrMatch, 'expected companion stderr log path in binary card');
  const stderrLog = fs.readFileSync(stderrMatch[1], 'utf8');
  assert.ok(stderrLog.includes('err 80 Bearer [REDACTED]'));
  assert.ok(!stderrLog.includes('mysecret1234567890'));
});

test('05/correctness: F-12 empty JSON array offloaded renders card without crashing & F-18 --preview-tail 0 hides tail', () => {
  const p = project();
  const emptyJson = gen(p, `process.stdout.write('[]');`, ['--max-bytes', '1']);
  assert.equal(emptyJson.status, 0);
  assert.match(emptyJson.stdout, /kind=json/);
  assert.match(emptyJson.stdout, /--- sample \(empty array\) ---\n\[\]/);

  const noTail = gen(p, lines(80, (i) => `row ${i}`), ['--preview-tail', '0']);
  assert.equal(noTail.status, 0);
  assert.ok(!noTail.stdout.includes('--- last '));
});

test('05/correctness: F-14 live PID with old mtime is never treated as stale', () => {
  const oldMtime = Date.now() - 3 * 60 * 60 * 1000;
  const ownPart = `20261201T000000000Z-${process.pid}-1-node.part`;
  assert.equal(isStalePart(ownPart, oldMtime), false);
});

test('05/security: F-15 malformed hygiene metric with string counters is ignored and never leaks into share card', async () => {
  const p = project();
  fs.writeFileSync(path.join(p.root, 'a.ts'), 'export const x = 1;\n');
  const out = path.join(p.root, '.faber-atlas');
  await scan({ root: p.root, out, packs: PACKS });
  fs.appendFileSync(
    metricsPath(out),
    `${JSON.stringify({ ts: new Date().toISOString(), event: 'hygiene', mode: 'check', outcome: 'pass_line', kind: 'text', rawLines: 10, rawBytes: '/secret/path', emittedLines: 1, emittedBytes: 10, redactions: 0, durationMs: 5 })}\n`,
  );
  assert.equal(readMetrics(out).filter((e) => e.event === 'hygiene').length, 0);
  const card = formatShareCard(computeStats(out));
  assert.ok(!card.includes('/secret/path'));
});

test('05/init: F-7, F-8, OQ-1 undo restores backups, and preserves unmanaged files and sibling hooks', () => {
  const home = tempDir();
  const scoutFile = logScoutPath(home);
  const skillFile = quietTestsSkillPath(home);
  fs.mkdirSync(path.dirname(scoutFile), { recursive: true });
  fs.mkdirSync(path.dirname(skillFile), { recursive: true });
  fs.writeFileSync(scoutFile, '# User custom log scout\n');
  const settings = path.join(home, '.claude', 'settings.json');
  fs.writeFileSync(
    settings,
    JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'my-user-bash-guard' },
              { type: 'command', command: 'npx -y @fabersep/atlas hygiene hook', timeout: 10 },
            ],
          },
        ],
      },
    }, null, 2),
  );

  planOrApplyInit({ userHome: home, engines: ['claude-code'] });
  assert.equal(fs.existsSync(`${scoutFile}${BACKUP_SUFFIX}`), true);

  fs.writeFileSync(skillFile, '# My own non-Atlas skill\n');

  planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
  assert.equal(fs.readFileSync(scoutFile, 'utf8'), '# User custom log scout\n');
  assert.equal(fs.existsSync(`${scoutFile}${BACKUP_SUFFIX}`), false);
  assert.equal(fs.readFileSync(skillFile, 'utf8'), '# My own non-Atlas skill\n');
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(after.hooks.PreToolUse, [
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-user-bash-guard' }] },
  ]);
});

test('05/AC-46: the rules text for Codex and Cursor names no npx fallback', () => {
  assert.ok(!manualHygieneNote('codex').includes('npx'));
  assert.ok(!manualHygieneNote('cursor').includes('npx'));
  assert.ok(manualHygieneNote('codex').includes('faber-atlas hygiene run --'));
});
