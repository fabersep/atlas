import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import { projectRootFrom } from '../mcp/server.js';
import { renderMap } from '../queries/map.js';
import { scan } from '../scan/scan.js';

/**
 * The text a session-start hook puts in front of the model (02/AC-24): the project's zoom 0 map and how to dig
 * deeper. Aider-style: the model sees the map without having to pick a tool first.
 */

export type HookEngine = 'claude-code' | 'antigravity';

/** What the AI tool sends the hook on stdin: Claude Code `cwd`; Antigravity `workspacePaths` and `cwd`. */
export interface HookInput {
  cwd?: unknown;
  workspacePaths?: unknown;
}

/** The project a session runs in, or undefined outside any project (the home folder, `/`). */
export function sessionRoot(input: HookInput, userHome = os.homedir()): string | undefined {
  const workspace = Array.isArray(input.workspacePaths) ? input.workspacePaths.find((p) => typeof p === 'string') : undefined;
  const start = (workspace as string | undefined) ?? (typeof input.cwd === 'string' ? input.cwd : undefined);
  if (!start || !path.isAbsolute(start) || !fs.existsSync(start)) return undefined;
  const root = projectRootFrom(start);
  const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync(p) : p);
  if (real(root) === real(userHome) || path.dirname(root) === root) return undefined;
  return root;
}

export function sessionText(root: string, map: string, engine: HookEngine): string {
  const load = engine === 'claude-code' ? ' (load them with ToolSearch, query "faber-atlas", if they are not loaded yet)' : '';
  const rootArg = engine === 'antigravity' ? ` Pass root="${root}" on every faber-atlas call.` : '';
  return [
    `FaberSEP Atlas map of this project (${root}), zoom 0: folders, file counts and roles.`,
    '',
    map,
    '',
    `To look further, use the faber-atlas MCP tools before Grep, Glob or reading files${load}: ` +
      'map(folder, zoom=1) for files and symbols, flow(symbol) for what a function calls, ' +
      'impact(symbol) for its callers and what a change breaks, brief(files) for signatures.' +
      rootArg,
  ].join('\n');
}

/** The hook's stdout for each tool's session-start contract. */
export function hookOutput(engine: HookEngine, text: string | undefined): string {
  if (!text) return '{}';
  if (engine === 'claude-code') {
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
  }
  return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
}

/** Builds (or refreshes) the index and returns the hook output; never throws, since a hook must not break a session. */
export async function sessionContext(engine: HookEngine, input: HookInput, userHome = os.homedir()): Promise<string> {
  try {
    const root = sessionRoot(input, userHome);
    if (!root) return hookOutput(engine, undefined);
    const result = await scan({ root, packs: PACKS });
    if (result.map.files.length === 0) return hookOutput(engine, undefined);
    return hookOutput(engine, sessionText(root, renderMap(result.map, { zoom: 0 }), engine));
  } catch {
    return hookOutput(engine, undefined);
  }
}
