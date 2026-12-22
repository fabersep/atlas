import path from 'node:path';
import type { ProjectView, Resolution, ResolveInput } from '../../src/packs/pack.js';
import { isStdlib } from './stdlib.js';

/**
 * Resolves a Python import to project files, a standard library module or an external package. Nothing is guessed: a
 * name of a package counts only when it is a submodule or its `__init__` file binds it.
 */

const INIT_FILES = ['__init__.py', '__init__.pyi'];
const UNRESOLVED: Resolution = { kind: 'unresolved' };

/** What a module's text binds and exports, read once per scan. */
interface ModuleNames {
  bound: Set<string>;
  /** Modules of its star imports, as written. */
  stars: string[];
  /** The names of a plain `__all__`. */
  exports?: Set<string>;
}

interface ProjectIndex {
  /** Every folder that holds a Python file, directly or deeper. */
  folders: Set<string>;
  names: Map<string, ModuleNames>;
}

const indexes = new WeakMap<ProjectView, ProjectIndex>();

function indexOf(project: ProjectView): ProjectIndex {
  let index = indexes.get(project);
  if (!index) {
    index = { folders: new Set(), names: new Map() };
    for (const file of project.paths().filter((p) => /\.pyi?$/.test(p))) {
      for (let dir = path.posix.dirname(file); !index.folders.has(dir); dir = path.posix.dirname(dir)) index.folders.add(dir);
    }
    indexes.set(project, index);
  }
  return index;
}

const join = (...parts: string[]) => path.posix.join(...parts);

/** The file of the module at `base` (a path without extension): a package before a module, `.py` before `.pyi`. */
function locate(base: string, project: ProjectView): string | undefined {
  const inPackage = INIT_FILES.map((f) => join(base, f));
  return [...inPackage, ...(base === '.' ? [] : [`${base}.py`, `${base}.pyi`])].find((f) => project.has(f));
}

const isPackageFile = (file: string) => INIT_FILES.includes(path.posix.basename(file));

/** Lines at module level, with the bodies of `if`, `try` and `with` blocks and of multi-line imports and `__all__` lists. */
function moduleLevelText(text: string): string {
  const plain = text.replace(/("""|''')[\s\S]*?\1/g, '""').replace(/(^|\s)#.*$/gm, '$1');
  let open = false;
  return plain.split('\n').filter((line) => {
    if (/^\S/.test(line)) {
      open = /^(if|elif|else|try|except|finally|with|from|__all__)\b/.test(line);
      return true;
    }
    return open;
  }).join('\n');
}

const listed = (names: string) => names.replace(/[()\\]/g, ' ').split(',').map((n) => n.trim()).filter(Boolean);

function readNames(text: string): ModuleNames {
  const source = moduleLevelText(text);
  const bound = new Set<string>();
  const stars: string[] = [];
  for (const m of source.matchAll(/^[ \t]*(?:async[ \t]+def|def|class|type)[ \t]+(\w+)/gm)) bound.add(m[1]);
  for (const m of source.matchAll(/^[ \t]*(\w+(?:[ \t]*,[ \t]*\w+)*)[ \t]*(?::[ \t]*[^\s=][^=\n]*)?=(?!=)/gm)) listed(m[1]).forEach((n) => bound.add(n));
  for (const m of source.matchAll(/^[ \t]*(\w+)[ \t]*:[ \t]*[\w"'][^=\n]*$/gm)) bound.add(m[1]);
  for (const m of source.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]*(\([^)]*\)|(?:[^\n\\]|\\\n)*)/gm)) {
    if (m[2].includes('*')) stars.push(m[1]);
    else listed(m[2]).forEach((n) => bound.add(n.split(/\s+as\s+/).pop()!));
  }
  for (const m of source.matchAll(/^[ \t]*import[ \t]+([^\n]+)/gm)) listed(m[1]).forEach((n) => bound.add(n.split(/\s+as\s+/).pop()!.split('.')[0]));
  const all = /^__all__[ \t]*(?::[^=\n]+)?=[ \t]*[[(]([^\])]*)[\])][ \t]*$/m.exec(source);
  const isPlain = all && (source.match(/^[ \t]*__all__\b/gm) ?? []).length === 1 && /^(\s*(["'])\w+\2\s*(,|$))*\s*$/.test(all[1]);
  return { bound, stars, ...(isPlain ? { exports: new Set(listed(all[1]).map((n) => n.slice(1, -1))) } : {}) };
}

function namesOf(file: string, project: ProjectView): ModuleNames {
  const { names } = indexOf(project);
  if (!names.has(file)) names.set(file, readNames(project.read(file) ?? ''));
  return names.get(file)!;
}

/** Whether `file` binds `name` itself or through its star imports; each module is looked at once, so circles end. */
function binds(file: string, name: string, project: ProjectView, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const names = namesOf(file, project);
  if (names.bound.has(name)) return true;
  return names.stars.some((specifier) => [resolvePython({ from: file, raw: { specifier, line: 0 }, project })].flat().some(({ target }) => {
    if (!target) return false;
    const { exports } = namesOf(target, project);
    return (exports ? exports.has(name) : !name.startsWith('_')) && binds(target, name, project, seen);
  }));
}

/** The files the names of `from <module at base> import ...` lead to, once each, and `unresolved` when a name leads nowhere. */
function importedFrom(base: string, names: string[], from: string, project: ProjectView): Resolution[] {
  const module = locate(base, project);
  const targets = names.map((name) => {
    if (name === '*' || (module && !isPackageFile(module))) return module;
    const submodule = locate(join(base, name), project);
    return submodule ?? (module && module !== from && binds(module, name, project) ? module : undefined);
  });
  const files = [...new Set(targets.filter((t): t is string => !!t))].map((target): Resolution => ({ kind: 'file', target }));
  return targets.includes(undefined) ? [...files, UNRESOLVED] : files;
}

function resolveAt(base: string, names: string[] | undefined, from: string, project: ProjectView): Resolution[] {
  if (names) return importedFrom(base, names, from, project);
  const target = locate(base, project);
  return [target ? { kind: 'file', target } : UNRESOLVED];
}

/** `.a` starts in the importing file's folder, each further dot one folder higher. */
function resolveRelative(module: string, names: string[] | undefined, from: string, project: ProjectView): Resolution[] {
  const [, dots, rest] = /^(\.+)(.*)$/.exec(module)!;
  const base = join(path.posix.dirname(from), ...Array(dots.length - 1).fill('..'), rest.replace(/\./g, '/'));
  return base.startsWith('..') ? [UNRESOLVED] : resolveAt(base, names, from, project);
}

/** Folders absolute imports start from: those above the file that are no packages, nearest first, each with its `src`. */
function sourceRoots(from: string, project: ProjectView): string[] {
  const roots: string[] = [];
  for (let dir = path.posix.dirname(from); ; dir = path.posix.dirname(dir)) {
    if (!INIT_FILES.some((f) => project.has(join(dir, f)))) roots.push(dir, join(dir, 'src'));
    if (dir === '.') return roots;
  }
}

function resolveAbsolute(module: string, names: string[] | undefined, from: string, project: ProjectView): Resolution[] {
  const top = module.split('.')[0];
  const modulePath = module.replace(/\./g, '/');
  for (const root of sourceRoots(from, project)) {
    const first = locate(join(root, top), project);
    // `integrations/stripe.py` importing `stripe` means the library, not itself.
    if (first && (first !== from || isPackageFile(from))) return resolveAt(join(root, modulePath), names, from, project);
    if (!first && indexOf(project).folders.has(join(root, top))) {
      const found = resolveAt(join(root, modulePath), names, from, project);
      if (found.some((r) => r.kind === 'file')) return found;
    }
  }
  return [{ kind: 'package', package: top }];
}

export function resolvePython({ from, raw, project }: ResolveInput): Resolution | Resolution[] {
  const [module, list] = raw.specifier.split(':');
  const names = list?.split(',');
  if (module.startsWith('.')) return resolveRelative(module, names, from, project);
  return isStdlib(module) ? { kind: 'builtin' } : resolveAbsolute(module, names, from, project);
}
