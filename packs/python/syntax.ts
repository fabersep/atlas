import type { Node } from 'web-tree-sitter';

/** Small readers of Python syntax that several modules of the pack share. */

/** A Python identifier; letters of every script are allowed. Use with the `u` flag. */
export const NAME = '[\\p{ID_Start}_]\\p{ID_Continue}*';
const DOTTED_NAME = new RegExp(`^${NAME}(?:\\.${NAME})*$`, 'u');

export const isDottedName = (text: string) => DOTTED_NAME.test(text);
export const looksLikeClass = (name: string) => /^_*\p{Lu}/u.test(name);
export const lastPart = (dotted: string) => dotted.split('.').pop()!;

/** The named children without comments, which can stand anywhere in a list. */
export function entriesOf(list: Node | null | undefined): Node[] {
  return (list?.namedChildren ?? []).filter((c): c is Node => !!c && c.type !== 'comment');
}

/** The value of the first keyword argument with one of the given names. */
export function keyword(args: Node | null | undefined, ...names: string[]): Node | undefined {
  const found = entriesOf(args).find((a) => a.type === 'keyword_argument' && names.includes(a.childForFieldName('name')?.text ?? ''));
  return found?.childForFieldName('value') ?? undefined;
}

/** The text of a string literal without interpolation, or undefined for any other expression. */
export function plainString(node: Node | null | undefined): string | undefined {
  if (node?.type !== 'string' || /^[rRuU]*[^rRuU'"]/.test(node.text)) return undefined;
  return node.namedChildren.filter((c) => c?.type === 'string_content').map((c) => c!.text).join('');
}

const TOKENS = /("""|''')[\s\S]*?(?:\1|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|#[^\n]*|\\\n|[\n()[\]{}]|[^"'#\\\n()[\]{}]+|\\/g;

/** The logical lines of a file: brackets and backslashes join lines, comments and triple-quoted texts are emptied. */
export function logicalLines(text: string): string[] {
  const lines: string[] = [];
  let line = '';
  let depth = 0;
  for (const [token, tripleQuote] of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').matchAll(TOKENS)) {
    if (token === '\n' && depth === 0) {
      lines.push(line);
      line = '';
    } else if (token === '\n' || token === '\\\n') line += ' ';
    else if (tripleQuote) line += '""';
    else if (!token.startsWith('#')) {
      if ('([{'.includes(token)) depth++;
      if (')]}'.includes(token)) depth = Math.max(0, depth - 1);
      line += token;
    }
  }
  return [...lines, line];
}
