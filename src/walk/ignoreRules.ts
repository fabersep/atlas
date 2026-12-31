import fs from 'node:fs';
import path from 'node:path';
import ignore, { type Ignore } from 'ignore';

/** Dependencies and caches: left out at any depth, and not worth a word. */
const SILENT_DIRS = ['node_modules', 'bower_components', 'pods', 'deriveddata', '__pycache__', 'venv'];

/** Folders left out by name at any depth, in lower case. Dot folders and dot files are always left out as well. */
const IGNORED_DIRS = new Set([...SILENT_DIRS, 'vendor', 'build', 'dist', 'out', 'coverage', 'target', 'assets']);

/** Generated folders that carry an everyday name: left out only directly next to the file of the tool that makes them. */
const TOOL_DIRS: Array<{ marker: RegExp; dirs: string[] }> = [
  { marker: /^pubspec\.yaml$/i, dirs: ['ios', 'android', 'windows', 'macos', 'linux', 'web'] },
  { marker: /^package\.json$/i, dirs: ['ios', 'android'] },
  { marker: /\.(cs|fs|vb)proj$/i, dirs: ['bin', 'obj'] },
];

/** Files that hold secrets: never read, never listed (dot files such as `.env` are left out already). */
const SECRET_FILES = ignore().add(['*.env', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa', 'id_rsa.*', 'id_ed25519', 'id_ed25519.*', 'credentials.json', 'secrets.json', '*serviceAccountKey*.json']);

interface Anchored {
  /** For a folder inside the scan: its path relative to the scan root. Empty for the root and the folders above it. */
  scope: string;
  /** For a folder above the scan: the scan root's path relative to it, prepended to every tested path. */
  prefix: string;
  git?: Ignore;
  /** `.contextignore`, whose negated lines take back in what the folder lists leave out. */
  context?: Ignore;
}

function readRules(dir: string, name: string): Ignore | undefined {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? ignore().add(fs.readFileSync(file, 'utf8')) : undefined;
}

/** The folders from the scan root up to the repository root (the first one holding `.git`), nearest first. */
function ancestors(root: string): string[] {
  const found: string[] = [];
  let dir = path.dirname(root);
  let current = root;
  while (!fs.existsSync(path.join(current, '.git')) && dir !== current) {
    found.push(dir);
    current = dir;
    dir = path.dirname(dir);
  }
  return found;
}

/** Why a path is left out: an ignore file or another fixed rule, the tool that makes the folder, or the folder's name. */
type Reason = 'rule' | 'tool' | 'name';

/** Ignore rules of one scan: the folder lists, every `.gitignore` and `.contextignore` that applies, and the caller's excluded paths. */
export class IgnoreRules {
  private readonly anchored: Anchored[] = [];
  private readonly excluded: string[];
  /** The folders a tool makes, as paths relative to the scan root in lower case. */
  private readonly toolFolders = new Set<string>();

  constructor(private readonly root: string, excludedPaths: string[] = []) {
    this.excluded = excludedPaths.map((p) => {
      const normalized = p.replaceAll('\\', '/');
      let start = normalized.startsWith('./') ? 2 : 0;
      let end = normalized.length;
      while (start < end && normalized[start] === '/') start++;
      while (end > start && normalized[end - 1] === '/') end--;
      return normalized.slice(start, end);
    }).filter(Boolean);
    for (const dir of ancestors(root)) this.addIgnoreFiles(dir);
    this.addFolder(root);
  }

  /** Reads the ignore files of a folder the walk enters, and looks for the files of tools that make folders in it. */
  addFolder(absDir: string, names: string[] = fs.readdirSync(absDir)): void {
    this.addIgnoreFiles(absDir);
    const rel = path.relative(this.root, absDir).replace(/\\/g, '/');
    for (const { marker, dirs } of TOOL_DIRS) {
      if (names.some((n) => marker.test(n))) for (const dir of dirs) this.toolFolders.add((rel ? `${rel}/${dir}` : dir).toLowerCase());
    }
  }

  private addIgnoreFiles(absDir: string): void {
    const git = readRules(absDir, '.gitignore');
    const context = readRules(absDir, '.contextignore');
    if (!git && !context) return;
    const above = !absDir.startsWith(this.root);
    const posix = (p: string) => p.replace(/\\/g, '/');
    this.anchored.push({ scope: above ? '' : posix(path.relative(this.root, absDir)), prefix: above ? posix(path.relative(absDir, this.root)) : '', git, context });
  }

  /** Whether a path relative to the scan root is left out. */
  ignores(relPath: string, isDir: boolean): boolean {
    return this.reason(relPath, isDir) !== undefined;
  }

  /** Whether a folder is left out only because of its name, and is no plain dependency or cache folder. */
  isLeftOutByName(relPath: string): boolean {
    return !SILENT_DIRS.includes(path.posix.basename(relPath).toLowerCase()) && this.reason(relPath, true) === 'name';
  }

  /** The first rule that applies decides (01, FR-01). */
  private reason(relPath: string, isDir: boolean): Reason | undefined {
    const name = path.posix.basename(relPath);
    if (name.startsWith('.')) return 'rule';
    if (!isDir && SECRET_FILES.ignores(name)) return 'rule';
    if (this.excluded.some((ex) => relPath === ex || relPath.startsWith(`${ex}/`))) return 'rule';
    if (this.anchored.some((a) => this.test(a, a.git, relPath, isDir)?.ignored)) return 'rule';
    const context = this.anchored.map((a) => this.test(a, a.context, relPath, isDir));
    if (context.some((r) => r?.ignored)) return 'rule';
    if (!isDir || context.some((r) => r?.unignored)) return undefined;
    if (this.toolFolders.has(relPath.toLowerCase())) return 'tool';
    return IGNORED_DIRS.has(name.toLowerCase()) ? 'name' : undefined;
  }

  private test(a: Anchored, rules: Ignore | undefined, relPath: string, isDir: boolean) {
    if (!rules || (a.scope && !relPath.startsWith(`${a.scope}/`))) return undefined;
    const local = a.scope ? relPath.slice(a.scope.length + 1) : a.prefix ? `${a.prefix}/${relPath}` : relPath;
    return rules.test(isDir ? `${local}/` : local);
  }
}
