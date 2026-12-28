import fs from 'node:fs';
import path from 'node:path';
import {
  HYGIENE_BLOCK_END,
  HYGIENE_BLOCK_START,
  renderAntigravityHygieneBlock,
  renderClaudeHygieneBlock,
  renderLogScoutAgent,
  renderQuietTestsSkill,
} from '../hygiene/assets.js';
import { logScoutPath, quietTestsSkillPath } from '../hygiene/initPlans.js';
import type { DoctorCheck } from '../metrics/doctor.js';
import { claudeRulesPath, renderClaudeRulesBlock, RULES_BLOCK_END, RULES_BLOCK_START } from './init.js';
import { isManagedFile } from './ownership.js';
import {
  antigravityRulesPath,
  claudeScoutFilePath,
  installedAgentSettings,
  installedBlockModel,
  renderAntigravityScoutBlock,
  renderClaudeScoutAgent,
  SCOUT_BLOCK_END,
  SCOUT_BLOCK_START,
} from './scout.js';

/**
 * Read-only `doctor` check (02/AC-44): the instructions init wrote into the home folder are the ones this version writes.
 * Only pieces that are present count, each with its own model and effort. Hooks and MCP entries have their own checks
 * (`search-hook`, `start-command`).
 */

function read(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

/** Whether `text` holds this block doubled or with other text than one of `current`; false when it is absent or not closed. */
function isBlockOutdated(text: string | null, start: string, end: string, current: string[]): boolean {
  const blocks: string[] = [];
  let from = text?.indexOf(start) ?? -1;
  while (text !== null && from !== -1) {
    const to = text.indexOf(end, from);
    if (to === -1) break;
    blocks.push(text.slice(from, to + end.length));
    from = text.indexOf(start, to + end.length);
  }
  return blocks.length > 1 || (blocks.length === 1 && !current.includes(blocks[0]));
}

/** A file that Atlas did not write is the user's and never outdated. */
function isFileOutdated(file: string, render: (installed: ReturnType<typeof installedAgentSettings>) => string): boolean {
  const text = read(file);
  return text !== null && isManagedFile(text) && text !== render(installedAgentSettings(text));
}

function isClaudeOutdated(home: string): boolean {
  const rules = read(claudeRulesPath(home));
  // Both texts of a block are current: with the Scout, and without it (`--no-scout`).
  const both = (render: (o: { scout: boolean }) => string) => [render({ scout: true }), render({ scout: false })];
  return (
    isBlockOutdated(rules, RULES_BLOCK_START, RULES_BLOCK_END, both(renderClaudeRulesBlock)) ||
    isBlockOutdated(rules, HYGIENE_BLOCK_START, HYGIENE_BLOCK_END, both(renderClaudeHygieneBlock)) ||
    isFileOutdated(claudeScoutFilePath(home), (s) => renderClaudeScoutAgent(s.model, s.effort)) ||
    isFileOutdated(logScoutPath(home), (s) => renderLogScoutAgent(s.model, s.effort)) ||
    isFileOutdated(quietTestsSkillPath(home), renderQuietTestsSkill)
  );
}

function isAntigravityOutdated(home: string): boolean {
  const rules = read(antigravityRulesPath(home));
  return (
    isBlockOutdated(rules, SCOUT_BLOCK_START, SCOUT_BLOCK_END, [renderAntigravityScoutBlock(installedBlockModel(rules, SCOUT_BLOCK_START, SCOUT_BLOCK_END))]) ||
    isBlockOutdated(rules, HYGIENE_BLOCK_START, HYGIENE_BLOCK_END, [renderAntigravityHygieneBlock(installedBlockModel(rules, HYGIENE_BLOCK_START, HYGIENE_BLOCK_END))])
  );
}

export function installedTextCheck(userHome: string): DoctorCheck {
  const id = 'installed-instructions';
  const outdated = [isClaudeOutdated(userHome) && 'Claude Code', isAntigravityOutdated(userHome) && 'Antigravity'].filter(Boolean);
  return outdated.length
    ? { id, status: 'WARN', message: `The Atlas instructions in ${outdated.join(' and ')} are not the ones this version writes (normal after an update). Run "faber-atlas init" to update them, with the options you used before (for example --no-hooks).` }
    : { id, status: 'PASS', message: 'No outdated Atlas instructions found in Claude Code or Antigravity.' };
}
