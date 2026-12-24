import { builtinModules } from 'node:module';
import path from 'node:path';
import { parseJsonc } from '../../src/jsonc.js';
import type { ProjectView, Resolution, ResolveInput } from '../../src/packs/pack.js';

/** Resolves a module specifier to a project file, a package or a Node.js built-in. */

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
/** NodeNext projects import `./a.js` for the source file `./a.ts`. */
const SOURCE_FOR = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] } as Record<string, string[]>;
const BUILTINS = new Set(builtinModules);

/** One entry of `paths`; without a `*` it stands for exactly one specifier. */
interface Alias {
  prefix: string;
  suffix: string;
  isExact: boolean;
  targets: string[];
}

interface PathAliases {
  baseUrl?: string;
  /** The targets are paths from the project root. */
  paths: Alias[];
}

/** What the resolver reads once per scan. */
interface Known {
  /** The aliases that hold in a folder. */
  aliases: Map<string, PathAliases>;
  /** The names the project's own manifests declare. */
  ownPackages: Set<string>;
}

const NO_ALIASES: PathAliases = { paths: [] };
const known = new WeakMap<ProjectView, Known>();

function manifestName(text: string | undefined): string | undefined {
  try {
    const name = JSON.parse(text ?? '')?.name;
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined; // A broken manifest names no package; the scan reports the file itself.
  }
}

function knownOf(project: ProjectView): Known {
  let found = known.get(project);
  if (!found) {
    const manifests = project.paths().filter((p) => path.posix.basename(p) === 'package.json');
    found = { aliases: new Map(), ownPackages: new Set(manifests.flatMap((p) => manifestName(project.read(p)) ?? [])) };
    known.set(project, found);
  }
  return found;
}

/** A config that cannot be read states nothing, so one broken file does not stop the scan. */
function readConfig(text: string | undefined): any {
  try {
    return parseJsonc(text ?? '') ?? {};
  } catch {
    return {};
  }
}

/** `baseUrl` and `paths` of a config, or of the configs it extends by a relative path; its own values win. */
function configAliases(file: string, project: ProjectView, seen = new Set<string>()): PathAliases {
  if (seen.has(file) || !project.has(file)) return NO_ALIASES;
  seen.add(file);
  const config = readConfig(project.read(file));
  const options = config.compilerOptions ?? {};
  const dir = path.posix.dirname(file);
  const parents = [config.extends].flat().filter((e): e is string => typeof e === 'string' && e.startsWith('.'));
  const inherited = parents.reduceRight<PathAliases>((found, parent) => {
    if (found.baseUrl !== undefined && found.paths.length) return found;
    const target = path.posix.join(dir, parent);
    const next = configAliases(project.has(target) ? target : `${target}.json`, project, seen);
    return { baseUrl: found.baseUrl ?? next.baseUrl, paths: found.paths.length ? found.paths : next.paths };
  }, NO_ALIASES);
  const baseUrl = typeof options.baseUrl === 'string' ? path.posix.join(dir, options.baseUrl) : inherited.baseUrl;
  if (!options.paths) return { baseUrl, paths: inherited.paths };
  const paths = Object.entries(options.paths as Record<string, unknown>).map(([pattern, stated]) => {
    const targets = [stated].flat().filter((t): t is string => typeof t === 'string');
    const [prefix, suffix = ''] = pattern.split('*');
    return { prefix, suffix, isExact: !pattern.includes('*'), targets: targets.map((t) => path.posix.join(baseUrl ?? dir, t)) };
  });
  return { baseUrl, paths };
}

/** The aliases of the nearest tsconfig.json or jsconfig.json at or above a folder that states some. */
function aliasesIn(dir: string, project: ProjectView): PathAliases {
  const { aliases } = knownOf(project);
  let found = aliases.get(dir);
  if (!found) {
    const file = ['tsconfig.json', 'jsconfig.json'].map((f) => path.posix.join(dir, f)).find((f) => project.has(f));
    found = file ? configAliases(file, project) : NO_ALIASES;
    if (found.baseUrl === undefined && !found.paths.length && dir !== '.') found = aliasesIn(path.posix.dirname(dir), project);
    aliases.set(dir, found);
  }
  return found;
}

/** The project file a path stands for: the path itself, its source file, or the path with an extension or /index. */
function findFile(base: string, project: ProjectView): string | undefined {
  const clean = path.posix.normalize(base).replace(/^\.\//, '');
  const ext = path.posix.extname(clean);
  const candidates = [
    clean,
    ...(SOURCE_FOR[ext] ?? []).map((e) => clean.slice(0, -ext.length) + e),
    ...EXTENSIONS.map((e) => clean + e),
    ...EXTENSIONS.map((e) => `${clean}/index${e}`),
  ];
  return candidates.find((c) => !c.startsWith('..') && project.has(c));
}

/** The entry TypeScript uses: the exact one, else the one with the longest text before its `*`. */
function bestAlias(spec: string, paths: Alias[]): Alias | undefined {
  const exact = paths.find((a) => a.isExact && a.prefix === spec);
  if (exact) return exact;
  return paths
    .filter((a) => !a.isExact && spec.length >= a.prefix.length + a.suffix.length && spec.startsWith(a.prefix) && spec.endsWith(a.suffix))
    .reduce<Alias | undefined>((best, a) => (best && best.prefix.length >= a.prefix.length ? best : a), undefined);
}

/** A file through `paths` or `baseUrl`; `null` when an alias of project code matches but names no project file. */
function viaAliases(spec: string, from: string, project: ProjectView): string | null | undefined {
  const { baseUrl, paths } = aliasesIn(path.posix.dirname(from), project);
  const alias = bestAlias(spec, paths);
  if (alias) {
    const middle = spec.slice(alias.prefix.length, spec.length - alias.suffix.length);
    const found = alias.targets.map((t) => findFile(t.split('*').join(middle), project)).find(Boolean);
    if (found) return found;
    // `*` matches every package, and a target in node_modules is one.
    if (alias.prefix + alias.suffix && alias.targets.some((t) => !t.includes('node_modules/'))) return null;
  }
  return baseUrl === undefined ? undefined : findFile(path.posix.join(baseUrl, spec), project);
}

function packageName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

export function resolveTypeScript({ from, raw, project }: ResolveInput): Resolution {
  const spec = raw.specifier;
  if (spec.startsWith('node:') || BUILTINS.has(spec)) return { kind: 'builtin' };
  if (spec.startsWith('.') || spec.startsWith('/')) {
    const target = findFile(path.posix.join(path.posix.dirname(from), spec), project);
    return target ? { kind: 'file', target } : { kind: 'unresolved' };
  }
  const aliased = viaAliases(spec, from, project);
  if (aliased) return { kind: 'file', target: aliased };
  const name = packageName(spec);
  if (knownOf(project).ownPackages.has(name)) return { kind: 'package', package: name, own: true };
  return aliased === null ? { kind: 'unresolved' } : { kind: 'package', package: name };
}
