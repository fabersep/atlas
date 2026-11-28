import readline from 'node:readline';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { PACKS } from '../../packs/index.js';
import { rankHubs } from '../graph/topology.js';
import { checkLimits, health } from '../health/health.js';
import { recordMcpMetric } from '../metrics/log.js';
import type { CodeMap, Topology } from '../model.js';
import { readCodeMap, readTopology } from '../outputs.js';
import { flow, impact, renderFlow } from '../queries/flow.js';
import { renderMap, type ZoomLevel } from '../queries/map.js';
import { neighborhood } from '../queries/neighborhood.js';
import { scan } from '../scan/scan.js';
import { briefsText, neighborhoodList, neighborhoodText } from '../text/briefs.js';
import { estimateTokens } from '../tokens.js';
import { GENERATOR_VERSION } from '../version.js';

/**
 * Thin zero-dependency stdio MCP server (`faber-atlas mcp`).
 * Exposes `map`, `brief`, `neighborhood`, `flow`, `impact`, `hubs`, and `health`
 * with automatic incremental freshness before every query.
 */

export interface McpServerOptions {
  /** Workspace root to scan and query (default: process.cwd()). */
  root?: string;
  /** Output directory for `.faber-atlas` artifacts (default: `<root>/.faber-atlas`). */
  out?: string;
  /** Run incremental scan automatically before each query (default: true). */
  fresh?: boolean;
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
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: 'map',
    description: 'Layered structural map of the codebase. Start with zoom=0 (~200 tokens) to see folders and roles, then zoom=1 on relevant folders (files + top-level symbols, tests excluded) before calling brief, flow, or impact.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Optional subfolder or file path relative to repo root.' },
        zoom: { type: 'integer', enum: [0, 1, 2], description: '0: folders with counts & roles; 1: files + top-level symbols (default); 2: method-level compact map.' },
        includeTests: { type: 'boolean', description: 'Include test/spec files in zoom 0/1 maps (default: false).' },
        fields: { type: 'boolean', description: 'Include fields and getters in zoom 2 summaries.' },
        full: { type: 'boolean', description: 'Print full public declaration signatures.' },
        depth: { type: 'integer', minimum: 0, description: 'Maximum folder depth below root.' },
        foldersOnly: { type: 'boolean', description: 'Print folder structure only.' },
      },
    },
  },
  {
    name: 'brief',
    description: 'Compact declaration skeletons (signatures, roles, entrypoints, thrown exceptions — without bodies) for one or more files.',
    inputSchema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Project-relative file paths.' },
      },
    },
  },
  {
    name: 'neighborhood',
    description: 'Target file(s) plus their direct imports and importers (and optionally second ring within a token budget) with briefs.',
    inputSchema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Project-relative target file paths.' },
        budget: { type: 'integer', minimum: 1, description: 'Optional token budget to include second-ring dependencies.' },
        list: { type: 'boolean', description: 'Return only file paths and token counts without briefs.' },
      },
    },
  },
  {
    name: 'flow',
    description: 'Trace downstream execution flow from a symbol (e.g. "AuthController.changePassword", "OrderService.place", "event:OrderPlaced", "job:SendReceipt") across calls, inherited fields, interface implementations, @OnEvent, @OnJob, and C# MediatR handlers.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        symbol: { type: 'string', description: 'Symbol name: Class.method, file#Class.method, functionName, event:<name>, or job:<name>.' },
        depth: { type: 'integer', minimum: 1, maximum: 10, description: 'Maximum traversal depth (default: 4).' },
        includeTests: { type: 'boolean', description: 'Include test files in traversal (default: false).' },
      },
    },
  },
  {
    name: 'impact',
    description: 'Trace upstream callers and entrypoints (HTTP routes, events, jobs) that reach a symbol.',
    inputSchema: {
      type: 'object',
      required: ['symbol'],
      properties: {
        symbol: { type: 'string', description: 'Symbol name: Class.method, file#Class.method, functionName, event:<name>, or job:<name>.' },
        depth: { type: 'integer', minimum: 1, maximum: 10, description: 'Maximum traversal depth (default: 4).' },
        includeTests: { type: 'boolean', description: 'Include test files in traversal (default: false).' },
      },
    },
  },
  {
    name: 'hubs',
    description: 'List the most central/connected files in the dependency graph by centrality score and PageRank.',
    inputSchema: {
      type: 'object',
      properties: {
        top: { type: 'integer', minimum: 1, maximum: 100, description: 'Number of top hubs to return (default: 10).' },
      },
    },
  },
  {
    name: 'health',
    description: 'Check code health against explicit limits (file length, function length, nesting depth, duplicate blocks, import cycles).',
    inputSchema: {
      type: 'object',
      required: ['maxFileLines', 'maxFunctionLines', 'hardFunctionLines', 'maxNestingDepth', 'minDuplicateLines'],
      properties: {
        maxFileLines: { type: 'integer', minimum: 1 },
        maxFunctionLines: { type: 'integer', minimum: 1 },
        hardFunctionLines: { type: 'integer', minimum: 1 },
        maxNestingDepth: { type: 'integer', minimum: 0 },
        minDuplicateLines: { type: 'integer', minimum: 1 },
      },
    },
  },
] as const;

/** Ensures `.faber-atlas` outputs are up to date via incremental scan (re-parses only modified files). */
export async function ensureFreshIndex(root: string, out: string): Promise<{ map: CodeMap; topology: Topology }> {
  const result = await scan({ root, out, packs: PACKS });
  return { map: result.map, topology: result.topology };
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

export class McpHandler {
  private readonly root: string;
  private readonly out: string;
  private readonly fresh: boolean;

  constructor(options: McpServerOptions = {}) {
    this.root = path.resolve(options.root ?? process.cwd());
    this.out = path.resolve(options.out ?? path.join(this.root, '.faber-atlas'));
    this.fresh = options.fresh !== false;
  }

  private async loadIndex(): Promise<{ map: CodeMap; topology: Topology }> {
    if (this.fresh) return ensureFreshIndex(this.root, this.out);
    return { map: readCodeMap(this.out), topology: readTopology(this.out) };
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
    const started = Date.now();
    const zoom = name === 'map' ? (asNumber(args.zoom) ?? 1) : undefined;
    try {
      const { map, topology } = await this.loadIndex();
      let text: string;
      switch (name) {
        case 'map': {
          const z = (asNumber(args.zoom) ?? 1) as ZoomLevel;
          if (z !== 0 && z !== 1 && z !== 2) throw new Error('zoom must be 0, 1, or 2.');
          text = renderMap(map, {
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
          text = briefsText(map, files);
          break;
        }
        case 'neighborhood': {
          const files = asStringArray(args.files, 'files');
          const result = neighborhood(map, topology, files, { budget: asNumber(args.budget) });
          text = args.list === true ? neighborhoodList(result) : neighborhoodText(result);
          break;
        }
        case 'flow': {
          if (typeof args.symbol !== 'string' || !args.symbol.trim()) throw new Error('symbol is required.');
          const result = flow(map, args.symbol, { depth: asNumber(args.depth), includeTests: args.includeTests === true });
          text = renderFlow(result);
          break;
        }
        case 'impact': {
          if (typeof args.symbol !== 'string' || !args.symbol.trim()) throw new Error('symbol is required.');
          const result = impact(map, args.symbol, { depth: asNumber(args.depth), includeTests: args.includeTests === true });
          text = renderFlow(result);
          break;
        }
        case 'hubs': {
          const top = asNumber(args.top) ?? 10;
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
          const report = health(map, topology, this.root, limits, PACKS);
          text = JSON.stringify(report, null, 2);
          break;
        }
        default:
          throw new Error(`Unknown tool: ${name}`);
      }
      recordMcpMetric(this.out, {
        tool: metricToolName(name),
        zoom,
        durationMs: Date.now() - started,
        responseTokens: estimateTokens(text),
        ok: true,
      });
      return { content: [{ type: 'text', text }] };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      recordMcpMetric(this.out, {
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
      const clientVersion = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : '2024-11-05';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'faber-atlas', version: GENERATOR_VERSION },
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
      const result = await this.callTool(name, args);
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

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(line) as JsonRpcRequest;
    } catch {
      const errResp: JsonRpcResponse = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
      output.write(`${JSON.stringify(errResp)}\n`);
      continue;
    }
    const resp = await handler.handleMessage(req);
    if (resp) output.write(`${JSON.stringify(resp)}\n`);
  }
}
