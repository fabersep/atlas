import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PACKS } from '../packs/index.js';
import { prePromptEnrich } from '../src/context/pre-prompt.js';
import {
  claudeSettingsPath,
  planOrApplyInit,
  PRE_GREP_HOOK_COMMAND,
  PRE_PROMPT_HOOK_COMMAND,
  renderClaudeRulesBlock,
} from '../src/init/init.js';
import { renderAntigravityScoutBlock, renderClaudeScoutAgent } from '../src/init/scout.js';
import { MCP_TOOLS, McpHandler } from '../src/mcp/server.js';
import { readMetrics } from '../src/metrics/log.js';
import { flow, impact, renderFlow } from '../src/queries/flow.js';
import { investigate, renderInvestigate } from '../src/queries/investigate.js';
import { search } from '../src/queries/search.js';
import { scan } from '../src/scan/scan.js';
import { REPO, tempDir, writeFiles } from './helpers.js';

const CLI = path.join(REPO, 'dist', 'src', 'cli.js');

test('03/AC-01 & 03/AC-02: Scout prompt includes investigate + Grep/Glob fallback, turn cap, coverage note, and strict routing', () => {
  const agent = renderClaudeScoutAgent('haiku', 'low');
  const toolsLine = agent.match(/^tools:\s*(.+)$/m)?.[1] ?? '';
  assert.ok(toolsLine.includes('mcp__faber-atlas__investigate'), toolsLine);
  assert.ok(toolsLine.includes('Grep'), toolsLine);
  assert.ok(toolsLine.includes('Glob'), toolsLine);
  assert.ok(agent.includes('parallel'), agent);
  assert.ok(agent.includes('4 tool-calling turns') && agent.includes('hard stop at 5'), agent);
  assert.ok(agent.includes('<= 400 words') && agent.includes('Coverage'), agent);

  const claudeRules = renderClaudeRulesBlock();
  assert.ok(claudeRules.includes('investigate(query)'), claudeRules);
  assert.ok(claudeRules.includes('multi-file trace/flow questions'), claudeRules);
  assert.ok(claudeRules.includes('open-ended, multi-file, cross-layer exploration with unknown entry points'), claudeRules);
  assert.ok(claudeRules.includes('implementing or fixing a multi-file task'), claudeRules);
  assert.ok(claudeRules.includes('delegate code discovery to the `atlas-scout` agent first'), claudeRules);
  assert.ok(claudeRules.includes('Skip the Scout for a named file or single symbol'), claudeRules);
  assert.ok(claudeRules.includes('context already loaded'), claudeRules);
  assert.ok(claudeRules.includes('Reserve full-file `Read` strictly for files you are going to edit'), claudeRules);

  const agyRules = renderAntigravityScoutBlock('flash');
  assert.ok(agyRules.includes('Route first, before any tool call of your own'), agyRules);
  assert.ok(agyRules.includes('EnableMCPTools: true'), agyRules);
  assert.ok(agyRules.includes('ToolName: "investigate"'), agyRules);
  assert.ok(agyRules.includes('open-ended, multi-file, cross-layer exploration with unknown entry points'), agyRules);
  assert.ok(agyRules.includes('implementing or fixing a multi-file task'), agyRules);
  assert.ok(agyRules.includes('Skip the Scout for a named file or single symbol'), agyRules);
  assert.ok(agyRules.includes('context already loaded'), agyRules);
  assert.ok(agyRules.includes('reserve full-file `read_file` strictly for files you are going to edit'), agyRules);
  assert.ok(agyRules.includes('ToolName: "impact"'), agyRules);
  assert.ok(agyRules.includes('<= 400 words') && agyRules.includes('Coverage'), agyRules);
});

test('03/AC-03 & 03/AC-04: investigate returns matches, chains, budgeted excerpts, and related tests via API, MCP, and CLI', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/user.repo.ts': `
      export class UserRepository {
        markSuspended(userId: string): void {
          this.db.update('users', userId);
        }
      }
    `,
    'src/user.service.ts': `
      import { UserRepository } from './user.repo';
      export class UserService {
        constructor(private repo: UserRepository) {}
        suspendUser(userId: string): void {
          this.repo.markSuspended(userId);
        }
      }
    `,
    'src/user.service.test.ts': `
      import { UserService } from './user.service';
      export function testSuspend(): void {
        void UserService;
      }
    `,
  });

  const out = path.join(root, '.faber-atlas');
  const { map } = await scan({ root, out, packs: PACKS });

  const pack = investigate(map, root, 'suspendUser', { budget: 2000 });
  assert.ok(pack.search.hits.length >= 1);
  assert.ok(pack.chains.length >= 1, 'should include non-trivial flow chain');
  assert.ok(pack.chains[0].flowText?.includes('UserRepository.markSuspended'), JSON.stringify(pack.chains));
  assert.ok(pack.excerpts.length >= 1, 'should include line-numbered source excerpts');
  assert.ok(pack.excerpts[0].code.includes('markSuspended'), pack.excerpts[0].code);
  assert.ok(pack.relatedTests.includes('src/user.service.test.ts'), JSON.stringify(pack.relatedTests));
  assert.ok(pack.estimatedTokens <= 2200, `expected bounded tokens, got ${pack.estimatedTokens}`);

  const rendered = renderInvestigate(pack);
  assert.ok(rendered.includes('## Matches') && rendered.includes('## Chains') && rendered.includes('## Code Excerpts') && rendered.includes('## Related Tests'), rendered);

  // MCP tool exposure + metrics
  const toolDef = MCP_TOOLS.find((t) => t.name === 'investigate');
  assert.ok(toolDef, 'investigate must be registered in MCP_TOOLS');
  assert.equal((toolDef._meta as Record<string, unknown>)['anthropic/alwaysLoad'], true);
  assert.ok('root' in toolDef.inputSchema.properties);

  const handler = new McpHandler({ root, out, fresh: false });
  const mcpRes = await handler.callTool('investigate', { query: 'suspendUser', budget: 1500 });
  assert.equal(mcpRes.isError, undefined, mcpRes.content[0].text);
  assert.ok(mcpRes.content[0].text.includes('UserService.suspendUser'));
  assert.ok(readMetrics(out, 30).some((e) => e.event === 'mcp_call' && e.tool === 'investigate'));

  // CLI text + JSON
  const cliText = execFileSync('node', [CLI, 'investigate', 'suspendUser', '--out', out, '--root', root], { encoding: 'utf8' });
  assert.ok(cliText.includes('UserService.suspendUser'), cliText);
  const cliJson = JSON.parse(
    execFileSync('node', [CLI, 'investigate', 'suspendUser', '--out', out, '--root', root, '--json'], { encoding: 'utf8' }),
  ) as { relatedTests: string[] };
  assert.ok(cliJson.relatedTests.includes('src/user.service.test.ts'));
});

test('03/AC-05, 03/AC-06 & 03/AC-07: TypeScript event-listener indexing handles applicableEvents, switch(event.name), and dot-namespaced keys without collisions', async () => {
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/commands/userSuspender.ts': `
      export class UserSuspender {
        async suspend(userId: string): Promise<void> {
          await Event.create({ name: 'users.suspend', userId });
        }
      }
    `,
    'src/commands/docSuspender.ts': `
      export class DocSuspender {
        async suspendDoc(docId: string): Promise<void> {
          await Event.create({ name: 'documents.suspend', docId });
        }
      }
    `,
    'src/processors/UserDemotedProcessor.ts': `
      export default class UserDemotedProcessor {
        static applicableEvents = ['users.demote', 'users.suspend'];
        async onEvent(event: { name: string }): Promise<void> {
          void event;
        }
      }
    `,
    'src/processors/AuditSwitchProcessor.ts': `
      export class AuditSwitchProcessor {
        async handle(event: { name: string }): Promise<void> {
          switch (event.name) {
            case 'users.suspend':
              return;
            case 'documents.suspend':
              return;
          }
        }
      }
    `,
    'src/processors/DocOnlyProcessor.ts': `
      export class DocOnlyProcessor {
        static applicableEvents = ['documents.suspend'] as const;
        async onEvent(event: { name: string }): Promise<void> {
          void event;
        }
      }
    `,
  });

  const { map } = await scan({ root, packs: PACKS });

  // Search ranks both users.suspend listeners (applicableEvents + switch) strictly above documents.suspend
  const searchHits = search(map, 'users.suspend', { limit: 20 }).hits;
  const demotedHit = searchHits.find((h) => h.label === 'UserDemotedProcessor.onEvent');
  const switchHit = searchHits.find((h) => h.label === 'AuditSwitchProcessor.handle');
  const docHit = searchHits.find((h) => h.label === 'DocOnlyProcessor.onEvent');
  assert.ok(demotedHit, JSON.stringify(searchHits.map((h) => h.label)));
  assert.ok(switchHit, JSON.stringify(searchHits.map((h) => h.label)));
  if (docHit) {
    assert.ok(demotedHit.score > docHit.score && switchHit.score > docHit.score, 'exact users.suspend listeners must outrank partial documents.suspend match');
  }

  // Flow from UserSuspender.suspend reaches both users.suspend listeners, NOT DocOnlyProcessor
  const down = renderFlow(flow(map, 'UserSuspender.suspend', { depth: 4 }));
  assert.ok(down.includes('──emits──▶ event:users.suspend'), down);
  assert.ok(down.includes('──handles──▶ UserDemotedProcessor.onEvent'), down);
  assert.ok(down.includes('──handles──▶ AuditSwitchProcessor.handle'), down);
  assert.ok(!down.includes('DocOnlyProcessor'), `must not collide with documents.suspend:\n${down}`);

  // Impact of UserDemotedProcessor.onEvent traces back to UserSuspender.suspend
  const up = renderFlow(impact(map, 'UserDemotedProcessor.onEvent', { depth: 4 }));
  assert.ok(up.includes('◀──handles── event:users.suspend'), up);
  assert.ok(up.includes('◀──emits── UserSuspender.suspend'), up);

  // File role includes 'event'
  const procFile = map.files.find((f) => f.path === 'src/processors/UserDemotedProcessor.ts');
  assert.ok(procFile?.roles?.includes('event'), JSON.stringify(procFile?.roles));
});

test('03/AC-08 & 03/AC-09: pre-prompt hook enriches Claude Code prompts and init manages UserPromptSubmit alongside PreToolUse', async () => {
  const home = tempDir();
  const root = fs.realpathSync(tempDir());
  writeFiles(root, {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'src/billing/invoice.ts': 'export class InvoiceService { generateReceipt(id: string): string { return id; } }\n',
  });
  await scan({ root, packs: PACKS });

  // Matching prompt -> UserPromptSubmit additionalContext
  const enriched = JSON.parse(
    await prePromptEnrich({ cwd: root, prompt: 'Where does generateReceipt run?' }, { userHome: home }),
  ) as { hookSpecificOutput?: { hookEventName: string; additionalContext: string } };
  assert.equal(enriched.hookSpecificOutput?.hookEventName, 'UserPromptSubmit');
  assert.ok(enriched.hookSpecificOutput?.additionalContext.includes('InvoiceService.generateReceipt'));

  // 03/AC-11: no Scout installed -> no Scout routing; Scout installed -> compact routing line only (no raw search dump)
  assert.ok(!enriched.hookSpecificOutput?.additionalContext.includes('atlas-scout'));
  fs.mkdirSync(path.join(home, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'agents', 'atlas-scout.md'), '---\nname: atlas-scout\n---\n');
  const routed = (
    JSON.parse(await prePromptEnrich({ cwd: root, prompt: 'Where does generateReceipt run?' }, { userHome: home })) as {
      hookSpecificOutput: { additionalContext: string };
    }
  ).hookSpecificOutput.additionalContext;
  assert.ok(routed.startsWith('FaberSEP Atlas: for multi-file trace/flow'), routed);
  assert.ok(!routed.includes('\n'), 'must remain a single compact routing line');
  assert.ok(routed.includes('atlas-scout') && routed.includes('mcp__faber-atlas__impact'), routed);
  assert.ok(routed.includes('unknown-entry-point multi-file coding/fix discovery'), routed);
  assert.ok(routed.includes('Handle named files/symbols, literals, local edits, and loaded context yourself'), routed);
  assert.ok(routed.includes('reserve full-file Read strictly for files you are editing'), routed);
  assert.ok(!routed.includes('InvoiceService.generateReceipt'), 'must not dump raw search hits when Scout is installed');
  // Internal Claude Code task notifications are always ignored
  assert.equal(
    await prePromptEnrich(
      { cwd: root, prompt: '<task-notification><task-id>abc</task-id><status>completed</status></task-notification>' },
      { userHome: home },
    ),
    '{}',
  );
  fs.rmSync(path.join(home, '.claude', 'agents', 'atlas-scout.md'));

  // Empty prompt / outside project / miss -> {}
  assert.equal(await prePromptEnrich({ cwd: root, prompt: '   ' }, { userHome: home }), '{}');
  assert.equal(await prePromptEnrich({ cwd: home, prompt: 'generateReceipt' }, { userHome: home }), '{}');
  assert.equal(await prePromptEnrich({ cwd: root, prompt: 'zzzNonExistentSymbol999' }, { userHome: home }), '{}');

  // init installs both PreToolUse and UserPromptSubmit, preserves existing hooks, idempotent, undo removes only Atlas
  const settingsFile = claudeSettingsPath(home);
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(
    settingsFile,
    JSON.stringify(
      {
        hooks: {
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre' }] }],
          UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo prompt' }] }],
        },
      },
      null,
      2,
    ),
  );

  // --no-hooks skips both
  planOrApplyInit({ engines: ['claude-code'], userHome: home, hooks: false, scout: false, rules: false, allow: false });
  const afterNoHooks = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    hooks: { PreToolUse: unknown[]; UserPromptSubmit: unknown[] };
  };
  assert.equal(afterNoHooks.hooks.PreToolUse.length, 1);
  assert.equal(afterNoHooks.hooks.UserPromptSubmit.length, 1);

  // Default init installs both once (idempotent)
  planOrApplyInit({ engines: ['claude-code'], userHome: home, scout: false, rules: false });
  const second = planOrApplyInit({ engines: ['claude-code'], userHome: home, scout: false, rules: false });
  assert.equal(second.plans.find((p) => p.kind === 'permissions')?.changed, false, 'idempotent');
  const afterInit = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    hooks: {
      PreToolUse: Array<{ matcher?: string; hooks: Array<{ command: string }> }>;
      UserPromptSubmit: Array<{ hooks: Array<{ command: string }> }>;
    };
  };
  assert.equal(afterInit.hooks.PreToolUse.length, 2);
  assert.equal(afterInit.hooks.PreToolUse[1].hooks[0].command, PRE_GREP_HOOK_COMMAND);
  assert.equal(afterInit.hooks.UserPromptSubmit.length, 2);
  assert.equal(afterInit.hooks.UserPromptSubmit[1].hooks[0].command, PRE_PROMPT_HOOK_COMMAND);

  // Undo removes only Atlas hooks and keeps user hooks
  planOrApplyInit({ engines: ['claude-code'], userHome: home, undo: true, scout: false, rules: false });
  const afterUndo = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
    hooks: {
      PreToolUse: Array<{ matcher?: string }>;
      UserPromptSubmit: Array<{ hooks: Array<{ command: string }> }>;
    };
  };
  assert.equal(afterUndo.hooks.PreToolUse.length, 1);
  assert.equal(afterUndo.hooks.PreToolUse[0].matcher, 'Bash');
  assert.equal(afterUndo.hooks.UserPromptSubmit.length, 1);
  assert.equal(afterUndo.hooks.UserPromptSubmit[0].hooks[0].command, 'echo prompt');
});
