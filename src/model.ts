/** The shapes of the published outputs (`schema/*.schema.json`). A breaking change is a new major version. */

export type SymbolKind =
  | 'class' | 'interface' | 'enum' | 'mixin' | 'extension' | 'type'
  | 'function' | 'variable'
  | 'method' | 'constructor' | 'field' | 'getter' | 'setter' | 'enumMember';

export type Visibility = 'public' | 'protected' | 'private';

/** Closed-vocabulary structural role tags inferred deterministically from AST, decorators/attributes, and imports. */
export type RoleTag = 'http' | 'event' | 'job' | 'db' | 'auth' | 'ui' | 'io';

export type CallKind = 'calls' | 'emits' | 'queues' | 'sends';
export type ExternalBoundary = 'db' | 'http' | 'queue' | 'fs';

/** One static call or async/indirect wiring site extracted from a callable declaration. */
export interface CallSite {
  /** Receiver + method or bare function name (e.g. `this.albumRepository.delete`, `helperFn`). */
  callee: string;
  /** Receiver field or variable name if member call (e.g. `albumRepository`, `_repo`, `this`). */
  receiver?: string;
  /** Resolved receiver type name if locally known from class fields/params (e.g. `AlbumRepository`). */
  receiverType?: string;
  /** The receiver is a plain name that is no field of the class, and its type is not known. */
  local?: true;
  /** Method or function name (e.g. `delete`, `helperFn`). */
  method: string;
  /** 1-based line number of the call expression. */
  line: number;
  /** Edge kind: direct call, event emission, job queue, or MediatR command/notification send. */
  kind: CallKind;
  /** Event name, job name, or command/notification type name for `emits` / `queues` / `sends`. */
  targetKey?: string;
  /** External boundary tag if the call hits DB, HTTP, queue, or filesystem. */
  boundary?: ExternalBoundary;
  /** The specifier of the import statement (`ImportRef.specifier`) this call goes through, set by a pack only when the file shows it. */
  via?: string;
}

/** One declaration. Containers (class, interface, enum, mixin, extension) hold their members. */
export interface SymbolNode {
  kind: SymbolKind;
  name: string;
  /** The declaration on one line, without its body or initializer. */
  signature: string;
  /** A field's declared type, or a function's return type, when the source states it. */
  type?: string;
  lineStart: number;
  lineEnd: number;
  /** A function, method, constructor, getter or setter: its deepest nesting of control-flow blocks (FR-07). */
  nesting?: number;
  /** Top level: exported from the file. Members: visible outside the class (public). */
  exported: boolean;
  visibility: Visibility;
  static?: boolean;
  /** A framework callback such as `build` or `render`, left out of the map text. */
  lifecycle?: boolean;
  /** Entrypoints declared via decorators/attributes (e.g. `GET /:id`, `event:UserDelete`, `job:Thumbnail`). */
  entrypoints?: string[];
  /** Exception/error types instantiated in `throw` statements inside this declaration. */
  throws?: string[];
  /** Static call and async wiring sites inside this callable declaration. */
  calls?: CallSite[];
  extends?: string[];
  implements?: string[];
  mixins?: string[];
  members?: SymbolNode[];
}

export type ImportKind = 'file' | 'package' | 'builtin' | 'unresolved';

export interface ImportRef {
  specifier: string;
  line: number;
  typeOnly?: boolean;
  kind: ImportKind;
  /** The project file it resolves to (`kind: file`). */
  target?: string;
  /** The imported names the target file binds itself, when the import takes those names and not the whole file. */
  binds?: string[];
  /** The package name (`kind: package`), for the dependency audit. */
  package?: string;
  /** The package is the project's own (`kind: package`): the scan holds its code, but the import names no file of it. */
  own?: true;
}

export interface DeclaredDependency {
  name: string;
  version: string;
  dev: boolean;
  /** Declared through an SDK (`sdk: flutter`), never imported by name. */
  sdk?: boolean;
}

/** What a path named in a document points at: a scanned file or folder, something the scan leaves out, or nothing. */
export type SpecPathState = 'file' | 'folder' | 'unscanned' | 'missing';

/** A repository path a document writes in backticks. */
export interface SpecPath {
  /** As written, without a line position. */
  path: string;
  line: number;
  /** Set by every scan; absent when the text turned out not to be a repository path. */
  state?: SpecPathState;
}

/** A rule or scenario ID a document declares, with the paths its text names (Feature 06). */
export interface SpecEntry {
  id: string;
  kind: 'heading' | 'row' | 'item';
  /** The declaring line, cut when it is very long. */
  text: string;
  lineStart: number;
  lineEnd: number;
  paths: SpecPath[];
}

/** A test, or a group of tests, whose name holds a rule or scenario ID. */
export interface TestName {
  name: string;
  lineStart: number;
  lineEnd: number;
  group?: boolean;
}

export interface FileRecord {
  path: string;
  language: string;
  sizeBytes: number;
  mtimeMs: number;
  symbols: SymbolNode[];
  imports: ImportRef[];
  skeleton: string;
  rawTokens: number;
  skeletonTokens: number;
  /** The parse error. Without `partial` the file has no symbols; with it, only the symbols outside the broken part. */
  error?: string;
  /** The file has a syntax error but the symbols Tree-sitter recovered outside the broken part are kept. */
  partial?: boolean;
  /** Why the file was not parsed (too large). */
  skipped?: string;
  /** Dependencies a manifest file declares. */
  declares?: DeclaredDependency[];
  /** Closed-vocabulary structural roles inferred for this file. */
  roles?: RoleTag[];
  /** The file is prose, not code or data. */
  document?: boolean;
  /** Rule and scenario IDs this document declares. */
  specs?: SpecEntry[];
  /** Tests of this file whose name holds a rule or scenario ID. */
  tests?: TestName[];
}

export interface AuditEntry {
  name: string;
  manifest: string;
  version: string;
  dev: boolean;
  dormant: boolean;
  importCount: number;
  files: string[];
}

export interface ScanSummary {
  files: number;
  parsed: number;
  reused: number;
  /** Files whose parse failed, without symbols. */
  failed: Array<{ path: string; error: string }>;
  /** Files with a syntax error that still have the symbols outside the broken part. */
  partial?: Array<{ path: string; error: string }>;
  /** Folders left out only because of their name, such as `build`; without dependency and cache folders. */
  leftOut?: string[];
  /** Files no pack claims, by extension (or file name when it has none). */
  unsupported: Record<string, number>;
  languages: Record<string, number>;
  symbols: number;
  rawTokens: number;
  skeletonTokens: number;
  durationMs: number;
}

export interface Generator {
  schemaVersion: number;
  generatorVersion: string;
  generatedAt: string;
}

export interface CodeMap extends Generator {
  /** The scanned folder's name, the root of the map text. */
  rootName: string;
  summary: ScanSummary;
  files: FileRecord[];
  audit: AuditEntry[];
}

export type NodeType = 'file' | 'class' | 'interface' | 'enum' | 'mixin' | 'extension' | 'type' | 'function';
export type EdgeType = 'imports' | 'defines' | 'extends' | 'implements';

export interface GraphNode {
  id: string;
  label: string;
  path: string;
  type: NodeType;
  language?: string;
  line?: number;
  tokenEstimate?: number;
  inDegree: number;
  outDegree: number;
  /** In-degree twice plus out-degree, over import edges for files. */
  centralityScore: number;
  pageRank: number;
  cluster: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: EdgeType;
}

export interface Hub {
  id: string;
  path: string;
  inDegree: number;
  outDegree: number;
  centralityScore: number;
  pageRank: number;
}

export interface Topology extends Generator {
  summary: {
    totalFiles: number;
    totalSymbols: number;
    totalNodes: number;
    totalEdges: number;
    density: number;
    circularDependencies: Array<{ cycle: string[] }>;
    clusters: Array<{ name: string; nodeCount: number }>;
    topHubs: Hub[];
  };
  nodes: GraphNode[];
  edges: GraphEdge[];
}
