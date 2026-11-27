import type { Node } from 'web-tree-sitter';
import type { RoleTag } from '../../src/model.js';
import { FUNCTION_KINDS, type Declared } from '../../src/packs/symbols.js';

/** Deterministic AST signals for C#: attribute entrypoints, thrown exceptions, and AST role hints. */

const HTTP_ATTRIBUTES: Record<string, string> = {
  HttpGet: 'GET', HttpPost: 'POST', HttpPut: 'PUT', HttpPatch: 'PATCH', HttpDelete: 'DELETE',
  HttpHead: 'HEAD', HttpOptions: 'OPTIONS',
};
const AUTH_ATTRIBUTES = new Set(['Authorize', 'AllowAnonymous']);
const JOB_ATTRIBUTES = new Set(['Function', 'FunctionName', 'QueueTrigger', 'TimerTrigger', 'ServiceBusTrigger']);
const DB_ATTRIBUTES = new Set(['Table', 'EntityTypeConfiguration']);

interface AttributeInfo {
  name: string;
  arg?: string;
}

function unquote(text: string): string {
  return text.replace(/^@?"|"$/g, '').trim();
}

function parseAttribute(attr: Node): AttributeInfo | undefined {
  const rawName = attr.childForFieldName('name')?.text;
  if (!rawName) return undefined;
  const simple = rawName.split('.').pop()!.replace(/Attribute$/, '');
  const argsList = attr.children.find((c): c is Node => c?.type === 'attribute_argument_list');
  const firstArg = argsList?.namedChildren.find((c): c is Node => c?.type === 'attribute_argument');
  const expr = firstArg?.namedChildren[firstArg.namedChildren.length - 1];
  const arg = expr ? unquote(expr.text) : undefined;
  return { name: simple, ...(arg ? { arg } : {}) };
}

function attributesOf(node: Node): AttributeInfo[] {
  const out: AttributeInfo[] = [];
  for (const c of node.children) {
    if (c?.type !== 'attribute_list') continue;
    for (const a of c.namedChildren) {
      if (a?.type === 'attribute') {
        const info = parseAttribute(a);
        if (info) out.push(info);
      }
    }
  }
  return out;
}

function entrypointsFromAttributes(attrs: AttributeInfo[]): string[] {
  const out: string[] = [];
  for (const a of attrs) {
    if (a.name in HTTP_ATTRIBUTES) {
      const verb = HTTP_ATTRIBUTES[a.name];
      const route = a.arg ? (a.arg.startsWith('/') ? a.arg : `/${a.arg}`) : '/';
      out.push(`${verb} ${route}`);
    } else if (a.name === 'Route') {
      out.push(a.arg ? `route:${a.arg}` : 'route:/');
    } else if (JOB_ATTRIBUTES.has(a.name)) {
      out.push(a.arg ? `job:${a.arg}` : `job:${a.name}`);
    }
  }
  return [...new Set(out)];
}

/** Collects exception names from `throw new X(...)` statements/expressions inside a node's range. */
function throwsIn(root: Node, start: number, end: number): string[] {
  const found = new Set<string>();
  const walk = (node: Node): void => {
    if (node.endIndex <= start || node.startIndex >= end) return;
    if ((node.type === 'throw_statement' || node.type === 'throw_expression') && node.startIndex >= start && node.endIndex <= end) {
      const expr = node.namedChildren[0];
      if (expr?.type === 'object_creation_expression') {
        const typeNode = expr.childForFieldName('type');
        if (typeNode) {
          const simple = typeNode.text.replace(/<.*$/s, '').split('.').pop()!.trim();
          if (simple) found.add(simple);
        }
      }
      return;
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return [...found];
}

function indexNodesByRange(root: Node): Map<string, Node> {
  const byRange = new Map<string, Node>();
  const walk = (node: Node): void => {
    if (
      node.type === 'class_declaration' || node.type === 'struct_declaration' ||
      node.type === 'record_declaration' || node.type === 'method_declaration'
    ) {
      byRange.set(`${node.startIndex}:${node.endIndex}`, node);
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return byRange;
}

/** Attaches `entrypoints` and `throws` signals to declared C# symbols. */
export function withCSharpSignals(items: Declared[], root: Node): Declared[] {
  const byRange = indexNodesByRange(root);
  return items.map((item) => {
    const astNode = byRange.get(`${item.start}:${item.end}`);
    const entrypoints = astNode ? entrypointsFromAttributes(attributesOf(astNode)) : [];
    const throws = FUNCTION_KINDS.has(item.kind) ? throwsIn(root, item.start, item.end) : [];
    return {
      ...item,
      ...(entrypoints.length ? { entrypoints } : {}),
      ...(throws.length ? { throws } : {}),
    };
  });
}

/** Extracts file-level AST role hints (attributes and framework base types) from a C# tree. */
export function csharpAstRoles(root: Node): RoleTag[] {
  const roles = new Set<RoleTag>();
  const walk = (node: Node): void => {
    if (node.type === 'attribute') {
      const a = parseAttribute(node);
      if (a) {
        if (a.name in HTTP_ATTRIBUTES || a.name === 'Route' || a.name === 'ApiController') roles.add('http');
        else if (AUTH_ATTRIBUTES.has(a.name)) roles.add('auth');
        else if (JOB_ATTRIBUTES.has(a.name)) roles.add('job');
        else if (DB_ATTRIBUTES.has(a.name)) roles.add('db');
      }
    } else if (node.type === 'base_list') {
      const text = node.text;
      if (/\b(ControllerBase|Controller)\b/.test(text)) roles.add('http');
      if (/\bDbContext\b/.test(text)) roles.add('db');
      if (/\b(BackgroundService|IHostedService)\b/.test(text)) roles.add('job');
      if (/\b(IRequestHandler|INotificationHandler)\b/.test(text)) roles.add('event');
    }
    for (const c of node.children) if (c) walk(c);
  };
  walk(root);
  return [...roles];
}
