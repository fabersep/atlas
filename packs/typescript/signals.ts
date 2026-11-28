import type { Node } from 'web-tree-sitter';
import type { RoleTag } from '../../src/model.js';
import { FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Deterministic AST signals for TypeScript/JavaScript: decorator entrypoints, thrown exceptions, and AST role hints. */

const HTTP_METHOD_DECORATORS: Record<string, string> = {
  Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE',
  Head: 'HEAD', Options: 'OPTIONS', All: 'ALL',
};
const EVENT_DECORATORS = new Set(['OnEvent', 'EventPattern', 'SubscribeMessage', 'MessagePattern']);
const JOB_DECORATORS = new Set(['OnJob', 'Process', 'Processor']);
const CRON_DECORATORS = new Set(['Cron', 'Interval', 'Timeout']);
const AUTH_DECORATORS = new Set(['UseGuards', 'Auth', 'Authenticated', 'AdminRoute', 'Roles', 'PublicRoute', 'SharedLinkRoute', 'Permission']);
const DB_DECORATORS = new Set(['Entity', 'InjectRepository', 'InjectDataSource', 'InjectModel', 'Table']);

interface DecoratorInfo {
  name: string;
  arg?: string;
}

function unquote(text: string): string {
  return text.replace(/^['"`]|['"`]$/g, '').trim();
}

/** Extracts a concise string/identifier value from a decorator's first argument (string, enum member, or `{ name: ... }`). */
function firstDecoratorArg(call: Node): string | undefined {
  const args = call.childForFieldName('arguments')?.namedChildren ?? [];
  const first = args[0];
  if (!first) return undefined;
  if (first.type === 'string' || first.type === 'template_string') return unquote(first.text);
  if (first.type === 'identifier' || first.type === 'member_expression') return first.text;
  if (first.type === 'object') {
    for (const pair of first.namedChildren) {
      if (pair?.type !== 'pair') continue;
      const key = pair.childForFieldName('key')?.text;
      if (key === 'name' || key === 'event' || key === 'path' || key === 'queue') {
        const val = pair.childForFieldName('value');
        if (val) return unquote(val.text);
      }
    }
  }
  return undefined;
}

function parseDecorator(node: Node): DecoratorInfo | undefined {
  const expr = node.namedChildren[0];
  if (!expr) return undefined;
  if (expr.type === 'call_expression') {
    const fn = expr.childForFieldName('function');
    const name = fn?.type === 'member_expression' ? fn.childForFieldName('property')?.text : fn?.text;
    return name ? { name, arg: firstDecoratorArg(expr) } : undefined;
  }
  if (expr.type === 'identifier') return { name: expr.text };
  if (expr.type === 'member_expression') {
    const prop = expr.childForFieldName('property')?.text;
    return prop ? { name: prop } : undefined;
  }
  return undefined;
}

/** Collects decorators attached to a class/method node (either as children, parent export_statement children, or preceding class_body siblings). */
function decoratorsOf(node: Node): DecoratorInfo[] {
  const raw: Node[] = [];
  if (node.parent?.type === 'export_statement') {
    for (const c of node.parent.children) {
      if (c?.type === 'decorator') raw.push(c);
    }
  }
  for (const c of node.children) {
    if (c?.type === 'decorator') raw.push(c);
  }
  if (node.parent?.type === 'class_body') {
    const preceding: Node[] = [];
    let prev = node.previousSibling;
    while (prev && (prev.type === 'decorator' || prev.type === 'comment')) {
      if (prev.type === 'decorator') preceding.push(prev);
      prev = prev.previousSibling;
    }
    raw.push(...preceding.reverse());
  }
  return raw.map(parseDecorator).filter((d): d is DecoratorInfo => !!d);
}

function entrypointsFromDecorators(decs: DecoratorInfo[]): string[] {
  const out: string[] = [];
  for (const d of decs) {
    if (d.name in HTTP_METHOD_DECORATORS) {
      const verb = HTTP_METHOD_DECORATORS[d.name];
      const route = d.arg ? (d.arg.startsWith('/') ? d.arg : `/${d.arg}`) : '/';
      out.push(`${verb} ${route}`);
    } else if (d.name === 'Controller') {
      out.push(d.arg ? `route:${d.arg}` : 'route:/');
    } else if (EVENT_DECORATORS.has(d.name)) {
      out.push(d.arg ? `event:${d.arg}` : `event:${d.name}`);
    } else if (JOB_DECORATORS.has(d.name)) {
      out.push(d.arg ? `job:${d.arg}` : `job:${d.name}`);
    } else if (CRON_DECORATORS.has(d.name)) {
      out.push(d.arg ? `cron:${d.arg}` : `cron:${d.name}`);
    }
  }
  return [...new Set(out)];
}

/** Collects exception/error names from `throw new X(...)` statements inside a node's range. */
function throwsIn(root: Node, start: number, end: number): string[] {
  const found = new Set<string>();
  const walk = (node: Node): void => {
    if (node.endIndex <= start || node.startIndex >= end) return;
    if (node.type === 'throw_statement' && node.startIndex >= start && node.endIndex <= end) {
      const expr = node.namedChildren[0];
      if (expr?.type === 'new_expression') {
        const ctor = expr.childForFieldName('constructor');
        if (ctor) {
          const name = ctor.type === 'member_expression' ? ctor.childForFieldName('property')?.text : ctor.text;
          if (name) found.add(name);
        }
      }
      return;
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return [...found];
}

/** Index declaration AST nodes by their byte range so we can inspect their decorators. */
function indexNodesByRange(root: Node): Map<string, Node> {
  const byRange = new Map<string, Node>();
  const walk = (node: Node): void => {
    if (
      node.type === 'class_declaration' || node.type === 'abstract_class_declaration' ||
      node.type === 'method_definition' || node.type === 'public_field_definition'
    ) {
      byRange.set(`${node.startIndex}:${node.endIndex}`, node);
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return byRange;
}

const EVENT_ARRAY_FIELDS = new Set(['applicableEvents', 'events', 'subscribedEvents', 'handledEvents']);
const EVENT_HANDLER_METHODS = new Set(['onEvent', 'handle', 'handleEvent', 'perform', 'process', 'run', 'execute']);

/** Extracts event name literals from an array (`["users.suspend", ...]`), `as const`, or `new Set([...])`. */
function extractEventArrayLiterals(node: Node | null | undefined): string[] {
  if (!node) return [];
  let target: Node | null = node;
  while (target && (target.type === 'as_expression' || target.type === 'satisfies_expression' || target.type === 'parenthesized_expression')) {
    target = target.namedChildren[0] ?? null;
  }
  if (!target) return [];
  if (target.type === 'new_expression') {
    const args = target.childForFieldName('arguments')?.namedChildren ?? [];
    return extractEventArrayLiterals(args[0]);
  }
  if (target.type !== 'array') return [];
  const out: string[] = [];
  for (const elem of target.namedChildren) {
    if (!elem) continue;
    if (elem.type === 'string' || (elem.type === 'template_string' && !elem.text.includes('${'))) {
      const val = unquote(elem.text);
      if (val && val !== '*') out.push(`event:${val}`);
    } else if (elem.type === 'member_expression') {
      out.push(`event:${elem.text}`);
    }
  }
  return [...new Set(out)];
}

/** Collects `event:<name>` entrypoints from `static applicableEvents = [...]` (or similar) fields on a class node. */
function classApplicableEventEntrypoints(classNode: Node): string[] {
  const body = classNode.childForFieldName('body');
  if (!body) return [];
  const out: string[] = [];
  for (const child of body.namedChildren) {
    if (!child || child.type !== 'public_field_definition') continue;
    const fieldName = child.childForFieldName('name')?.text;
    if (!fieldName || !EVENT_ARRAY_FIELDS.has(fieldName)) continue;
    out.push(...extractEventArrayLiterals(child.childForFieldName('value')));
  }
  return [...new Set(out)];
}

/** Collects `event:<name>` entrypoints from `switch (event.name) { case "users.suspend": ... }` inside a callable range. */
function switchEventEntrypointsIn(root: Node, start: number, end: number): string[] {
  const found = new Set<string>();
  const walk = (node: Node): void => {
    if (node.endIndex <= start || node.startIndex >= end) return;
    if (node.type === 'switch_statement' && node.startIndex >= start && node.endIndex <= end) {
      const cond = node.childForFieldName('value')?.text ?? '';
      if (/\bevent(?:\.name|\.type|Name|Type)?\b/i.test(cond)) {
        const body = node.childForFieldName('body');
        for (const clause of body?.namedChildren ?? []) {
          if (!clause || clause.type !== 'switch_case') continue;
          const val = clause.childForFieldName('value');
          if (!val) continue;
          if (val.type === 'string' || (val.type === 'template_string' && !val.text.includes('${'))) {
            const name = unquote(val.text);
            if (name) found.add(`event:${name}`);
          } else if (val.type === 'member_expression') {
            found.add(`event:${val.text}`);
          }
        }
      }
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return [...found];
}

/** Attaches `entrypoints` and `throws` signals to declared TypeScript symbols. */
export function withTypeScriptSignals(items: Declared[], root: Node): Declared[] {
  const byRange = indexNodesByRange(root);
  // Pre-collect class-level `applicableEvents` so we can attach them to both the class and its handler method(s).
  const classEvents = new Map<Declared, string[]>();
  for (const item of items) {
    if (item.kind !== 'class') continue;
    const astNode = byRange.get(`${item.start}:${item.end}`);
    if (!astNode) continue;
    const evs = classApplicableEventEntrypoints(astNode);
    if (evs.length) classEvents.set(item, evs);
  }

  return items.map((item) => {
    const astNode = byRange.get(`${item.start}:${item.end}`);
    const entrypoints = new Set<string>(astNode ? entrypointsFromDecorators(decoratorsOf(astNode)) : []);
    if (item.kind === 'class') {
      for (const ev of classEvents.get(item) ?? []) entrypoints.add(ev);
    }
    if (FUNCTION_KINDS.has(item.kind)) {
      for (const ev of switchEventEntrypointsIn(root, item.start, item.end)) entrypoints.add(ev);
      if (EVENT_HANDLER_METHODS.has(item.name)) {
        for (const [cls, evs] of classEvents) {
          if (item.start > cls.start && item.end <= cls.end) {
            for (const ev of evs) entrypoints.add(ev);
          }
        }
      }
    }
    const throws = FUNCTION_KINDS.has(item.kind) ? throwsIn(root, item.start, item.end) : [];
    const epList = [...entrypoints];
    return {
      ...item,
      ...(epList.length ? { entrypoints: epList } : {}),
      ...(throws.length ? { throws } : {}),
    };
  });
}

/** Extracts file-level AST role hints (decorators, JSX, and event-listener patterns) from a TypeScript/TSX tree. */
export function typeScriptAstRoles(root: Node): RoleTag[] {
  const roles = new Set<RoleTag>();
  const walk = (node: Node): void => {
    if (node.type === 'jsx_element' || node.type === 'jsx_self_closing_element') {
      roles.add('ui');
    } else if (node.type === 'public_field_definition') {
      const fieldName = node.childForFieldName('name')?.text;
      if (fieldName && EVENT_ARRAY_FIELDS.has(fieldName) && extractEventArrayLiterals(node.childForFieldName('value')).length > 0) {
        roles.add('event');
      }
    } else if (node.type === 'switch_statement') {
      const cond = node.childForFieldName('value')?.text ?? '';
      if (/\bevent(?:\.name|\.type|Name|Type)?\b/i.test(cond)) {
        roles.add('event');
      }
    } else if (node.type === 'decorator') {
      const dec = parseDecorator(node);
      if (dec) {
        if (dec.name in HTTP_METHOD_DECORATORS || dec.name === 'Controller') roles.add('http');
        else if (EVENT_DECORATORS.has(dec.name)) roles.add('event');
        else if (JOB_DECORATORS.has(dec.name) || CRON_DECORATORS.has(dec.name)) roles.add('job');
        else if (AUTH_DECORATORS.has(dec.name)) roles.add('auth');
        else if (DB_DECORATORS.has(dec.name)) roles.add('db');
      }
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return [...roles];
}
