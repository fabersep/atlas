import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import { PACKS } from '../../packs/index.js';
import { rankHubs } from '../graph/topology.js';
import { checkLimits, health } from '../health/health.js';
import { recordMcpMetric } from '../metrics/log.js';
import { cutAnswer, fitFlow, fitMap, MAX_ANSWER_TOKENS } from './fit.js';
import { isHomeOrFsRoot, projectRootFrom } from '../projectRoot.js';
import type { HealthReport } from '../health/types.js';
import type { CodeMap, Topology } from '../model.js';
import { readCodeMap, readTopology } from '../outputs.js';
import { diffImpact, renderDiffImpact } from '../queries/diffImpact.js';
import { flow, impact } from '../queries/flow.js';
import { investigate, renderInvestigate } from '../queries/investigate.js';
import type { ZoomLevel } from '../queries/map.js';
import { neighborhood } from '../queries/neighborhood.js';
import { readTarget, renderReadTarget } from '../queries/read.js';
import { renderSearch, search } from '../queries/search.js';
import { scan } from '../scan/scan.js';
import { briefsText, neighborhoodList, neighborhoodText } from '../text/briefs.js';
import { estimateTokens } from '../tokens.js';
import { GENERATOR_VERSION } from '../version.js';

export { projectRootFrom };

/**
 * Thin zero-dependency stdio MCP server (`faber-atlas mcp`).
 * Exposes `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, and `health`
 * with automatic incremental freshness before every query.
 */

export interface McpServerOptions {
  /** Project to scan and query. Default: the client's workspace root, else the git root above the current folder. */
  root?: string;
  /** Folder the server starts in (default: process.cwd()); tests set it. */
  cwd?: string;
  /** The user's home folder, which is never mapped as a whole (default: os.homedir()). */
  userHome?: string;
  /** Output directory for `.faber-atlas` artifacts (default: `<root>/.faber-atlas`). */
  out?: string;
  /** Run incremental scan automatically before each query (default: true). */
  fresh?: boolean;
  /** Where startup diagnostics go (default: stderr, which MCP clients keep in their logs). */
  log?: (message: string) => void;
  /** Streams for stdio transport (defaults to process.stdin / process.stdout). */
  input?: Readable;
  output?: Writable;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Shown by clients in the system prompt even while tool schemas are deferred (02/AC-23). */
export const SERVER_INSTRUCTIONS =
  'FaberSEP Atlas: local code map. Use before Grep/Glob/Read: investigate(query) for 1-call context, ' +
  'search(query) for symbols/files/routes/events/jobs, read(target) for enclosing declarations with lines, ' +
  'impact(symbol|diff=true) for callers/tests, flow(symbol) downstream. Pass root=<abs path> if asked.';

/** Claude Code keeps tools marked like this loaded instead of deferring them behind ToolSearch. */
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true } as const;

export const MCP_TOOLS = [
  {
    name: 'investigate',
    _meta: ALWAYS_LOAD,
    description: '1-call context pack: search, chains, excerpts, tests.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        root: { type: 'string' },
        query: { type: 'string', description: '2-6 code words, symbol, route, event, job, spec ID' },
        budget: { type: 'integer' },
        folder: { type: 'string' },
        limit: { type: 'integer' },
        depth: { type: 'integer' },
        includeTests: { type: 'boolean' },
      },
    },
  },
  {
    name: 'search',
    _meta: ALWAYS_LOAD,
    description: 'Find symbols, files, routes, events, jobs, spec IDs.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        root: { type: 'string' },
        query: { type: 'string' },
        folder: { type: 'string' },
        limit: { type: 'integer' },
        includeTests: { type: 'boolean' },
      },
    },
  },
  {
    name: 'map',
    _meta: ALWAYS_LOAD,
    description: 'Folder/file/symbol map (zoom 0|1|2).',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        folder: { type: 'string' },
        zoom: { type: 'integer', enum: [0, 1, 2] },
        includeTests: { type: 'boolean' },
        fields: { type: 'boolean' },
        full: { type: 'boolean' },
        depth: { type: 'integer' },
        foldersOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'brief',
    description: 'Declaration skeletons for files.',
    inputSchema: {
      type: 'object',
      required: ['files'],
      properties: {
        root: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'neighborhood',
    description: 'Files plus direct imports/importers.',
    inputSchema: {
      type: 'object',
      required: ['files'],
      properties: {
        root: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        budget: { type: 'integer' },
        list: { type: 'boolean' },
      },
    },
  },
  {
    name: 'flow',
    _meta: ALWAYS_LOAD,
    description: 'Downstream calls, events, jobs from symbol.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        root: { type: 'string' },
        symbol: { type: 'string' },
        depth: { type: 'integer' },
        includeTests: { type: 'boolean' },
      },
    },
  },
  {
    name: 'impact',
    _meta: ALWAYS_LOAD,
    description: 'Callers, entrypoints, tests for symbol or git diff.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        symbol: { type: 'string' },
        diff: { type: 'boolean' },
        base: { type: 'string' },
        depth: { type: 'integer' },
        includeTests: { type: 'boolean' },
      },
    },
  },
  {
    name: 'read',
    _meta: ALWAYS_LOAD,
    description: 'Read enclosing declaration with 1-based line numbers.',
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        root: { type: 'string' },
        target: { type: 'string', description: 'file:line, file:a-b, file#Sym, Class.method, fn' },
        maxLines: { type: 'integer' },
      },
    },
  },
  {
    name: 'hubs',
    description: 'Most central files in dependency graph.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string' },
        top: { type: 'integer' },
      },
    },
  },
  {
    name: 'health',
    description: 'Check file/fn/nesting/dup/cycle limits.',
    inputSchema: {
      type: 'object',
      required: ['maxFileLines', 'maxFunctionLines', 'hardFunctionLines', 'maxNestingDepth', 'minDuplicateLines'],
      properties: {
        root: { type: 'string' },
        maxFileLines: { type: 'integer' },
        maxFunctionLines: { type: 'integer' },
        hardFunctionLines: { type: 'integer' },
        maxNestingDepth: { type: 'integer' },
        minDuplicateLines: { type: 'integer' },
      },
    },
  },
] as const;

/** Ensures `.faber-atlas` outputs are up to date via incremental scan (re-parses only modified files). */
export async function ensureFreshIndex(root: string, out: string): Promise<{ map: CodeMap; topology: Topology }> {
  const result = await scan({ root, out, packs: PACKS });
  return { map: result.map, topology: result.topology };
}

/** Atlas refuses to map the whole home folder or the file system root (an AI tool opened outside any project). */
export class NoProjectError extends Error {
  constructor(folder: string, pinned = false) {
    super(
      `${folder} is not a project folder, so Atlas will not map it. ` +
        (pinned
          ? 'This server was started with that folder as --root. Set --root to one project folder in the MCP config of your AI tool, then restart it.'
          : 'AI agent: call this tool again with "root" set to the absolute path of the project you are working in. ' +
        '(Or open your AI tool in a project folder, or start the server with --root <folder>.)'),
    );
  }
}

function assertProject(root: string, userHome: string, pinned = false): string {
  if (isHomeOrFsRoot(root, userHome)) throw new NoProjectError(root, pinned);
  return root;
}

/** Workspace folders a client reported through MCP `roots/list` (file URIs only). */
export function rootsToPaths(result: unknown): string[] {
  const roots = (result as { roots?: unknown })?.roots;
  if (!Array.isArray(roots)) return [];
  const paths: string[] = [];
  for (const r of roots) {
    const uri = (r as { uri?: unknown })?.uri;
    if (typeof uri === 'string' && uri.startsWith('file://')) {
      try {
        paths.push(fileURLToPath(uri));
      } catch {
        // Not a local file URI.
      }
    }
  }
  return paths;
}

function asStringArray(val: unknown, field: string): string[] {
  if (!Array.isArray(val) || val.length === 0 || !val.every((v) => typeof v === 'string')) {
    throw new Error(`${field} must be a non-empty array of strings.`);
  }
  return val;
}

function asNumber(val: unknown): number | undefined {
  return typeof val === 'number' && !Number.isNaN(val) ? val : undefined;
}

const TOOL_NAMES = new Set<string>(MCP_TOOLS.map((t) => t.name));

/** Metrics keep only Atlas's own tool names; anything else a client sends is logged as "unknown" (02/AC-16). */
const metricToolName = (name: string): string => (TOOL_NAMES.has(name) ? name : 'unknown');

interface CachedIndex {
  root: string;
  out: string;
  map: CodeMap;
  topology: Topology;
  /** Git HEAD + dirty-file mtime/size stamp when inside a real Git repo; undefined otherwise. */
  gitStamp?: string;
  checkedAt: number;
}

/**
 * Fast O(changed) Git working-tree stamp: HEAD + `git status --porcelain` + `statSync` on ONLY dirty/untracked files.
 * Returns `undefined` when not inside a Git repository (so callers fall back to incremental `scan()`).
 */
function computeGitStamp(root: string): string | undefined {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const status = execFileSync('git', ['status', '--porcelain', '-uall', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    if (!status) return `${head}|clean`;
    const parts = [head];
    const entries = status.split('\0').filter(Boolean);
    for (const entry of entries) {
      const rel = entry.slice(3);
      if (!rel || rel.startsWith('.faber-atlas/')) continue;
      const st = fs.statSync(path.join(root, rel), { throwIfNoEntry: false });
      parts.push(st ? `${entry}:${st.size}:${st.mtimeMs}` : `${entry}:gone`);
    }
    return parts.join('|');
  } catch {
    return undefined;
  }
}

export class McpHandler {
  private readonly explicitRoot?: string;
  private readonly explicitOut?: string;
  private readonly cwd: string;
  private readonly userHome: string;
  private readonly fresh: boolean;
  private clientRoots: string[] = [];
  private rootsWaiter: Promise<void> = Promise.resolve();
  private releaseRoots?: () => void;
  /** Per-output-dir in-memory index cache for <5ms warm MCP queries. */
  private readonly indexCache = new Map<string, CachedIndex>();
  /** Per-output-dir refresh lock: serializes index writes without blocking concurrent read queries! */
  private readonly refreshLocks = new Map<string, Promise<{ map: CodeMap; topology: Topology }>>();
  /** Set by `initialize` when the client can answer `roots/list`. */
  clientHasRoots = false;

  constructor(options: McpServerOptions = {}) {
    this.explicitRoot = options.root === undefined ? undefined : path.resolve(options.root);
    this.explicitOut = options.out === undefined ? undefined : path.resolve(options.out);
    this.cwd = path.resolve(options.cwd ?? process.cwd());
    this.userHome = options.userHome ?? os.homedir();
    this.fresh = options.fresh !== false;
  }

  /**
   * The project this server maps (02/AC-18): `--root` when given; else the git root at or above the client's workspace
   * root (the one holding the start folder, or the first), or above the folder the tool started the server in.
   */
  get root(): string {
    return this.resolveRoot();
  }

  get out(): string {
    return this.outFor();
  }

  /**
   * The project a call maps (02/AC-18, 02/AC-20): `--root`; else the call's own `root` argument; else the git root
   * at or above the client's workspace root (the one holding the start folder, or the first), or above the folder
   * the tool started the server in. Never the home folder or `/`, not even with `--root` (02/AC-26).
   */
  resolveRoot(argRoot?: unknown): string {
    if (this.explicitRoot) return assertProject(this.explicitRoot, this.userHome, true);
    if (typeof argRoot === 'string' && argRoot.trim()) {
      const given = argRoot.trim();
      if (!path.isAbsolute(given)) throw new Error(`root must be an absolute path (got "${given}").`);
      if (!fs.existsSync(given) || !fs.statSync(given).isDirectory()) throw new Error(`root ${given} is not a folder.`);
      return assertProject(projectRootFrom(given), this.userHome);
    }
    const inside = this.clientRoots.find((r) => this.cwd === r || this.cwd.startsWith(`${r}${path.sep}`));
    // Claude Code reports the folder it was opened in, which can be a subfolder: go up to its git root too.
    const picked = projectRootFrom(inside ?? this.clientRoots[0] ?? this.cwd);
    return assertProject(picked, this.userHome);
  }

  private outFor(argRoot?: unknown): string {
    const hasArg = typeof argRoot === 'string' && argRoot.trim() !== '';
    return this.explicitOut && (!hasArg || this.explicitRoot) ? this.explicitOut : path.join(this.resolveRoot(argRoot), '.faber-atlas');
  }

  /** Set by serveMcp: sends a new roots/list request (and makes calls wait for it). */
  requestRoots?: () => void;

  /** True when the project can only come from the client: no --root, no root argument, no roots yet, start folder not a project. */
  private needsClientRoots(args: Record<string, unknown>): boolean {
    if (this.explicitRoot || (typeof args.root === 'string' && args.root.trim()) || this.clientRoots.length) return false;
    try {
      this.resolveRoot();
      return false;
    } catch {
      return this.clientHasRoots;
    }
  }

  /** A `roots/list` request is on its way; tool calls wait for its answer (at most `timeoutMs`). */
  expectRoots(timeoutMs = 2000): void {
    this.rootsWaiter = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.releaseRoots = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  setClientRoots(result: unknown): void {
    this.clientRoots = rootsToPaths(result).map((p) => path.resolve(p));
    this.releaseRoots?.();
  }

  private async loadIndex(root: string, out: string): Promise<{ map: CodeMap; topology: Topology }> {
    const cacheKey = `${root}::${out}`;
    const cached = this.indexCache.get(cacheKey);
    if (!this.fresh) {
      if (cached) return { map: cached.map, topology: cached.topology };
      const loaded = { map: readCodeMap(out), topology: readTopology(out) };
      this.indexCache.set(cacheKey, { root, out, ...loaded, checkedAt: Date.now() });
      return loaded;
    }

    // Fast path: if cached in RAM and Git working-tree stamp is unchanged (or checked within 200ms), 0 walks & 0 disk I/O!
    if (cached) {
      const now = Date.now();
      if (cached.gitStamp !== undefined) {
        if (now - cached.checkedAt < 200) return { map: cached.map, topology: cached.topology };
        const stamp = computeGitStamp(root);
        if (stamp !== undefined && stamp === cached.gitStamp) {
          cached.checkedAt = now;
          return { map: cached.map, topology: cached.topology };
        }
      }
    }

    // Deduplicate concurrent refreshes for the same index so two scans never race on disk writes.
    const inflight = this.refreshLocks.get(cacheKey);
    if (inflight) return inflight;

    const refresh = (async () => {
      const gitStamp = computeGitStamp(root);
      const loaded = await ensureFreshIndex(root, out);
      this.indexCache.set(cacheKey, { root, out, ...loaded, gitStamp, checkedAt: Date.now() });
      return loaded;
    })();
    this.refreshLocks.set(cacheKey, refresh);
    try {
      return await refresh;
    } finally {
      this.refreshLocks.delete(cacheKey);
    }
  }

  /** Concurrent read-only tool calls run in parallel; only index refreshes per output folder are serialized. */
  async callToolQueued(name: string, args: Record<string, unknown> = {}) {
    // Roots that came late, or empty at first: ask again before giving up on the project.
    if (this.needsClientRoots(args)) this.requestRoots?.();
    await this.rootsWaiter;
    return this.callTool(name, args);
  }

  private record(argRoot: unknown, data: { tool: string; zoom?: number; durationMs: number; responseTokens: number; ok: boolean }): void {
    let out: string;
    try {
      out = this.outFor(argRoot);
    } catch {
      return; // No project folder: nothing to log into.
    }
    recordMcpMetric(out, data);
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
    const started = Date.now();
    const zoom = name === 'map' ? (asNumber(args.zoom) ?? 1) : undefined;
    try {
      const root = this.resolveRoot(args.root);
      const { map, topology } = await this.loadIndex(root, this.outFor(args.root));
      let text: string;
      switch (name) {
        case 'investigate': {
          if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('query is required.');
          const result = investigate(map, root, args.query, {
            budget: asNumber(args.budget),
            folder: typeof args.folder === 'string' ? args.folder : undefined,
            limit: asNumber(args.limit),
            depth: asNumber(args.depth),
            includeTests: args.includeTests === true,
          });
          text = renderInvestigate(result);
          break;
        }
        case 'search': {
          if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('query is required.');
          const result = search(map, args.query, {
            folder: typeof args.folder === 'string' ? args.folder : undefined,
            limit: asNumber(args.limit),
            includeTests: args.includeTests === true,
          });
          text = renderSearch(result);
          break;
        }
        case 'map': {
          const z = (asNumber(args.zoom) ?? 1) as ZoomLevel;
          if (z !== 0 && z !== 1 && z !== 2) throw new Error('zoom must be 0, 1, or 2.');
          text = fitMap(map, {
            folder: typeof args.folder === 'string' ? args.folder : undefined,
            zoom: z,
            includeTests: args.includeTests === true,
            fields: args.fields === true,
            full: args.full === true,
            depth: asNumber(args.depth),
            foldersOnly: args.foldersOnly === true,
          });
          break;
        }
        case 'brief': {
          const files = asStringArray(args.files, 'files');
          text = cutAnswer(briefsText(map, files), 'ask for fewer files');
          break;
        }
        case 'neighborhood': {
          const files = asStringArray(args.files, 'files');
          const result = neighborhood(map, topology, files, { budget: asNumber(args.budget) });
          const budget = asNumber(args.budget) ?? 0;
          text = cutAnswer(args.list === true ? neighborhoodList(result) : neighborhoodText(result), 'pass list=true for the paths only', Math.max(budget, MAX_ANSWER_TOKENS));
          break;
        }
        case 'flow': {
          if (typeof args.symbol !== 'string' || !args.symbol.trim()) throw new Error('symbol is required.');
          const rawDepth = asNumber(args.depth);
          const depth = rawDepth === undefined ? undefined : Math.max(1, Math.min(Math.trunc(rawDepth), 10));
          const result = flow(map, args.symbol, { depth, includeTests: args.includeTests === true });
          text = fitFlow(result);
          break;
        }
        case 'impact': {
          const rawDepth = asNumber(args.depth);
          const depth = rawDepth === undefined ? undefined : Math.max(1, Math.min(Math.trunc(rawDepth), 10));
          if (args.diff === true) {
            const result = diffImpact(map, root, {
              base: typeof args.base === 'string' ? args.base : undefined,
              depth,
            });
            text = cutAnswer(renderDiffImpact(result), 'pass a narrower --base or check individual symbols');
            break;
          }
          if (typeof args.symbol !== 'string' || !args.symbol.trim()) throw new Error('symbol is required (or pass diff=true).');
          const result = impact(map, args.symbol, { depth, includeTests: args.includeTests === true });
          text = fitFlow(result);
          break;
        }
        case 'read': {
          if (typeof args.target !== 'string' || !args.target.trim()) throw new Error('target is required.');
          const result = readTarget(map, root, args.target, { maxLines: asNumber(args.maxLines) });
          text = cutAnswer(renderReadTarget(result), 'pass a smaller maxLines');
          break;
        }
        case 'hubs': {
          const top = Math.max(1, Math.min(Math.trunc(asNumber(args.top) ?? 10), 100));
          const list = rankHubs(topology.nodes, top);
          text = list.map((h, i) => `#${i + 1}  ${h.path}  score ${h.centralityScore}  in ${h.inDegree}  out ${h.outDegree}  pagerank ${h.pageRank}`).join('\n');
          break;
        }
        case 'health': {
          const limits = checkLimits({
            maxFileLines: asNumber(args.maxFileLines),
            maxFunctionLines: asNumber(args.maxFunctionLines),
            hardFunctionLines: asNumber(args.hardFunctionLines),
            maxNestingDepth: asNumber(args.maxNestingDepth),
            minDuplicateLines: asNumber(args.minDuplicateLines),
          });
          const report = health(map, topology, root, limits, PACKS);
          // A cut answer keeps its start, so the totals come first.
          const totalsFirst: Partial<HealthReport> = { totals: report.totals };
          text = cutAnswer(JSON.stringify({ ...totalsFirst, ...report }, null, 2), 'raise the limits to see the worst cases only');
          break;
        }
        default:
          throw new Error(`Unknown tool: ${name}`);
      }
      this.record(args.root, {
        tool: metricToolName(name),
        zoom,
        durationMs: Date.now() - started,
        responseTokens: estimateTokens(text),
        ok: true,
      });
      return { content: [{ type: 'text', text }] };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.record(args.root, {
        tool: metricToolName(name),
        zoom,
        durationMs: Date.now() - started,
        responseTokens: estimateTokens(msg),
        ok: false,
      });
      return { content: [{ type: 'text', text: `Error: ${msg}` }], isError: true };
    }
  }

  async handleMessage(req: JsonRpcRequest): Promise<JsonRpcResponse | undefined> {
    const id = req.id ?? null;
    if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
      return undefined;
    }
    if (req.method === 'initialize') {
      const caps = req.params?.capabilities as { roots?: unknown } | undefined;
      this.clientHasRoots = !!caps && typeof caps === 'object' && !!caps.roots;
      const clientVersion = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2024-11-05';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'faber-atlas', version: GENERATOR_VERSION },
          instructions: SERVER_INSTRUCTIONS,
        },
      };
    }
    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (req.method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }
    if (req.method === 'tools/call') {
      const name = typeof req.params?.name === 'string' ? req.params.name : '';
      const args = (req.params?.arguments && typeof req.params.arguments === 'object')
        ? req.params.arguments as Record<string, unknown>
        : {};
      const result = await this.callToolQueued(name, args);
      return { jsonrpc: '2.0', id, result };
    }
    if (req.id === undefined) return undefined;
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  }
}

/** Runs the stdio MCP server until the input stream closes. */
export async function serveMcp(options: McpServerOptions = {}): Promise<void> {
  const input: Readable = options.input ?? process.stdin;
  const output: Writable = options.output ?? process.stdout;
  const handler = new McpHandler(options);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const send = (msg: unknown) => output.write(`${JSON.stringify(msg)}\n`);
  const pending: Array<Promise<void>> = [];
  let rootsRequest = 0;
  const log = (msg: string) => (options.log ?? ((m: string) => process.stderr.write(`faber-atlas mcp: ${m}\n`)))(msg);
  const askRoots = () => {
    if (!handler.clientHasRoots || options.root !== undefined) return;
    handler.expectRoots();
    send({ jsonrpc: '2.0', id: `faber-atlas-roots-${++rootsRequest}`, method: 'roots/list' });
  };
  handler.requestRoots = askRoots;
  log(`started in ${options.cwd ?? process.cwd()}${options.root ? ` (--root ${options.root})` : ''}`);

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let req: JsonRpcRequest & { result?: unknown; error?: unknown };
    try {
      req = JSON.parse(line) as JsonRpcRequest & { result?: unknown; error?: unknown };
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    // The client's answer to our roots/list request.
    if (req.method === undefined && typeof req.id === 'string' && req.id.startsWith('faber-atlas-roots-')) {
      handler.setClientRoots(req.error ? {} : req.result);
      log(req.error ? 'the client could not list its workspace roots' : `client workspace roots: ${rootsToPaths(req.result).join(', ') || '(none)'}`);
      continue;
    }
    if (req.method === 'notifications/initialized' || req.method === 'notifications/roots/list_changed') {
      askRoots();
      continue;
    }
    if (req.method === 'initialize') {
      const caps = (req.params?.capabilities ?? {}) as { roots?: unknown };
      log(caps.roots ? 'client can list workspace roots' : 'client does not list workspace roots; calls need a root argument outside a project');
    }
    // Answered without blocking the reader, so a roots/list answer can arrive while a tool call waits for it.
    const done = handler.handleMessage(req).then((resp) => {
      if (resp) send(resp);
    });
    pending.push(done);
  }
  await Promise.all(pending);
}
