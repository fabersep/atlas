import type { Node } from 'web-tree-sitter';
import { decoratorsOf, firstParameter, type Found } from './declarations.js';
import { annotatedClass, isLibraryClass, knownClass, namesIn, type FileNames } from './names.js';

/** The classes of parameters, local variables and instance fields, as far as the file itself states them. */

/** Class names by variable or field; a name that gets two different classes keeps none. */
export class StatedTypes {
  private readonly types = new Map<string, string | null>();
  private readonly declared = new Set<string>();

  declare(name: string): void {
    this.declared.add(name);
  }

  /** Whether the class itself has the field, with or without a known class. */
  isDeclared(name: string): boolean {
    return this.declared.has(name);
  }

  add(name: string | undefined, type: string | undefined): void {
    if (!name || !type) return;
    const known = this.types.get(name);
    this.types.set(name, known === undefined || known === type ? type : null);
  }

  get(name: string): string | undefined {
    return this.types.get(name) ?? undefined;
  }
}

/** Every node of the wanted types below `node`. */
export function descendants(node: Node, ...types: string[]): Node[] {
  return node.descendantsOfType(types).filter((n): n is Node => !!n && n.id !== node.id);
}

/**
 * The nodes of the wanted types that belong to a function itself. A nested function counts with its name and its
 * parameters' defaults; its body is a scope of its own.
 */
export function ownNodes(fn: Node, ...types: string[]): Node[] {
  const own: Node[] = [];
  const walk = (node: Node): void => {
    if (types.includes(node.type)) own.push(node);
    const children = node.type === 'function_definition' ? [node.childForFieldName('parameters')] : node.namedChildren;
    for (const child of children) if (child) walk(child);
  };
  const body = fn.childForFieldName('body');
  if (body) walk(body);
  return own;
}

export interface Parameter {
  name: string;
  annotation?: string;
}

export function parametersOf(fn: Node): Parameter[] {
  return (fn.childForFieldName('parameters')?.namedChildren ?? []).flatMap((p) => {
    const name = p?.type === 'identifier' ? p : p?.childForFieldName('name') ?? p?.namedChildren[0];
    const target = name?.type === 'identifier' ? name : name?.namedChildren[0];
    // `*args: Repo` is a tuple and `**kwargs: Repo` a dict, not a `Repo`.
    const annotation = target === name ? p?.childForFieldName('type')?.text : undefined;
    return target?.type === 'identifier' ? [{ name: target.text, ...(annotation ? { annotation } : {}) }] : [];
  });
}

/** The class `Repo(...)` constructs. */
export function constructedClass(value: Node | null | undefined, names: FileNames): string | undefined {
  return value?.type === 'call' ? knownClass(value.childForFieldName('function')?.text ?? '', names) : undefined;
}

/** The class an assignment states through its annotation or a construction. */
function assignedClass(assignment: Node, names: FileNames): string | undefined {
  return annotatedClass(assignment.childForFieldName('type')?.text, names) ?? constructedClass(assignment.childForFieldName('right'), names);
}

/** Types of a function's parameters and local variables. */
export function localTypes(fn: Node, names: FileNames): StatedTypes {
  const types = new StatedTypes();
  for (const p of parametersOf(fn)) types.add(p.name, annotatedClass(p.annotation, names));
  for (const a of ownNodes(fn, 'assignment')) {
    const left = a.childForFieldName('left');
    if (left?.type === 'identifier') types.add(left.text, assignedClass(a, names));
  }
  return types;
}

/** The names a function binds itself; they hide imports and functions of the same name. */
export function localNames(fn: Node): Set<string> {
  const names = new Set(parametersOf(fn).map((p) => p.name));
  const addTargets = (target: Node | null | undefined): void => {
    if (target?.type === 'identifier') names.add(target.text);
    else if (/^(pattern_list|tuple_pattern|list_pattern|as_pattern_target)$/.test(target?.type ?? '')) target!.namedChildren.forEach(addTargets);
  };
  for (const n of ownNodes(fn, 'assignment', 'for_statement', 'for_in_clause', 'named_expression', 'function_definition', 'class_definition', 'as_pattern_target', 'lambda_parameters')) {
    if (n.type === 'as_pattern_target') addTargets(n);
    else if (n.type === 'lambda_parameters') n.namedChildren.forEach(addTargets);
    else addTargets(n.childForFieldName(/^(named_expression|function_definition|class_definition)$/.test(n.type) ? 'name' : 'left'));
  }
  return names;
}

/** What a constructor states for a field: the type to show, and the class it stands for when that is known. */
interface StatedField {
  type?: string;
  known?: string;
}

function annotatedField(annotation: string | undefined, names: FileNames): StatedField {
  const known = annotatedClass(annotation, names);
  // The flow graph looks a field's class up by its original name, not by an import alias.
  const original = annotation && knownClass(annotation, names);
  return { type: original && !isLibraryClass(original) ? original : annotation, known };
}

/** From an annotation, the parameter it stores, or the class it constructs. */
function statedField(assignment: Node, constructor: Node, names: FileNames): StatedField {
  const annotation = assignment.childForFieldName('type')?.text;
  if (annotation) return annotatedField(annotation, names);
  const right = assignment.childForFieldName('right');
  if (right?.type === 'identifier') return annotatedField(parametersOf(constructor).find((p) => p.name === right.text)?.annotation, names);
  const known = constructedClass(right, namesIn(constructor, names));
  return known && isLibraryClass(known) ? { known } : { type: known, known };
}

function enclosing(node: Node, type: string): Node | undefined {
  let up = node.parent;
  while (up && up.type !== type) up = up.parent;
  return up ?? undefined;
}

export interface FieldTypes {
  /** Field classes per class node id. */
  byClass: Map<number, StatedTypes>;
  /** The declarations, with the types the constructor states for its fields. */
  found: Found[];
}

/** A declaration, and for a field whose type the constructor states whether that type is a known class. */
type TypedField = Found & { hasKnownClass?: boolean };

/** Instance field types of every class: class-level annotations and what the constructor assigns. */
export function fieldTypes(found: Found[], names: FileNames): FieldTypes {
  const byClass = new Map<number, StatedTypes>();
  for (const f of found) if (f.node.type === 'class_definition') byClass.set(f.node.id, new StatedTypes());
  const typed = found.map((f): TypedField => {
    if (f.item.kind !== 'field' || !f.owner) return f;
    const constructor = f.assignedInConstructor ? enclosing(f.node, 'function_definition') : undefined;
    const { type, known } = constructor ? statedField(f.node, constructor, names) : { type: f.item.type, known: annotatedClass(f.item.type, names) };
    byClass.get(f.owner.id)?.declare(f.item.name);
    byClass.get(f.owner.id)?.add(f.item.name, known);
    return type && !f.item.type ? { ...f, hasKnownClass: !!known, item: { ...f.item, type, signature: `${f.item.name}: ${type.replace(/\s+/g, ' ')}` } } : f;
  });
  for (const f of found) if (f.owner && f.node.type === 'function_definition') addReassignments(f, byClass.get(f.owner.id), names);
  return { byClass, found: typed.map((f) => withoutConflict(f, byClass)) };
}

/** A method that gives a typed field another class, by construction or from a typed variable, takes the field's type away. */
function addReassignments({ node }: Found, types: StatedTypes | undefined, fileNames: FileNames): void {
  if (decoratorsOf(node).some((d) => d.text === 'staticmethod')) return;
  const self = firstParameter(node);
  const names = namesIn(node, fileNames);
  const locals = localTypes(node, names);
  for (const a of descendants(node, 'assignment')) {
    const left = a.childForFieldName('left');
    const name = left?.type === 'attribute' && left.childForFieldName('object')?.text === self ? left.childForFieldName('attribute')?.text : undefined;
    if (!name || !types?.get(name)) continue;
    const right = a.childForFieldName('right');
    types.add(name, right?.type === 'identifier' ? locals.get(right.text) : assignedClass(a, names));
  }
}

/** The shared flow graph reads a field's type too, so a field with conflicting classes shows none unless it is annotated. */
function withoutConflict({ hasKnownClass, ...f }: TypedField, byClass: Map<number, StatedTypes>): Found {
  const isInferred = f.assignedInConstructor && !f.node.childForFieldName('type');
  if (!isInferred || !hasKnownClass || byClass.get(f.owner!.id)?.get(f.item.name)) return f;
  const { type, ...item } = f.item;
  return { ...f, item: { ...item, signature: item.name } };
}
