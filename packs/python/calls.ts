import type { Node } from 'web-tree-sitter';
import type { CallSite } from '../../src/model.js';
import { dedupeCalls, detectBoundary, isNoiseCall } from '../../src/packs/calls.js';
import { FUNCTION_KINDS } from '../../src/packs/symbols.js';
import { basesOf, decoratorsOf, firstParameter, type Found } from './declarations.js';
import { viaOf, type Binding } from './imports.js';
import { isLibrary, isLibraryClass, knownClass, libraryBoundary, namesIn, type FileNames } from './names.js';
import { isStdlib } from './stdlib.js';
import { entriesOf, isDottedName, keyword, lastPart, plainString } from './syntax.js';
import { constructedClass, descendants, localNames, localTypes, ownNodes, type StatedTypes } from './types.js';

/**
 * Static calls of Python functions. The shared flow graph links a call with a receiver type to that class, and a call
 * without a receiver to a function by name, so a call is given only when the file shows what it reaches.
 */

const QUEUE_METHODS = new Set(['delay', 'apply_async']);

type Target = Omit<CallSite, 'callee' | 'line'>;

/** What one function sees: the file's names, its own variables, and its class. */
interface Scope {
  names: FileNames;
  locals: Set<string>;
  types: Pick<StatedTypes, 'get'>;
  owner?: { name: string; bases: string[]; fields: StatedTypes };
  /** The instance or class parameter of a method. */
  self?: string;
  isClassMethod: boolean;
}

const construction = (type: string, via?: string): Target => ({ receiver: type, receiverType: type, method: '__init__', kind: 'calls', ...(via ? { via } : {}) });

/** A call into a boundary library; `dotted` starts with the library's name. */
function ofLibrary(dotted: string, method: string): Target | undefined {
  const boundary = libraryBoundary(dotted);
  return boundary ? { receiver: dotted.split('.')[0], method, kind: 'calls', boundary } : undefined;
}

function onType(receiver: string, receiverType: string, method: string, via?: string): Target {
  const library = isLibraryClass(receiverType) ? ofLibrary(receiverType, method) : undefined;
  if (library) return library;
  const boundary = detectBoundary('calls', receiver, receiverType, method);
  return { receiver, receiverType, method, kind: 'calls', ...(boundary ? { boundary } : {}), ...(via ? { via } : {}) };
}

/** A receiver of unknown type is worth a line only when the call leaves the project. */
function external(receiver: string, method: string): Target | undefined {
  const boundary = isNoiseCall(receiver, undefined, method, false) ? undefined : detectBoundary('calls', receiver, undefined, method);
  return boundary ? { receiver, method, kind: 'calls', boundary } : undefined;
}

/** The import a class name stands for, when it is imported rather than defined in the file. */
function importedVia(name: string, names: FileNames): string | undefined {
  const binding = names.bindings.get(name);
  return binding?.name !== undefined && !names.classes.has(name) ? binding.specifier : undefined;
}

/** `name(...)` */
function bareCall(name: string, scope: Scope): Target | undefined {
  const { names, locals, owner } = scope;
  if (name === scope.self && scope.isClassMethod && owner) return construction(owner.name);
  if (locals.has(name)) return undefined;
  const binding = names.bindings.get(name);
  const library = binding && ofLibrary(binding.module, binding.name ?? name);
  if (library) return library;
  const type = knownClass(name, names);
  if (type) return construction(type, importedVia(name, names));
  if (binding) {
    const isElsewhere = !!binding.name && !isStdlib(binding.module) && !names.functions.has(binding.name);
    return isElsewhere ? { method: binding.name!, kind: 'calls', via: binding.specifier } : undefined;
  }
  if (names.functions.has(name)) return { method: name, kind: 'calls' };
  return name === 'open' ? { receiver: 'builtins', method: name, kind: 'calls', boundary: 'fs' } : undefined;
}

/** `module.name(...)`, for an imported module or package. */
function moduleCall(binding: Binding, receiver: string, method: string, names: FileNames): Target | undefined {
  const library = ofLibrary(binding.module, method);
  if (library) return library;
  const via = viaOf(binding, receiver);
  const type = knownClass(`${receiver}.${method}`, names);
  if (type) return construction(type, via);
  const outside = external(lastPart(receiver), method);
  if (outside) return outside;
  // The flow graph looks in the imported files, and links nothing when the import leads outside the project.
  const isLinkable = !!via && !isLibrary(binding) && !names.functions.has(method) && !isNoiseCall(receiver, undefined, method, false);
  return isLinkable ? { method, kind: 'calls', via } : undefined;
}

/** `variable.method(...)`, `Class.method(...)` or `module.method(...)`. */
function callOnName(name: string, method: string, scope: Scope): Target | undefined {
  if (name === scope.self && scope.owner) return onType(name, scope.owner.name, method);
  const type = scope.types.get(name);
  if (type) return onType(name, type, method);
  if (scope.locals.has(name)) return external(name, method);
  const known = knownClass(name, scope.names);
  if (known) return onType(known, known, method, importedVia(name, scope.names));
  const binding = scope.names.bindings.get(name);
  return binding ? moduleCall(binding, name, method, scope.names) : external(name, method);
}

/** `self.field.method(...)`, `package.module.method(...)` or `module.Class.method(...)`. */
function callOnAttribute(object: Node, method: string, scope: Scope): Target | undefined {
  const base = object.childForFieldName('object')?.text ?? '';
  const field = object.childForFieldName('attribute')?.text ?? '';
  if (base === scope.self && scope.owner) {
    const type = scope.owner.fields.get(field);
    if (type) return onType(field, type, method);
    // Only a base class can declare a field this class does not; the flow graph looks there.
    const isInherited = scope.owner.bases.length > 0 && !scope.owner.fields.isDeclared(field) && !isNoiseCall(field, undefined, method, true);
    if (!isInherited) return external(field, method);
    const boundary = detectBoundary('calls', field, undefined, method);
    return { receiver: field, method, kind: 'calls', ...(boundary ? { boundary } : {}) };
  }
  const root = object.text.split('.')[0];
  if (scope.locals.has(root)) return external(field, method);
  const type = knownClass(object.text, scope.names);
  const binding = scope.names.bindings.get(root);
  if (type) return onType(type, type, method, binding && viaOf(binding, object.text.split('.').slice(0, -1).join('.')));
  return binding ? moduleCall(binding, object.text, method, scope.names) : external(field, method);
}

/** `super().method(...)` reaches the only base class; `Class(...).method(...)` the constructed one. */
function callOnCall(object: Node, method: string, scope: Scope): Target | undefined {
  if (object.childForFieldName('function')?.text === 'super') {
    const bases = scope.owner?.bases ?? [];
    const base = bases.length === 1 ? knownClass(bases[0], scope.names) : undefined;
    return base ? onType('super', base, method) : undefined;
  }
  const type = constructedClass(object, scope.names);
  return type ? onType(type, type, method) : undefined;
}

/** `task.delay(...)` and `task.apply_async(...)` queue the function `task`; `send_task("name")` queues by name. */
function queuedTask(object: Node, method: string, args: Node | null, { names, locals }: Scope): Target | undefined {
  if (method === 'send_task') {
    const key = plainString(keyword(args, 'name') ?? entriesOf(args)[0]);
    return key ? { receiver: object.text, method, kind: 'queues', targetKey: key, boundary: 'queue' } : undefined;
  }
  if (!QUEUE_METHODS.has(method) || !isDottedName(object.text)) return undefined;
  const parts = object.text.split('.');
  if (locals.has(parts[0])) return undefined;
  const binding = names.bindings.get(parts[0]);
  const key = parts.length > 1 ? binding && parts[parts.length - 1] : binding?.name ?? (names.functions.has(parts[0]) ? parts[0] : undefined);
  return key ? { receiver: parts[parts.length - 1], method, kind: 'queues', targetKey: key, boundary: 'queue' } : undefined;
}

function targetOf(call: Node, scope: Scope): Target | undefined {
  const fn = call.childForFieldName('function');
  if (fn?.type === 'identifier') return bareCall(fn.text, scope);
  const object = fn?.type === 'attribute' ? fn.childForFieldName('object') : undefined;
  if (!fn || !object) return undefined;
  const method = fn.childForFieldName('attribute')?.text ?? '';
  const queued = queuedTask(object, method, call.childForFieldName('arguments'), scope);
  if (queued) return queued;
  if (object.type === 'identifier') return callOnName(object.text, method, scope);
  if (object.type === 'attribute') return callOnAttribute(object, method, scope);
  return object.type === 'call' ? callOnCall(object, method, scope) : undefined;
}

function scopeFor({ node, owner }: Found, fileNames: FileNames, fields: Map<number, StatedTypes>): Scope {
  const names = namesIn(node, fileNames);
  const decorators = decoratorsOf(node).map((d) => d.text);
  const ownFields = owner && fields.get(owner.id);
  return {
    names, locals: localNames(node), types: localTypes(node, names),
    ...(owner && ownFields ? { owner: { name: owner.childForFieldName('name')?.text ?? '', bases: basesOf(owner), fields: ownFields } } : {}),
    ...(owner && !decorators.includes('staticmethod') ? { self: firstParameter(node) } : {}),
    isClassMethod: decorators.includes('classmethod'),
  };
}

/** The scope of a nested function: its own names hide those around it. */
function nestedScope(fn: Node, outer: Scope): Scope {
  const own = localNames(fn);
  const names = namesIn(fn, outer.names);
  const types = localTypes(fn, names);
  return {
    ...outer,
    names,
    locals: new Set([...outer.locals, ...own]),
    types: { get: (name) => (own.has(name) ? types : outer.types).get(name) },
    ...(outer.self && own.has(outer.self) ? { self: undefined } : {}),
  };
}

function siteOf(call: Node, scope: Scope): CallSite[] {
  const target = targetOf(call, scope);
  const callee = (call.childForFieldName('function')?.text ?? '').replace(/\s+/g, ' ');
  return target ? [{ callee, line: call.startPosition.row + 1, ...target }] : [];
}

/** The calls in a function's body, each read in the scope of the innermost function around it. */
function callsIn(fn: Node, scope: Scope, end: number): CallSite[] {
  return ownNodes(fn, 'call', 'function_definition').filter((n) => n.startIndex < end)
    .flatMap((n) => (n.type === 'call' ? siteOf(n, scope) : callsIn(n, nestedScope(n, scope), end)));
}

/** Attaches the static `calls` to every function and method; decorators are not part of the body. */
export function withPythonCalls(found: Found[], names: FileNames, fields: Map<number, StatedTypes>): Found[] {
  return found.map((f) => {
    if (!FUNCTION_KINDS.has(f.item.kind)) return f;
    const scope = scopeFor(f, names, fields);
    const parameters = f.node.childForFieldName('parameters');
    const defaults = parameters ? descendants(parameters, 'call').flatMap((call) => siteOf(call, scope)) : [];
    const calls = [...defaults, ...callsIn(f.node, scope, f.item.end)];
    return calls.length ? { ...f, item: { ...f.item, calls: dedupeCalls(calls) } } : f;
  });
}
