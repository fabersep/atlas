import path from 'node:path';
import type { Language, Node } from 'web-tree-sitter';
import type { LanguagePack, ParsedFile, RawImport } from '../../src/packs/pack.js';
import { nest, withNesting, type Declared } from '../../src/packs/symbols.js';
import { query, withTree } from '../../src/packs/treeSitter.js';
import { mayNameSpecs } from '../../src/packs/specIds.js';
import { readPackFile } from '../../src/packs/packFiles.js';
import { withTypeScriptCalls } from './calls.js';
import { describeTopLevel, type FileContext } from './declarations.js';
import { describeMember } from './members.js';
import { resolveTypeScript } from './resolve.js';
import { typeScriptAstRoles, withTypeScriptSignals } from './signals.js';
import { TEST_CALLS, typeScriptTests } from './tests.js';

/** TypeScript and JavaScript, including TSX and JSX (Tree-sitter grammars `typescript` and `tsx`). */

const QUERIES = {
  symbols: readPackFile(import.meta.url, 'symbols.scm'),
  imports: readPackFile(import.meta.url, 'imports.scm'),
  exports: readPackFile(import.meta.url, 'exports.scm'),
};
/** The statements that open a nesting level (code health, FR-07). */
const BLOCKS = new Set(['if_statement', 'for_statement', 'for_in_statement', 'while_statement', 'do_statement', 'switch_statement', 'try_statement']);
const GRAMMAR: Record<string, string> = {
  '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
  '.tsx': 'tsx', '.js': 'tsx', '.jsx': 'tsx', '.mjs': 'tsx', '.cjs': 'tsx',
};

function captures(language: Language, key: keyof typeof QUERIES, root: Node, name: string): Node[] {
  return query(language, `ts-${key}`, QUERIES[key]).captures(root).filter((c) => c.name === name).map((c) => c.node);
}

function imports(language: Language, root: Node): RawImport[] {
  return captures(language, 'imports', root, 'source').map((node) => {
    const statement = node.parent?.parent;
    const typeOnly = statement?.type === 'import_statement' && statement.children.some((c) => c?.type === 'type');
    return { specifier: node.text, line: node.startPosition.row + 1, ...(typeOnly ? { typeOnly } : {}) };
  });
}

function symbols(language: Language, root: Node, source: string) {
  const ctx: FileContext = { source, exportedNames: new Set(captures(language, 'exports', root, 'name').map((n) => n.text)) };
  const found: Declared[] = [];
  for (const node of captures(language, 'symbols', root, 'symbol')) {
    const top = describeTopLevel(node, ctx);
    found.push(...(top ? [top] : describeMember(node, source) ?? []));
  }
  return nest(withTypeScriptCalls(withTypeScriptSignals(withNesting(found, root, BLOCKS), root), root));
}

export const typescriptPack: LanguagePack = {
  id: 'typescript',
  claims: (file) => path.posix.extname(file) in GRAMMAR,
  parse: ({ path: file, content }) =>
    withTree(GRAMMAR[path.posix.extname(file)], content, (root, language): ParsedFile => {
      const roles = typeScriptAstRoles(root);
      const tests = mayNameSpecs(content) ? typeScriptTests(root, query(language, 'ts-tests', TEST_CALLS)) : [];
      return {
        symbols: symbols(language, root, content),
        imports: imports(language, root),
        ...(roles.length ? { roles } : {}),
        ...(tests.length ? { tests } : {}),
      };
    }),
  resolve: resolveTypeScript,
};
