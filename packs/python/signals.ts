import type { Node } from 'web-tree-sitter';
import type { RoleTag } from '../../src/model.js';
import type { RawImport } from '../../src/packs/pack.js';
import { FUNCTION_KINDS } from '../../src/packs/symbols.js';
import { decoratorsOf, plainString, type Found } from './declarations.js';
import type { FileNames } from './names.js';
import { descendants } from './types.js';

/** Deterministic signals of Python code: route and task decorators, raised exceptions, and roles from imports. */

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
/** Decorators that name a path without fixing the method. */
const ROUTE_METHODS = new Set(['route', 'api_route', 'websocket']);
const ROUTE_OWNER = /(FastAPI|Flask|Quart|Starlette|Router|Blueprint|App|Application|API)$/;
const TASK_OWNER = /(Celery|App|Application)$/;

const ROLE_MODULES: Record<Exclude<RoleTag, 'ui'>, Set<string>> = {
  http: new Set(['fastapi', 'flask', 'django', 'starlette', 'aiohttp', 'requests', 'httpx', 'urllib3', 'quart', 'sanic', 'tornado']),
  event: new Set(['blinker', 'pika', 'kafka', 'aiokafka', 'websockets']),
  job: new Set(['celery', 'rq', 'apscheduler', 'dramatiq', 'huey']),
  db: new Set(['sqlite3', 'sqlalchemy', 'sqlmodel', 'psycopg', 'psycopg2', 'asyncpg', 'pymongo', 'motor', 'redis', 'peewee', 'tortoise']),
  auth: new Set(['jwt', 'jose', 'passlib', 'authlib', 'bcrypt', 'argon2']),
  io: new Set(['shutil', 'pathlib', 'tempfile', 'subprocess', 'zipfile', 'tarfile']),
};

const lastPart = (text: string) => text.split('.').pop()!;

interface Decorator {
  /** `router` in `@router.get("/")`. */
  object?: string;
  name: string;
  args?: Node;
}

function parseDecorator(expression: Node): Decorator {
  const callee = expression.type === 'call' ? expression.childForFieldName('function') : expression;
  const args = expression.type === 'call' ? expression.childForFieldName('arguments') ?? undefined : undefined;
  if (callee?.type !== 'attribute') return { name: callee?.text ?? '', args };
  return { object: callee.childForFieldName('object')?.text, name: callee.childForFieldName('attribute')?.text ?? '', args };
}

function keyword(args: Node | undefined, ...names: string[]): Node | undefined {
  const found = args?.namedChildren.find((a) => a?.type === 'keyword_argument' && names.includes(a.childForFieldName('name')?.text ?? ''));
  return found?.childForFieldName('value') ?? undefined;
}

/** The module-level objects the file constructs itself, with their class: `router = APIRouter()`. */
function constructedObjects(root: Node): Map<string, string> {
  const objects = new Map<string, string>();
  for (const statement of root.namedChildren) {
    const assignment = statement?.type === 'expression_statement' ? statement.namedChildren[0] : undefined;
    const right = assignment?.type === 'assignment' ? assignment.childForFieldName('right') : undefined;
    if (right?.type === 'call') objects.set(assignment!.childForFieldName('left')?.text ?? '', lastPart(right.childForFieldName('function')?.text ?? ''));
  }
  return objects;
}

/** The methods a decorator states: its own name, or the `methods` list; Flask's `route` means GET without one. */
function httpMethods({ name, args }: Decorator): string[] | undefined {
  if (HTTP_METHODS.has(name)) return [name.toUpperCase()];
  const list = name === 'websocket' ? undefined : keyword(args, 'methods');
  if (!list) return name === 'websocket' ? undefined : ['GET'];
  const methods = /^(list|tuple|set)$/.test(list.type) ? list.namedChildren.map((m) => plainString(m)) : [];
  return methods.length && methods.every((m) => m) ? methods.map((m) => m!.toUpperCase()) : undefined;
}

function routes(decorator: Decorator, objects: Map<string, string>): string[] {
  const { object, name, args } = decorator;
  if (!object || !args || !(HTTP_METHODS.has(name) || ROUTE_METHODS.has(name))) return [];
  const constructed = objects.get(object);
  if (constructed && !ROUTE_OWNER.test(constructed)) return [];
  const first = args.namedChildren.find((a) => a?.type !== 'comment');
  const path = plainString(first?.type === 'keyword_argument' ? keyword(args, 'path', 'rule') : first);
  if (path === undefined || (path && !path.startsWith('/'))) return [];
  const shown = path || '/';
  return httpMethods(decorator)?.map((method) => `${method} ${shown}`) ?? [`route:${shown}`];
}

/** A Celery task is queued by its function name, or by the explicit name it states. */
function tasks({ object, name, args }: Decorator, fn: string, objects: Map<string, string>): string[] {
  const constructed = object ? objects.get(object) : undefined;
  const isTask = name === 'shared_task' || (name === 'task' && !!object && (!constructed || TASK_OWNER.test(constructed)));
  if (!isTask) return [];
  const explicit = plainString(keyword(args, 'name'));
  return [`job:${fn}`, ...(explicit ? [`job:${explicit}`] : [])];
}

/** The exception classes of `raise X` and `raise X(...)`; a re-raised variable is none. */
function raisedIn(fn: Node, end: number, names: FileNames): string[] {
  const raised = descendants(fn, 'raise_statement').filter((s) => s.startIndex < end).flatMap((statement) => {
    const cause = statement.childForFieldName('cause');
    const value = statement.namedChildren.find((c) => c && c.id !== cause?.id && c.type !== 'comment');
    const text = (value?.type === 'call' ? value.childForFieldName('function') : value)?.text ?? '';
    if (!/^\w+(\.\w+)*$/.test(text)) return [];
    const name = lastPart(names.bindings.get(text)?.name ?? text);
    return /^_*[A-Z]/.test(name) ? [name] : [];
  });
  return [...new Set(raised)];
}

/** Attaches `entrypoints` and `throws` to functions and methods. */
export function withPythonSignals(found: Found[], root: Node, names: FileNames): Found[] {
  const objects = constructedObjects(root);
  return found.map((f) => {
    if (!FUNCTION_KINDS.has(f.item.kind)) return f;
    const decorators = decoratorsOf(f.node).map(parseDecorator);
    const entrypoints = [...new Set(decorators.flatMap((d) => [...routes(d, objects), ...tasks(d, f.item.name, objects)]))];
    const throws = raisedIn(f.node, f.item.end, names);
    return { ...f, item: { ...f.item, ...(entrypoints.length ? { entrypoints } : {}), ...(throws.length ? { throws } : {}) } };
  });
}

/** Roles from the libraries a file imports. */
export function pythonRoles(imports: RawImport[]): RoleTag[] {
  const modules = new Set(imports.map((i) => i.specifier.split(/[.:]/)[0]));
  return (Object.keys(ROLE_MODULES) as Array<keyof typeof ROLE_MODULES>).filter((role) => [...ROLE_MODULES[role]].some((m) => modules.has(m)));
}
