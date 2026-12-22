import { splitList } from '../../src/packs/symbols.js';
import type { Binding } from './imports.js';
import { isStdlib } from './stdlib.js';

/** What the names of one file stand for, from its own declarations and imports only. */

export interface FileNames {
  bindings: Map<string, Binding>;
  /** Functions at module level. */
  functions: Set<string>;
  /** Classes of the file, nested ones too. */
  classes: Set<string>;
  /** The folders the file sits in. */
  folders: Set<string>;
}

const LOOKS_LIKE_CLASS = /^_*[A-Z]/;
const isLibrary = ({ module }: Binding) => !module.startsWith('.') && isStdlib(module);

/** Whether an import certainly names project code: it is relative, or starts with a folder the file sits in. */
export function isProjectImport(binding: Binding, names: FileNames): boolean {
  return !isLibrary(binding) && (binding.module.startsWith('.') || names.folders.has(binding.module.split('.')[0]));
}

/** The class a name or dotted name stands for, under its original name: defined here, or imported from outside the standard library. */
export function knownClass(ref: string, names: FileNames): string | undefined {
  if (!/^\w+(\.\w+)*$/.test(ref)) return undefined;
  const parts = ref.split('.');
  const last = parts[parts.length - 1];
  if (names.classes.has(parts[0])) return names.classes.has(last) ? last : undefined;
  const binding = names.bindings.get(parts[0]);
  if (!binding || isLibrary(binding)) return undefined;
  const name = parts.length === 1 ? binding.name : last;
  return name && LOOKS_LIKE_CLASS.test(name) ? name : undefined;
}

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
  const generic = /^([\w.]+)\s*\[(.*)\]$/s.exec(text);
  if (!generic) return knownClass(text, names);
  const args = splitList(generic[2]);
  switch (generic[1].split('.').pop()) {
    case 'Optional': case 'Annotated': case 'Final': case 'ClassVar': return annotatedClass(args[0], names);
    case 'Union': return annotatedClass(only(args), names);
    default: return knownClass(generic[1], names);
  }
}
