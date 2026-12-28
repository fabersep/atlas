import type { CallKind, CallSite, CodeMap, ExternalBoundary, FileRecord, ImportRef, SymbolNode } from '../model.js';
import { cleanTypeName, fieldTypeMap, isChainedCall } from '../packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS } from '../packs/symbols.js';
import { coverageNote } from './coverage.js';
import { isTestFile } from './map.js';

/**
 * Execution flow graph (`flow` and `impact`) over a scanned CodeMap (Phase 2).
 * Resolves static calls (`this.dep.method()` / `_dep.Method()` including inherited fields),
 * `implements` edges (`IInterface.Method` -> `Impl.Method`), and virtual async/indirect bridges
 * (events `@OnEvent`, jobs `@OnJob`, C# MediatR `IRequestHandler`/`INotificationHandler`).
 */

export type FlowEdgeKind = CallKind | 'impl' | 'handles';

export interface FlowOptions {
  /** Maximum traversal depth (default: 4). */
  depth?: number;
  /** Include test files as callers/targets (default: false). */
  includeTests?: boolean;
}

export interface FlowNode {
  id: string;
  label: string;
  file?: string;
  line?: number;
  virtual?: boolean;
  entrypoints?: string[];
  throws?: string[];
  boundary?: ExternalBoundary;
  cycle?: boolean;
  edgeKind?: FlowEdgeKind;
  callLine?: number;
  children: FlowNode[];
}

export interface PossibleCaller {
  label: string;
  file: string;
  line: number;
}

export interface FlowResult {
  query: string;
  direction: 'downstream' | 'upstream';
  depth: number;
  roots: FlowNode[];
  /** `impact` only: functions that call something of the same name on a value whose type the code does not state. */
  possibleCallers?: PossibleCaller[];
  /** One line naming unparsed or partial files when the answer may be incomplete because of them. */
  coverage?: string;
}

export class UnknownSymbolError extends Error {}

interface CallableEntry {
  id: string;
  label: string;
  file: string;
  line: number;
  owner?: string;
  symbol: SymbolNode;
  record: FileRecord;
}

interface ContainerEntry {
  id: string;
  name: string;
  file: string;
  symbol: SymbolNode;
  record: FileRecord;
  fields: Map<string, string>;
}

interface ResolvedEdge {
  from: string;
  to: string;
  kind: FlowEdgeKind;
  callLine?: number;
  boundary?: ExternalBoundary;
}

interface VirtualNodeInfo {
  id: string;
  label: string;
  boundary?: ExternalBoundary;
}

function normKey(key: string): string {
  const parts = key.split('.');
  // Strip PascalCase/UPPER enum prefixes (e.g. `JobName.SendReceipt` -> `SendReceipt`),
  // but preserve lowercase dot-namespaced event keys (e.g. `users.suspend` vs `documents.suspend`).
  const target = parts.length > 1 && /^[A-Z]/.test(parts[0]) ? parts[parts.length - 1] : key;
  return target.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

/** Whether the receiver can be a field of the calling class: `store.save()` or `this.store.save()`, not `deps.store.save()`. */
function isOwnMember(call: CallSite): boolean {
  const path = call.callee.replace(/\s+/g, '').split('.');
  return !call.local && (path.length <= 2 || (path.length === 3 && /^(?:this|self|cls|base|super)$/.test(path[0])));
}

function simpleType(ref: string): string {
  return ref.replace(/<.*$/s, '').split('.').pop()!.trim();
}

/** How many files a re-exported name is followed through. */
const MAX_REEXPORT_STEPS = 4;

const MEDIATR_HANDLER_RX = /^I(?:Request|Notification)Handler<\s*([^,>\s]+)/;

class FlowGraph {
  readonly callables = new Map<string, CallableEntry>();
  readonly virtuals = new Map<string, VirtualNodeInfo>();
  readonly containersByName = new Map<string, ContainerEntry[]>();
  readonly containersByFileAndName = new Map<string, ContainerEntry>();
  readonly functionsByName = new Map<string, CallableEntry[]>();
  private readonly recordsByPath = new Map<string, FileRecord>();
  readonly implsByInterface = new Map<string, ContainerEntry[]>();
  readonly eventHandlers = new Map<string, CallableEntry[]>();
  readonly jobHandlers = new Map<string, CallableEntry[]>();
  readonly mediatrHandlers = new Map<string, CallableEntry[]>();
  readonly outgoing = new Map<string, ResolvedEdge[]>();
  readonly incoming = new Map<string, ResolvedEdge[]>();
  /** Calls that name a project function or method but could not be linked, by the called name. */
  private readonly unlinked = new Map<string, Array<{ from: CallableEntry; call: CallSite }>>();

  constructor(map: CodeMap, includeTests: boolean) {
    const files = includeTests ? map.files : map.files.filter((f) => !isTestFile(f.path));

    // 1. Index all containers, callables, implements, and virtual handler entrypoints
    for (const record of files) {
      this.recordsByPath.set(record.path, record);
      for (const sym of record.symbols) {
        if (CONTAINER_KINDS.has(sym.kind)) {
          this.indexContainer(record, sym);
        } else if (FUNCTION_KINDS.has(sym.kind)) {
          this.indexCallable(record, sym, undefined);
        }
      }
    }

    // 2. Index interface implementations and MediatR handlers
    for (const list of this.containersByName.values()) {
      for (const c of list) {
        for (const iface of c.symbol.implements ?? []) {
          const base = simpleType(iface);
          const arr = this.implsByInterface.get(base) ?? [];
          arr.push(c);
          this.implsByInterface.set(base, arr);

          const mediatr = MEDIATR_HANDLER_RX.exec(iface.trim());
          if (mediatr) {
            const cmd = simpleType(mediatr[1]);
            const handle = (c.symbol.members ?? []).find(
              (m) => FUNCTION_KINDS.has(m.kind) && (m.name === 'Handle' || m.name === 'HandleAsync'),
            );
            if (handle) {
              const entry = this.callables.get(`${c.file}#${c.name}.${handle.name}`);
              if (entry) {
                const key = normKey(cmd);
                const handlers = this.mediatrHandlers.get(key) ?? [];
                handlers.push(entry);
                this.mediatrHandlers.set(key, handlers);
              }
            }
          }
        }
      }
    }

    // 3. Resolve all call sites and implements edges
    for (const entry of this.callables.values()) {
      for (const call of entry.symbol.calls ?? []) {
        this.resolveCallSite(entry, call);
      }
    }
  }

  private indexContainer(record: FileRecord, sym: SymbolNode): void {
    const entry: ContainerEntry = {
      id: `${record.path}#${sym.name}`,
      name: sym.name,
      file: record.path,
      symbol: sym,
      record,
      fields: fieldTypeMap(sym),
    };
    const list = this.containersByName.get(sym.name) ?? [];
    list.push(entry);
    this.containersByName.set(sym.name, list);
    this.containersByFileAndName.set(`${record.path}#${sym.name}`, entry);

    for (const m of sym.members ?? []) {
      if (FUNCTION_KINDS.has(m.kind)) this.indexCallable(record, m, sym.name);
      else if (CONTAINER_KINDS.has(m.kind)) this.indexContainer(record, m);
    }
  }

  private indexCallable(record: FileRecord, sym: SymbolNode, owner: string | undefined): void {
    const label = owner ? `${owner}.${sym.name}` : sym.name;
    const id = `${record.path}#${label}`;
    const entry: CallableEntry = { id, label, file: record.path, line: sym.lineStart, owner, symbol: sym, record };
    this.callables.set(id, entry);
    if (!owner) {
      const list = this.functionsByName.get(sym.name) ?? [];
      list.push(entry);
      this.functionsByName.set(sym.name, list);
    }
    for (const ep of sym.entrypoints ?? []) {
      if (ep.startsWith('event:')) {
        const key = normKey(ep.slice('event:'.length));
        const list = this.eventHandlers.get(key) ?? [];
        list.push(entry);
        this.eventHandlers.set(key, list);
      } else if (ep.startsWith('job:')) {
        const key = normKey(ep.slice('job:'.length));
        const list = this.jobHandlers.get(key) ?? [];
        list.push(entry);
        this.jobHandlers.set(key, list);
      }
    }
  }

  private addEdge(edge: ResolvedEdge): void {
    const out = this.outgoing.get(edge.from) ?? [];
    if (!out.some((e) => e.to === edge.to && e.kind === edge.kind)) {
      out.push(edge);
      this.outgoing.set(edge.from, out);
    }
    const inc = this.incoming.get(edge.to) ?? [];
    if (!inc.some((e) => e.from === edge.from && e.kind === edge.kind)) {
      inc.push(edge);
      this.incoming.set(edge.to, inc);
    }
  }

  private ensureVirtual(id: string, label: string, boundary?: ExternalBoundary): string {
    if (!this.virtuals.has(id)) this.virtuals.set(id, { id, label, ...(boundary ? { boundary } : {}) });
    return id;
  }

  /** Looks up a field's type on `container` or any ancestor class along its `extends` chain. */
  private resolveFieldType(container: ContainerEntry | undefined, fieldName: string, visited = new Set<string>()): string | undefined {
    if (!container || visited.has(container.id)) return undefined;
    visited.add(container.id);
    const local = container.fields.get(fieldName);
    if (local) return local;
    for (const ext of container.symbol.extends ?? []) {
      const parent = this.findContainer(container.record, simpleType(ext));
      const inherited = this.resolveFieldType(parent, fieldName, visited);
      if (inherited) return inherited;
    }
    return undefined;
  }

  /** Finds a container by name, preferring files directly imported by `fromRecord`. */
  private findContainer(fromRecord: FileRecord, name: string): ContainerEntry | undefined {
    const sameFile = this.containersByFileAndName.get(`${fromRecord.path}#${name}`);
    if (sameFile) return sameFile;
    const importedTargets = new Set(fromRecord.imports.filter((i) => i.kind === 'file' && i.target).map((i) => i.target!));
    const candidates = this.containersByName.get(name);
    if (!candidates?.length) return undefined;
    const imported = candidates.find((c) => importedTargets.has(c.file));
    return imported ?? candidates[0];
  }

  /** Finds a method on a container or its `extends` chain. */
  private findMethodOnContainer(container: ContainerEntry, methodName: string, visited = new Set<string>()): CallableEntry | undefined {
    if (visited.has(container.id)) return undefined;
    visited.add(container.id);
    const direct = this.callables.get(`${container.file}#${container.name}.${methodName}`);
    if (direct) return direct;
    for (const ext of container.symbol.extends ?? []) {
      const parent = this.findContainer(container.record, simpleType(ext));
      if (parent) {
        const inherited = this.findMethodOnContainer(parent, methodName, visited);
        if (inherited) return inherited;
      }
    }
    return undefined;
  }

  /** Adds the call edge, and for an interface method the `impl` edges to its implementations. */
  private linkMethod(from: CallableEntry, container: ContainerEntry, method: CallableEntry, call: CallSite): void {
    this.addEdge({ from: from.id, to: method.id, kind: 'calls', callLine: call.line, boundary: call.boundary });
    if (container.symbol.kind !== 'interface') return;
    for (const impl of this.implsByInterface.get(container.name) ?? []) {
      const implMethod = this.findMethodOnContainer(impl, call.method);
      if (implMethod && implMethod.id !== method.id) this.addEdge({ from: method.id, to: implMethod.id, kind: 'impl' });
    }
  }

  /**
   * The project files the import named by `via` leads to; `undefined` when the name lookup has to answer: the file has no
   * such import (an older map), or the import names a package of the project itself.
   * A file imported for the names it binds counts only for a call of such a name: `client.render()` after
   * `from services import client` is a call on an object, not of a function `render` in `services`.
   */
  private viaFiles(record: FileRecord, via: string, call: CallSite): Set<string> | undefined {
    const refs = record.imports.filter((i) => i.specifier === via);
    // A dotted call without a receiver goes through a module or an object, and by name alone nobody can tell which.
    const isByName = !!call.receiver || !call.callee.includes('.');
    if (!refs.length || (isByName && refs.some((i) => i.own))) return undefined;
    const called = call.receiverType ?? call.method;
    const counts = ({ binds }: ImportRef) => !binds || (isByName && binds.includes(called));
    return new Set(refs.flatMap((i) => (i.kind === 'file' && i.target && counts(i) ? [i.target] : [])));
  }

  /**
   * The files that define a name the `start` files only pass on: those at the nearest step along their imports. The map
   * does not say which names a file re-exports, so every import counts, one that lists its names only for those. When no
   * step finds the name and a package of the project itself is involved, it is the only file of the project defining it.
   */
  private originFiles(start: Set<string>, name: string, definitions: Map<string, Array<{ file: string }>>): string[] {
    const definers = new Set(definitions.get(name)?.map((d) => d.file));
    if (!definers.size) return [];
    const seen = new Set(start);
    let files = [...start];
    let isOwnPackage = false;
    for (let step = 0; step <= MAX_REEXPORT_STEPS && files.length; step++) {
      const found = files.filter((f) => definers.has(f));
      if (found.length) return found;
      const imports = files.flatMap((f) => this.recordsByPath.get(f)?.imports ?? []);
      isOwnPackage ||= imports.some((i) => i.own);
      files = [];
      for (const { target, binds } of imports) {
        if (!target || seen.has(target) || (binds && !binds.includes(name))) continue;
        seen.add(target);
        files.push(target);
      }
    }
    return isOwnPackage && definers.size === 1 ? [...definers] : [];
  }

  /**
   * Resolves a call through the import it names. `linked`: an edge was added. `blocked`: the import leads to no project
   * file, or the files it leads to do not settle on one target. `unknown`: the name is passed on by the imported files,
   * and no file or several can be where it comes from. Only `linked` adds an edge to a project symbol.
   */
  private resolveVia(from: CallableEntry, call: CallSite, imported: Set<string>): 'linked' | 'blocked' | 'unknown' {
    if (imported.size === 0) return 'blocked';
    const className = call.receiverType;
    const name = className ?? call.method;
    const direct = [...imported].filter((f) => (className ? this.containersByFileAndName : this.callables).has(`${f}#${name}`));
    const files = direct.length ? direct : this.originFiles(imported, name, className ? this.containersByName : this.functionsByName);
    if (!direct.length && files.length !== 1) return 'unknown';

    const targets = files.flatMap((f): Array<{ container?: ContainerEntry; method: CallableEntry }> => {
      const container = className ? this.containersByFileAndName.get(`${f}#${className}`) : undefined;
      const method = container ? this.findMethodOnContainer(container, call.method) : this.callables.get(`${f}#${call.method}`);
      return method ? [{ container, method }] : [];
    });
    if (targets.length !== 1 || targets[0].method.id === from.id) return 'blocked';
    const { container, method } = targets[0];
    if (container) this.linkMethod(from, container, method, call);
    else this.addEdge({ from: from.id, to: method.id, kind: 'calls', callLine: call.line, boundary: call.boundary });
    return 'linked';
  }

  private addUnlinked(from: CallableEntry, call: CallSite): void {
    const list = this.unlinked.get(call.method) ?? [];
    list.push({ from, call });
    this.unlinked.set(call.method, list);
  }

  /** Functions that may call one of `ids`: they call that name, and nothing says on which type. */
  possibleCallers(ids: string[]): PossibleCaller[] {
    const found = new Map<string, PossibleCaller>();
    for (const id of ids) {
      const target = this.callables.get(id);
      if (!target) continue;
      const linked = new Set((this.incoming.get(id) ?? []).map((e) => e.from));
      for (const { from, call } of this.unlinked.get(target.symbol.name) ?? []) {
        // `x.get()` can be a method only, `get()` a function only.
        const isMember = !!call.receiver || call.callee.includes('.');
        if (isMember === !!target.owner && from.id !== id && !linked.has(from.id)) found.set(from.id, { label: from.label, file: from.file, line: call.line });
      }
    }
    return [...found.values()];
  }

  private resolveCallSite(from: CallableEntry, call: CallSite): void {
    // 1. Virtual async/indirect bridges: events, jobs, MediatR
    if (call.kind === 'emits' && call.targetKey) {
      const vid = this.ensureVirtual(`event:${normKey(call.targetKey)}`, `event:${call.targetKey}`);
      this.addEdge({ from: from.id, to: vid, kind: 'emits', callLine: call.line });
      for (const h of this.eventHandlers.get(normKey(call.targetKey)) ?? []) {
        this.addEdge({ from: vid, to: h.id, kind: 'handles' });
      }
      return;
    }
    if (call.kind === 'queues' && call.targetKey) {
      const vid = this.ensureVirtual(`job:${normKey(call.targetKey)}`, `job:${call.targetKey}`, 'queue');
      this.addEdge({ from: from.id, to: vid, kind: 'queues', callLine: call.line, boundary: 'queue' });
      for (const h of this.jobHandlers.get(normKey(call.targetKey)) ?? []) {
        this.addEdge({ from: vid, to: h.id, kind: 'handles' });
      }
      return;
    }
    if (call.kind === 'sends' && call.targetKey) {
      const vid = this.ensureVirtual(`mediatr:${normKey(call.targetKey)}`, `mediatr:${call.targetKey}`);
      this.addEdge({ from: from.id, to: vid, kind: 'sends', callLine: call.line });
      for (const h of this.mediatrHandlers.get(normKey(call.targetKey)) ?? []) {
        this.addEdge({ from: vid, to: h.id, kind: 'handles' });
      }
      return;
    }

    if (isChainedCall(call)) {
      this.addUnlinked(from, call);
      return;
    }

    // 2a. A call through a named import: the imported files first, never a project symbol for an external import
    const viaFiles = call.via ? this.viaFiles(from.record, call.via, call) : undefined;
    if (viaFiles) {
      const outcome = this.resolveVia(from, call, viaFiles);
      if (outcome === 'linked') return;
      const isUnresolved = from.record.imports.some((i) => i.specifier === call.via && i.kind === 'unresolved');
      if (outcome === 'unknown' || isUnresolved) this.addUnlinked(from, call);
      if (call.boundary) {
        const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
        this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary });
      }
      return;
    }

    // 2. Direct member call: resolve receiverType (local, inherited field, or static class name)
    if (call.receiver) {
      const ownerContainer = from.owner ? this.containersByFileAndName.get(`${from.file}#${from.owner}`) : undefined;
      const statedType = call.receiverType ?? (call.receiver === 'this' ? from.owner : isOwnMember(call) ? this.resolveFieldType(ownerContainer, call.receiver) : undefined);
      const receiverType = statedType ?? cleanTypeName(call.receiver);

      if (receiverType) {
        const targetContainer = this.findContainer(from.record, receiverType);
        if (targetContainer) {
          const targetMethod = this.findMethodOnContainer(targetContainer, call.method);
          if (targetMethod && targetMethod.id !== from.id) {
            this.linkMethod(from, targetContainer, targetMethod, call);
            return;
          }
        }
      }

      if (!statedType) this.addUnlinked(from, call);

      // Unresolved call that crosses an external boundary ([db], [http], [queue], [fs])
      if (call.boundary) {
        const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
        this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary });
      }
      return;
    }

    // 3. Bare function call: same file -> imported files -> unique match in CodeMap
    const sameFileFn = this.callables.get(`${from.file}#${call.method}`);
    if (sameFileFn && sameFileFn.id !== from.id) {
      this.addEdge({ from: from.id, to: sameFileFn.id, kind: 'calls', callLine: call.line, boundary: call.boundary });
      return;
    }
    const importedTargets = new Set(from.record.imports.filter((i) => i.kind === 'file' && i.target).map((i) => i.target!));
    const fns = this.functionsByName.get(call.method);
    if (fns?.length) {
      const imported = fns.find((f) => importedTargets.has(f.file));
      const target = imported ?? (fns.length === 1 ? fns[0] : undefined);
      if (target && target.id !== from.id) {
        this.addEdge({ from: from.id, to: target.id, kind: 'calls', callLine: call.line, boundary: call.boundary });
        return;
      }
      if (!target) this.addUnlinked(from, call);
    }
    if (call.boundary) {
      const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
      this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary });
    }
  }

  /** Matches a user-supplied symbol query (`Class.method`, `file#Class.method`, `event:X`, `job:X`, `Class`, `fn`). */
  resolveQuery(raw: string): string[] {
    const q = raw.trim();
    if (q.startsWith('event:')) {
      const key = `event:${normKey(q.slice('event:'.length))}`;
      if (this.virtuals.has(key)) return [key];
      const handlers = this.eventHandlers.get(normKey(q.slice('event:'.length)));
      if (handlers?.length) return handlers.map((h) => h.id);
    }
    if (q.startsWith('job:')) {
      const key = `job:${normKey(q.slice('job:'.length))}`;
      if (this.virtuals.has(key)) return [key];
      const handlers = this.jobHandlers.get(normKey(q.slice('job:'.length)));
      if (handlers?.length) return handlers.map((h) => h.id);
    }

    // Exact id: `path#Symbol` or `path:Symbol`
    const normalizedId = q.includes('#') ? q : q.includes(':') ? q.replace(':', '#') : undefined;
    if (normalizedId && this.callables.has(normalizedId)) return [normalizedId];

    // Exact `Class.method` or `functionName`
    const exactLabel = [...this.callables.values()].filter((c) => c.label === q);
    if (exactLabel.length) return exactLabel.map((c) => c.id);

    // Ends with `#Class.method` or `/file.ts#Class.method`
    if (normalizedId) {
      const suffix = [...this.callables.values()].filter((c) => c.id.endsWith(normalizedId));
      if (suffix.length) return suffix.map((c) => c.id);
    }

    // Match by bare method name or class name
    const byClass = [...this.callables.values()].filter((c) => c.owner === q && c.symbol.visibility !== 'private');
    if (byClass.length) return byClass.map((c) => c.id);

    const byMethod = [...this.callables.values()].filter((c) => c.symbol.name === q);
    if (byMethod.length) return byMethod.map((c) => c.id);

    throw new UnknownSymbolError(`Symbol not found in code map: ${raw}`);
  }

  buildTree(
    nodeId: string,
    direction: 'downstream' | 'upstream',
    depth: number,
    pathVisited: Set<string>,
    edge?: ResolvedEdge,
  ): FlowNode {
    const callable = this.callables.get(nodeId);
    const virtual = this.virtuals.get(nodeId);
    const base: FlowNode = callable
      ? {
          id: callable.id,
          label: callable.label,
          file: callable.file,
          line: callable.line,
          ...(callable.symbol.entrypoints?.length ? { entrypoints: callable.symbol.entrypoints } : {}),
          ...(callable.symbol.throws?.length ? { throws: callable.symbol.throws } : {}),
          ...(edge?.boundary ? { boundary: edge.boundary } : {}),
          ...(edge ? { edgeKind: edge.kind, ...(edge.callLine ? { callLine: edge.callLine } : {}) } : {}),
          children: [],
        }
      : {
          id: nodeId,
          label: virtual?.label ?? nodeId,
          virtual: true,
          ...(virtual?.boundary || edge?.boundary ? { boundary: virtual?.boundary ?? edge?.boundary } : {}),
          ...(edge ? { edgeKind: edge.kind, ...(edge.callLine ? { callLine: edge.callLine } : {}) } : {}),
          children: [],
        };

    if (pathVisited.has(nodeId)) {
      base.cycle = true;
      return base;
    }
    if (depth <= 0) return base;

    const nextVisited = new Set(pathVisited);
    nextVisited.add(nodeId);
    const edges = direction === 'downstream' ? (this.outgoing.get(nodeId) ?? []) : (this.incoming.get(nodeId) ?? []);
    for (const e of edges) {
      const nextId = direction === 'downstream' ? e.to : e.from;
      base.children.push(this.buildTree(nextId, direction, depth - 1, nextVisited, e));
    }
    return base;
  }
}

function withCoverage(result: FlowResult, map: CodeMap): FlowResult {
  const coverage = coverageNote(map);
  return coverage ? { ...result, coverage } : result;
}

/** The graph nodes a query names; when there are none, the error also names the files that could hold the symbol unseen. */
function resolveRoots(graph: FlowGraph, map: CodeMap, symbolQuery: string): string[] {
  try {
    return graph.resolveQuery(symbolQuery);
  } catch (err) {
    const coverage = err instanceof UnknownSymbolError ? coverageNote(map) : undefined;
    throw coverage ? new UnknownSymbolError(`${(err as Error).message}\n${coverage}`) : err;
  }
}

/** Downstream execution flow from `<symbol>` up to `depth` hops. */
export function flow(map: CodeMap, symbolQuery: string, options: FlowOptions = {}): FlowResult {
  const depth = options.depth ?? 4;
  const graph = new FlowGraph(map, options.includeTests === true);
  const rootIds = resolveRoots(graph, map, symbolQuery);
  const roots = rootIds.map((id) => graph.buildTree(id, 'downstream', depth, new Set()));
  return withCoverage({ query: symbolQuery, direction: 'downstream', depth, roots }, map);
}

/** Upstream impact (callers and entrypoints reaching `<symbol>`) up to `depth` hops. */
export function impact(map: CodeMap, symbolQuery: string, options: FlowOptions = {}): FlowResult {
  const depth = options.depth ?? 4;
  const graph = new FlowGraph(map, options.includeTests === true);
  const rootIds = resolveRoots(graph, map, symbolQuery);
  const roots = rootIds.map((id) => graph.buildTree(id, 'upstream', depth, new Set()));
  const possibleCallers = graph.possibleCallers(rootIds);
  return withCoverage({ query: symbolQuery, direction: 'upstream', depth, roots, ...(possibleCallers.length ? { possibleCallers } : {}) }, map);
}

function formatNodeMeta(node: FlowNode): string {
  const parts: string[] = [];
  if (node.file && node.line) parts.push(`(${node.file}:${node.line})`);
  if (node.entrypoints?.length) {
    const eps = node.entrypoints.length <= 5
      ? node.entrypoints.join(', ')
      : `${node.entrypoints.slice(0, 4).join(', ')}, +${node.entrypoints.length - 4} more`;
    parts.push(`[${eps}]`);
  }
  if (node.throws?.length) parts.push(`[throws: ${node.throws.join(', ')}]`);
  if (node.boundary) parts.push(`[${node.boundary}]`);
  if (node.cycle) parts.push('(cycle)');
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function renderFlowNode(node: FlowNode, direction: 'downstream' | 'upstream', indent: string, lines: string[], levels: number): void {
  const arrow = node.edgeKind
    ? direction === 'downstream'
      ? `──${node.edgeKind}──▶ `
      : `◀──${node.edgeKind}── `
    : '';
  lines.push(`${indent}${arrow}${node.label}${formatNodeMeta(node)}`);
  if (levels <= 0) return;
  for (const child of node.children) {
    renderFlowNode(child, direction, `${indent}  `, lines, levels - 1);
  }
}

/** The indented tree of a `flow` or `impact` result with `file:line` addresses and edge kinds, without the coverage line. */
export function renderFlowTree(result: FlowResult, levels = result.depth): string {
  const lines: string[] = [];
  for (const root of result.roots) {
    renderFlowNode(root, result.direction, '', lines, levels);
  }
  return lines.join('\n');
}

const MAX_POSSIBLE_CALLERS = 6;

/** What an `impact` tree cannot show, so that an empty or short one is not read as "nothing depends on this". */
function callerNote(result: FlowResult): string | undefined {
  if (result.direction !== 'upstream') return undefined;
  const possible = result.possibleCallers ?? [];
  if (possible.length) {
    const shown = possible.slice(0, MAX_POSSIBLE_CALLERS).map((c) => `${c.label} (${c.file}:${c.line})`).join(', ');
    const rest = possible.length > MAX_POSSIBLE_CALLERS ? `, +${possible.length - MAX_POSSIBLE_CALLERS} more` : '';
    return `Possible callers (same name, the type they call it on is not known): ${shown}${rest}`;
  }
  if (result.roots.some((r) => r.children.length > 0 || r.entrypoints?.length)) return undefined;
  return 'No callers found. Calls at the top level of a file, and test files unless included, are not listed; check with grep before you rely on this.';
}

/** Renders a `flow` or `impact` result: the tree down to `levels`, then what the tree does not show and the coverage line. */
export function renderFlow(result: FlowResult, levels?: number): string {
  return [renderFlowTree(result, levels), callerNote(result), result.coverage].filter((part) => part).join('\n');
}
