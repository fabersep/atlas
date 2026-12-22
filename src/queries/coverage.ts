import type { CodeMap } from '../model.js';
import { folderFilter } from './folder.js';

/**
 * Coverage of an answer: files a query could not read in full. A file that failed to parse has no symbols, a partial
 * file lacks the symbols inside its broken part, and a skipped (too large) file was never read, so an answer built on
 * the map may be incomplete. Documents hold no code, so one that is too large does not make a code answer incomplete. One line names a few of them with their count.
 */

const NAMED = 3;

function listed(paths: string[]): string {
  const shown = paths.slice(0, NAMED).join(', ');
  return paths.length > NAMED ? `${shown}, and ${paths.length - NAMED} more` : shown;
}

/** One line about unparsed and partial files (under `folder` when given), or undefined when every file was read in full. */
export function coverageNote(map: CodeMap, folder?: string): string | undefined {
  const inFolder = folderFilter(folder);
  const inScope = map.files.filter((f) => inFolder(f.path) && f.language !== 'markdown');
  const unparsed = inScope.filter((f) => (f.error && !f.partial) || f.skipped).map((f) => f.path);
  const partial = inScope.filter((f) => f.partial).map((f) => f.path);
  const parts: string[] = [];
  if (unparsed.length) parts.push(`${unparsed.length} not parsed (${listed(unparsed)})`);
  if (partial.length) parts.push(`${partial.length} partial, with a syntax error (${listed(partial)})`);
  return parts.length ? `Coverage is partial: ${parts.join('; ')}. This answer may be incomplete.` : undefined;
}
