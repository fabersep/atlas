import type { CallKind, CallSite, CodeMap, ExternalBoundary, FileRecord, ImportRef, SymbolNode } from '../model.js';
import { cleanTypeName, fieldTypeMap, isChainedCall } from '../packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS } from '../packs/symbols.js';
import { lookupOccurrences } from '../search/textIndex.js';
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
  order: number;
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
  fields?: Map<string, string>;
}

interface ResolvedEdge {
  from: string;
  to: string;
  kind: FlowEdgeKind;
  callLine?: number;
  boundary?: ExternalBoundary;
  /** Canonical index inside `from.symbol.calls` (or MAX_SAFE_INTEGER for `impl`/`handles`) so lazy resolution matches eager order. */
  seq?: number;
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
  private readonly callablesByLabel = new Map<string, CallableEntry[]>();
  private readonly callablesByOwner = new Map<string, CallableEntry[]>();
  private readonly callablesByName = new Map<string, CallableEntry[]>();
  private readonly recordsByPath = new Map<string, FileRecord>();
  private readonly importedTargetsCache = new Map<FileRecord, Set<string>>();
  readonly implsByInterface = new Map<string, ContainerEntry[]>();
  readonly eventHandlers = new Map<string, CallableEntry[]>();
  readonly jobHandlers = new Map<string, CallableEntry[]>();
  readonly mediatrHandlers = new Map<string, CallableEntry[]>();
  private readonly handlerKeysByCallable = new Map<string, string[]>();
  readonly outgoing = new Map<string, ResolvedEdge[]>();
  readonly incoming = new Map<string, ResolvedEdge[]>();
  /** Calls that name a project function or method but could not be linked, by the called name. */
  private readonly unlinked = new Map<string, Array<{ from: CallableEntry; call: CallSite }>>();
  /** Lazy reverse indices built on first upstream/interface query instead of eagerly resolving every call site in the repo. */
  private callIndexBuilt = false;
  private readonly callersByMethod = new Map<string, CallableEntry[]>();
  private readonly callersByVirtualKey = new Map<string, CallableEntry[]>();
  private readonly resolvedCallSites = new Set<CallSite>();
  private readonly resolvedMethods = new Set<string>();
  private readonly resolvedVirtualKeys = new Set<string>();
  private readonly resolvedCallablesOut = new Set<string>();
  private readonly sortedIncoming = new Set<string>();
  private nextCallableOrder = 0;

  constructor(map: CodeMap, includeTests: boolean) {
    const files = includeTests ? map.files : map.files.filter((f) => !isTestFile(f.path));

    // 1. Index all containers, callables, and virtual handler entrypoints (fast O(symbols), no eager call resolution)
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
                this.addHandlerKey(entry.id, `mediatr:${key}`);
              }
            }
          }
        }
      }
    }
  }

  private addHandlerKey(callableId: string, virtualKey: string): void {
    let keys = this.handlerKeysByCallable.get(callableId);
    if (!keys) {
      keys = [];
      this.handlerKeysByCallable.set(callableId, keys);
    }
    if (!keys.includes(virtualKey)) keys.push(virtualKey);
  }

  private virtualKeyFor(call: CallSite): string | undefined {
    if (!call.targetKey) return undefined;
    if (call.kind === 'emits') return `event:${normKey(call.targetKey)}`;
    if (call.kind === 'queues') return `job:${normKey(call.targetKey)}`;
    if (call.kind === 'sends') return `mediatr:${normKey(call.targetKey)}`;
    return undefined;
  }

  private ensureCallIndex(): void {
    if (this.callIndexBuilt) return;
    this.callIndexBuilt = true;
    for (const entry of this.callables.values()) {
      const calls = entry.symbol.calls;
      if (!calls?.length) continue;
      let seenMethods: Set<string> | undefined;
      let seenVirtuals: Set<string> | undefined;
      for (const call of calls) {
        const vkey = this.virtualKeyFor(call);
        if (vkey) {
          if (calls.length > 1) {
            seenVirtuals ??= new Set();
            if (seenVirtuals.has(vkey)) continue;
            seenVirtuals.add(vkey);
          }
          let list = this.callersByVirtualKey.get(vkey);
          if (!list) {
            list = [];
            this.callersByVirtualKey.set(vkey, list);
          }
          list.push(entry);
        } else {
          const method = call.method;
          if (calls.length > 1) {
            seenMethods ??= new Set();
            if (seenMethods.has(method)) continue;
            seenMethods.add(method);
          }
          let list = this.callersByMethod.get(method);
          if (!list) {
            list = [];
            this.callersByMethod.set(method, list);
          }
          list.push(entry);
        }
      }
    }
  }

  private resolveCallSiteOnce(from: CallableEntry, call: CallSite, seq: number): void {
    if (this.resolvedCallSites.has(call)) return;
    this.resolvedCallSites.add(call);
    this.resolveCallSite(from, call, seq);
  }

  private ensureMethodResolved(methodName: string): void {
    if (this.resolvedMethods.has(methodName)) return;
    this.ensureCallIndex();
    this.resolvedMethods.add(methodName);
    const callers = this.callersByMethod.get(methodName);
    if (!callers) return;
    for (const caller of callers) {
      const calls = caller.symbol.calls;
      if (!calls) continue;
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        if (!this.virtualKeyFor(call) && call.method === methodName) {
          this.resolveCallSiteOnce(caller, call, i);
        }
      }
    }
  }

  private ensureVirtualKeyResolved(vkey: string): void {
    if (this.resolvedVirtualKeys.has(vkey)) return;
    this.ensureCallIndex();
    this.resolvedVirtualKeys.add(vkey);
    const callers = this.callersByVirtualKey.get(vkey);
    if (!callers) return;
    for (const caller of callers) {
      const calls = caller.symbol.calls;
      if (!calls) continue;
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        if (this.virtualKeyFor(call) === vkey) {
          this.resolveCallSiteOnce(caller, call, i);
        }
      }
    }
  }

  private ensureOutgoingResolved(nodeId: string): void {
    if (nodeId.startsWith('event:') || nodeId.startsWith('job:') || nodeId.startsWith('mediatr:')) {
      this.ensureVirtualKeyResolved(nodeId);
      return;
    }
    const entry = this.callables.get(nodeId);
    if (!entry) return;
    if (!this.resolvedCallablesOut.has(nodeId)) {
      this.resolvedCallablesOut.add(nodeId);
      const calls = entry.symbol.calls;
      if (calls) {
        for (let i = 0; i < calls.length; i++) {
          this.resolveCallSiteOnce(entry, calls[i], i);
        }
      }
      const out = this.outgoing.get(nodeId);
      if (out && out.length > 1) {
        out.sort((a, b) => (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER));
      }
    }
    // Interface methods gain `impl` edges when any caller invokes them via the interface type.
    if (entry.owner) {
      const ownerContainer = this.containersByFileAndName.get(`${entry.file}#${entry.owner}`);
      if (ownerContainer?.symbol.kind === 'interface') {
        this.ensureMethodResolved(entry.symbol.name);
      }
    }
  }

  private ensureIncomingResolved(nodeId: string): void {
    if (nodeId.startsWith('event:') || nodeId.startsWith('job:') || nodeId.startsWith('mediatr:')) {
      this.ensureVirtualKeyResolved(nodeId);
    } else {
      const entry = this.callables.get(nodeId);
      if (!entry) return;
      this.ensureMethodResolved(entry.symbol.name);
      for (const vkey of this.handlerKeysByCallable.get(nodeId) ?? []) {
        this.ensureVirtualKeyResolved(vkey);
      }
    }
    if (!this.sortedIncoming.has(nodeId)) {
      this.sortedIncoming.add(nodeId);
      const inc = this.incoming.get(nodeId);
      if (inc && inc.length > 1) {
        inc.sort((a, b) => {
          const ao = this.callables.get(a.from)?.order ?? Number.MAX_SAFE_INTEGER;
          const bo = this.callables.get(b.from)?.order ?? Number.MAX_SAFE_INTEGER;
          return ao - bo || (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER);
        });
      }
    }
  }

  private getImportedTargets(record: FileRecord): Set<string> {
    let targets = this.importedTargetsCache.get(record);
    if (!targets) {
      targets = new Set<string>();
      for (const imp of record.imports) {
        if (imp.kind === 'file' && imp.target) targets.add(imp.target);
      }
      this.importedTargetsCache.set(record, targets);
    }
    return targets;
  }

  private getContainerFields(container: ContainerEntry): Map<string, string> {
    container.fields ??= fieldTypeMap(container.symbol);
    return container.fields;
  }

  private indexContainer(record: FileRecord, sym: SymbolNode): void {
    const entry: ContainerEntry = {
      id: `${record.path}#${sym.name}`,
      name: sym.name,
      file: record.path,
      symbol: sym,
      record,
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
    const entry: CallableEntry = { id, label, file: record.path, line: sym.lineStart, order: this.nextCallableOrder++, owner, symbol: sym, record };
    this.callables.set(id, entry);
    let byLabel = this.callablesByLabel.get(label);
    if (!byLabel) { byLabel = []; this.callablesByLabel.set(label, byLabel); }
    byLabel.push(entry);
    if (owner) {
      let byOwner = this.callablesByOwner.get(owner);
      if (!byOwner) { byOwner = []; this.callablesByOwner.set(owner, byOwner); }
      byOwner.push(entry);
    } else {
      let list = this.functionsByName.get(sym.name);
      if (!list) { list = []; this.functionsByName.set(sym.name, list); }
      list.push(entry);
    }
    let byName = this.callablesByName.get(sym.name);
    if (!byName) { byName = []; this.callablesByName.set(sym.name, byName); }
    byName.push(entry);
    for (const ep of sym.entrypoints ?? []) {
      if (ep.startsWith('event:')) {
        const key = normKey(ep.slice('event:'.length));
        const list = this.eventHandlers.get(key) ?? [];
        list.push(entry);
        this.eventHandlers.set(key, list);
        this.addHandlerKey(id, `event:${key}`);
      } else if (ep.startsWith('job:')) {
        const key = normKey(ep.slice('job:'.length));
        const list = this.jobHandlers.get(key) ?? [];
        list.push(entry);
        this.jobHandlers.set(key, list);
        this.addHandlerKey(id, `job:${key}`);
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

  /** Looks up a field's type on `container` or any ancestor class along its `extends` chain, keeping the declaring file for import resolution. */
  private resolveFieldType(container: ContainerEntry | undefined, fieldName: string, visited = new Set<string>()): { type: string; record: FileRecord } | undefined {
    if (!container || visited.has(container.id)) return undefined;
    visited.add(container.id);
    const local = this.getContainerFields(container).get(fieldName);
    if (local) return { type: local, record: container.record };
    for (const ext of container.symbol.extends ?? []) {
      const parent = this.findContainer(container.record, simpleType(ext));
      const inherited = this.resolveFieldType(parent, fieldName, visited);
      if (inherited) return inherited;
    }
    return undefined;
  }

  /**
   * Finds a container by name: same file -> direct import -> re-export chain -> unique match in the codebase.
   * Never guesses `candidates[0]` when several unrelated containers share a name.
   */
  private findContainer(fromRecord: FileRecord, name: string): ContainerEntry | undefined {
    const sameFile = this.containersByFileAndName.get(`${fromRecord.path}#${name}`);
    if (sameFile) return sameFile;
    const candidates = this.containersByName.get(name);
    if (!candidates?.length) return undefined;
    const importedTargets = this.getImportedTargets(fromRecord);
    const direct = candidates.filter((c) => importedTargets.has(c.file));
    if (direct.length === 1) return direct[0];
    if (importedTargets.size) {
      const reexported = this.originFiles(importedTargets, name, this.containersByName);
      if (reexported.length === 1) {
        const hit = this.containersByFileAndName.get(`${reexported[0]}#${name}`);
        if (hit) return hit;
      }
    }
    return candidates.length === 1 ? candidates[0] : undefined;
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
  private linkMethod(from: CallableEntry, container: ContainerEntry, method: CallableEntry, call: CallSite, seq: number): void {
    this.addEdge({ from: from.id, to: method.id, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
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
  private resolveVia(from: CallableEntry, call: CallSite, imported: Set<string>, seq: number): 'linked' | 'blocked' | 'unknown' {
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
    if (container) this.linkMethod(from, container, method, call, seq);
    else this.addEdge({ from: from.id, to: method.id, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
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
      this.ensureMethodResolved(target.symbol.name);
      const linked = new Set((this.incoming.get(id) ?? []).map((e) => e.from));
      for (const { from, call } of this.unlinked.get(target.symbol.name) ?? []) {
        // `x.get()` can be a method only, `get()` a function only.
        const isMember = !!call.receiver || call.callee.includes('.');
        if (isMember === !!target.owner && from.id !== id && !linked.has(from.id)) found.set(from.id, { label: from.label, file: from.file, line: call.line });
      }
    }
    return [...found.values()];
  }

  private resolveCallSite(from: CallableEntry, call: CallSite, seq: number): void {
    // 1. Virtual async/indirect bridges: events, jobs, MediatR
    if (call.kind === 'emits' && call.targetKey) {
      const vid = this.ensureVirtual(`event:${normKey(call.targetKey)}`, `event:${call.targetKey}`);
      this.addEdge({ from: from.id, to: vid, kind: 'emits', callLine: call.line, seq });
      for (const h of this.eventHandlers.get(normKey(call.targetKey)) ?? []) {
        this.addEdge({ from: vid, to: h.id, kind: 'handles' });
      }
      return;
    }
    if (call.kind === 'queues' && call.targetKey) {
      const vid = this.ensureVirtual(`job:${normKey(call.targetKey)}`, `job:${call.targetKey}`, 'queue');
      this.addEdge({ from: from.id, to: vid, kind: 'queues', callLine: call.line, boundary: 'queue', seq });
      for (const h of this.jobHandlers.get(normKey(call.targetKey)) ?? []) {
        this.addEdge({ from: vid, to: h.id, kind: 'handles' });
      }
      return;
    }
    if (call.kind === 'sends' && call.targetKey) {
      const vid = this.ensureVirtual(`mediatr:${normKey(call.targetKey)}`, `mediatr:${call.targetKey}`);
      this.addEdge({ from: from.id, to: vid, kind: 'sends', callLine: call.line, seq });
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
      const outcome = this.resolveVia(from, call, viaFiles, seq);
      if (outcome === 'linked') return;
      const isUnresolved = from.record.imports.some((i) => i.specifier === call.via && i.kind === 'unresolved');
      if (outcome === 'unknown' || isUnresolved) this.addUnlinked(from, call);
      if (call.boundary) {
        const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
        this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
      }
      return;
    }

    // 2. Direct member call: resolve receiverType (local, inherited field, or static class name)
    if (call.receiver) {
      const ownerContainer = from.owner ? this.containersByFileAndName.get(`${from.file}#${from.owner}`) : undefined;
      const fieldInfo = !call.receiverType && call.receiver !== 'this' && isOwnMember(call)
        ? this.resolveFieldType(ownerContainer, call.receiver)
        : undefined;
      const statedType = call.receiverType ?? (call.receiver === 'this' ? from.owner : fieldInfo?.type);
      const receiverType = statedType ?? cleanTypeName(call.receiver);
      const lookupRecord = fieldInfo?.record ?? from.record;

      let ambiguousContainer = false;
      if (receiverType) {
        const targetContainer = this.findContainer(lookupRecord, receiverType);
        if (targetContainer) {
          const targetMethod = this.findMethodOnContainer(targetContainer, call.method);
          if (targetMethod && targetMethod.id !== from.id) {
            this.linkMethod(from, targetContainer, targetMethod, call, seq);
            return;
          }
        } else if ((this.containersByName.get(receiverType)?.length ?? 0) > 1) {
          ambiguousContainer = true;
        }
      }

      if (!statedType || ambiguousContainer) this.addUnlinked(from, call);

      // Unresolved call that crosses an external boundary ([db], [http], [queue], [fs])
      if (call.boundary) {
        const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
        this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
      }
      return;
    }

    // 3. Bare function call: same file -> direct import -> re-export chain -> own workspace package unique match.
    // Unimported global bare calls in import-scoped languages (TS/JS/Python) stay in `possibleCallers` instead of false-linking.
    const sameFileFn = this.callables.get(`${from.file}#${call.method}`);
    if (sameFileFn && sameFileFn.id !== from.id) {
      this.addEdge({ from: from.id, to: sameFileFn.id, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
      return;
    }
    const importedTargets = this.getImportedTargets(from.record);
    const fns = this.functionsByName.get(call.method);
    if (fns?.length) {
      const direct = fns.filter((f) => importedTargets.has(f.file));
      let target: CallableEntry | undefined = direct.length === 1 ? direct[0] : undefined;
      if (!target && importedTargets.size) {
        const reexported = this.originFiles(importedTargets, call.method, this.functionsByName);
        if (reexported.length === 1) target = this.callables.get(`${reexported[0]}#${call.method}`);
      }
      const allowUniqueFallback = from.record.imports.some((i) => i.own)
        || (from.record.language !== 'typescript' && from.record.language !== 'python');
      if (!target && allowUniqueFallback && fns.length === 1) target = fns[0];
      if (target && target.id !== from.id) {
        this.addEdge({ from: from.id, to: target.id, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
        return;
      }
      if (!target) this.addUnlinked(from, call);
    }
    if (call.boundary) {
      const vid = this.ensureVirtual(`ext:${call.boundary}:${call.callee}`, `${call.callee}()`, call.boundary);
      this.addEdge({ from: from.id, to: vid, kind: 'calls', callLine: call.line, boundary: call.boundary, seq });
    }
  }

  /** Matches a user-supplied symbol query (`Class.method`, `file#Class.method`, `event:X`, `job:X`, `Class`, `fn`). */
  resolveQuery(raw: string): string[] {
    const q = raw.trim();
    const ids = (entries: Array<{ id: string }>) => [...new Set(entries.map(({ id }) => id))];
    if (q.startsWith('event:')) {
      const key = `event:${normKey(q.slice('event:'.length))}`;
      this.ensureVirtualKeyResolved(key);
      if (this.virtuals.has(key)) return [key];
      const handlers = this.eventHandlers.get(normKey(q.slice('event:'.length)));
      if (handlers?.length) return ids(handlers);
    }
    if (q.startsWith('job:')) {
      const key = `job:${normKey(q.slice('job:'.length))}`;
      this.ensureVirtualKeyResolved(key);
      if (this.virtuals.has(key)) return [key];
      const handlers = this.jobHandlers.get(normKey(q.slice('job:'.length)));
      if (handlers?.length) return ids(handlers);
    }

    // Exact id: `path#Symbol` or `path:Symbol`
    const normalizedId = q.includes('#') ? q : q.includes(':') ? q.replace(':', '#') : undefined;
    if (normalizedId && this.callables.has(normalizedId)) return [normalizedId];

    // Exact `Class.method` or `functionName`
    const exactLabel = this.callablesByLabel.get(q);
    if (exactLabel?.length) return ids(exactLabel);

    // Ends with `#Class.method` or `/file.ts#Class.method`
    if (normalizedId) {
      const suffix = [...this.callables.values()].filter((c) => c.id.endsWith(normalizedId));
      if (suffix.length) return suffix.map((c) => c.id);
    }

    // Match by class name or bare method name
    const byClass = (this.callablesByOwner.get(q) ?? []).filter((c) => c.symbol.visibility !== 'private');
    if (byClass.length) return ids(byClass);

    const byMethod = this.callablesByName.get(q);
    if (byMethod?.length) return ids(byMethod);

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
    if (direction === 'downstream') this.ensureOutgoingResolved(nodeId);
    else this.ensureIncomingResolved(nodeId);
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

/** WeakMap cache of built FlowGraphs per (CodeMap, includeTests) — eliminates 16-40x redundant rebuilds in investigate/MCP. */
const flowGraphCache = new WeakMap<CodeMap, Map<boolean, FlowGraph>>();

function getFlowGraph(map: CodeMap, includeTests: boolean): FlowGraph {
  let byTests = flowGraphCache.get(map);
  if (!byTests) {
    byTests = new Map();
    flowGraphCache.set(map, byTests);
  }
  let graph = byTests.get(includeTests);
  if (!graph) {
    graph = new FlowGraph(map, includeTests);
    byTests.set(includeTests, graph);
  }
  return graph;
}

/** Downstream execution flow from `<symbol>` up to `depth` hops. */
export function flow(map: CodeMap, symbolQuery: string, options: FlowOptions = {}): FlowResult {
  const depth = options.depth ?? 4;
  const graph = getFlowGraph(map, options.includeTests === true);
  const rootIds = resolveRoots(graph, map, symbolQuery);
  const roots = rootIds.map((id) => graph.buildTree(id, 'downstream', depth, new Set()));
  return withCoverage({ query: symbolQuery, direction: 'downstream', depth, roots }, map);
}

/** Finds non-callable declarations (types, interfaces, enums, variables, method-less classes) for `impact`. */
function findNonCallableTargets(map: CodeMap, raw: string, includeTests: boolean): Array<{ id: string; label: string; name: string; file: string; line: number }> {
  const q = raw.trim();
  const normalizedId = q.includes('#') ? q : q.includes(':') ? q.replace(':', '#') : undefined;
  const out: Array<{ id: string; label: string; name: string; file: string; line: number }> = [];
  for (const record of map.files) {
    if (!includeTests && isTestFile(record.path)) continue;
    const visit = (sym: SymbolNode, owner?: string) => {
      const label = owner ? `${owner}.${sym.name}` : sym.name;
      const id = `${record.path}#${label}`;
      if (id === normalizedId || label === q || sym.name === q || (normalizedId && id.endsWith(normalizedId))) {
        out.push({ id, label, name: sym.name, file: record.path, line: sym.lineStart });
      }
      for (const m of sym.members ?? []) visit(m, label);
    };
    for (const s of record.symbols) visit(s);
  }
  return out;
}

/** Upstream impact (callers, entrypoints, type/JSX consumers, and test references reaching `<symbol>`) up to `depth` hops. */
export function impact(map: CodeMap, symbolQuery: string, options: FlowOptions = {}): FlowResult {
  const depth = options.depth ?? 4;
  const includeTests = options.includeTests === true;
  const graph = getFlowGraph(map, includeTests);
  let rootIds: string[];
  try {
    rootIds = resolveRoots(graph, map, symbolQuery);
  } catch (err) {
    if (!(err instanceof UnknownSymbolError)) throw err;
    // Fallback for non-callable symbols (type, interface, enum, variable, DTO) using persisted occurrences
    const targets = findNonCallableTargets(map, symbolQuery, includeTests);
    if (!targets.length) throw err;
    const roots: FlowNode[] = targets.map((t) => ({ id: t.id, label: t.label, file: t.file, line: t.line, children: [] }));
    const seen = new Set<string>();
    const possibleCallers: PossibleCaller[] = [];
    for (const t of targets) {
      for (const occ of lookupOccurrences(map, t.name, { includeTests, excludeFile: t.file, excludeLine: t.line })) {
        const key = `${occ.file}:${occ.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        possibleCallers.push({ label: `[${occ.kind}] ${t.name}`, file: occ.file, line: occ.line });
      }
    }
    return withCoverage({ query: symbolQuery, direction: 'upstream', depth, roots, ...(possibleCallers.length ? { possibleCallers } : {}) }, map);
  }
  const roots = rootIds.map((id) => graph.buildTree(id, 'upstream', depth, new Set()));
  const possibleCallers = graph.possibleCallers(rootIds);

  // When `includeTests` is requested, also surface JS/TS unit-test occurrences (calls inside describe/it/test callbacks)
  if (includeTests) {
    const existingKeys = new Set(possibleCallers.map((c) => `${c.file}:${c.line}`));
    for (const id of rootIds) {
      const target = graph.callables.get(id);
      if (!target) continue;
      for (const occ of lookupOccurrences(map, target.symbol.name, { includeTests: true, excludeFile: target.file, excludeLine: target.line })) {
        if (!isTestFile(occ.file)) continue;
        const key = `${occ.file}:${occ.line}`;
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        possibleCallers.push({ label: `[test ${occ.kind}]`, file: occ.file, line: occ.line });
      }
    }
  }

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
