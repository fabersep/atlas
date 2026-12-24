import path from 'node:path';
import type { ProjectView, Resolution, ResolveInput } from '../../src/packs/pack.js';
import { isStdlib } from './stdlib.js';
import { NAME, logicalLines } from './syntax.js';

/**
 * Resolves a Python import to project files, a standard library module or an external package. Nothing is guessed: a
 * name of a package counts only when it is a submodule or its `__init__` file binds it.
 */

const INIT_FILES = ['__init__.py', '__init__.pyi'];
const UNRESOLVED: Resolution = { kind: 'unresolved' };

/** What a module's text binds and exports, read once per scan. */
interface ModuleNames {
  bound: Set<string>;
  /** The specifier behind each name an import binds, in the form of the file's own imports. */
  imported: Map<string, string>;
  /** Modules of its star imports, as written. */
  stars: string[];
  /** The names of a plain `__all__`. */
  exports?: Set<string>;
}

interface ProjectIndex {
  /** Every folder that holds a Python file, directly or deeper. */
  folders: Set<string>;
  /** The files of modules and packages that sit in no package themselves, by the name an import starts with. */
  topModules: Map<string, string[]>;
  names: Map<string, ModuleNames>;
  /** The names whose module is being looked for, so imports in a circle end. */
  open: Set<string>;
}

const indexes = new WeakMap<ProjectView, ProjectIndex>();

function indexOf(project: ProjectView): ProjectIndex {
  let index = indexes.get(project);
  if (!index) {
    index = { folders: new Set(), topModules: new Map(), names: new Map(), open: new Set() };
    for (const file of project.paths().filter((p) => /\.pyi?$/.test(p))) {
      const base = isPackageFile(file) ? path.posix.dirname(file) : file.replace(/\.pyi?$/, '');
      if (base !== '.' && !INIT_FILES.some((f) => project.has(join(path.posix.dirname(base), f)))) {
        const name = path.posix.basename(base);
        index.topModules.set(name, [...(index.topModules.get(name) ?? []), file]);
      }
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

/** The logical lines at module level, also inside `if`, `try` and `with` blocks, without the bodies of functions and classes. */
function moduleLines(text: string): string[] {
  let isOpen = false;
  let bodyOf: number | undefined;
  return logicalLines(text).filter((line) => {
    if (!line.trim()) return false;
    const indent = /^\s*/.exec(line)![0].length;
    if (bodyOf !== undefined && indent > bodyOf) return false;
    if (indent === 0) isOpen = /^(if|elif|else|try|except|finally|with)\b/.test(line);
    bodyOf = /^\s*(async\s+def|def|class)\s/.test(line) ? indent : undefined;
    return indent === 0 || isOpen;
  });
}

const DEFINITION = new RegExp(`^\\s*(?:async\\s+def|def|class|type)\\s+(${NAME})`, 'u');
const ASSIGNMENT = new RegExp(`^\\s*(${NAME}(?:\\s*,\\s*${NAME})*)\\s*(?::[^=]+)?=(?!=)`, 'u');
const ANNOTATION = new RegExp(`^\\s*(${NAME})\\s*:\\s*\\S`, 'u');
const FROM_IMPORT = /^\s*from\s+(\S+)\s+import\b(.*)$/;
const IMPORT = /^\s*import\s+(.*)$/;
const EXPORT_LIST = /^__all__\s*(?::[^=]+)?=\s*[[(](.*)[\])]\s*$/;
const QUOTED_NAME = new RegExp(`^(["'])(${NAME})\\1$`, 'u');

const listed = (names: string) => names.replace(/[()]/g, ' ').split(',').map((n) => n.trim()).filter(Boolean);
/** The name an import entry binds: its alias, or the name itself. */
const boundBy = (entry: string) => entry.split(/\s+as\s+/).pop()!;

/** The names of `__all__` when it is stated once as a plain list or tuple. */
function plainExports(lines: string[]): Set<string> | undefined {
  const statements = lines.filter((line) => /^\s*__all__\b/.test(line));
  const list = statements.length === 1 ? EXPORT_LIST.exec(statements[0]) : null;
  const names = list && listed(list[1]).map((n) => QUOTED_NAME.exec(n)?.[2]);
  return names && names.every((n) => n) ? new Set(names as string[]) : undefined;
}

function readNames(text: string): ModuleNames {
  const lines = moduleLines(text);
  const bound = new Set<string>();
  const imported = new Map<string, string>();
  const stars: string[] = [];
  for (const line of lines) {
    const from = FROM_IMPORT.exec(line);
    const modules = IMPORT.exec(line);
    if (from?.[2].includes('*')) stars.push(from[1]);
    else if (from) listed(from[2]).forEach((n) => imported.set(boundBy(n), `${from[1]}:${n.split(/\s/)[0]}`));
    else if (modules) listed(modules[1]).forEach((n) => (/\s/.test(n) || !n.includes('.') ? imported.set(boundBy(n), n.split(/\s/)[0]) : bound.add(n.split('.')[0])));
    else listed((DEFINITION.exec(line) ?? ASSIGNMENT.exec(line) ?? ANNOTATION.exec(line))?.[1] ?? '').forEach((n) => bound.add(n));
  }
  const exports = plainExports(lines);
  for (const name of imported.keys()) bound.add(name);
  return { bound, imported, stars, ...(exports ? { exports } : {}) };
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

/** The module a name of `file` stands for, when `file` imports that name and it is a whole module of the project. */
function reexportedModule(file: string, name: string, project: ProjectView): string | undefined {
  const { open } = indexOf(project);
  const specifier = namesOf(file, project).imported.get(name);
  const key = `${file}#${name}`;
  if (!specifier || open.has(key)) return undefined;
  open.add(key);
  const targets = [resolvePython({ from: file, raw: { specifier, line: 0 }, project })].flat();
  open.delete(key);
  return targets.find((t) => t.kind === 'file' && !t.binds)?.target;
}

/**
 * The files the names of `from <module at base> import ...` lead to, once each, and `unresolved` when a name leads
 * nowhere. The module's own file states the names it binds; a submodule is imported as a whole, and so is a module
 * that the module's file passes on.
 */
function importedFrom(base: string, names: string[], from: string, project: ProjectView): Resolution[] {
  const module = locate(base, project);
  const bound: string[] = [];
  const targets = names.map((name) => {
    if (name === '*') return module;
    const submodule = module && !isPackageFile(module) ? undefined : locate(join(base, name), project);
    if (submodule) return submodule;
    const isBound = !!module && (!isPackageFile(module) || (module !== from && binds(module, name, project)));
    if (isBound) bound.push(name);
    return isBound ? module : undefined;
  });
  const passedOn = module ? bound.flatMap((name) => reexportedModule(module, name, project) ?? []) : [];
  const files = [...new Set([...targets, ...passedOn].filter((t): t is string => !!t))]
    .map((target): Resolution => ({ kind: 'file', target, ...(target === module && bound.length ? { binds: bound } : {}) }));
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
  const folders = path.posix.dirname(from).split('/').filter((f) => f !== '.');
  if (dots.length - 1 > folders.length) return [UNRESOLVED];
  const base = join('.', ...folders.slice(0, folders.length - (dots.length - 1)), rest.replace(/\./g, '/'));
  return resolveAt(base, names, from, project);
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
  const isOwn = indexOf(project).topModules.get(top)?.some((file) => file !== from);
  return [{ kind: 'package', package: top, ...(isOwn ? { own: true as const } : {}) }];
}

export function resolvePython({ from, raw, project }: ResolveInput): Resolution | Resolution[] {
  const [module, list] = raw.specifier.split(':');
  const names = list?.split(',');
  if (module.startsWith('.')) return resolveRelative(module, names, from, project);
  return isStdlib(module) ? { kind: 'builtin' } : resolveAbsolute(module, names, from, project);
}
