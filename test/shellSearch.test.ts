import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { hookIndex } from '../src/context/fresh-index.js';
import { preGrepEnrich, searchedNames } from '../src/context/pre-grep.js';
import { COOLDOWN_MS, lockFile, startBackgroundScan } from '../src/context/background-scan.js';
import { preInvokeEnrich } from '../src/context/pre-invoke.js';
import { prePromptEnrich } from '../src/context/pre-prompt.js';
import { parseShellSearches } from '../src/context/shell-search.js';
import { hygieneHookOutput } from '../src/hygiene/hook.js';
import { claudeSettingsPath, PRE_GREP_HOOK_COMMAND, PRE_GREP_HOOK_GROUPS, planOrApplyInit } from '../src/init/init.js';
import { formatInitPlan, initReport } from '../src/init/report.js';
import { runDoctor } from '../src/metrics/doctor.js';
import { OUTPUT_FILES } from '../src/version.js';
import { scan } from '../src/scan/scan.js';
import { tempDir, writeFiles } from './helpers.js';

const SERVICE = 'export class UploadService { getUploadFolder(): string { return "/tmp"; } }\n';

async function project() {
  const home = fs.realpathSync(tempDir());
  const root = fs.realpathSync(tempDir());
  writeFiles(root, { '.git/HEAD': 'ref: refs/heads/main\n', 'src/upload.ts': SERVICE });
  await scan({ root, packs: PACKS });
  return { home, root };
}

const bash = (root: string, command: string) => ({ cwd: root, tool_name: 'Bash', tool_input: { command } });
type Out = { hookSpecificOutput?: { permissionDecision?: string; updatedInput?: unknown; additionalContext?: string } };

const found = (command: string) => parseShellSearches(command, '/work', '/home/me').map((x) => ({ pattern: x.pattern, dir: x.dir }));
const patterns = (command: string) => found(command).map((x) => x.pattern);

test('02/AC-32: the shell parser reads the options of grep and rg', () => {
  for (const c of [
    'grep -rn getUploadFolder src', 'rg "getUploadFolder" src/ -g "*.ts"', 'rg -n -A 3 -t ts getUploadFolder',
    "/usr/bin/grep --include='*.ts' -r 'getUploadFolder' . 2>/dev/null | head -5", 'grep --color getUploadFolder src',
    'rg --color never getUploadFolder src', 'grep --recursive --regexp=getUploadFolder src', 'LC_ALL=C grep -rn getUploadFolder src',
  ]) assert.deepEqual(patterns(c), ['getUploadFolder'], c);
  assert.deepEqual(patterns('grep -rn -e getUploadFolder -e other src'), ['getUploadFolder|other']);
  assert.deepEqual(patterns('grep -n "a\\|b\\$" x.ts'), ['a\\|b$']);
  assert.deepEqual(patterns('grep -n "end$" x.ts'), ['end$']);
  const [rg] = parseShellSearches('rg foo --glob "*.md" docs $EXTRA', '/work');
  assert.deepEqual([rg.tool, rg.globs, rg.paths], ['rg', ['*.md'], ['docs']]);
  for (const c of [
    'rg --files src', 'rg --type-list', 'rg --ignore-file rules foo', 'grep --file=patterns.txt src', 'rg foo --glob', 'ls -la', 'git grep foo',
    'grep', 'grep -f patterns.txt src', 'grep "$(cat x)" src', 'rg `echo a`', 'grep $PATTERN src', 'grep "unterminated', 'grep -v foo src', 'npm test', '',
    'npm test | grep fail', 'cat x |& grep foo', 'cat x |\n  grep foo', 'echo grep foo', 'echo "x; grep foo src"', '# grep foo src', '(cd a && grep foo src)', 'cat <<< x; grep foo src',
  ]) assert.deepEqual(patterns(c), [], c);
});

test('02/AC-32: the shell parser finds searches inside compound commands and follows cd and plain variables', () => {
  assert.deepEqual(found('cd app && grep -rn foo src; ls || rg bar'), [{ pattern: 'foo', dir: '/work/app' }, { pattern: 'bar', dir: '/work/app' }]);
  assert.deepEqual(found('W=/other/repo; cd "$W/api" && grep -n foo a.ts'), [{ pattern: 'foo', dir: '/other/repo/api' }]);
  assert.deepEqual(found('cd ~/code && grep foo a.ts'), [{ pattern: 'foo', dir: '/home/me/code' }]);
  assert.deepEqual(found('cd $UNKNOWN && grep foo a.ts'), [], 'the folder is unknown');
  assert.deepEqual(found('grep foo a.ts; cd $UNKNOWN; grep bar b.ts'), [{ pattern: 'foo', dir: '/work' }]);
  assert.deepEqual(patterns('B=$(git branch --show-current); echo "$(date) \'"; grep foo src'), ['foo']);
  assert.deepEqual(patterns('D=src; D=$(pwd); grep foo $D; cd $D && grep bar x'), ['foo'], 'a computed value replaces the plain one');
  assert.deepEqual(patterns("python3 - <<'EOF'\nprint('it''s; grep no src')\nEOF\ngrep foo src"), ['foo']);
  assert.deepEqual(patterns("cat <<EOF > x\ngrep no src\n"), [], 'the here-document has no end');
  assert.deepEqual(patterns("# don't stop here\ngrep foo src # it's done"), ['foo']);
  assert.deepEqual(patterns('for f in a b; do grep foo $f; done'), ['foo']);
  assert.deepEqual(patterns('for P in a b; do grep $P src; done'), []);
  assert.deepEqual(patterns('npm test > out.log 2>&1 && grep foo src &'), ['foo']);
  assert.deepEqual(patterns(`${'x '.repeat(20_000)}; grep foo src`), [], 'a very long script is not read to its end');
});

test('02/AC-32: only a real assignment sets a variable, and unknown options or odd redirections are read safely', () => {
  assert.deepEqual(found('W=/other/repo; grep -n "W=fake" a.ts; cd "$W" && grep foo lib').map((x) => x.dir), ['/work', '/other/repo']);
  assert.deepEqual(found('W=/a grep foo x; cd $W; grep bar x'), [{ pattern: 'foo', dir: '/work' }], 'it holds for that command only');
  assert.deepEqual(found('export W=/a; cd $W; grep bar x'), [{ pattern: 'bar', dir: '/a' }]);
  for (const c of ['grep -rn "name=$UNKNOWN" src', 'grep -rn src/upload.ts --file=$P', 'grep -rn src/upload.ts -e$PAT']) assert.deepEqual(patterns(c), [], c);
  assert.deepEqual(patterns('echo hi > "my log.txt" && grep foo src'), ['foo']);
  assert.deepEqual(patterns("echo hi >\t'a b' 2>&1; grep foo src"), ['foo']);
  assert.deepEqual(patterns(`A=xxxxxxxxxx;${'A=$A$A;'.repeat(60)} grep foo src; grep $A src`), ['foo'], 'a value does not grow without end');
});

test('02/AC-32: a pattern is split into the names it looks for', () => {
  assert.deepEqual(searchedNames('export function getUser\\|class UserStore|\\bsave_all\\('), ['getUser', 'UserStore', 'save_all']);
  assert.deepEqual(searchedNames('could not open the file'), [], 'plain text');
  assert.deepEqual(searchedNames('error in loadConfig'), ['loadConfig']);
  assert.deepEqual(searchedNames('^## |a|42'), []);
  assert.equal(searchedNames(Array.from({ length: 30 }, (_, i) => `getName${i}`).join('|')).length, 8);
});

test('02/AC-32: Bash grep and rg commands are enriched without allowing or changing them; unknown commands are left alone', async () => {
  const { home, root } = await project();
  for (const command of ['cd src && grep -rn getUploadFolder .', 'git status; grep -n "other\\|getUploadFolder" src/upload.ts README.md', 'grep -rn getUploadFolder src', 'rg getUploadFolder src', 'grep -rn getUploadFolder . | head -20', 'rg getUploadFolder -g "!*.md"']) {
    const out = JSON.parse(await preGrepEnrich(bash(root, command), home)) as Out;
    assert.ok(out.hookSpecificOutput?.additionalContext?.includes('UploadService.getUploadFolder'), command);
    assert.equal(out.hookSpecificOutput?.permissionDecision, undefined, 'a shell command is never allowed by this hook');
    assert.equal(out.hookSpecificOutput?.updatedInput, undefined);
  }
  for (const command of ['ls -la', 'npm test', 'grep -rn getUploadFolder src --include="*.md"', 'rg -t json getUploadFolder', 'rg --type=md getUploadFolder', 'rg nonExistentSymbolZzz', 'cat src/upload.ts | grep getUploadFolder', 'grep getUploadFolder run.log', 'grep -rn getUploadFolder node_modules/x', 'grep']) {
    assert.equal(await preGrepEnrich(bash(root, command), home), '{}', command);
  }
  assert.equal(await preGrepEnrich({ ...bash(root, 'grep -rn getUploadFolder src'), cwd: home }, home), '{}');
  assert.equal(await preGrepEnrich({ cwd: root, tool_name: 'Bash', tool_input: {} }, home), '{}');
});

test('02/AC-32: an ordinary word matches only the exact name of a type or function', async () => {
  const { home, root } = await project();
  writeFiles(root, { 'src/more.ts': 'export function save(): void {}\nexport function saveAll(): void {}\nexport interface Box { width: number }\n' });
  const answer = async (word: string) => (await preGrepEnrich(bash(root, `grep -rn ${word} src`), home));
  assert.match(await answer('save'), /- save \(/);
  assert.doesNotMatch(await answer('save'), /saveAll/);
  assert.equal(await answer('width'), '{}', 'a field');
});

test('02/AC-32: the project the search looks in answers, and is named when it is not the session\'s', async () => {
  const { home, root } = await project();
  const other = fs.realpathSync(tempDir());
  writeFiles(other, { '.git/HEAD': 'ref: refs/heads/main\n', 'lib/pay.ts': 'export function chargeCard(): void {}\n' });
  await scan({ root: other, packs: PACKS });
  for (const command of [`cd ${other} && grep -rn chargeCard lib`, `grep -rn chargeCard ${other}/lib/*.ts`, `R=${other}; grep -n chargeCard $R/lib/pay.ts`]) {
    const context = (JSON.parse(await preGrepEnrich(bash(root, command), home, { tool: 'grep' })) as Out).hookSpecificOutput?.additionalContext ?? '';
    assert.ok(context.includes('chargeCard (lib/pay.ts') && context.includes(`Project of these matches: ${other}`), command);
  }
});

test('02/AC-42: a project the session only searches is read, never written or scanned', async () => {
  const { home, root } = await project();
  const other = fs.realpathSync(tempDir());
  writeFiles(other, { '.git/HEAD': '', 'lib/pay.ts': 'export function chargeCard(): void {}\n' });
  const search = () => preGrepEnrich(bash(root, `grep -rn chargeCard ${other}/lib`), home);
  assert.equal(await search(), '{}');
  assert.deepEqual(fs.readdirSync(other).sort(), ['.git', 'lib']);

  await scan({ root: other, packs: PACKS });
  const file = path.join(other, '.faber-atlas', OUTPUT_FILES.codeMap);
  const before = fs.readFileSync(file, 'utf8');
  writeFiles(other, { 'lib/new.ts': 'export const later = 1;\n' });
  assert.match(await search(), /chargeCard.*may be old \(1 file changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.ok(!fs.existsSync(lockFile(path.join(other, '.faber-atlas'))));
});

test('02/AC-42: an index of another Atlas version is renewed in the background, also when no file changed', async () => {
  const { home, root } = await project();
  const file = path.join(root, '.faber-atlas', OUTPUT_FILES.codeMap);
  fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, 'utf8')) as object), generatorVersion: '0.0.0-old' }));
  const started: string[] = [];
  const startScan = (r: string) => started.push(r);
  assert.equal((await hookIndex(root, { startScan }))?.stale, 0);
  assert.match(await prePromptEnrich({ cwd: root, prompt: 'Where is getUploadFolder defined?' }, { userHome: home, startScan }), /getUploadFolder/);
  assert.deepEqual(started, [root, root]);
});

test('02/AC-42: a prompt without keywords does not read the index, but starts a missing one', async () => {
  const { home, root } = await project();
  const file = path.join(root, '.faber-atlas', OUTPUT_FILES.codeMap);
  const started: string[] = [];
  const ask = () => prePromptEnrich({ cwd: root, prompt: 'ok' }, { userHome: home, startScan: (r) => started.push(r) });
  fs.writeFileSync(file, 'not read');
  assert.equal(await ask(), '{}');
  assert.deepEqual(started, [], 'reading it would have found it broken');
  fs.rmSync(file);
  await ask();
  assert.deepEqual(started, [root]);
});

test('02/AC-42: the Antigravity hook scans a small project itself and leaves a large one to the background', async () => {
  const { home, root } = await project();
  const ask = async (budgetMs: number) => {
    fs.rmSync(path.join(root, '.faber-atlas'), { recursive: true, force: true });
    const started: string[] = [];
    const answer = await preInvokeEnrich({ workspacePaths: [root], lastUserInput: 'Where is getUploadFolder defined?' }, { userHome: home, stateDir: tempDir(), budgetMs, startScan: (r) => started.push(r) });
    return { answer, started };
  };
  const small = await ask(6000);
  assert.match(small.answer, /getUploadFolder/);
  assert.deepEqual(small.started, []);
  assert.deepEqual(await ask(0), { answer: '{}', started: [root] });
});

test('02/AC-41: a command is answered once although Claude Code starts every handler for it', async () => {
  const { home, root } = await project();
  const input = bash(root, 'echo $HOME; grep -rn getUploadFolder src; rg UploadService');
  const [grep, rg, old] = await Promise.all([preGrepEnrich(input, home, { tool: 'grep' }), preGrepEnrich(input, home, { tool: 'rg' }), preGrepEnrich(input, home)]);
  assert.match(grep, /Atlas search \\"getUploadFolder\\"/);
  assert.match(rg, /Atlas search \\"UploadService\\"/);
  assert.equal(old, '{}', 'an entry from before --tool cannot tell its handlers apart');
});

test('02/AC-32: the search hook and the output hook both act on one Bash command without clashing', async () => {
  const { home, root } = await project();
  const input = bash(root, 'grep -rn getUploadFolder src');
  const search = JSON.parse(await preGrepEnrich(input, home)) as Out;
  const wrapped = JSON.parse(hygieneHookOutput(input)) as Out;
  assert.ok(search.hookSpecificOutput?.additionalContext);
  assert.match(String((wrapped.hookSpecificOutput?.updatedInput as { command: string }).command), /^faber-atlas hygiene run -- grep/);
  assert.equal(wrapped.hookSpecificOutput?.additionalContext, undefined);

  planOrApplyInit({ userHome: home, engines: ['claude-code'], outputHook: true, scout: false });
  const groups = (JSON.parse(fs.readFileSync(claudeSettingsPath(home), 'utf8')) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } }).hooks.PreToolUse;
  assert.deepEqual(groups.map((g) => g.matcher), ['Grep', 'Bash', 'Bash']);
});

test('02/AC-33: a changed file is refreshed before answering; many changes answer from the stored index and say so', async () => {
  const { home, root } = await project();
  fs.writeFileSync(path.join(root, 'src', 'later.ts'), 'export function addedAfterScan(): number { return 1; }\n');
  const fresh = JSON.parse(await preGrepEnrich(bash(root, 'grep -rn addedAfterScan src'), home)) as Out;
  assert.ok(fresh.hookSpecificOutput?.additionalContext?.includes('addedAfterScan'));
  assert.ok(!fresh.hookSpecificOutput?.additionalContext?.includes('may be old'));

  for (let i = 0; i < 45; i++) fs.writeFileSync(path.join(root, 'src', `bulk${i}.ts`), `export function bulk${i}(): number { return ${i}; }\n`);
  const started: string[] = [];
  const stale = await hookIndex(root, { startScan: (r) => started.push(r) });
  assert.deepEqual(started, [root], 'a full scan is left to the background');
  fs.writeFileSync(lockFile(path.join(root, '.faber-atlas')), ''); // Keeps the next call from starting one.
  assert.equal(stale?.stale, 45);
  const out = JSON.parse(await preGrepEnrich(bash(root, 'grep -rn getUploadFolder src'), home)) as Out;
  assert.match(out.hookSpecificOutput?.additionalContext ?? '', /may be old \(45 files changed/);
});

test('02/AC-33: a refresh that runs out of time leaves the stored index as it was and answers from it', async () => {
  const { root } = await project();
  const file = path.join(root, '.faber-atlas', OUTPUT_FILES.codeMap);
  const before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(path.join(root, 'src', 'later.ts'), 'export function addedAfterScan(): number { return 1; }\n');
  const late = await hookIndex(root, { budgetMs: 0, startScan: () => undefined });
  assert.equal(late?.stale, 1);
  assert.ok(!late?.map.files.some((f) => f.path === 'src/later.ts'));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal((await hookIndex(root))?.stale, 0);
});

test('02/AC-33: an index from another Atlas version is not refreshed by the hook', async () => {
  const { root } = await project();
  const file = path.join(root, '.faber-atlas', OUTPUT_FILES.codeMap);
  const old = JSON.stringify({ ...(JSON.parse(fs.readFileSync(file, 'utf8')) as object), generatorVersion: '0.0.0-old' });
  fs.writeFileSync(file, old);
  fs.writeFileSync(path.join(root, 'src', 'later.ts'), 'export const later = 1;\n');
  assert.equal((await hookIndex(root, { startScan: () => undefined }))?.stale, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
});

test('02/AC-33: a refresh that only drops deleted files also stops at its deadline', async () => {
  const { root } = await project();
  fs.rmSync(path.join(root, 'src', 'upload.ts'));
  assert.equal((await hookIndex(root, { budgetMs: 0, startScan: () => undefined }))?.stale, 1);
  await assert.rejects(scan({ root, packs: PACKS, deadline: 0 }), /ran out of time/);
});

test('02/AC-42: a missing index is left to one background scan, which the next search uses', async () => {
  const { home, root } = await project();
  fs.rmSync(path.join(root, '.faber-atlas'), { recursive: true });
  const started: string[] = [];
  const startScan = (r: string) => started.push(r);
  assert.equal(await prePromptEnrich({ cwd: root, prompt: 'Where is getUploadFolder defined?' }, { userHome: home, startScan }), '{}');
  assert.deepEqual(started, [root]);
  assert.ok(!fs.existsSync(path.join(root, '.faber-atlas')), 'the hook itself writes nothing');

  const search = () => preGrepEnrich(bash(root, 'grep -rn getUploadFolder src'), home);
  assert.deepEqual(await Promise.all([search(), search()]), ['{}', '{}']);
  assert.equal(fs.readFileSync(path.join(root, '.faber-atlas', '.gitignore'), 'utf8').includes('*'), true);
  let answer = '{}';
  for (let i = 0; i < 100 && answer === '{}'; i++) {
    await new Promise((r) => setTimeout(r, 100));
    answer = await search();
  }
  assert.ok(answer.includes('UploadService.getUploadFolder'));
});

test('02/AC-42: no scan starts within the cooldown, for a plain folder or through links', () => {
  const index = (root: string) => path.join(root, '.faber-atlas');
  const plain = tempDir();
  startBackgroundScan(plain);
  assert.ok(!fs.existsSync(index(plain)));

  // Taken a moment ago, in this period or at the end of the one before.
  for (const at of [Date.now(), Date.now() - COOLDOWN_MS]) {
    const recent = tempDir();
    writeFiles(recent, { '.git/HEAD': '' });
    fs.mkdirSync(index(recent));
    fs.writeFileSync(lockFile(index(recent), at), 'mine');
    startBackgroundScan(recent);
    const locks = fs.readdirSync(index(recent)).filter((f) => f.endsWith('.lock'));
    assert.deepEqual(locks, [path.basename(lockFile(index(recent), at))]);
    assert.equal(fs.readFileSync(path.join(index(recent), locks[0]), 'utf8'), 'mine');
  }

  const linked = tempDir();
  const target = tempDir();
  writeFiles(linked, { '.git/HEAD': '' });
  fs.symlinkSync(target, index(linked));
  startBackgroundScan(linked);
  assert.deepEqual(fs.readdirSync(target), []);

  const planted = tempDir();
  writeFiles(planted, { '.git/HEAD': '' });
  fs.mkdirSync(index(planted));
  fs.writeFileSync(lockFile(index(planted)), ''); // Keeps the scan itself from starting.
  fs.symlinkSync(path.join(target, 'outside'), path.join(index(planted), '.gitignore'));
  startBackgroundScan(planted);
  assert.deepEqual(fs.readdirSync(target), [], 'a broken link is not followed');
});

test('02/AC-42: after the cooldown one scan starts again and old locks go', () => {
  const root = tempDir();
  const out = path.join(root, '.faber-atlas');
  writeFiles(root, { '.git/HEAD': '' });
  fs.mkdirSync(out);
  const old = lockFile(out, Date.now() - COOLDOWN_MS);
  fs.writeFileSync(old, '');
  const past = new Date(Date.now() - COOLDOWN_MS - 1000);
  fs.utimesSync(old, past, past);
  startBackgroundScan(root);
  assert.ok(!fs.existsSync(old));
  assert.equal(fs.readdirSync(out).filter((f) => f.endsWith('.lock')).length, 1);
});

test('02/AC-41 & 02/AC-27: setup upgrades an older Grep-only hook once, undo keeps the user\'s own hooks, and doctor reports the state', async () => {
  const home = tempDir();
  const settings = claudeSettingsPath(home);
  const oldAtlas = { matcher: 'Grep', hooks: [{ type: 'command', command: PRE_GREP_HOOK_COMMAND, timeout: 15 }, { type: 'command', command: 'my-grep-check' }] };
  const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-bash-check' }] };
  writeFiles(home, { '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [oldAtlas, mine] } }) });

  const previous = process.env.FABER_USER_HOME;
  process.env.FABER_USER_HOME = home;
  try {
    const warn = runDoctor(tempDir()).checks.find((c) => c.id === 'search-hook');
    assert.equal(warn?.status, 'WARN');

    const preview = planOrApplyInit({ userHome: home, engines: ['claude-code'], scout: false, preview: true });
    assert.ok(formatInitPlan(preview, { details: true }).includes('~ hooks.PreToolUse: faber-atlas pre-grep'));

    for (let i = 0; i < 2; i++) planOrApplyInit({ userHome: home, engines: ['claude-code'], scout: false });
    const groups = (JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } }).hooks.PreToolUse;
    const mineOnly = [{ matcher: 'Grep', hooks: [{ type: 'command', command: 'my-grep-check' }] }, mine];
    assert.deepEqual(groups, [...mineOnly, ...PRE_GREP_HOOK_GROUPS]);
    const bashHooks = PRE_GREP_HOOK_GROUPS.find((g) => g.matcher === 'Bash')?.hooks as Array<{ if?: string }>;
    assert.deepEqual(bashHooks.map((h) => h.if), ['Bash(grep *)', 'Bash(rg *)'], 'other shell commands start no hook');
    assert.equal(runDoctor(tempDir()).checks.find((c) => c.id === 'search-hook')?.status, 'PASS');

    // An old entry next to the current ones: doctor asks for init, and init repairs it.
    fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [oldAtlas, mine, ...PRE_GREP_HOOK_GROUPS] } }));
    assert.equal(runDoctor(tempDir()).checks.find((c) => c.id === 'search-hook')?.status, 'WARN');
    planOrApplyInit({ userHome: home, engines: ['claude-code'], scout: false });
    assert.deepEqual((JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: { PreToolUse: unknown[] } }).hooks.PreToolUse, [...mineOnly, ...PRE_GREP_HOOK_GROUPS]);

    planOrApplyInit({ userHome: home, engines: ['claude-code'], undo: true });
    const after = (JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: { PreToolUse: unknown[] } }).hooks.PreToolUse;
    assert.deepEqual(after, [{ matcher: 'Grep', hooks: [{ type: 'command', command: 'my-grep-check' }] }, mine]);
  } finally {
    if (previous === undefined) delete process.env.FABER_USER_HOME;
    else process.env.FABER_USER_HOME = previous;
  }
});

test('02/AC-34: Codex config is never touched; setup and undo print the exact commands', () => {
  const home = tempDir();
  const original = '[mcp_servers]\nfaber-atlas = { command = "mine", env = { TOKEN = "synthetic-token-value" } }';
  writeFiles(home, { '.codex/config.toml': original });
  for (const undo of [false, true]) {
    const res = planOrApplyInit({ userHome: home, engines: ['codex'], undo });
    const shown = `${formatInitPlan(res, { details: true })}${JSON.stringify(initReport(res))}`;
    assert.ok(shown.includes(undo ? 'codex mcp remove faber-atlas' : 'codex mcp add faber-atlas -- faber-atlas mcp'), shown);
    assert.ok(undo || shown.includes('[mcp_servers.faber-atlas]'), shown);
    assert.ok(!shown.includes('synthetic-token-value'));
  }
  assert.equal(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), original);
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex')), ['config.toml']);
});

test('02/AC-45: Codex setup says how Codex starts to use Atlas and how to turn its question off', () => {
  const home = tempDir();
  fs.mkdirSync(path.join(home, '.codex'));
  const text = formatInitPlan(planOrApplyInit({ userHome: home, engines: ['codex'] }));
  const entry = text.indexOf('args = ["mcp"]');
  const project = text.indexOf('faber-atlas init --agents-md');
  const setting = text.indexOf('default_tools_approval_mode = "approve"');
  // Both notes come after the entry to copy, so the setting is no part of it.
  assert.ok(entry > 0 && project > entry && setting > project, text);
  assert.match(text, /in each project/);
  assert.match(text, /Optional: [^]*default_tools_approval_mode[^]*other projects on this computer[^]*without a question/);
});
