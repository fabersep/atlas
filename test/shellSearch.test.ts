import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { hookIndex } from '../src/context/fresh-index.js';
import { preGrepEnrich } from '../src/context/pre-grep.js';
import { prePromptEnrich } from '../src/context/pre-prompt.js';
import { parseShellSearch } from '../src/context/shell-search.js';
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

test('02/AC-32: the shell parser reads plain grep and rg commands and nothing else', () => {
  const pattern = (c: string) => parseShellSearch(c)?.pattern;
  assert.equal(pattern('grep -rn getUploadFolder src'), 'getUploadFolder');
  assert.equal(pattern('rg "getUploadFolder" src/ -g "*.ts"'), 'getUploadFolder');
  assert.equal(pattern('rg -n -A 3 -t ts getUploadFolder'), 'getUploadFolder');
  assert.equal(pattern('grep -rn -e getUploadFolder -e other src'), 'other');
  assert.equal(pattern("/usr/bin/grep --include='*.ts' -r 'getUploadFolder' . 2>/dev/null | head -5"), 'getUploadFolder');
  assert.deepEqual(parseShellSearch('rg foo --glob "*.md" docs')?.targets, ['*.md', 'docs']);
  assert.equal(pattern('grep --color getUploadFolder src'), 'getUploadFolder');
  assert.equal(pattern('rg --color never getUploadFolder src'), 'getUploadFolder');
  assert.equal(pattern('grep --recursive --regexp=getUploadFolder src'), 'getUploadFolder');
  for (const c of ['rg --files src', 'rg --type-list', 'rg --ignore-file rules getUploadFolder', 'grep --file=patterns.txt src', 'rg foo --glob', 'ls -la', 'git grep foo', 'cd src && grep foo', 'grep', 'grep -f patterns.txt src', 'grep "$(cat x)" src', 'rg `echo a`', 'grep "unterminated', 'npm test', '']) {
    assert.equal(parseShellSearch(c), null, c);
  }
});

test('02/AC-32: Bash grep and rg commands are enriched without allowing or changing them; unknown commands are left alone', async () => {
  const { home, root } = await project();
  for (const command of ['grep -rn getUploadFolder src', 'rg getUploadFolder src', 'grep -rn getUploadFolder . | head -20', 'rg getUploadFolder -g "!*.md"']) {
    const out = JSON.parse(await preGrepEnrich(bash(root, command), home)) as Out;
    assert.ok(out.hookSpecificOutput?.additionalContext?.includes('UploadService.getUploadFolder'), command);
    assert.equal(out.hookSpecificOutput?.permissionDecision, undefined, 'a shell command is never allowed by this hook');
    assert.equal(out.hookSpecificOutput?.updatedInput, undefined);
  }
  for (const command of ['ls -la', 'npm test', 'grep -rn getUploadFolder src --include="*.md"', 'rg -t json getUploadFolder', 'rg --type=md getUploadFolder', 'rg nonExistentSymbolZzz', 'cd src && grep -rn getUploadFolder .', 'grep']) {
    assert.equal(await preGrepEnrich(bash(root, command), home), '{}', command);
  }
  assert.equal(await preGrepEnrich({ ...bash(root, 'grep -rn getUploadFolder src'), cwd: home }, home), '{}');
  assert.equal(await preGrepEnrich({ cwd: root, tool_name: 'Bash', tool_input: {} }, home), '{}');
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
  const stale = await hookIndex(root);
  assert.equal(stale?.stale, 45);
  const out = JSON.parse(await preGrepEnrich(bash(root, 'grep -rn getUploadFolder src'), home)) as Out;
  assert.match(out.hookSpecificOutput?.additionalContext ?? '', /may be old \(45 files changed/);
});

test('02/AC-33: a refresh that runs out of time leaves the stored index as it was and answers from it', async () => {
  const { root } = await project();
  const file = path.join(root, '.faber-atlas', OUTPUT_FILES.codeMap);
  const before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(path.join(root, 'src', 'later.ts'), 'export function addedAfterScan(): number { return 1; }\n');
  const late = await hookIndex(root, 0);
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
  assert.equal((await hookIndex(root))?.stale, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
});

test('02/AC-33: a refresh that only drops deleted files also stops at its deadline', async () => {
  const { root } = await project();
  fs.rmSync(path.join(root, 'src', 'upload.ts'));
  assert.equal((await hookIndex(root, 0))?.stale, 1);
  await assert.rejects(scan({ root, packs: PACKS, deadline: 0 }), /ran out of time/);
});

test('02/AC-33: a missing index is not built by the search hook or the prompt hook', async () => {
  const { home, root } = await project();
  fs.rmSync(path.join(root, '.faber-atlas'), { recursive: true });
  assert.equal(await preGrepEnrich(bash(root, 'grep -rn getUploadFolder src'), home), '{}');
  assert.equal(await prePromptEnrich({ cwd: root, prompt: 'Where is getUploadFolder defined?' }, { userHome: home }), '{}');
  assert.ok(!fs.existsSync(path.join(root, '.faber-atlas')));
});

test('02/AC-32 & 02/AC-27: setup upgrades an older Grep-only hook once, undo keeps the user\'s own hooks, and doctor reports the state', async () => {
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
    assert.ok(formatInitPlan(preview, { details: true }).includes('~ hooks.PreToolUse: @fabersep/atlas pre-grep'));

    for (let i = 0; i < 2; i++) planOrApplyInit({ userHome: home, engines: ['claude-code'], scout: false });
    const groups = (JSON.parse(fs.readFileSync(settings, 'utf8')) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } }).hooks.PreToolUse;
    const mineOnly = [{ matcher: 'Grep', hooks: [{ type: 'command', command: 'my-grep-check' }] }, mine];
    assert.deepEqual(groups, [...mineOnly, ...PRE_GREP_HOOK_GROUPS]);
    const bashHooks = PRE_GREP_HOOK_GROUPS.find((g) => g.matcher === 'Bash')?.hooks as Array<{ if?: string }>;
    assert.deepEqual(bashHooks.map((h) => h.if), ['Bash(grep *)', 'Bash(rg *)', 'Bash(egrep *)', 'Bash(fgrep *)'], 'other shell commands start no hook');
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
    assert.ok(shown.includes(undo ? 'codex mcp remove faber-atlas' : 'codex mcp add faber-atlas -- npx -y @fabersep/atlas mcp'), shown);
    assert.ok(undo || shown.includes('[mcp_servers.faber-atlas]'), shown);
    assert.ok(!shown.includes('synthetic-token-value'));
  }
  assert.equal(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), original);
  assert.deepEqual(fs.readdirSync(path.join(home, '.codex')), ['config.toml']);
});
