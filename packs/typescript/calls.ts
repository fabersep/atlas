import type { Node } from 'web-tree-sitter';
import type { CallKind, CallSite } from '../../src/model.js';
import { cleanTypeName, dedupeCalls, detectBoundary, isNoiseCall } from '../../src/packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Static call and async/indirect wiring extraction for TypeScript/JavaScript. */

interface ImportedName {
  specifier: string;
  /** `import * as name`: the name stands for a module, not for a class or value. */
  isNamespace: boolean;
}

/** The import each imported name goes through; names imported under another name or as the default are left out. */
function importedNames(root: Node): Map<string, ImportedName> {
  const names = new Map<string, ImportedName>();
  for (const statement of root.namedChildren) {
    if (statement?.type !== 'import_statement') continue;
    const specifier = statement.childForFieldName('source')?.namedChildren.find((c) => c?.type === 'string_fragment')?.text;
    const clause = statement.namedChildren.find((c) => c?.type === 'import_clause');
    if (!specifier || !clause) continue;
    for (const part of clause.namedChildren) {
      if (part?.type === 'namespace_import') {
        const name = part.namedChildren.find((c) => c?.type === 'identifier')?.text;
        if (name) names.set(name, { specifier, isNamespace: true });
      } else if (part?.type === 'named_imports') {
        for (const item of part.namedChildren) {
          if (item?.type === 'import_specifier' && !item.childForFieldName('alias')) names.set(item.childForFieldName('name')!.text, { specifier, isNamespace: false });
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

function extractCallsInRange(
  root: Node,
  start: number,
  end: number,
  ownerName: string | undefined,
  fieldTypes: Map<string, string>,
  imported: Map<string, ImportedName>,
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
            receiverType = fieldTypes.get(receiver);
          } else if (obj.type === 'member_expression') {
            receiver = obj.childForFieldName('property')?.text;
            callee = `${obj.text}.${method}`;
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
            const source = kind === 'calls' && obj.type === 'identifier' && !receiverType ? imported.get(receiver) : undefined;
            const via = source?.specifier;
            // A named import is a class or value, never a module: the graph must not look for a top-level function in it.
            if (source && !source.isNamespace) receiverType = receiver;
            sites.push({
              callee,
              receiver,
              ...(receiverType ? { receiverType } : {}),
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
          const via = imported.get(method)?.specifier;
          sites.push({
            callee: method,
            method,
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
  return items.map((item) => {
    if (!FUNCTION_KINDS.has(item.kind)) return item;
    const owner = enclosingContainer(item, containers);
    const fieldTypes = owner ? (fieldTypeMaps.get(`${owner.start}:${owner.end}`) ?? new Map()) : new Map();
    const calls = extractCallsInRange(root, item.start, item.end, owner?.name, fieldTypes, imported);
    return calls.length ? { ...item, calls } : item;
  });
}
