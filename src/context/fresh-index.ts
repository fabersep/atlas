import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import type { CodeMap } from '../model.js';
import { readCodeMap } from '../outputs.js';
import { scan } from '../scan/scan.js';
import { GENERATOR_VERSION } from '../version.js';
import { walk } from '../walk/walk.js';
import { startBackgroundScan, type StartScan } from './background-scan.js';

/**
 * The index a PreToolUse hook answers from (02/AC-33). A stale index is refreshed first when that is quick; when
 * many files changed, or the refresh runs out of its time budget, the stored index answers and `stale` says so.
 * A first or full scan can outlast the hook's 15 s timeout, so it runs in the background for the next searches.
 */

export interface HookIndex {
  map: CodeMap;
  /** Files that changed since the stored index was written and were not refreshed; 0 when the index is current. */
  stale: number;
}

/** More changed files than this are left to `faber-atlas scan`; a rescan of that many files is not quick. */
export const QUICK_RESCAN_FILES = 40;
export const RESCAN_BUDGET_MS = 6000;

/** The stored index, or `undefined` when there is none this version can read. */
export function readStored(out: string): CodeMap | undefined {
  try {
    return readCodeMap(out);
  } catch {
    return undefined;
  }
}

function changedFiles(root: string, stored: CodeMap): number {
  const live = walk(root);
  const indexed = new Map(stored.files.map((f) => [f.path, f]));
  const changed = live.filter((f) => {
    const prev = indexed.get(f.path);
    return !prev || prev.sizeBytes !== f.sizeBytes || prev.mtimeMs !== f.mtimeMs;
  }).length;
  const livePaths = new Set(live.map((f) => f.path));
  return changed + stored.files.filter((f) => !livePaths.has(f.path)).length;
}

export interface HookIndexOptions {
  budgetMs?: number;
  startScan?: StartScan;
  /** For a project the session only searched: read what is there, write nothing and start no scan. */
  readOnly?: boolean;
}

export async function hookIndex(root: string, { budgetMs = RESCAN_BUDGET_MS, startScan = startBackgroundScan, readOnly = false }: HookIndexOptions = {}): Promise<HookIndex | undefined> {
  const deadline = Date.now() + budgetMs;
  const out = path.join(root, '.faber-atlas');
  const stored = readStored(out);
  if (!stored) {
    if (!readOnly) startScan(root);
    return undefined;
  }
  const stale = changedFiles(root, stored);
  // An index from another Atlas version cannot be refreshed file by file: the scan would parse the whole project.
  const isCurrent = stored.generatorVersion === GENERATOR_VERSION;
  if (readOnly || (stale === 0 && isCurrent)) return { map: stored, stale };
  if (isCurrent && stale <= QUICK_RESCAN_FILES) {
    try {
      return { map: (await scan({ root, out, packs: PACKS, deadline })).map, stale: 0 };
    } catch {
      // Out of time, or a file vanished meanwhile: nothing was written, so the stored index still answers.
    }
  }
  startScan(root);
  return { map: stored, stale };
}
