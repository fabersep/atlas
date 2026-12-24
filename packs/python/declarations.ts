import type { Node } from 'web-tree-sitter';
import type { SymbolKind, Visibility } from '../../src/model.js';
import { oneLine } from '../../src/tokens.js';
import { CONTAINER_KINDS, FUNCTION_KINDS, declared, type Declared, type SymbolFields } from '../../src/packs/symbols.js';
import { entriesOf, plainString } from './syntax.js';

/** Python declarations: classes, functions, constants and type aliases of a module, and the members of its classes. */

/** A declaration with the nodes that calls and signals are read from. */
export interface Found {
  item: Declared;
  /** The function, class, assignment or alias itself, without its decorators. */
  node: Node;
  /** The class it belongs to. */
  owner?: Node;
  /** A field the constructor assigns on the instance. */
  assignedInConstructor?: boolean;
}

const ENUM_BASES = new Set(['Enum', 'IntEnum', 'StrEnum', 'Flag', 'IntFlag', 'ReprEnum']);
const PROPERTY = /^(functools\.)?(property|cached_property)$|\.getter$/;
const CONSTANT = /^_*\p{Lu}[\p{Lu}\p{Nd}_]*$/u;
const isPrivate = (name: string) => name.startsWith('_') && !/^__.+__$/.test(name);
const visibilityOf = (name: string): Visibility => (isPrivate(name) ? 'private' : 'public');
const typeOf = (node: Node, field: string) => {
  const text = node.childForFieldName(field)?.text;
  return text ? { type: oneLine(text) } : {};
};

/** A definition together with its decorators. */
export const withDecorators = (node: Node) => (node.parent?.type === 'decorated_definition' ? node.parent : node);

/** The text of each decorator's expression, without `@`. */
export function decoratorsOf(node: Node): Node[] {
  const wrapper = withDecorators(node);
  return wrapper.id === node.id ? [] : wrapper.namedChildren.filter((c): c is Node => c?.type === 'decorator').flatMap((d) => d.namedChildren[0] ?? []);
}

/**
 * The class or function a declaration sits in, or undefined at module level. After a syntax error the parser can put
 * later code into an earlier block; an owner that is not indented less than the declaration is no owner.
 */
export function scopeOf(node: Node): Node | undefined {
  const { column } = withDecorators(node).startPosition;
  for (let up = node.parent; up; up = up.parent) {
    if ((up.type === 'class_definition' || up.type === 'function_definition') && withDecorators(up).startPosition.column < column) return up;
  }
  return undefined;
}

/** The function whose names a node sees first, or undefined at module level; a class body is no such scope. */
export function functionOf(node: Node): Node | undefined {
  let scope = scopeOf(node);
  while (scope?.type === 'class_definition') scope = scopeOf(scope);
  return scope;
}

/** The names a module exports: those of `__all__` when it is stated once as a plain list or tuple of strings. */
export function exportList(root: Node): Set<string> | undefined {
  const statements = root.descendantsOfType(['assignment', 'augmented_assignment', 'call']).filter((n): n is Node => {
    const target = n?.childForFieldName(n.type === 'call' ? 'function' : 'left')?.text ?? '';
    return !!n && /^__all__(\.|$)/.test(target) && !scopeOf(n);
  });
  const [statement] = statements;
  if (statements.length !== 1 || statement.type !== 'assignment' || statement.parent?.parent?.id !== root.id) return undefined;
  const list = statement.childForFieldName('right');
  const names = entriesOf(list).map(plainString);
  return /^(list|tuple)$/.test(list?.type ?? '') && names.every((n) => n !== undefined) ? new Set(names as string[]) : undefined;
}

/** `def f(a) -> int` or `class A(B)`: the definition up to its colon. */
function header(node: Node, source: string): string {
  const colon = node.children.find((c) => c?.type === ':');
  return oneLine(source.slice(node.startIndex, colon?.startIndex ?? node.endIndex));
}

/** The base classes, without keyword arguments and type arguments. */
export function basesOf(node: Node): string[] {
  const list = node.childForFieldName('superclasses')?.namedChildren ?? [];
  return list.flatMap((base) => {
    const name = base?.type === 'subscript' ? base.childForFieldName('value') : base;
    return name?.type === 'identifier' || name?.type === 'attribute' ? [oneLine(name.text)] : [];
  });
}

const isEnum = (node: Node) => basesOf(node).some((base) => ENUM_BASES.has(base.split('.').pop()!));

function callableKind(name: string, decorators: string[]): SymbolKind {
  if (name === '__init__') return 'constructor';
  if (decorators.some((d) => PROPERTY.test(d))) return 'getter';
  return decorators.some((d) => d.endsWith('.setter')) ? 'setter' : 'method';
}

/** The declarations of one file, before nesting. */
export class Describer {
  constructor(private readonly source: string, private readonly exports: Set<string> | undefined) {}

  /** The declarations one captured node gives; none for a local one. */
  describe(node: Node): Found[] {
    const owner = scopeOf(node);
    if (node.type === 'assignment') return this.assignment(node, owner);
    if (owner?.type === 'function_definition') return [];
    if (node.type === 'type_alias_statement') return owner ? [] : [this.typeAlias(node, node.namedChildren[0]?.text ?? '')];
    const item = node.type === 'class_definition' ? this.classItem(node, owner) : this.callable(node, owner);
    return [{ item, node, ...(owner ? { owner } : {}) }];
  }

  private access(name: string, owner: Node | undefined): Pick<SymbolFields, 'name' | 'exported' | 'visibility'> {
    return { name, visibility: visibilityOf(name), exported: !owner && this.exports ? this.exports.has(name) : !isPrivate(name) };
  }

  private classItem(node: Node, owner: Node | undefined): Declared {
    const name = node.childForFieldName('name')?.text ?? '';
    const bases = basesOf(node);
    const kind = isEnum(node) ? 'enum' : 'class';
    return declared(withDecorators(node), { kind, signature: header(node, this.source), ...(bases.length ? { extends: bases } : {}), ...this.access(name, owner) });
  }

  private callable(node: Node, owner: Node | undefined): Declared {
    const name = node.childForFieldName('name')?.text ?? '';
    const decorators = decoratorsOf(node).map((d) => d.text);
    const isStatic = !!owner && decorators.some((d) => d === 'staticmethod' || d === 'classmethod');
    const kind = owner ? callableKind(name, decorators) : 'function';
    return declared(withDecorators(node), { kind, signature: header(node, this.source), ...typeOf(node, 'return_type'), ...(isStatic ? { static: true } : {}), ...this.access(name, owner) });
  }

  private typeAlias(node: Node, name: string): Found {
    return { node, item: declared(node, { kind: 'type', signature: oneLine(node.text), ...this.access(name.replace(/\[.*$/s, ''), undefined) }) };
  }

  private assignment(node: Node, owner: Node | undefined): Found[] {
    const left = node.childForFieldName('left');
    if (!left) return [];
    if (owner?.type === 'function_definition') return this.instanceField(node, left, owner);
    const names = (left.type === 'identifier' ? [left] : left.namedChildren).filter((n): n is Node => n?.type === 'identifier').map((n) => n.text);
    if (!/^(identifier|pattern_list|tuple_pattern)$/.test(left.type)) return [];
    if (owner) return names.map((name) => ({ node, owner, item: this.classField(node, name, owner) }));
    if (/^(\w+\.)?TypeAlias$/.test(node.childForFieldName('type')?.text ?? '')) return [this.typeAlias(node, left.text)];
    return names.filter((name) => name !== '__all__' && (CONSTANT.test(name) || this.exports?.has(name)))
      .map((name) => ({ node, item: this.variable(node, 'variable', name, undefined) }));
  }

  /** A constant or field as `name: type`; its value is never shown. */
  private variable(node: Node, kind: SymbolKind, name: string, owner: Node | undefined): Declared {
    const type = typeOf(node, 'type');
    return declared(node, { kind, signature: type.type ? `${name}: ${type.type}` : name, ...type, ...this.access(name, owner) });
  }

  private classField(node: Node, name: string, owner: Node): Declared {
    const isMember = isEnum(owner) && !node.childForFieldName('type') && !name.startsWith('_');
    if (isMember) return declared(node, { kind: 'enumMember', signature: oneLine(node.text), ...this.access(name, owner) });
    return this.variable(node, 'field', name, owner);
  }

  /** `self.name = ...` in the constructor is a field of the class. */
  private instanceField(node: Node, left: Node, method: Node): Found[] {
    const owner = scopeOf(method);
    const name = left.childForFieldName('attribute')?.text;
    if (owner?.type !== 'class_definition' || method.childForFieldName('name')?.text !== '__init__' || !name) return [];
    if (left.type !== 'attribute' || left.childForFieldName('object')?.text !== firstParameter(method)) return [];
    return [{ node, owner, assignedInConstructor: true, item: this.variable(node, 'field', name, owner) }];
  }
}

/** The name of a function's first parameter: `self` or `cls` for a method; none for `*args`. */
export function firstParameter(method: Node): string | undefined {
  const [first] = entriesOf(method.childForFieldName('parameters'));
  const name = first?.type === 'identifier' ? first : first?.childForFieldName('name') ?? first?.namedChildren[0];
  return name?.type === 'identifier' && !/_splat_pattern$/.test(first.type) ? name.text : undefined;
}

/** Lists each field once: a class-level member wins over the constructor, and the first assignment wins within it. */
export function withoutRepeatedFields(found: Found[]): Found[] {
  const key = (f: Found) => `${f.owner?.id}.${f.item.name}`;
  const taken = new Set(found.filter((f) => f.owner && !f.assignedInConstructor).map(key));
  return found.filter((f) => {
    if (!f.assignedInConstructor) return true;
    if (taken.has(key(f))) return false;
    taken.add(key(f));
    return true;
  });
}

/**
 * After a syntax error a class or function can swallow the code below it. Its range ends where the next declaration
 * starts that is not indented deeper.
 */
export function cutAtIndentation(found: Found[]): Found[] {
  const starts = found.map((f) => ({ start: f.item.start, line: f.item.lineStart, column: withDecorators(f.node).startPosition.column }));
  return found.map((f, i) => {
    if (!CONTAINER_KINDS.has(f.item.kind) && !FUNCTION_KINDS.has(f.item.kind)) return f;
    const next = starts.filter((s) => s.start > f.item.start && s.start < f.item.end && s.column <= starts[i].column).sort((a, b) => a.start - b.start)[0];
    return next ? { ...f, item: { ...f.item, end: next.start, lineEnd: Math.max(f.item.lineStart, next.line - 1) } } : f;
  });
}
