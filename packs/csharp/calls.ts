import type { Node } from 'web-tree-sitter';
import type { CallKind, CallSite } from '../../src/model.js';
import { cleanTypeName, dedupeCalls, detectBoundary, isNoiseCall, LocalTypes, type DeclaredNames } from '../../src/packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Static call and MediatR/async wiring extraction for C#. */

const MEDIATR_METHODS = new Set(['Send', 'Publish']);
const QUEUE_METHODS = new Set(['Enqueue', 'Schedule', 'QueueBackgroundWorkItem', 'SendMessageAsync']);

function extractPrimaryConstructorTypes(root: Node, containers: Declared[]): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  for (const c of containers) result.set(`${c.start}:${c.end}`, new Map());
  const walk = (node: Node): void => {
    if (node.type === 'class_declaration' || node.type === 'struct_declaration' || node.type === 'record_declaration') {
      const map = result.get(`${node.startIndex}:${node.endIndex}`);
      const params = node.childForFieldName('parameters');
      if (map && params) {
        for (const p of params.namedChildren) {
          if (p?.type !== 'parameter') continue;
          const name = p.childForFieldName('name')?.text;
          const type = cleanTypeName(p.childForFieldName('type')?.text);
          if (name && type) map.set(name, type);
        }
      }
    }
    for (const ch of node.children) if (ch) walk(ch);
  };
  walk(root);
  return result;
}

function buildOwnerFieldTypes(items: Declared[], root: Node): Map<string, Map<string, string>> {
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  const result = extractPrimaryConstructorTypes(root, containers);
  for (const c of containers) {
    const types = result.get(`${c.start}:${c.end}`) ?? new Map<string, string>();
    for (const m of items) {
      if (m.start > c.start && m.end <= c.end && (m.kind === 'field' || m.kind === 'getter')) {
        const t = cleanTypeName(m.type);
        if (t) types.set(m.name, t);
      }
    }
    result.set(`${c.start}:${c.end}`, types);
  }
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

function firstNewObjectType(argsNode: Node | null | undefined): string | undefined {
  const firstArg = argsNode?.namedChildren.find((c): c is Node => c?.type === 'argument');
  const expr = firstArg?.namedChildren[firstArg.namedChildren.length - 1];
  if (expr?.type === 'object_creation_expression') {
    return cleanTypeName(expr.childForFieldName('type')?.text);
  }
  return undefined;
}

const CLOSURES = new Set(['lambda_expression', 'anonymous_method_expression', 'local_function_statement']);

/** Parameters, `Store s = ...`, `var s = new Store()` and `foreach (Store s in ...)`. */
function declaredNames(node: Node): DeclaredNames {
  if (node.type === 'implicit_parameter') return [[node.text, undefined]];
  const type = node.childForFieldName('type')?.text;
  if (node.type === 'parameter') return [[node.childForFieldName('name')?.text, type]];
  if (node.type === 'foreach_statement') return [[node.childForFieldName('left')?.text, type]];
  if (node.type !== 'variable_declaration') return [];
  return node.namedChildren.filter((c) => c?.type === 'variable_declarator').map((c) => {
    const created = c!.namedChildren.find((v) => v?.type === 'object_creation_expression')?.childForFieldName('type')?.text;
    return [c!.childForFieldName('name')?.text, type === 'var' ? created : type];
  });
}

function extractCallsInRange(
  root: Node,
  start: number,
  end: number,
  ownerName: string | undefined,
  fieldTypes: Map<string, string>,
  locals: LocalTypes,
): CallSite[] {
  const sites: CallSite[] = [];
  const walk = (node: Node): void => {
    if (node.endIndex <= start || node.startIndex >= end) return;
    if (node.type === 'invocation_expression' && node.startIndex >= start && node.endIndex <= end) {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      const line = node.startPosition.row + 1;
      if (fn?.type === 'member_access_expression') {
        const rawMethod = fn.childForFieldName('name')?.text ?? '';
        const method = rawMethod.replace(/<.*$/s, '');
        const expr = fn.childForFieldName('expression');
        if (method && expr) {
          let receiver: string | undefined;
          let receiverType: string | undefined;
          let isThisMember = false;
          let isLocal = false;
          const callee = `${expr.text}.${method}`;
          if (expr.type === 'this_expression' || expr.text === 'this') {
            receiver = 'this';
            receiverType = ownerName;
            isThisMember = true;
          } else if (expr.type === 'member_access_expression' && (expr.childForFieldName('expression')?.text === 'this')) {
            receiver = expr.childForFieldName('name')?.text;
            receiverType = receiver ? fieldTypes.get(receiver) : undefined;
            isThisMember = true;
          } else if (expr.type === 'identifier') {
            receiver = expr.text;
            const local = locals.at(receiver, expr.startIndex);
            receiverType = local ? local.type : fieldTypes.get(receiver);
            isLocal = !!local;
            isThisMember = receiver.startsWith('_') || receiverType !== undefined;
          } else if (expr.type === 'member_access_expression') {
            receiver = expr.childForFieldName('name')?.text;
          }

          if (receiver && !isNoiseCall(receiver, receiverType, method, isThisMember)) {
            let kind: CallKind = 'calls';
            let targetKey: string | undefined;
            if (MEDIATR_METHODS.has(method) && /mediator|sender|publisher/i.test(receiverType ?? receiver)) {
              const cmd = firstNewObjectType(args);
              if (cmd) { kind = 'sends'; targetKey = cmd; }
            } else if (QUEUE_METHODS.has(method)) {
              const firstStr = args?.namedChildren[0]?.text.replace(/^@?"|"$/g, '');
              if (firstStr && firstStr.length < 80) { kind = 'queues'; targetKey = firstStr; }
            }
            const boundary = detectBoundary(kind, receiver, receiverType, method);
            sites.push({
              callee,
              receiver,
              ...(receiverType ? { receiverType } : {}),
              ...(isLocal && !receiverType ? { local: true as const } : {}),
              method,
              line,
              kind,
              ...(targetKey ? { targetKey } : {}),
              ...(boundary ? { boundary } : {}),
            });
          }
        }
      } else if (fn?.type === 'identifier' || fn?.type === 'generic_name') {
        const method = fn.text.replace(/<.*$/s, '');
        if (!isNoiseCall(undefined, undefined, method, false)) {
          const boundary = detectBoundary('calls', undefined, undefined, method);
          sites.push({
            callee: method,
            method,
            line,
            kind: 'calls',
            ...(boundary ? { boundary } : {}),
          });
        }
      }
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return dedupeCalls(sites);
}

/** Attaches static `calls` sites to callable C# declarations. */
export function withCSharpCalls(items: Declared[], root: Node): Declared[] {
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  const fieldTypeMaps = buildOwnerFieldTypes(items, root);
  return items.map((item) => {
    if (!FUNCTION_KINDS.has(item.kind)) return item;
    const owner = enclosingContainer(item, containers);
    const fieldTypes = owner ? (fieldTypeMaps.get(`${owner.start}:${owner.end}`) ?? new Map()) : new Map();
    const calls = extractCallsInRange(root, item.start, item.end, owner?.name, fieldTypes, new LocalTypes(root, item.start, item.end, CLOSURES, declaredNames));
    return calls.length ? { ...item, calls } : item;
  });
}
