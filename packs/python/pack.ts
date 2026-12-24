import type { Language, Node } from 'web-tree-sitter';
import type { LanguagePack, ParsedFile } from '../../src/packs/pack.js';
import { CONTAINER_KINDS, nest, withNesting } from '../../src/packs/symbols.js';
import { query, withTree } from '../../src/packs/treeSitter.js';
import { readPackFile } from '../../src/packs/packFiles.js';
import { withPythonCalls } from './calls.js';
import { Describer, cutAtIndentation, exportList, functionOf, withoutRepeatedFields, type Found } from './declarations.js';
import { bindingsOf, rawImportsOf } from './imports.js';
import type { FileNames } from './names.js';
import { resolvePython } from './resolve.js';
import { pythonRoles, withPythonSignals } from './signals.js';
import { fieldTypes } from './types.js';

/** Python (Tree-sitter grammar `python`). */

const QUERIES = { symbols: readPackFile(import.meta.url, 'symbols.scm'), imports: readPackFile(import.meta.url, 'imports.scm') };
/** The statements that open a nesting level (code health, FR-07). */
const BLOCKS = new Set(['if_statement', 'for_statement', 'while_statement', 'try_statement', 'with_statement', 'match_statement']);

function captured(language: Language, key: keyof typeof QUERIES, root: Node): Node[] {
  return query(language, `python-${key}`, QUERIES[key]).captures(root).map((c) => c.node);
}

function declarations(language: Language, root: Node, source: string): Found[] {
  const describer = new Describer(source, exportList(root));
  const found = withoutRepeatedFields(captured(language, 'symbols', root).flatMap((node) => describer.describe(node)));
  return root.hasError ? cutAtIndentation(found) : found;
}

function namesOf(found: Found[], statements: Node[]): FileNames {
  const localImports = new Map<number, Node[]>();
  const ofModule: Node[] = [];
  for (const statement of statements) {
    const fn = functionOf(statement);
    if (fn) localImports.set(fn.id, [...(localImports.get(fn.id) ?? []), statement]);
    else ofModule.push(statement);
  }
  return {
    bindings: bindingsOf(ofModule),
    localImports,
    functions: new Set(found.filter((f) => f.item.kind === 'function').map((f) => f.item.name)),
    classes: new Set(found.filter((f) => CONTAINER_KINDS.has(f.item.kind)).map((f) => f.item.name)),
  };
}

export const pythonPack: LanguagePack = {
  id: 'python',
  claims: (file) => /\.pyi?$/.test(file),
  parse: ({ path: file, content }) =>
    withTree('python', content, (root, language): ParsedFile => {
      const statements = captured(language, 'imports', root);
      const imports = statements.flatMap(rawImportsOf);
      const declared = declarations(language, root, content);
      const names = namesOf(declared, statements);
      const { found, byClass } = fieldTypes(declared, names);
      const complete = withPythonCalls(withPythonSignals(found, root, names), names, byClass);
      const roles = pythonRoles(imports);
      return { symbols: nest(withNesting(complete.map((f) => f.item), root, BLOCKS)), imports, ...(roles.length ? { roles } : {}) };
    }),
  resolve: resolvePython,
};
