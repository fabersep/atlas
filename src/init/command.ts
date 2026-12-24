import fs from 'node:fs';
import path from 'node:path';

/**
 * How the AI tools start Atlas: through the global `faber-atlas` command that `npm install -g @fabersep/atlas` puts on
 * the PATH, never through `npx`, which asks the npm registry on every start and runs a newer published version unasked
 * (02/AC-36). Hook ownership is matched on the command text, for the new form and the `npx` form of earlier builds.
 */

export const ATLAS_BIN = 'faber-atlas';
export const INSTALL_HINT = 'npm install -g @fabersep/atlas';

/** The words that start Atlas, before its subcommand: the command itself, or a Node path and the command's path. */
export type StartWords = readonly [string, ...string[]];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a hook command runs `faber-atlas <sub>`: bare, as a quoted or absolute path, through a Node path, or the older `npx -y @fabersep/atlas <sub>`. */
export function isAtlasCommand(command: string, sub: string): boolean {
  const words = sub.split(' ').map(escape).join('\\s+');
  // Anchored at the start: a user's command that merely mentions Atlas (`echo faber-atlas pre-grep`) is not Atlas's.
  const program = (name: string) => `(?:"[^"]*[/\\\\]${name}(?:\\.cmd|\\.exe)?"|'[^']*[/\\\\]${name}(?:\\.cmd|\\.exe)?'|(?:\\S*[/\\\\])?${name}(?:\\.cmd|\\.exe)?)`;
  const bare = `^\\s*(?:${program('node')}\\s+)?${program(ATLAS_BIN)}\\s+${words}(?:\\s|$)`;
  const viaNpx = `^\\s*${program('npx')}\\s+(?:-\\S+\\s+)*@fabersep/atlas\\s+${words}(?:\\s|$)`;
  return new RegExp(bare).test(command) || new RegExp(viaNpx).test(command);
}

/** The words of a command line, without the quotes around a path that holds spaces. */
export const commandWords = (command: string): string[] =>
  [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

const isNode = (program: string): boolean => /^node(\.exe)?$/i.test(path.basename(program));

/** The files a start needs: the program, and the script too when the program is Node. */
export const startPrograms = (words: string[]): string[] => words.slice(0, isNode(words[0] ?? '') ? 2 : 1);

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

/** The Node that runs init, by its path on the PATH when it has one: Homebrew's real path changes with every upgrade. */
function currentNode(pathEnv: string | undefined): string {
  const real = fs.realpathSync(process.execPath);
  for (const dir of (pathEnv ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, path.basename(process.execPath));
    try {
      if (fs.realpathSync(file) === real) return file;
    } catch {
      // not here
    }
  }
  return process.execPath;
}

/** Whether the file is a script that looks up `node` on the PATH; pnpm's and Volta's commands are not Node scripts. */
function isNodeScript(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(128);
    const line = head.toString('utf8', 0, fs.readSync(fd, head, 0, head.length, 0)).split('\n')[0];
    return /^#!.*\bnode\b/.test(line);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * How a desktop app starts the global command. npm's command is a script that looks up `node` on the PATH, which such
 * an app may lack or fill with an older Node, so it gets the path of the Node that runs init as well (02/AC-40).
 */
export function desktopStart(globalCommand: string, pathEnv: string | undefined = process.env.PATH): StartWords {
  if (!isNode(process.execPath) || !isNodeScript(globalCommand)) return [globalCommand];
  return [currentNode(pathEnv), globalCommand];
}

/** The message init prints, and the reason it changes nothing, when the global command is missing. */
export const MISSING_COMMAND_MESSAGE =
  `The global "${ATLAS_BIN}" command was not found on your PATH, so nothing was changed. ` +
  `Run "${INSTALL_HINT}" first, then run "${ATLAS_BIN} init" again.`;
