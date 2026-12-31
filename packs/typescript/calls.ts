import type { Node } from 'web-tree-sitter';
import type { CallKind, CallSite } from '../../src/model.js';
import { chainedCall, cleanTypeName, dedupeCalls, detectBoundary, isNoiseCall, LocalTypes, type DeclaredNames } from '../../src/packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Static call and async/indirect wiring extraction for TypeScript/JavaScript. */

interface ImportedName {
  specifier: string;
  /** Original exported name when imported under an alias (`import { Orig as Local }`). */
  originalName?: string;
  /** `import * as name`: the name stands for a module, not for a class or value. */
  isNamespace: boolean;
}

/** The import each imported name goes through, including namespace, aliased named, and default imports. */
function importedNames(root: Node): Map<string, ImportedName> {
  const names = new Map<string, ImportedName>();
  for (const statement of root.namedChildren) {
    if (statement?.type !== 'import_statement') continue;
    const specifier = statement.childForFieldName('source')?.namedChildren.find((c) => c?.type === 'string_fragment')?.text;
    const clause = statement.namedChildren.find((c) => c?.type === 'import_clause');
    if (!specifier || !clause) continue;
    for (const part of clause.namedChildren) {
      if (part?.type === 'identifier') {
        names.set(part.text, { specifier, isNamespace: false });
      } else if (part?.type === 'namespace_import') {
        const name = part.namedChildren.find((c) => c?.type === 'identifier')?.text;
        if (name) names.set(name, { specifier, isNamespace: true });
      } else if (part?.type === 'named_imports') {
        for (const item of part.namedChildren) {
          if (item?.type !== 'import_specifier') continue;
          const orig = item.childForFieldName('name')?.text;
          const alias = item.childForFieldName('alias')?.text;
          if (orig) names.set(alias ?? orig, { specifier, ...(alias && orig !== 'default' ? { originalName: orig } : {}), isNamespace: false });
        }
      }
    }
  }
  return names;
}

const EVENT_METHODS = new Set(['emit', 'emitAsync', 'dispatch', 'publish']);
const QUEUE_METHODS = new Set(['queue', 'queueAll', 'enqueue', 'add', 'addBulk', 'schedule']);

function unquote(text: string): string {
  return text.replace(/^['"`]|['"`]$/g, '').trim();
}

function extractKeyArg(argsNode: Node | null | undefined): string | undefined {
  const args = argsNode?.namedChildren ?? [];
  const first = args[0];
  if (!first) return undefined;
  if (first.type === 'string' || first.type === 'template_string') return unquote(first.text);
  if (first.type === 'identifier' || first.type === 'member_expression') return first.text;
  if (first.type === 'object') {
    for (const pair of first.namedChildren) {
      if (pair?.type !== 'pair') continue;
      const key = pair.childForFieldName('key')?.text;
      if (key === 'name' || key === 'event' || key === 'job' || key === 'queue') {
        const val = pair.childForFieldName('value');
        if (val) return unquote(val.text);
      }
    }
  }
  if (first.type === 'array' && first.namedChildren[0]?.type === 'object') {
    for (const pair of first.namedChildren[0].namedChildren) {
      if (pair?.type !== 'pair') continue;
      const key = pair.childForFieldName('key')?.text;
      if (key === 'name' || key === 'job') {
        const val = pair.childForFieldName('value');
        if (val) return unquote(val.text);
      }
    }
  }
  return undefined;
}

/** Collects `fieldName -> TypeName` from class fields/constructor parameter properties and `new Foo()` initializers. */
function buildOwnerFieldTypes(items: Declared[], root: Node): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  for (const c of containers) {
    const types = new Map<string, string>();
    for (const m of items) {
      if (m.start > c.start && m.end <= c.end && (m.kind === 'field' || m.kind === 'getter')) {
        const t = cleanTypeName(m.type);
        if (t) types.set(m.name, t);
      }
    }
    result.set(`${c.start}:${c.end}`, types);
  }
  // Also infer `field = new Foo()` from public_field_definition nodes
  const walk = (node: Node): void => {
    if (node.type === 'public_field_definition') {
      const name = node.childForFieldName('name')?.text;
      const val = node.childForFieldName('value');
      if (name && val?.type === 'new_expression') {
        const ctor = val.childForFieldName('constructor')?.text;
        const clean = cleanTypeName(ctor);
        if (clean) {
          for (const c of containers) {
            if (node.startIndex > c.start && node.endIndex <= c.end) {
              const map = result.get(`${c.start}:${c.end}`)!;
              if (!map.has(name)) map.set(name, clean);
            }
          }
        }
      }
    }
    for (const ch of node.children) if (ch) walk(ch);
  };
  walk(root);
  return result;
}

function enclosingContainer(item: Declared, containers: Declared[]): Declared | undefined {
  let best: Declared | undefined;
  for (const c of containers) {
    if (item.start > c.start && item.end <= c.end) {
      if (!best || c.start > best.start) best = c;
    }
  }
  return best;
}

/** The class in `Container.get(Store)` or `moduleRef.get(Store)`. */
function containerClass(call: Node): string | undefined {
  const args = call.childForFieldName('arguments')?.namedChildren ?? [];
  const isGet = call.childForFieldName('function')?.childForFieldName('property')?.text === 'get';
  return isGet && args[0]?.type === 'identifier' && /^[A-Z]/.test(args[0].text) ? args[0].text : undefined;
}

const CLOSURES = new Set(['arrow_function', 'function_expression', 'function_declaration', 'generator_function', 'generator_function_declaration', 'method_definition']);

/** Parameters, `const s: Store = ...` and `const s = new Store()`. */
function declaredNames(node: Node): DeclaredNames {
  if (node.type === 'arrow_function') return [[node.childForFieldName('parameter')?.text, undefined]];
  if (node.type === 'shorthand_property_identifier_pattern') return [[node.text, undefined]];
  if (node.type === 'for_in_statement') return [[node.childForFieldName('left')?.text, undefined]];
  const isParameter = node.type === 'required_parameter' || node.type === 'optional_parameter';
  if (!isParameter && node.type !== 'variable_declarator') return [];
  const name = node.childForFieldName(isParameter ? 'pattern' : 'name');
  if (name?.type !== 'identifier') return [];
  const value = node.childForFieldName('value');
  const type = node.childForFieldName('type')?.text.replace(/^:\s*/, '');
  return [[name.text, type ?? (value?.type === 'new_expression' ? value.childForFieldName('constructor')?.text : undefined)]];
}

function extractCallsInRange(
  root: Node,
  start: number,
  end: number,
  ownerName: string | undefined,
  fieldTypes: Map<string, string>,
  imported: Map<string, ImportedName>,
  locals: LocalTypes,
  ownTypes: Set<string>,
): CallSite[] {
  const sites: CallSite[] = [];
  const walk = (node: Node): void => {
    if (node.endIndex <= start || node.startIndex >= end) return;
    if (node.type === 'call_expression' && node.startIndex >= start && node.endIndex <= end) {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      const line = node.startPosition.row + 1;
      if (fn?.type === 'member_expression') {
        const method = fn.childForFieldName('property')?.text ?? '';
        const obj = fn.childForFieldName('object');
        if (method && obj) {
          let receiver: string | undefined;
          let receiverType: string | undefined;
          let isThisMember = false;
          let local: ReturnType<LocalTypes['at']>;
          let callee = `${obj.text}.${method}`;
          if (obj.type === 'this') {
            receiver = 'this';
            receiverType = ownerName;
            isThisMember = true;
          } else if (obj.type === 'member_expression' && obj.childForFieldName('object')?.type === 'this') {
            receiver = obj.childForFieldName('property')?.text;
            receiverType = receiver ? fieldTypes.get(receiver) : undefined;
            isThisMember = true;
          } else if (obj.type === 'identifier') {
            receiver = obj.text;
            local = locals.at(receiver, obj.startIndex);
            // Any other type is a global one (`Request`): a project class of that name may be another.
            if (local?.type) {
              if (ownTypes.has(local.type)) receiverType = local.type;
              else if (imported.has(local.type)) receiverType = imported.get(local.type)!.originalName ?? local.type;
            }
          } else if (obj.type === 'member_expression') {
            receiver = obj.childForFieldName('property')?.text;
            callee = `${obj.text}.${method}`;
          }

          // `Container.get(Store).save()`: the container returns an instance of the class it is asked for.
          const asked = obj.type === 'call_expression' ? containerClass(obj) : undefined;
          const askedImp = asked ? imported.get(asked) : undefined;
          if (asked && askedImp) {
            const resolvedClass = askedImp.originalName ?? asked;
            sites.push({ callee: `${asked}.${method}`, receiver: asked, receiverType: resolvedClass, method, line, kind: 'calls', via: askedImp.specifier });
          } else if (obj.type === 'call_expression') {
            const site = chainedCall(obj.childForFieldName('function')?.childForFieldName('property')?.text ?? '', method, line);
            if (site) sites.push(site);
          }

          if (receiver && !isNoiseCall(receiver, receiverType, method, isThisMember)) {
            let kind: CallKind = 'calls';
            let targetKey: string | undefined;
            if (EVENT_METHODS.has(method) && /event|bus|emitter/i.test(receiverType ?? receiver)) {
              const key = extractKeyArg(args);
              if (key) { kind = 'emits'; targetKey = key; }
            } else if ((method === 'create' || method === 'schedule') && /^events?$/i.test(receiverType ?? receiver)) {
              const key = extractKeyArg(args);
              if (key) { kind = 'emits'; targetKey = key; }
            } else if (EVENT_METHODS.has(method) && method === 'emit') {
              const key = extractKeyArg(args);
              if (key) { kind = 'emits'; targetKey = key; }
            } else if (QUEUE_METHODS.has(method) && /job|queue|bull|worker/i.test(receiverType ?? receiver)) {
              const key = extractKeyArg(args);
              if (key) { kind = 'queues'; targetKey = key; }
            }
            const boundary = detectBoundary(kind, receiver, receiverType, method);
            const importedLookupName = local ? local.type : receiverType ? undefined : receiver;
            const source = kind === 'calls' && obj.type === 'identifier' && importedLookupName ? imported.get(importedLookupName) : undefined;
            const via = source?.specifier;
            // A named or default import is a class or value, never a module: the graph must not look for a top-level function in it.
            if (source && !source.isNamespace) receiverType = source.originalName ?? importedLookupName;
            sites.push({
              callee,
              receiver,
              ...(receiverType ? { receiverType } : {}),
              // A class member always needs `this.` in TypeScript.
              ...(ownerName && obj.type === 'identifier' && !receiverType ? { local: true as const } : {}),
              method,
              line,
              kind,
              ...(targetKey ? { targetKey } : {}),
              ...(boundary ? { boundary } : {}),
              ...(via ? { via } : {}),
            });
          }
        }
      } else if (fn?.type === 'identifier') {
        const method = fn.text;
        if (!isNoiseCall(undefined, undefined, method, false)) {
          const boundary = detectBoundary('calls', undefined, undefined, method);
          const source = imported.get(method);
          const via = source?.specifier;
          const targetMethod = source?.originalName ?? method;
          sites.push({
            callee: method,
            method: targetMethod,
            line,
            kind: 'calls',
            ...(boundary ? { boundary } : {}),
            ...(via ? { via } : {}),
          });
        }
      }
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return dedupeCalls(sites);
}

/** Attaches static `calls` sites to callable TypeScript declarations. */
export function withTypeScriptCalls(items: Declared[], root: Node): Declared[] {
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  const fieldTypeMaps = buildOwnerFieldTypes(items, root);
  const imported = importedNames(root);
  const ownTypes = new Set(containers.map((c) => c.name));
  return items.map((item) => {
    if (!FUNCTION_KINDS.has(item.kind)) return item;
    const owner = enclosingContainer(item, containers);
    const fieldTypes = owner ? (fieldTypeMaps.get(`${owner.start}:${owner.end}`) ?? new Map()) : new Map();
    const calls = extractCallsInRange(root, item.start, item.end, owner?.name, fieldTypes, imported, new LocalTypes(root, item.start, item.end, CLOSURES, declaredNames), ownTypes);
    return calls.length ? { ...item, calls } : item;
  });
}
