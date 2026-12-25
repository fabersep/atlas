import os from 'node:os';
import path from 'node:path';

/**
 * Finds the `grep` / `rg` searches in a shell command for the PreToolUse hook (02/AC-32). Agents mostly write compound
 * commands (`cd app && grep -n x src; sed ...`), so every simple command is read, not only the first. It reports only
 * what it surely understands: variables set to plain text earlier in the command are filled in, every other value from
 * the shell is unknown, substitutions and here-documents are skipped, and a subshell ends the reading. A `grep` behind
 * a pipe filters another command's output and is no code search.
 */

export type SearchTool = 'grep' | 'rg';

export interface ShellSearch {
  tool: SearchTool;
  /** The searched pattern; several `-e` patterns are joined with `|`. */
  pattern: string;
  /** Include globs and rg file types (as globs). */
  globs: string[];
  /** Path operands as written, without those the shell would fill in. */
  paths: string[];
  /** The folder the search runs in, after any `cd` before it. */
  dir: string;
}

const SEARCH_TOOLS = new Map<string, SearchTool>([['grep', 'grep'], ['egrep', 'grep'], ['fgrep', 'grep'], ['rg', 'rg']]);
/** Short options that take a value (`-A 3`, `-g '*.ts'`); `-e` is among them, and its value is the pattern. */
const GREP_SHORT_WITH_VALUE = new Set(['A', 'B', 'C', 'm', 'd', 'D', 'e']);
const RG_SHORT_WITH_VALUE = new Set(['A', 'B', 'C', 'm', 'd', 'g', 't', 'T', 'j', 'M', 'E', 'r', 'e']);
const LONG_WITH_VALUE = new Set([
  'include', 'exclude', 'exclude-dir', 'max-count', 'context', 'after-context', 'before-context', 'glob', 'iglob',
  'type', 'type-not', 'type-add', 'max-depth', 'threads', 'max-columns', 'devices', 'directories',
  'label', 'engine', 'sort', 'sortr', 'replace', 'path-separator', 'encoding', 'regexp',
]);
/** Long options without a value. Any other long option (`--files`, `--ignore-file`) makes the command not understood. */
const LONG_FLAGS = new Set([
  'recursive', 'dereference-recursive', 'line-number', 'no-line-number', 'ignore-case', 'no-ignore-case', 'smart-case', 'case-sensitive',
  'word-regexp', 'line-regexp', 'extended-regexp', 'fixed-strings', 'basic-regexp', 'perl-regexp', 'pcre2', 'only-matching',
  'files-with-matches', 'files-without-match', 'count', 'count-matches', 'with-filename', 'no-filename', 'heading', 'no-heading',
  'column', 'no-messages', 'quiet', 'silent', 'text', 'hidden', 'no-ignore', 'no-ignore-vcs', 'follow', 'multiline',
  'multiline-dotall', 'trim', 'vimgrep', 'json', 'stats', 'pretty', 'null', 'invert-match', 'line-buffered', 'unrestricted',
]);
const GLOB_OPTIONS = new Set(['include', 'glob', 'iglob']);

/** One word of a command; `null` when part of it is only known to the shell (`$DIR`). */
type Word = string | null;

interface SimpleCommand {
  words: Word[];
  /** Reads the output of the command before it (`a | b`). */
  piped: boolean;
}

/** Words that may stand before a command inside a loop or condition. */
const KEYWORDS = new Set(['do', 'then', 'else', 'if', 'while', 'until', '!', '{', 'time']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Stands for an option whose text only the shell knows; `readSearch` knows no such option. */
const UNKNOWN_OPTION = '--?';
/** A longer value is no path or name; the limit keeps `A=$A$A` from growing without end. */
const MAX_VALUE_CHARS = 4096;
/** Longer commands are scripts; reading stops there, so the hook's work stays bounded. */
const MAX_COMMAND_CHARS = 20_000;

/** The index of the `)` that closes the substitution whose `(` is at `open`, or -1. */
function closingParen(command: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < command.length; i++) {
    const c = command[i];
    if (c === '\\' && quote !== "'") i++;
    else if (quote) quote = c === quote ? '' : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Splits a shell command into its simple commands, up to the first syntax that is not plain enough to trust. */
function simpleCommands(text: string, userHome: string): SimpleCommand[] {
  const command = text.slice(0, MAX_COMMAND_CHARS);
  /** Variables with a value read from the command itself. */
  const vars = new Map<string, string>([['HOME', userHome]]);
  /** Closing words of here-documents that start after this line. */
  let hereDocs: string[] = [];
  const done: SimpleCommand[] = [];
  let words: Word[] = [];
  let piped = false;
  let word = '';
  let inWord = false;
  let known = true;
  /** How many characters of the word came before its first quote. */
  let plainChars = Infinity;
  /** The assignments of the command being read; `undefined` for a value only the shell knows. */
  let assigned: Array<[name: string, value: string | undefined]> = [];
  let quote: '"' | "'" | null = null;
  const endWord = () => {
    const name = ASSIGNMENT.exec(word)?.[0] ?? '';
    // `A=x` assigns only before the command name and with an unquoted `A=`; elsewhere it is an argument.
    if (name && name.length <= plainChars && words.every((w) => w !== null && (KEYWORDS.has(w) || w === 'export' || ASSIGNMENT.test(w)))) {
      assigned.push([name.slice(0, -1), known ? word.slice(name.length) : undefined]);
      words.push(name);
    } else if (inWord) {
      if (words.length === 1 && words[0] === 'for') vars.delete(word);
      // An option the shell completes (`--file=$F`) is not understood; any other word may still be a path.
      words.push(known ? word : word.startsWith('-') ? UNKNOWN_OPTION : null);
    }
    word = '';
    inWord = false;
    known = true;
    plainChars = Infinity;
  };
  const endCommand = (nextPiped: boolean) => {
    endWord();
    // Before a command (`A=x grep ...`) an assignment holds for that command only.
    if (words.length === assigned.length + words.filter((w) => w === 'export' || KEYWORDS.has(w ?? '')).length) {
      for (const [name, value] of assigned) {
        if (value === undefined || value.length > MAX_VALUE_CHARS) vars.delete(name);
        else vars.set(name, value);
      }
    }
    assigned = [];
    // Nothing between two operators (`|&`, a pipe at the end of a line): the pipe still feeds the next command.
    if (words.length) {
      done.push({ words, piped });
      piped = nextPiped;
    } else piped ||= nextPiped;
    words = [];
  };
  /** Reads a `$` at `i`; returns the index of its last character, or -1 when its end is not found. */
  const dollar = (i: number): number => {
    inWord = true;
    if (command[i + 1] === '(') {
      known = false;
      return closingParen(command, i + 1);
    }
    const [text, braced, plain] = /^(?:\{([^}]*)\}|([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-]))/.exec(command.slice(i + 1, i + 200)) ?? [''];
    const value = vars.get(braced ?? plain ?? '');
    if (!text) word += '$'; // A regex end anchor.
    else if (value === undefined) known = false;
    else word += value;
    return i + text.length;
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const next = command[i + 1];
    if (quote === "'") {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === '`') {
      inWord = true;
      known = false;
      i = command.indexOf('`', i + 1);
      if (i < 0) return done;
    } else if (c === '$') {
      i = dollar(i);
      if (i < 0) return done;
    } else if (quote === '"') {
      if (c === quote) quote = null;
      else if (c === '\\' && next !== undefined && '$`"\\'.includes(next)) word += command[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      inWord = true;
      plainChars = Math.min(plainChars, word.length);
    } else if (c === '\\') {
      i++;
      if (next !== '\n' && next !== undefined) {
        word += next;
        inWord = true;
      }
    } else if (c === '(' || c === ')') {
      return done;
    } else if (c === '<' && next === '<') {
      const [opening, , closing] = /^<<-?[ \t]*(["']?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(command.slice(i, i + 200)) ?? [];
      if (!opening) return done;
      endWord();
      hereDocs.push(closing);
      i += opening.length - 1;
    } else if (c === '#' && !inWord) {
      const end = command.indexOf('\n', i);
      if (end < 0) break;
      i = end - 1;
    } else if (c === '>' || c === '<' || (c === '&' && next === '>')) {
      // A redirection and its target are not arguments; `2>` starts with a file descriptor.
      if (/^\d+$/.test(word)) {
        word = '';
        inWord = false;
      }
      endWord();
      while (i + 1 < command.length && '>& \t'.includes(command[i + 1])) i++;
      for (let q = ''; i + 1 < command.length && (q || !/[\s|;&<>()`]/.test(command[i + 1])); i++) {
        const t = command[i + 1];
        if (q) q = t === q ? '' : q;
        else if (t === '"' || t === "'") q = t;
      }
    } else if (c === '|' || c === ';' || c === '&' || c === '\n') {
      const double = next === c && (c === '|' || c === '&');
      endCommand(c === '|' && !double);
      if (double) i++;
      if (c === '\n') {
        for (const closing of hereDocs) {
          const end = new RegExp(`^\\t*${closing}$`, 'm').exec(command.slice(i + 1));
          if (!end) return done;
          i += end.index + end[0].length;
        }
        hereDocs = [];
      }
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (!quote) endCommand(false);
  return done;
}

/** Every code search a shell command makes, in order. */
export function parseShellSearches(command: string, cwd: string, userHome = os.homedir()): ShellSearch[] {
  const found: ShellSearch[] = [];
  let dir = cwd;
  for (const { words: all, piped } of simpleCommands(command, userHome)) {
    const start = all.findIndex((w) => w === null || !(KEYWORDS.has(w) || ASSIGNMENT.test(w)));
    if (start < 0) continue;
    const words = all.slice(start);
    if (words[0] === 'cd') {
      const to = words.length === 2 ? words[1] : null;
      if (to === null || to === '-') break; // The folder of every later search is unknown.
      dir = path.resolve(dir, to.replace(/^~(?=\/|$)/, userHome));
      continue;
    }
    const tool = SEARCH_TOOLS.get(words[0]?.split('/').pop() ?? '');
    if (!tool || piped) continue;
    const search = readSearch(words.slice(1), tool);
    if (search) found.push({ tool, dir, ...search });
  }
  return found;
}

/** The pattern, globs and paths in the arguments of a search, or `null` when they are not surely understood. */
function readSearch(words: Word[], tool: SearchTool): Pick<ShellSearch, 'pattern' | 'globs' | 'paths'> | null {
  const isRg = tool === 'rg';
  const patterns: Word[] = [];
  const operands: Word[] = [];
  const globs: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') {
      operands.push(...words.slice(i + 1));
      break;
    }
    if (w === null || !w.startsWith('-') || w.length === 1) {
      operands.push(w);
    } else if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      const name = eq > 0 ? w.slice(2, eq) : w.slice(2);
      // `--color` takes the next word in rg, but in grep only a value after `=`.
      const color = name === 'color' || name === 'colour';
      const takesValue = LONG_WITH_VALUE.has(name) || (color && isRg);
      if (name === 'invert-match' || (!takesValue && !color && !LONG_FLAGS.has(name))) return null;
      const value = eq > 0 ? w.slice(eq + 1) : takesValue ? words[++i] : undefined;
      if (takesValue && value === undefined) return null;
      if (name === 'regexp') patterns.push(value ?? null);
      else if (GLOB_OPTIONS.has(name) && value) globs.push(value);
      else if (name === 'type' && value) globs.push(`*.${value}`);
    } else {
      // A cluster such as `-rn` or `-A3`: the first value-taking letter takes the rest of the word, or the next word.
      const letters = w.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const letter = letters[j];
        if (letter === 'f' || letter === 'v') return null;
        if (!(isRg ? RG_SHORT_WITH_VALUE : GREP_SHORT_WITH_VALUE).has(letter)) continue;
        const value = letters.slice(j + 1) || words[++i];
        if (value === undefined) return null;
        if (letter === 'e') patterns.push(value);
        else if (letter === 'g' && value) globs.push(value);
        else if (letter === 't' && value) globs.push(`*.${value}`);
        break;
      }
    }
  }
  if (patterns.length === 0) patterns.push(operands.shift() ?? null);
  const pattern = patterns.filter((p) => p !== null).join('|').trim();
  return pattern ? { pattern, globs, paths: operands.filter((p) => p !== null) } : null;
}
