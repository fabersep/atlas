import type { Node } from 'web-tree-sitter';
import type { CallSite, ExternalBoundary, SymbolNode } from '../model.js';

/** Shared helpers for static call & wiring extraction across TypeScript, C#, and Dart packs. */

const NOISE_RECEIVERS = new Set([
  'console', 'Math', 'JSON', 'Object', 'Array', 'Promise', 'Date', 'String', 'Number', 'Boolean',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'RegExp', 'Error', 'Reflect', 'Symbol', 'Intl', 'Buffer',
  'process', 'global', 'globalThis', 'window', 'document', 'URL', 'URLSearchParams', 'BigInt',
  'logger', '_logger', 'log', '_log', 'Logger', 'Log',
  'Console', 'Convert', 'Guid', 'DateTime', 'DateTimeOffset', 'TimeSpan', 'TimeOnly', 'DateOnly',
  'Enumerable', 'Task', 'Parallel', 'Interlocked', 'StringBuilder', 'Encoding', 'Environment',
  'Debug', 'Trace', 'Assert', 'Regex', 'CultureInfo', 'Encoding', 'JsonSerializer', 'JsonConvert',
  'string', 'int', 'long', 'double', 'decimal', 'bool', 'char', 'object',
  'Future', 'Stream', 'List', 'Iterable', 'Duration', 'Uri', 'RegExp', 'DateTime',
]);

const NOISE_BARE_FUNCTIONS = new Set([
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Number', 'String', 'Boolean', 'Array', 'Object',
  'Symbol', 'BigInt', 'Date', 'RegExp', 'Error', 'Set', 'Map', 'WeakMap', 'WeakSet',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'structuredClone',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'atob', 'btoa',
  'require', 'super', 'nameof', 'typeof', 'sizeof', 'print', 'debugPrint', 'identical',
  'expect', 'describe', 'it', 'test', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'vi', 'jest',
]);

/** Common collection/primitive methods that are noise when called on an untyped local variable (not `this.dep` or a known class). */
const COLLECTION_METHODS = new Set([
  'map', 'flatMap', 'filter', 'reduce', 'reduceRight', 'forEach', 'some', 'every', 'find', 'findIndex',
  'includes', 'indexOf', 'lastIndexOf', 'push', 'pop', 'shift', 'unshift', 'slice', 'splice', 'concat',
  'join', 'sort', 'reverse', 'flat', 'fill', 'at', 'entries', 'keys', 'values',
  'trim', 'trimStart', 'trimEnd', 'split', 'replace', 'replaceAll', 'match', 'matchAll', 'search',
  'startsWith', 'endsWith', 'substring', 'substr', 'toLowerCase', 'toUpperCase', 'padStart', 'padEnd',
  'toString', 'valueOf', 'toFixed', 'toISOString', 'toJSON', 'getTime', 'hasOwnProperty',
  'then', 'catch', 'finally', 'bind', 'call', 'apply',
  'Select', 'Where', 'ToList', 'ToArray', 'ToDictionary', 'First', 'FirstOrDefault', 'Single', 'SingleOrDefault',
  'Any', 'All', 'Count', 'OrderBy', 'OrderByDescending', 'GroupBy', 'SelectMany', 'Distinct', 'Skip', 'Take',
  'ToString', 'Equals', 'GetHashCode', 'CompareTo', 'Trim', 'Split', 'Replace', 'Contains', 'StartsWith', 'EndsWith',
  'ToLower', 'ToUpper', 'IsNullOrEmpty', 'IsNullOrWhiteSpace', 'Add', 'AddRange', 'Remove', 'Clear', 'ContainsKey',
  'TryGetValue', 'ConfigureAwait', 'GetAwaiter', 'GetResult',
  'where', 'toList', 'toSet', 'fold', 'expand', 'any', 'every', 'firstWhere', 'singleWhere', 'contains',
  'isEmpty', 'isNotEmpty', 'addAll', 'putIfAbsent',
]);

/** Transparent generic wrappers whose first type argument is the real receiver type. */
const WRAPPER_GENERICS = /^(?:Readonly|Partial|Required|NonNullable|Awaited|Promise|Task|ValueTask|Future|FutureOr|Lazy|Ref|Provider|StateNotifierProvider|NotifierProvider|AsyncValue|Pick|Omit)<(.+)>$/s;

function firstGenericArg(inner: string): string {
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '<') depth++;
    else if (ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) return inner.slice(0, i).trim();
  }
  return inner.trim();
}

/** Extracts the simple type name from an annotation like `Readonly<IOrderRepository> | null` -> `IOrderRepository`. */
export function cleanTypeName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let trimmed = raw
    .replace(/^(readonly|final|const|late)\s+/g, '')
    .replace(/\s*\|\s*(undefined|null)/g, '')
    .replace(/\?$/, '')
    .trim();
  // Unwrap up to 3 layers of transparent generic wrappers (e.g. Promise<Readonly<IRepo>>)
  for (let i = 0; i < 3; i++) {
    const wrapped = WRAPPER_GENERICS.exec(trimmed);
    if (!wrapped) break;
    trimmed = firstGenericArg(wrapped[1]).replace(/\s*\|\s*(undefined|null)/g, '').replace(/\?$/, '').trim();
  }
  const base = trimmed.replace(/<.*$/s, '').split('.').pop()?.trim();
  if (!base || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(base)) return undefined;
  if (/^(string|number|boolean|void|any|unknown|never|object|int|long|double|decimal|bool|var|dynamic|Function|Promise|Task|Future|List|Array|Set|Map|Record)$/.test(base)) {
    return undefined;
  }
  return base;
}

export function isNoiseCall(receiver: string | undefined, receiverType: string | undefined, method: string, isThisMember: boolean): boolean {
  if (!receiver) return NOISE_BARE_FUNCTIONS.has(method);
  if (NOISE_RECEIVERS.has(receiver)) return true;
  if (receiverType && NOISE_RECEIVERS.has(receiverType)) return true;
  if (!isThisMember && !receiverType && COLLECTION_METHODS.has(method)) return true;
  if (receiver === 'this' && COLLECTION_METHODS.has(method)) return false;
  return false;
}

/**
 * A method called on the result of another call (`ref.read(x).saveName()`): the type is unknown, so it only counts as
 * a possible caller. One-word names are left out, they are mostly builders and chains (`z.string().min()`).
 */
export function chainedCall(inner: string, method: string, line: number): CallSite | undefined {
  return /[a-z0-9][A-Z]|_/.test(method) && !COLLECTION_METHODS.has(method) ? { callee: `${inner}().${method}`, method, line, kind: 'calls' } : undefined;
}

/** Whether a call site came from `chainedCall`; Python's `super().run` states its type. */
export const isChainedCall = (call: CallSite): boolean => !call.receiver && !call.receiverType && call.callee.includes('().');

const DB_RX = /(db|database|prisma|kysely|knex|sequelize|mongoose|entityManager|dataSource|queryRunner|dbContext|sqlConnection|redis)$/i;
const DB_METHODS = new Set(['query', 'execute', 'selectFrom', 'insertInto', 'updateTable', 'deleteFrom', 'saveChanges', 'saveChangesAsync', 'transaction']);
const HTTP_RX = /(^|[\._])(http|axios|fetch|httpClient|got|superagent|undici|restClient|apiClient)$/i;
const QUEUE_RX = /(queue|bull|rabbit|kafka|sqs|serviceBus|jobRepository|jobs)$/i;
const FS_RX = /^(fs|fsp|fsPromises|File|Directory|FileSystem|storageCore)$/i;
const FS_METHODS = new Set([
  'readFile', 'writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'stat', 'lstat',
  'readdir', 'access', 'createReadStream', 'createWriteStream',
  'ReadAllText', 'ReadAllTextAsync', 'WriteAllText', 'WriteAllTextAsync', 'ReadAllBytes', 'WriteAllBytes',
  'OpenRead', 'OpenWrite', 'CreateDirectory', 'Delete', 'Move', 'Copy',
]);

export function detectBoundary(
  kind: CallSite['kind'],
  receiver: string | undefined,
  receiverType: string | undefined,
  method: string,
): ExternalBoundary | undefined {
  if (kind === 'queues') return 'queue';
  const target = receiverType ?? receiver ?? '';
  if (!receiver && method === 'fetch') return 'http';
  if (FS_RX.test(target) || (FS_RX.test(receiver ?? '') && FS_METHODS.has(method))) return 'fs';
  if (HTTP_RX.test(target)) return 'http';
  if (QUEUE_RX.test(target)) return 'queue';
  if (DB_METHODS.has(method) || (DB_RX.test(target) && !/event|job/i.test(target))) return 'db';
  return undefined;
}

/** Deduplicates calls per callable symbol (same kind, callee, receiver type and target), preserving first line order. */
export function dedupeCalls(calls: CallSite[]): CallSite[] {
  const seen = new Set<string>();
  const out: CallSite[] = [];
  for (const c of calls) {
    const key = `${c.kind}|${c.callee}|${c.receiverType ?? ''}|${c.local ?? ''}|${c.targetKey ?? ''}|${c.via ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

/** Names a node declares with the type text next to them. */
export type DeclaredNames = Array<[name: string | undefined, type: string | undefined]>;

/** The parameters and local variables of one callable, each known only inside the closure that declares it. */
export class LocalTypes {
  private readonly scopes: Array<{ start: number; end: number; types: Map<string, string | undefined> }> = [];

  /** `closures` are the node types with names of their own; `declared` reads the names a node declares. */
  constructor(root: Node, start: number, end: number, closures: ReadonlySet<string>, declared: (node: Node) => DeclaredNames) {
    const outer = { start, end, types: new Map<string, string | undefined>() };
    this.scopes.push(outer);
    const walk = (node: Node, scope: typeof outer): void => {
      if (node.endIndex <= start || node.startIndex >= end) return;
      let current = scope;
      if (node.startIndex >= start && node.endIndex <= end) {
        if (closures.has(node.type)) {
          current = { start: node.startIndex, end: node.endIndex, types: new Map() };
          this.scopes.push(current);
        }
        for (const [name, raw] of declared(node)) {
          if (!name) continue;
          const type = cleanTypeName(raw);
          // Declared twice with different types: the type depends on the place, so none is known.
          current.types.set(name, current.types.has(name) && current.types.get(name) !== type ? undefined : type);
        }
      }
      for (const c of node.children) if (c) walk(c, current);
    };
    walk(root, outer);
  }

  /** What `name` is at `index`: `undefined` when no parameter or local has that name, else its type if the code states it. */
  at(name: string, index: number): { type: string | undefined } | undefined {
    // Inner closures come after the ones around them.
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const scope = this.scopes[i];
      if (index >= scope.start && index < scope.end && scope.types.has(name)) return { type: scope.types.get(name) };
    }
    return undefined;
  }
}

/** Builds a field-name -> simple-type map for a class/container's declared fields. */
export function fieldTypeMap(container: SymbolNode): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of container.members ?? []) {
    if (m.kind === 'field' || m.kind === 'getter') {
      const clean = cleanTypeName(m.type);
      if (clean) map.set(m.name, clean);
    }
  }
  return map;
}
