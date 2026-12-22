/**
 * Reads a plain `grep` / `rg` shell command for the PreToolUse hook (02/AC-32). It only reports what it surely
 * understands: the pattern and where the command looks. Anything else (other tools, command substitution, a pattern
 * from a file, no pattern) gives `null`, and the hook stays silent.
 */

export interface ShellSearch {
  pattern: string;
  /** Include globs, rg file types (as globs) and path operands, which the hook checks for non-code targets. */
  targets: string[];
}

const SEARCH_TOOLS = new Set(['grep', 'egrep', 'fgrep', 'rg']);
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

/** Splits the first simple command into words, or `null` when the shell syntax is not plain enough to trust. */
function firstCommandWords(command: string): string[] | null {
  const words: string[] = [];
  let word = '';
  let inWord = false;
  let quote: '"' | "'" | null = null;
  const push = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (quote === '"' && (c === '$' || c === '`' || c === '\\')) return null;
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      inWord = true;
    } else if (c === '$' || c === '`' || c === '(' || c === ')' || c === '\\' || c === '{') {
      return null;
    } else if (c === '|' || c === ';' || c === '&' || c === '\n') {
      // `2>&1` is a redirection, not a second command; any other operator ends the first command.
      if (c === '&' && command[i - 1] === '>') continue;
      push();
      break;
    } else if (c === '>' || c === '<') {
      // A redirection and its target are not arguments of the search.
      if (inWord && /^\d+$/.test(word)) {
        word = '';
        inWord = false;
      }
      push();
      if (command[i + 1] === '>') i++;
      while (command[i + 1] === ' ') i++;
      if (command[i + 1] === '&') i++;
      while (i + 1 < command.length && !/[\s|;&<>]/.test(command[i + 1])) i++;
    } else if (/\s/.test(c)) {
      push();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (quote) return null;
  push();
  return words;
}

/** The pattern and targets of a plain `grep`/`rg` command, or `null` when the command is anything else. */
export function parseShellSearch(command: string): ShellSearch | null {
  const words = firstCommandWords(command.trim());
  if (!words || words.length < 2) return null;
  const exe = words[0].split('/').pop() ?? '';
  if (!SEARCH_TOOLS.has(exe)) return null;
  const isRg = exe === 'rg';

  let pattern: string | undefined;
  const operands: string[] = [];
  const targets: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === '--') {
      operands.push(...words.slice(i + 1));
      break;
    }
    if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      const name = eq > 0 ? w.slice(2, eq) : w.slice(2);
      // `--color` takes the next word in rg, but in grep only a value after `=`.
      const color = name === 'color' || name === 'colour';
      const takesValue = LONG_WITH_VALUE.has(name) || (color && isRg);
      if (!takesValue && !color && !LONG_FLAGS.has(name)) return null;
      const value = eq > 0 ? w.slice(eq + 1) : takesValue ? words[++i] : undefined;
      if (name === 'regexp') pattern = value;
      else if (GLOB_OPTIONS.has(name) && value) targets.push(value);
      else if (name === 'type' && value) targets.push(`*.${value}`);
      if (takesValue && value === undefined) return null;
    } else if (w.startsWith('-') && w.length > 1) {
      // A cluster such as `-rn` or `-A3`: the first value-taking letter takes the rest of the word, or the next word.
      const letters = w.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const letter = letters[j];
        if (letter === 'f') return null;
        if (!(isRg ? RG_SHORT_WITH_VALUE : GREP_SHORT_WITH_VALUE).has(letter)) continue;
        const attached = letters.slice(j + 1);
        const value = attached || words[++i];
        if (value === undefined) return null;
        if (letter === 'e') pattern = value;
        else if (letter === 'g') targets.push(value);
        else if (letter === 't') targets.push(`*.${value}`);
        break;
      }
    } else {
      operands.push(w);
    }
  }
  if (pattern === undefined) pattern = operands.shift();
  if (!pattern || !pattern.trim()) return null;
  return { pattern: pattern.trim(), targets: [...targets, ...operands] };
}
