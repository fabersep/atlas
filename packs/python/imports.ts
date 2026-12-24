import type { Node } from 'web-tree-sitter';
import type { RawImport } from '../../src/packs/pack.js';
import { isStdlib } from './stdlib.js';

/**
 * Import statements as raw imports, and the names they bind in the file. `from a.b import c, d` is one import with the
 * specifier `a.b:c,d`, so the resolver can tell a submodule `c` from a name that `a/b` defines.
 */

/** What an imported name stands for: a module (`import a.b as x`), or a name of a module (`from a import b as x`). */
export interface Binding {
  /** The module as written, with its leading dots. */
  module: string;
  /** The original name, for a `from` import. */
  name?: string;
  /** The specifier of the import statement that binds it, as in the file's imports. */
  specifier: string;
  /** Whether the name stands for the whole module of `specifier` (`import a.b as x`, `import a`), not for its first part. */
  isWhole?: boolean;
  /** Every dotted module imported under the same first name (`import pkg.a`, `import pkg.b`). */
  specifiers?: string[];
}

const isTypeChecking = (condition: Node | null) => /^(\w+\.)?TYPE_CHECKING$/.test(condition?.text ?? '');

/** Whether the statement sits in the body of `if TYPE_CHECKING:` (not in its else branch). */
function isTypeOnly(statement: Node): boolean {
  for (let node = statement; node.parent; node = node.parent) {
    const parent = node.parent;
    if (parent.type === 'if_statement' && parent.childForFieldName('consequence')?.id === node.id && isTypeChecking(parent.childForFieldName('condition'))) return true;
  }
  return false;
}

const compact = (node: Node | null | undefined) => (node?.text ?? '').replace(/\s+/g, '');

interface ImportedName {
  name: string;
  alias?: string;
}

function importedNames(statement: Node): ImportedName[] {
  return statement.childrenForFieldName('name').filter((n): n is Node => !!n).map((n) => (n.type === 'aliased_import'
    ? { name: compact(n.childForFieldName('name')), alias: n.childForFieldName('alias')?.text }
    : { name: compact(n) }));
}

function moduleOf(statement: Node): string {
  return statement.type === 'future_import_statement' ? '__future__' : compact(statement.childForFieldName('module_name'));
}

/** The raw imports of one statement: one per module of `import a, b`, one for a whole `from` import. */
export function rawImportsOf(statement: Node): RawImport[] {
  const rest = { line: statement.startPosition.row + 1, ...(isTypeOnly(statement) ? { typeOnly: true } : {}) };
  const names = importedNames(statement).map((n) => n.name);
  if (statement.type === 'import_statement') return names.map((specifier) => ({ specifier, ...rest }));
  const module = moduleOf(statement);
  if (isStdlib(module)) return [{ specifier: module, ...rest }];
  const isStar = statement.namedChildren.some((c) => c?.type === 'wildcard_import');
  return [{ specifier: `${module}:${isStar ? '*' : names.join(',')}`, ...rest }];
}

/** The names import statements bind, added to those of the scope around them; `import a.b` binds `a`. */
export function bindingsOf(statements: Node[], outer?: Map<string, Binding>): Map<string, Binding> {
  const bindings = new Map(outer);
  for (const statement of statements) {
    const [first] = rawImportsOf(statement);
    for (const { name, alias } of importedNames(statement)) {
      if (statement.type !== 'import_statement') bindings.set(alias ?? name, { module: moduleOf(statement), name, specifier: first.specifier });
      else if (alias) bindings.set(alias, { module: name, specifier: name, isWhole: true });
      else {
        const root = name.split('.')[0];
        const specifiers = [...(bindings.get(root)?.specifiers ?? []), name];
        bindings.set(root, { module: root, specifier: name, specifiers, ...(name.includes('.') ? {} : { isWhole: true }) });
      }
    }
  }
  return bindings;
}

/** The import specifier a call through `binding` goes through; `receiver` is the module as written in the call. */
export function viaOf(binding: Binding, receiver?: string): string | undefined {
  if (receiver && binding.specifiers?.includes(receiver)) return receiver;
  if (binding.name !== undefined || binding.isWhole || binding.specifier === receiver) return binding.specifier;
  return undefined;
}
