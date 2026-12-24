import fs from 'node:fs';
import path from 'node:path';
import { commandWords, findGlobalAtlas, INSTALL_HINT, isAtlasCommand, startPrograms } from './command.js';
import { ALL_ENGINES, getEngineSpecs, parseConfig } from './init.js';
import { claudeSettingsFile } from '../hygiene/initPlans.js';
import type { DoctorCheck } from '../metrics/doctor.js';

/**
 * Read-only `doctor` check (02/AC-39): the programs the AI tools start for Atlas (its MCP entries and hook commands) still
 * exist. An entry from an earlier build starts through `npx`, which asks the npm registry on every start.
 */

const HOOK_NAMES = ['pre-grep', 'pre-prompt', 'pre-invoke', 'hygiene hook'];

function read(file: string): unknown {
  try {
    return fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
}

/** The programs (Node and the command, or the command alone) of every MCP entry and hook command in a parsed config that starts Atlas. */
function atlasCommands(doc: unknown, found: string[] = []): string[] {
  if (typeof doc === 'string') {
    if (HOOK_NAMES.some((n) => isAtlasCommand(doc, n))) found.push(...startPrograms(commandWords(doc)));
  } else if (Array.isArray(doc)) {
    for (const v of doc) atlasCommands(v, found);
  } else if (doc && typeof doc === 'object') {
    const o = doc as Record<string, unknown>;
    const server = (o.mcpServers as Record<string, { command?: unknown; args?: unknown }> | undefined)?.['faber-atlas'];
    if (server && typeof server.command === 'string') {
      const args = Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === 'string') : [];
      found.push(...startPrograms([server.command, ...args]));
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'mcpServers') atlasCommands(v, found);
  }
  return found;
}

export function startCommandCheck(userHome: string, pathEnv: string | undefined = process.env.PATH): DoctorCheck {
  const id = 'start-command';
  const specs = getEngineSpecs();
  const files = [
    ...ALL_ENGINES.flatMap((e) => specs[e].mcpConfigFile?.(userHome) ?? []),
    claudeSettingsFile(userHome),
    path.join(userHome, '.gemini', 'config', 'hooks.json'),
  ];
  const programs = new Set<string>();
  for (const file of files) for (const c of atlasCommands(read(file))) programs.add(c);
  if (programs.size === 0) return { id, status: 'PASS', message: 'No Atlas entries found in the AI tools\' configs ("faber-atlas init" adds them).' };

  const missing = [...programs].filter((p) => path.isAbsolute(p) && !fs.existsSync(p));
  if (missing.length) {
    return { id, status: 'FAIL', message: `An AI tool starts Atlas from ${missing.join(', ')}, which no longer exists. Run "${INSTALL_HINT}", then "faber-atlas init" to write the new path.` };
  }
  if ([...programs].some((p) => /^npx(\.cmd|\.exe)?$/i.test(path.basename(p)))) {
    return { id, status: 'WARN', message: 'An AI tool still starts Atlas through npx, which asks the npm registry on every start. Run "faber-atlas init" to switch it to the global command.' };
  }
  if ([...programs].some((p) => !path.isAbsolute(p) && /^faber-atlas(\.cmd|\.exe)?$/i.test(p)) && !findGlobalAtlas(pathEnv)) {
    return { id, status: 'WARN', message: `An AI tool starts "faber-atlas", but it is not on this PATH. Run "${INSTALL_HINT}".` };
  }
  return { id, status: 'PASS', message: 'The AI tools start Atlas through the global command, and it exists.' };
}
