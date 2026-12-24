import type { Node } from 'web-tree-sitter';
import type { ExternalBoundary } from '../../src/model.js';
import { splitList } from '../../src/packs/symbols.js';
import { bindingsOf, type Binding } from './imports.js';
import { isStdlib } from './stdlib.js';
import { NAME, isDottedName, lastPart, looksLikeClass } from './syntax.js';

const GENERIC = new RegExp(`^(${NAME}(?:\\.${NAME})*)\\s*\\[(.*)\\]$`, 'su');

/** What the names of one file stand for, from its own declarations and imports only. */

export interface FileNames {
  /** The imported names a scope sees: those of the module, and inside a function also its own. */
  bindings: Map<string, Binding>;
  /** The import statements inside functions, by the node id of the function. */
  localImports: Map<number, Node[]>;
  /** Functions at module level. */
  functions: Set<string>;
  /** Classes of the file, nested ones too. */
  classes: Set<string>;
}

/** The names `fn` sees: its own imports hide those around it, and no other function sees them. */
export function namesIn(fn: Node, names: FileNames): FileNames {
  const own = names.localImports.get(fn.id);
  return own ? { ...names, bindings: bindingsOf(own, names.bindings) } : names;
}

/** External libraries whose calls leave the project in a known way. */
const LIBRARY_BOUNDARY: Record<string, ExternalBoundary> = {
  requests: 'http', httpx: 'http', aiohttp: 'http', urllib: 'http',
  sqlite3: 'db', psycopg: 'db', psycopg2: 'db', asyncpg: 'db', pymongo: 'db', redis: 'db',
  shutil: 'fs',
};

/** The boundary behind a dotted name such as `requests` or `requests.Session`. */
export function libraryBoundary(dotted: string): ExternalBoundary | undefined {
  const library = dotted.split('.')[0];
  return Object.hasOwn(LIBRARY_BOUNDARY, library) ? LIBRARY_BOUNDARY[library] : undefined;
}

export const isLibrary = ({ module }: Binding) => !module.startsWith('.') && isStdlib(module);

/**
 * The class a name or dotted name stands for, under its original name: defined here, or imported from outside the
 * standard library. A class of a boundary library keeps the library's name (`requests.Session`), so it is never taken
 * for a project class.
 */
export function knownClass(ref: string, names: FileNames): string | undefined {
  if (!isDottedName(ref)) return undefined;
  const parts = ref.split('.');
  const last = lastPart(ref);
  if (names.classes.has(parts[0])) return names.classes.has(last) ? last : undefined;
  const binding = names.bindings.get(parts[0]);
  const name = parts.length === 1 ? binding?.name : last;
  if (!binding || !name || !looksLikeClass(name)) return undefined;
  if (libraryBoundary(binding.module)) return `${binding.module.split('.')[0]}.${name}`;
  return isLibrary(binding) ? undefined : name;
}

/** Whether a known class belongs to a boundary library. */
export const isLibraryClass = (known: string) => known.includes('.');

/** Splits a union on the `|` outside brackets. */
function unionParts(text: string): string[] {
  let depth = 0;
  const marked = [...text].map((ch) => {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    return ch === '|' && depth === 0 ? '\n' : ch;
  }).join('');
  return marked.split('\n').map((p) => p.trim());
}

const only = (types: string[]) => {
  const rest = types.filter((t) => t !== 'None');
  return rest.length === 1 ? rest[0] : undefined;
};

/** The class an annotation states: `"Repo"`, `Optional[Repo]`, `Repo | None`, `Annotated[Repo, ...]` and `Repo[Order]` give `Repo`. */
export function annotatedClass(annotation: string | undefined, names: FileNames): string | undefined {
  const text = annotation?.trim().replace(/^(["'])(.*)\1$/s, '$2').trim();
  if (!text) return undefined;
  const union = unionParts(text);
  if (union.length > 1) return annotatedClass(only(union), names);
  const generic = GENERIC.exec(text);
  if (!generic) return knownClass(text, names);
  const args = splitList(generic[2]);
  switch (lastPart(generic[1])) {
    case 'Optional': case 'Annotated': case 'Final': case 'ClassVar': return annotatedClass(args[0], names);
    case 'Union': return annotatedClass(only(args), names);
    default: return knownClass(generic[1], names);
  }
}
