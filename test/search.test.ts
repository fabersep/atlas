import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { preGrepEnrich } from '../src/context/pre-grep.js';
import { extractPromptKeywords, preInvokeEnrich } from '../src/context/pre-invoke.js';
import {
  antigravityHooksPath,
  claudeSettingsPath,
  planOrApplyInit,
  PRE_GREP_HOOK_COMMAND,
  hookCommand,
  PRE_INVOKE_HOOK_MARK,
} from '../src/init/init.js';
import { antigravityRulesPath, renderAntigravityScoutBlock } from '../src/init/scout.js';
import { MCP_TOOLS, McpHandler, SERVER_INSTRUCTIONS } from '../src/mcp/server.js';
import { renderSearch, search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { FAKE_BIN, REPO, tempDir, writeFiles } from './helpers.js';

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

test('02/AC-23: MCP server sends instructions, marks core tools alwaysLoad, and search finds symbols & calls', async () => {
  const root = tempDir();
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/services/auth.service.ts': `
      export class AuthService {
        private async validateApiKey(key: string): Promise<boolean> {
          return this.repo.findKey(key);
        }
      }
    `,
    'src/services/auth.service.spec.ts': `
      export function testValidateApiKey(): void {}
    `,
  });
  const handler = new McpHandler({ root, fresh: true });
  const init = await handler.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26' },
  });
  assert.equal((init?.result as { instructions?: string }).instructions, SERVER_INSTRUCTIONS);

  const alwaysLoaded = MCP_TOOLS.filter(
    (t) => '_meta' in t && (t._meta as Record<string, unknown>)['anthropic/alwaysLoad'] === true,
  ).map((t) => t.name);
  assert.deepEqual(alwaysLoaded, ['investigate', 'search', 'map', 'flow', 'impact', 'read']);

  const { map } = await scan({ root, packs: PACKS });
  const res = search(map, 'validate api key');
  assert.ok(res.hits.length >= 1);
  assert.equal(res.hits[0].label, 'AuthService.validateApiKey');
  assert.ok(!res.hits.some((h) => h.file.endsWith('.spec.ts')), 'tests excluded by default');

  const rendered = renderSearch(res);
  assert.ok(rendered.includes('src/services/auth.service.ts:'), rendered);
  assert.ok(rendered.includes('repo.findKey'), rendered);

  const cliOut = execFileSync('node', [CLI, 'search', 'validateApiKey', '--out', path.join(root, '.faber-atlas')], {
    encoding: 'utf8',
  });
  assert.ok(cliOut.includes('AuthService.validateApiKey'), cliOut);
});

test('02/AC-24: pre-grep hook enriches code Grep without blocking and ignores non-code or outside-project calls', async () => {
  const home = tempDir();
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/upload.ts': 'export class UploadService { getUploadFolder(): string { return "/tmp"; } }\n',
  });
  await scan({ root, packs: PACKS });

  // Matching code Grep -> additionalContext only, never a permission decision
  const enriched = JSON.parse(
    await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'getUploadFolder' } }, home),
  ) as { hookSpecificOutput?: { hookEventName: string; permissionDecision?: string; additionalContext: string } };
  assert.equal(enriched.hookSpecificOutput?.hookEventName, 'PreToolUse');
  assert.equal(enriched.hookSpecificOutput?.permissionDecision, undefined, 'a search is never allowed by this hook');
  assert.ok(enriched.hookSpecificOutput?.additionalContext.includes('UploadService.getUploadFolder'));

  // Non-code target -> empty {}
  assert.equal(
    await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'getUploadFolder', glob: '*.md' } }, home),
    '{}',
  );
  // Non-Grep tool -> empty {}
  assert.equal(
    await preGrepEnrich({ cwd: root, tool_name: 'Glob', tool_input: { pattern: '**/*.ts' } }, home),
    '{}',
  );
  // Home folder -> empty {}
  assert.equal(
    await preGrepEnrich({ cwd: home, tool_name: 'Grep', tool_input: { pattern: 'getUploadFolder' } }, home),
    '{}',
  );
  // Each alternative is looked up on its own
  assert.ok(
    (await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'foo|bar|baz|getUploadFolder' } }, home)).includes('UploadService.getUploadFolder'),
  );
  // Miss -> empty {}
  assert.equal(
    await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'nonExistentSymbolZzz' } }, home),
    '{}',
  );
});

test('search ranks exact identifier in multi-word query above a god-function with many calls', async () => {
  const root = tempDir();
  const manyCalls = Array.from({ length: 40 }, (_, i) => `helper${i}();`).join('\n');
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/canvas.ts': `
      export function useCanvasOperations() {
        ${manyCalls}
        getWorkflowSettings();
        handleErrorWorkflow();
        deleteOldExecutions();
      }
    `,
    'src/error-workflow.ts': `
      export function staticErrorWorkflowId(settings: { errorWorkflow?: string }): string | undefined {
        return settings.errorWorkflow;
      }
    `,
  });
  const { map } = await scan({ root, packs: PACKS });
  const res = search(map, 'staticErrorWorkflowId takes workflow settings errorWorkflow');
  assert.ok(res.hits.length >= 1);
  assert.equal(res.hits[0].label, 'staticErrorWorkflowId', JSON.stringify(res.hits.map((h) => [h.label, h.score])));
});

test('01/AC-76, 01/AC-77, 01/AC-78: a whole question finds the code its rare words name', async () => {
  const root = tempDir();
  const columns = Array.from({ length: 6 }, (_, i) => `.withColumns(column('c${i}').varchar.comment(
        // How does it work, and why do we not delete it? What happens to old sessions is decided in the relay.
        'when it was made'))`).join('');
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/migrations/create-table.ts': `export class CreateTable { async up(schema: Schema) { await schema.createTable('t')${columns}; } }`,
    'src/session/session-cleanup.ts': 'export class SessionCleanup { removeExpired(): void { this.repo.deleteOlderThan(30); } }',
    'src/session/session-repository.ts': `export class SessionRepository { ${Array.from({ length: 9 }, (_, i) => `sessionExpiry${i}(): void {}`).join(' ')} }`,
    'src/dialog.ts': 'export function openDialog(): void {}',
    'src/log.ts': 'export function writeLog(): void {}',
  });
  const { map } = await scan({ root, packs: PACKS });
  const files = (query: string, limit = 12) => search(map, query, { limit }).hits.map((h) => h.file);

  // AC-76: neither question words nor the comments inside a call chain decide.
  const question = files('How does it remove expired sessions, and what happens when they are deleted?');
  assert.equal(question[0], 'src/session/session-cleanup.ts');
  assert.notEqual(question[1], 'src/migrations/create-table.ts');
  // AC-77: another form of a word matches; a short word inside a longer one does not.
  assert.equal(search(map, 'expire removing').hits[0].label, 'SessionCleanup.removeExpired');
  assert.ok(!files('write log').includes('src/dialog.ts'));
  // AC-78: one file with many similar members leaves room for others.
  assert.ok(files('session expiry', 5).includes('src/session/session-cleanup.ts'));
  assert.equal(files('session expiry', 9).length, 9, 'free places go to further members of the class');
});

test('02/AC-24: init installs PreToolUse Grep hook once, keeps other hooks, respects --no-hooks, and undo removes only it', () => {
  const home = tempDir();
  const settingsFile = claudeSettingsPath(home);
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(
    settingsFile,
    JSON.stringify(
      {
        theme: 'dark',
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }],
        },
      },
      null,
      2,
    ),
  );

  // --no-hooks skips hook installation
  planOrApplyInit({ engines: ['claude-code'], userHome: home, hooks: false, scout: false, rules: false, allow: false });
  const afterNoHooks = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    hooks?: { PreToolUse?: Array<{ matcher?: string }> };
  };
  assert.equal(afterNoHooks.hooks?.PreToolUse?.length, 1);

  // Default init installs once (idempotent on second run)
  planOrApplyInit({ engines: ['claude-code'], userHome: home, scout: false, rules: false });
  planOrApplyInit({ engines: ['claude-code'], userHome: home, scout: false, rules: false });
  const afterInit = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    theme?: string;
    hooks?: { PreToolUse?: Array<{ matcher?: string; hooks: Array<{ command: string }> }> };
  };
  assert.equal(afterInit.theme, 'dark');
  assert.equal(afterInit.hooks?.PreToolUse?.length, 3, 'the user\'s hook, then Atlas for Grep and for Bash');
  assert.equal(afterInit.hooks?.PreToolUse?.[1].matcher, 'Grep');
  assert.equal(afterInit.hooks?.PreToolUse?.[1].hooks[0].command, PRE_GREP_HOOK_COMMAND);

  // Undo removes only Atlas's hook and preserves other hooks
  planOrApplyInit({ engines: ['claude-code'], userHome: home, undo: true, scout: false, rules: false });
  const afterUndo = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    hooks?: { PreToolUse?: Array<{ matcher?: string }> };
  };
  assert.equal(afterUndo.hooks?.PreToolUse?.length, 1);
  assert.equal(afterUndo.hooks?.PreToolUse?.[0].matcher, 'Bash');
});

test('02/AC-25: Antigravity pre-invoke enriches once per new prompt and init manages ~/.gemini/config/hooks.json', async () => {
  const home = tempDir();
  const stateDir = tempDir();
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/services/subscription.ts':
      'export class SubscriptionService { syncWithQonversion(): Promise<void> { return Promise.resolve(); } }\n',
    'src/services/paywall.ts':
      'export class PaywallConfigService { getPaywallConfig(id: string): string { return id; } }\n',
  });
  await scan({ root, packs: PACKS });

  assert.ok(extractPromptKeywords('Trace how syncWithQonversion updates the profile').includes('syncWithQonversion'));

  // First invocation of prompt 1 -> injects matches + root
  const first = JSON.parse(
    await preInvokeEnrich(
      {
        conversationId: 'conv-1',
        workspacePaths: [root],
        lastUserInput: 'Where does syncWithQonversion run?',
        invocationNum: 1,
      },
      { userHome: home, stateDir },
    ),
  ) as { injectSteps?: Array<{ systemMessage?: { systemMessage: string } }> };
  const msg1 = first.injectSteps?.[0]?.systemMessage?.systemMessage ?? '';
  assert.ok(msg1.includes('SubscriptionService.syncWithQonversion'), msg1);
  assert.ok(msg1.includes(`root="${root}"`), msg1);

  // Inner tool-loop re-invocation of the same prompt -> deduplicated ({})
  assert.equal(
    await preInvokeEnrich(
      {
        conversationId: 'conv-1',
        workspacePaths: [root],
        lastUserInput: 'Where does syncWithQonversion run?',
        invocationNum: 2,
      },
      { userHome: home, stateDir },
    ),
    '{}',
  );

  // New user prompt in the same conversation -> fires again
  const secondTurn = JSON.parse(
    await preInvokeEnrich(
      {
        conversationId: 'conv-1',
        workspacePaths: [root],
        lastUserInput: 'Where is getPaywallConfig defined?',
        invocationNum: 5,
      },
      { userHome: home, stateDir },
    ),
  ) as { injectSteps?: Array<{ systemMessage?: { systemMessage: string } }> };
  assert.ok(secondTurn.injectSteps?.[0]?.systemMessage?.systemMessage.includes('PaywallConfigService.getPaywallConfig'));

  // Scout installed in GEMINI.md -> compact routing line with custom model, root, local-lookup exception, and no raw search dump
  const agyRulesFile = antigravityRulesPath(home);
  fs.mkdirSync(path.dirname(agyRulesFile), { recursive: true });
  fs.writeFileSync(agyRulesFile, renderAntigravityScoutBlock('flash_lite'), 'utf8');
  const scoutTurn = JSON.parse(
    await preInvokeEnrich(
      {
        conversationId: 'conv-scout',
        workspacePaths: [root],
        lastUserInput: 'Where does syncWithQonversion run?',
        invocationNum: 1,
      },
      { userHome: home, stateDir },
    ),
  ) as { injectSteps?: Array<{ systemMessage?: { systemMessage: string } }> };
  const scoutMsg = scoutTurn.injectSteps?.[0]?.systemMessage?.systemMessage ?? '';
  assert.ok(scoutMsg.includes(`project root: ${root}`), scoutMsg);
  assert.ok(scoutMsg.includes('Model="flash_lite"'), scoutMsg);
  assert.ok(scoutMsg.includes('unknown-entry-point multi-file coding/fix discovery'), scoutMsg);
  assert.ok(scoutMsg.includes('Handle named files/symbols, literals, local edits, and loaded context yourself'), scoutMsg);
  assert.ok(scoutMsg.includes('reserve full-file read_file strictly for files you are editing'), scoutMsg);
  assert.ok(!scoutMsg.includes('SubscriptionService.syncWithQonversion'), 'must not dump raw search hits when Scout is installed');
  fs.rmSync(agyRulesFile);

  // Home folder -> empty {}
  assert.equal(
    await preInvokeEnrich(
      { conversationId: 'conv-2', workspacePaths: [home], lastUserInput: 'syncWithQonversion', invocationNum: 1 },
      { userHome: home, stateDir },
    ),
    '{}',
  );

  // Init installs ~/.gemini/config/hooks.json once, keeps other hooks, respects --no-hooks, and undo removes only faber-atlas
  const hooksFile = antigravityHooksPath(home);
  fs.mkdirSync(path.dirname(hooksFile), { recursive: true });
  fs.writeFileSync(hooksFile, JSON.stringify({ 'other-hook': { Stop: [{ type: 'command', command: 'echo ok' }] } }, null, 2));

  planOrApplyInit({ engines: ['antigravity'], userHome: home, hooks: false, scout: false });
  assert.equal('faber-atlas' in JSON.parse(fs.readFileSync(hooksFile, 'utf8')), false);

  planOrApplyInit({ engines: ['antigravity'], userHome: home, scout: false });
  const secondInit = planOrApplyInit({ engines: ['antigravity'], userHome: home, scout: false });
  assert.equal(secondInit.plans.find((p) => p.kind === 'hooks')?.changed, false, 'idempotent');
  const afterInit = JSON.parse(fs.readFileSync(hooksFile, 'utf8')) as Record<string, { PreInvocation?: Array<{ command: string }> }>;
  assert.ok('other-hook' in afterInit);
  assert.equal(afterInit['faber-atlas']?.PreInvocation?.[0]?.command, hookCommand(PRE_INVOKE_HOOK_MARK, [path.join(FAKE_BIN, 'faber-atlas')]));

  planOrApplyInit({ engines: ['antigravity'], userHome: home, undo: true, scout: false });
  const afterUndo = JSON.parse(fs.readFileSync(hooksFile, 'utf8')) as Record<string, unknown>;
  assert.ok('other-hook' in afterUndo);
  assert.equal('faber-atlas' in afterUndo, false);
});
