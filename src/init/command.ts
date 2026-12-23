import fs from 'node:fs';
import path from 'node:path';

/**
 * How the AI tools start Atlas: through the global `faber-atlas` command that `npm install -g @fabersep/atlas` puts on
 * the PATH, never through `npx`, which asks the npm registry on every start and runs a newer published version unasked
 * (02/AC-36). Hook ownership is matched on the command text, for the new form and the `npx` form of earlier builds.
 */

export const ATLAS_BIN = 'faber-atlas';
export const INSTALL_HINT = 'npm install -g @fabersep/atlas';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a hook command runs `faber-atlas <sub>`: bare, as a quoted or absolute path, or the older `npx -y @fabersep/atlas <sub>`. */
export function isAtlasCommand(command: string, sub: string): boolean {
  const words = sub.split(' ').map(escape).join('\\s+');
  // Anchored at the start: a user's command that merely mentions Atlas (`echo faber-atlas pre-grep`) is not Atlas's.
  const program = (name: string) => `(?:"[^"]*[/\\\\]${name}(?:\\.cmd|\\.exe)?"|'[^']*[/\\\\]${name}(?:\\.cmd|\\.exe)?'|(?:\\S*[/\\\\])?${name}(?:\\.cmd|\\.exe)?)`;
  const bare = `^\\s*${program(ATLAS_BIN)}\\s+${words}(?:\\s|$)`;
  const viaNpx = `^\\s*${program('npx')}\\s+(?:-\\S+\\s+)*@fabersep/atlas\\s+${words}(?:\\s|$)`;
  return new RegExp(bare).test(command) || new RegExp(viaNpx).test(command);
}

/** The program a command line starts: its first word, or the quoted path it begins with. */
export function commandProgram(command: string): string {
  const quoted = /^\s*(["'])(.*?)\1/.exec(command);
  return quoted ? quoted[2] : (command.trim().split(/\s+/)[0] ?? '');
}

/** The text of a program inside a command line: a path with spaces needs quotes. */
export const quoteProgram = (program: string): string => (/\s/.test(program) ? `"${program}"` : program);

/**
 * The global `faber-atlas` on the PATH as an absolute path, or `null`. A copy inside npx's cache does not count: it is
 * on the PATH only while npx runs and is gone afterwards.
 */
export function findGlobalAtlas(pathEnv: string | undefined = process.env.PATH, platform: NodeJS.Platform = process.platform): string | null {
  const names = platform === 'win32' ? [`${ATLAS_BIN}.cmd`, `${ATLAS_BIN}.exe`, ATLAS_BIN] : [ATLAS_BIN];
  for (const dir of (pathEnv ?? '').split(path.delimiter)) {
    if (!dir || dir.split(/[\\/]/).includes('_npx')) continue;
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).isFile()) return path.resolve(file);
      } catch {
        // not here
      }
    }
  }
  return null;
}

/** The message init prints, and the reason it changes nothing, when the global command is missing. */
export const MISSING_COMMAND_MESSAGE =
  `The global "${ATLAS_BIN}" command was not found on your PATH, so nothing was changed. ` +
  `Run "${INSTALL_HINT}" first, then run "${ATLAS_BIN} init" again.`;
