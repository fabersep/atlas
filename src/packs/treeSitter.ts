import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Language, Parser, Query, type Node } from 'web-tree-sitter';
import { ParseError, type ParsedFile } from './pack.js';

/** Tree-sitter through WebAssembly (decision Q51): one grammar file serves every machine. */

const require = createRequire(import.meta.url);
let init: Promise<void> | undefined;
const parsers = new Map<string, Promise<{ parser: Parser; language: Language }>>();
/** Compiled queries per grammar: node ids differ between grammars, so a query never crosses languages. */
const queries = new WeakMap<Language, Map<string, Query>>();

/**
 * Grammars that `tree-sitter-wasms` ships too old for current code come from the grammar's own package, pinned in
 * package.json (C#: tree-sitter-wasms has 0.20, which predates C# 12; TypeScript and TSX: its 0.20 grammar rejects a
 * bare `&` in JSX text).
 */
const OWN_PACKAGE: Record<string, string> = {
  c_sharp: 'tree-sitter-c-sharp',
  typescript: 'tree-sitter-typescript',
  tsx: 'tree-sitter-typescript',
};

/** Grammars no package ships current, built by this project (`grammars/README.md`; Dart: the packages predate Dart 3). */
const BUILT_HERE = new Set(['dart']);
const GRAMMARS_FOLDER = fileURLToPath(new URL('../../../grammars/', import.meta.url));

function grammarFile(grammar: string): string {
  if (BUILT_HERE.has(grammar)) return path.join(GRAMMARS_FOLDER, `tree-sitter-${grammar}.wasm`);
  const own = OWN_PACKAGE[grammar];
  if (own) return path.join(path.dirname(require.resolve(`${own}/package.json`)), `tree-sitter-${grammar}.wasm`);
  return path.join(path.dirname(require.resolve('tree-sitter-wasms/package.json')), 'out', `tree-sitter-${grammar}.wasm`);
}

async function load(grammar: string): Promise<{ parser: Parser; language: Language }> {
  init ??= Parser.init();
  await init;
  const language = await Language.load(grammarFile(grammar));
  const parser = new Parser();
  parser.setLanguage(language);
  return { parser, language };
}

function parserFor(grammar: string) {
  if (!parsers.has(grammar)) parsers.set(grammar, load(grammar));
  return parsers.get(grammar)!;
}

/** A query compiled once per grammar and key. */
export function query(language: Language, key: string, source: string): Query {
  if (!queries.has(language)) queries.set(language, new Map());
  const compiled = queries.get(language)!;
  if (!compiled.has(key)) compiled.set(key, new Query(language, source));
  return compiled.get(key)!;
}

/**
 * Error nodes that are gaps of a pinned grammar, not errors in the code: valid code the grammar cannot read while the
 * rest of the tree stays intact. tree-sitter-typescript 0.23.2, the newest, has five known gaps:
 * - TSX: a bare `&` in JSX text ("Roles & Permissions"), which TypeScript and React accept.
 * - TypeScript and TSX: a tagged template with type arguments (sql<Row>`SELECT ...`, common with Kysely and Drizzle).
 *   The grammar reads the call correctly but inserts a missing `!` after the type arguments.
 * - TypeScript 5.0: `export type * from './types'` / `export type * as T from './types'` (`ERROR "type"` inside `export_statement`).
 * - TypeScript generic `typeof import('...')` calls (e.g. Vitest `importOriginal<typeof import('...')>()`).
 * - TypeScript 5.2: `using` used as a regular variable/property identifier in expressions (`!x && using.length`, `files: using`).
 */
function isTypedTagGap(error: Node): boolean {
  const nonNull = error.parent;
  const call = nonNull?.parent;
  return error.isMissing && error.type === '!' && nonNull?.type === 'non_null_expression'
    && nonNull.firstChild?.type === 'instantiation_expression' && call?.type === 'call_expression'
    && call.childForFieldName('arguments')?.type === 'template_string';
}

function isExportTypeStarGap(error: Node): boolean {
  if (error.isMissing || error.type !== 'ERROR' || error.text !== 'type') return false;
  if (error.parent?.type === 'export_clause') return true;
  return error.parent?.type === 'export_statement'
    && /^export\s+type\s+\*\s+(?:as\s+[A-Za-z_$][\w$]*\s+)?from\s+['"]/.test(error.parent.text);
}

function isTypeofImportGap(error: Node): boolean {
  if (error.isMissing || error.type !== 'ERROR') return false;
  const trimmed = error.text.trim();
  if (!/^(?:>\s*\(.*\)|\(\s*\);?|,)$/s.test(trimmed)) return false;
  let cur: Node | null = error.parent;
  for (let i = 0; i < 4 && cur; i++) {
    if (/typeof\s+import\s*\(/.test(cur.text)) return true;
    cur = cur.parent;
  }
  return false;
}

function hasBalancedDelimiters(text: string): boolean {
  let paren = 0, brace = 0, bracket = 0;
  for (const ch of text) {
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    if (paren < 0 || brace < 0 || bracket < 0) return false;
  }
  return paren === 0 && brace === 0 && bracket === 0;
}

function isUsingIdentGap(error: Node): boolean {
  if (error.isMissing || error.type !== 'ERROR') return false;
  const text = error.text.trim();
  switch (error.parent?.type) {
    case 'arguments':
      return text === 'using';
    case 'member_expression':
      return /^(?:&&|\|\||\?\?)\s*using$/.test(text);
    case 'if_statement':
    case 'lexical_declaration':
      return /^(?:=\s*)?using\.[A-Za-z_$][\w$]*(?:\([^;]*\))?$/.test(text) && hasBalancedDelimiters(text);
    case 'object':
      return /^(?:[\w$]+:\s*using(?:\.[\w$]+)*(?:,\s*|$))+$/.test(text);
    default:
      return false;
  }
}

const isBareAmpersandGap = (error: Node) => error.parent?.type === 'jsx_element' && /^&[^{}<>]*$/.test(error.text);

const isTsGap = (error: Node): boolean =>
  isTypedTagGap(error) || isExportTypeStarGap(error) || isTypeofImportGap(error) || isUsingIdentGap(error);

const GRAMMAR_GAPS: Record<string, (error: Node) => boolean> = {
  typescript: isTsGap,
  tsx: (error) => isTsGap(error) || isBareAmpersandGap(error),
};

/** The syntax errors of a tree: the first one as a message with its line, and every broken part as a line range. */
interface TreeErrors {
  first?: string;
  lines: Array<[number, number]>;
}

function collectErrors(node: Node, found: TreeErrors, isGap?: (error: Node) => boolean): void {
  const isBroken = node.isMissing || node.type === 'ERROR';
  if (isBroken) {
    if (isGap?.(node)) return;
    found.first ??= `Syntax error at line ${node.startPosition.row + 1}${node.isMissing ? `: missing ${node.type}` : ''}`;
    found.lines.push([node.startPosition.row + 1, node.endPosition.row + 1]);
    return;
  }
  if (!node.hasError) return;
  for (const child of node.children) if (child) collectErrors(child, found, isGap);
}

/**
 * Parses `content` with a grammar and hands the tree to `use`; the tree's WebAssembly memory is freed afterwards.
 * A syntax error does not drop the file: what Tree-sitter recovered is still read, and the result carries `partial`
 * (the first error and the broken line ranges) so the scan keeps only declarations outside the broken part (CIN-04).
 * If reading the damaged tree fails, the error is a ParseError and the file has no symbols.
 */
export async function withTree<T extends ParsedFile>(grammar: string, content: string, use: (root: Node, language: Language) => T): Promise<T> {
  const { parser, language } = await parserFor(grammar);
  const tree = parser.parse(content);
  if (!tree) throw new ParseError('The parser returned no tree');
  try {
    const errors: TreeErrors = { lines: [] };
    collectErrors(tree.rootNode, errors, GRAMMAR_GAPS[grammar]);
    if (!errors.first) return use(tree.rootNode, language);
    try {
      return { ...use(tree.rootNode, language), partial: { error: errors.first, errorLines: errors.lines } };
    } catch {
      throw new ParseError(errors.first);
    }
  } finally {
    tree.delete();
  }
}
