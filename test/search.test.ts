import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { preGrepEnrich } from '../src/context/pre-grep.js';
import { claudeSettingsPath, planOrApplyInit, PRE_GREP_HOOK_COMMAND } from '../src/init/init.js';
import { MCP_TOOLS, McpHandler, SERVER_INSTRUCTIONS } from '../src/mcp/server.js';
import { renderSearch, search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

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
  assert.deepEqual(alwaysLoaded, ['search', 'map', 'flow', 'impact']);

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

  // Matching code Grep -> allow + additionalContext
  const enriched = JSON.parse(
    await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'getUploadFolder' } }, home),
  ) as { hookSpecificOutput?: { hookEventName: string; permissionDecision: string; additionalContext: string } };
  assert.equal(enriched.hookSpecificOutput?.hookEventName, 'PreToolUse');
  assert.equal(enriched.hookSpecificOutput?.permissionDecision, 'allow');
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
  // Miss -> empty {}
  assert.equal(
    await preGrepEnrich({ cwd: root, tool_name: 'Grep', tool_input: { pattern: 'nonExistentSymbolZzz' } }, home),
    '{}',
  );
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
  assert.equal(afterInit.hooks?.PreToolUse?.length, 2);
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
