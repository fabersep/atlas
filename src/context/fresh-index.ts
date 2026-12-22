import path from 'node:path';
import { PACKS } from '../../packs/index.js';
import type { CodeMap } from '../model.js';
import { readCodeMap } from '../outputs.js';
import { scan } from '../scan/scan.js';
import { walk } from '../walk/walk.js';

/**
 * The index a PreToolUse hook answers from (02/AC-33). A stale index is refreshed first when that is quick; when
 * many files changed, or the refresh runs out of its time budget, the stored index answers and `stale` says so.
 * The budget stays well inside the hook's 15 s timeout.
 */

export interface HookIndex {
  map: CodeMap;
  /** Files that changed since the stored index was written and were not refreshed; 0 when the index is current. */
  stale: number;
}

/** More changed files than this are left to `faber-atlas scan`; a rescan of that many files is not quick. */
export const QUICK_RESCAN_FILES = 40;
export const RESCAN_BUDGET_MS = 6000;

function readStored(out: string): CodeMap | undefined {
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

/** The scan result, or `undefined` when it did not finish within the budget (it is left to end on its own). */
async function rescanWithin(root: string, out: string, budgetMs: number): Promise<CodeMap | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), budgetMs);
  });
  try {
    const scanned = scan({ root, out, packs: PACKS }).then((r) => r.map);
    scanned.catch(() => undefined);
    return await Promise.race([scanned, timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export async function hookIndex(root: string, budgetMs = RESCAN_BUDGET_MS): Promise<HookIndex | undefined> {
  const out = path.join(root, '.faber-atlas');
  const stored = readStored(out);
  const drift = stored ? changedFiles(root, stored) : Number.POSITIVE_INFINITY;
  if (stored && drift === 0) return { map: stored, stale: 0 };
  if (drift <= QUICK_RESCAN_FILES || !stored) {
    const fresh = await rescanWithin(root, out, budgetMs);
    if (fresh) return { map: fresh, stale: 0 };
  }
  return stored ? { map: stored, stale: drift } : undefined;
}
