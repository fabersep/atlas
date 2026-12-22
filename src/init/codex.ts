import fs from 'node:fs';
import path from 'node:path';
import { upsertBlock, type FilePlan } from './init.js';
import { removeBlock } from './ownership.js';

/**
 * Codex setup (02/AC-34): the `faber-atlas` MCP server as a managed block at the end of `~/.codex/config.toml`.
 * The file is never parsed or rewritten, only appended to between two marker lines, so every user value, comment
 * and table stays byte for byte; undo removes the block and nothing else. A server of that name the user wrote
 * themselves is left alone.
 */

export const CODEX_BLOCK_START = '# >>> faber-atlas (added by "faber-atlas init", removed by "faber-atlas init --undo")';
export const CODEX_BLOCK_END = '# <<< faber-atlas';

export const codexConfigPath = (userHome: string): string => path.join(userHome, '.codex', 'config.toml');

export const renderCodexBlock = (): string =>
  [CODEX_BLOCK_START, '[mcp_servers.faber-atlas]', 'command = "npx"', 'args = ["-y", "@fabersep/atlas", "mcp"]', CODEX_BLOCK_END].join('\n');

/** A `faber-atlas` server table, dotted key or `mcp_servers` inline table that is not Atlas's own block. */
const USER_ENTRY = /^\s*(?:\[\s*)?mcp_servers\s*(?:\.\s*["']?faber-atlas["']?\s*(?:[.\]=]|$)|=)/m;

export function codexPlan(userHome: string, undo: boolean, notes: string[]): FilePlan {
  const filePath = codexConfigPath(userHome);
  const before = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
  const base = { filePath, kind: 'codex-config' as const, engine: 'codex' as const, before };
  if (undo) {
    const after = before === null ? '' : removeBlock(before, CODEX_BLOCK_START, CODEX_BLOCK_END);
    return { ...base, after, changed: before !== null && before !== after };
  }
  const own = removeBlock(before ?? '', CODEX_BLOCK_START, CODEX_BLOCK_END);
  if (USER_ENTRY.test(own)) {
    notes.push(`${filePath} already defines "mcp_servers" for faber-atlas or as an inline table, so it was left unchanged. Check that a "faber-atlas" server runs: npx -y @fabersep/atlas mcp`);
    return { ...base, after: before ?? '', changed: false };
  }
  const after = upsertBlock(before ?? '', renderCodexBlock(), CODEX_BLOCK_START, CODEX_BLOCK_END);
  return { ...base, after, changed: (before ?? '') !== after };
}
