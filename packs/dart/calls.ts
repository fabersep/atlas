import type { Node } from 'web-tree-sitter';
import type { CallSite } from '../../src/model.js';
import { chainedCall, cleanTypeName, dedupeCalls, detectBoundary, isNoiseCall, localTypes, type LocalTypes } from '../../src/packs/calls.js';
import { CONTAINER_KINDS, FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Static call extraction for Dart/Flutter. */

function buildOwnerFieldTypes(items: Declared[]): Map<string, Map<string, string>> {
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  const result = new Map<string, Map<string, string>>();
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

function selectorMemberName(selector: Node): string | undefined {
  for (const c of selector.namedChildren) {
    if (c?.type === 'unconditional_assignable_selector' || c?.type === 'conditional_assignable_selector') {
      const id = c.namedChildren.find((n) => n?.type === 'identifier');
      if (id) return id.text;
    }
  }
  return undefined;
}

function isCallSelector(selector: Node): boolean {
  return selector.namedChildren.some((c) => c?.type === 'argument_part');
}

const DECLARING = new Set(['formal_parameter', 'initialized_variable_definition', 'for_loop_parts']);

/** Parameters, `Store s = ...`, `for (final Store s in ...)` and `final s = Store()`, whose call starts with a capital. */
function declaredNames(node: Node): Array<[string | undefined, string | undefined]> {
  if (!DECLARING.has(node.type)) return [];
  const name = node.childForFieldName('name')?.text;
  const type = node.namedChildren.find((c) => c?.type === 'type_identifier')?.text;
  if (type) return [[name, type]];
  const value = node.namedChildren.filter((_, i) => node.fieldNameForNamedChild(i) === 'value');
  const created = value.length === 2 && value[0]?.type === 'identifier' && value[1] && isCallSelector(value[1]) ? value[0].text : undefined;
  return [[name, created && /^_?[A-Z]/.test(created) ? created : undefined]];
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
    const children = node.namedChildren.filter((c): c is Node => !!c);
    for (let i = 0; i < children.length; i++) {
      const head = children[i];
      if (head.startIndex < start || head.endIndex > end) continue;
      if (head.type !== 'identifier' && head.type !== 'this') continue;
      // Look ahead for consecutive `selector` siblings
      const chain: string[] = [head.text];
      let j = i + 1;
      while (j < children.length && children[j].type === 'selector') {
        const sel = children[j];
        if (isCallSelector(sel)) {
          const line = head.startPosition.row + 1;
          if (chain.length === 1) {
            const method = chain[0];
            if (method !== 'this' && !isNoiseCall(undefined, undefined, method, false)) {
              const boundary = detectBoundary('calls', undefined, undefined, method);
              sites.push({ callee: method, method, line, kind: 'calls', ...(boundary ? { boundary } : {}) });
            }
          } else {
            const method = chain[chain.length - 1];
            let receiver: string;
            let receiverType: string | undefined;
            let isThisMember = false;
            if (chain[0] === 'this' && chain.length === 2) {
              receiver = 'this';
              receiverType = ownerName;
              isThisMember = true;
            } else if (chain[0] === 'this' && chain.length >= 3) {
              receiver = chain[1];
              receiverType = fieldTypes.get(receiver);
              isThisMember = true;
            } else {
              receiver = chain[chain.length - 2];
              receiverType = chain.length === 2 && locals.has(receiver) ? locals.get(receiver) : fieldTypes.get(receiver);
              isThisMember = receiver.startsWith('_') || receiverType !== undefined;
            }
            if (!isNoiseCall(receiver, receiverType, method, isThisMember)) {
              const boundary = detectBoundary('calls', receiver, receiverType, method);
              sites.push({
                callee: chain.join('.'),
                receiver,
                ...(receiverType ? { receiverType } : {}),
                method,
                line,
                kind: 'calls',
                ...(boundary ? { boundary } : {}),
              });
            }
          }
          // `ref.read(x).saveName()`: the calls on the result of this one.
          let last: string | undefined;
          for (let k = j + 1; k < children.length && children[k].type === 'selector'; k++) {
            if (!isCallSelector(children[k])) last = selectorMemberName(children[k]);
            else if (last) {
              const site = chainedCall(chain[chain.length - 1], last, children[k].startPosition.row + 1);
              if (site) sites.push(site);
              last = undefined;
            }
          }
          break;
        }
        const member = selectorMemberName(sel);
        if (!member) break;
        chain.push(member);
        j++;
      }
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return dedupeCalls(sites);
}

/** Attaches static `calls` sites to callable Dart declarations. */
export function withDartCalls(items: Declared[], root: Node): Declared[] {
  const containers = items.filter((d) => CONTAINER_KINDS.has(d.kind));
  const fieldTypeMaps = buildOwnerFieldTypes(items);
  return items.map((item) => {
    if (!FUNCTION_KINDS.has(item.kind)) return item;
    const owner = enclosingContainer(item, containers);
    const fieldTypes = owner ? (fieldTypeMaps.get(`${owner.start}:${owner.end}`) ?? new Map()) : new Map();
    const calls = extractCallsInRange(root, item.start, item.end, owner?.name, fieldTypes, localTypes(root, item.start, item.end, declaredNames));
    return calls.length ? { ...item, calls } : item;
  });
}
