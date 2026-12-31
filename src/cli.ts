#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { PACKS } from '../packs/index.js';
import { rankHubs } from './graph/topology.js';
import { compareHealth } from './health/compare.js';
import { checkLimits, health } from './health/health.js';
import { HealthLimitsError, type HealthReport } from './health/types.js';
import { hygieneCli } from './hygiene/cli.js';
import { ALL_ENGINES, detectInstalledEngines, planOrApplyInit, type EngineName } from './init/init.js';
import { formatInitPlan, initReport } from './init/report.js';
import { pickEngines } from './init/select.js';
import {
  defaultUserHome,
  discoverLiveAgyModels,
  formatScoutStatus,
  readCurrentScoutConfigs,
  runInteractiveScout,
  setScoutConfig,
  type EffortLevel,
  type ScoutEngine,
} from './init/scout.js';
import { preGrepEnrich, type PreToolUseInput } from './context/pre-grep.js';
import { preInvokeEnrich, type PreInvocationInput } from './context/pre-invoke.js';
import { prePromptEnrich, type PrePromptInput } from './context/pre-prompt.js';
import { ensureFreshIndex, projectRootFrom, serveMcp } from './mcp/server.js';
import { formatDoctor, runDoctor } from './metrics/doctor.js';
import { computeStats, formatShareCard, formatStats } from './metrics/stats.js';
import { readCodeMap, readTopology } from './outputs.js';
import { flow, impact, renderFlow, UnknownSymbolError } from './queries/flow.js';
import { diffImpact, renderDiffImpact } from './queries/diffImpact.js';
import { investigate, renderInvestigate } from './queries/investigate.js';
import { leftOutLine, renderMap, type ZoomLevel } from './queries/map.js';
import { neighborhood } from './queries/neighborhood.js';
import { readTarget, renderReadTarget } from './queries/read.js';
import { renderSearch, search } from './queries/search.js';
import { scan } from './scan/scan.js';
import { briefsText, neighborhoodList, neighborhoodText } from './text/briefs.js';
import type { ScanSummary } from './model.js';
import { GENERATOR_VERSION } from './version.js';

const USAGE = `Usage: faber-atlas <command> [options]   (--version prints the version, --help this text)

  scan <folder> [--out <dir>] [--exclude <path>]... [--full] [--json]
        Scan a folder and write ast_code_map.json, topology.json, TopologyFULL.txt and
        project_structure.md to --out (default <folder>/.faber-atlas). Unchanged files are not parsed
        again unless --full is given.
  map [<subfolder or file>] [--out <dir>] [--zoom 0|1|2] [--include-tests] [--fields] [--full] [--depth <n>] [--folders]
        Print the repo map of the scanned folder, a subfolder, or one file's declarations.
        --zoom 0: folders with file counts and roles. --zoom 1: files + top-level symbols (tests
        excluded unless --include-tests). --zoom 2: method-level compact map (default).
  neighborhood <file>... [--budget <tokens>] [--contents [--root <folder>]] [--list] [--out <dir>] [--json]
        The files around the given ones with their briefs (declarations without bodies, data shapes).
        Without --budget: every file they import and every file importing them. With --budget: also
        the next ring, most central first, while they fit. --contents prints whole files instead,
        read from --root (default: the folder that holds --out). --list prints only the paths.
  brief <file>... [--out <dir>]
        The briefs of the given files.
  flow <symbol> [--depth <n>] [--include-tests] [--out <dir>] [--json]
        Linearized downstream call, event, job, and implementation flow tree from <symbol> (default depth 4).
  impact <symbol> [--depth <n>] [--include-tests] [--out <dir>] [--json]
        Upstream callers and entrypoints that reach <symbol> (default depth 4).
  impact --diff [--base <ref>] [--depth <n>] [--root <folder>] [--out <dir>] [--fresh] [--json]
        Changed files, declarations, callers, and affected tests in the working tree.
  read <target> [--max-lines <n>] [--root <folder>] [--out <dir>] [--fresh] [--json]
        Read an enclosing declaration by symbol or file:line (default maximum 160 lines).
  hubs [--top <n>] [--out <dir>] [--json]
        The most connected files.
  health <folder> --max-file-lines <n> --max-function-lines <n> --hard-function-lines <n>
         --max-nesting-depth <n> --min-duplicate-lines <n> [--out <dir>] [--json]
        Files and functions over the limits (length and nesting depth), duplicated blocks and import cycles of the scanned folder
        (--out defaults to <folder>/.faber-atlas). Every limit is required; none is assumed.
  health-compare <before.json> <after.json> [--json]
        What changed between two health reports made with the same limits: limits crossed, new
        duplicates, new cycles, and the totals before and after.
  investigate <query> [--budget <tokens>] [--folder <dir>] [--limit <n>] [--depth <n>] [--include-tests] [--out <dir>] [--root <folder>] [--fresh] [--json]
        One-call context pack: structural search hits, flow/impact chains, budgeted source excerpts, and related tests.
  search <query> [--folder <dir>] [--limit <n>] [--include-tests] [--out <dir>] [--fresh] [--json]
        Fast structural search across symbols, files, HTTP routes, events, and jobs.
  pre-grep [--tool <grep|rg>]
        Claude Code PreToolUse hook for Grep and the grep/rg searches in shell commands: reads hook JSON on stdin and enriches them with Atlas matches.
  pre-prompt
        Claude Code UserPromptSubmit hook: reads hook JSON on stdin and injects Atlas matches for each user prompt.
  pre-invoke
        Antigravity PreInvocation hook: reads hook JSON on stdin and injects Atlas matches for each new prompt.
  mcp [--root <folder>] [--out <dir>] [--no-fresh]
        Start a stdio MCP server exposing investigate, search, map, brief, neighborhood, flow, impact, read, hubs, and health.
        Without --root it maps the project the AI tool has open (its workspace root, else the git
        root above the folder it starts in), never the whole home folder. Runs an incremental scan
        before each query unless --no-fresh is given.
  init [--engine <name>]... [--scout-model <m>] [--scout-effort <low|medium|high>] [--no-scout] [--no-rules] [--no-allow] [--no-hooks] [--output-hook] [--agents-md] [--root <folder>] [--preview | --undo] [--details] [--yes] [--json]
        One-time setup (needs the global command: npm install -g @fabersep/atlas) for every project: the MCP server and a read-only Scout for the AI tools found on
        this machine (or each --engine). Claude Desktop maps one project folder: --root, else the current one.
        In a terminal you pick the tools first (--yes skips that). Applies directly (with .faber-atlas.bak
        backups); --preview writes nothing, --undo removes what Atlas added, --details lists every change.
        --agents-md also adds a navigation block to this project's AGENTS.md.
        For Claude Code it also adds a short Atlas block to ~/.claude/CLAUDE.md (--no-rules skips it),
        allows Atlas's read-only tools (--no-allow skips it), and installs a PreToolUse enrich hook for Grep and grep/rg shell commands
        in ~/.claude/settings.json (--no-hooks skips it). Output Hygiene rules, the log-scout agent and the
        atlas-quiet-tests skill are added too; --output-hook also wraps plain shell commands in "hygiene run" (Claude Code only).
  scout [--engine <claude-code|antigravity>] [--model <name>] [--effort <low|medium|high>] [--discover] [--json]
        Inspect or configure the read-only Scout model and reasoning effort per environment.
        Run interactively without flags to pick from supported tiers, or pass --model/--effort directly.
  stats [--out <dir>] [--days <n>] [--share] [--json]
        Show local, zero-telemetry token compression, zoom sizes, scan latency, and MCP usage.
        Pass --share for a strictly anonymized Markdown benchmark card.
  doctor [--root <folder>] [--out <dir>] [--json]
        Read-only health check of Node runtime, index schema/freshness, parse health, .gitignore, and Output Hygiene.
  hygiene run [--mode auto|check|general] [--no-redact] [--max-lines <n>] ... -- <command> [args...]
        Run a command (no shell, stdin closed). Small output prints as is; large output is saved to
        .faber-atlas/logs/ and replaced by a one-line PASS (check commands) or a Preview Card. CLI only.

Queries read the outputs in --out (default ./.faber-atlas) and never parse again unless --fresh is given
(with --root <folder>, defaulting to the parent of --out).
`;

const LIMIT_FLAGS = {
  maxFileLines: 'max-file-lines', maxFunctionLines: 'max-function-lines', hardFunctionLines: 'hard-function-lines',
  maxNestingDepth: 'max-nesting-depth', minDuplicateLines: 'min-duplicate-lines',
} as const;
const VALUE_FLAGS = new Set([
  'out', 'exclude', 'depth', 'budget', 'top', 'root', 'zoom', 'engine', 'days',
  'model', 'effort', 'scout-model', 'scout-effort', 'limit', 'folder', 'tool', 'base', 'max-lines',
  ...Object.values(LIMIT_FLAGS),
]);

interface Args {
  positional: string[];
  values: Map<string, string[]>;
  flags: Set<string>;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { positional: [], values: new Map(), flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : undefined;
    if (!name) args.positional.push(argv[i]);
    else if (VALUE_FLAGS.has(name)) args.values.set(name, [...(args.values.get(name) ?? []), argv[++i]]);
    else args.flags.add(name);
  }
  return args;
}

/** The options of the commands that edit the user's own config files. */
const INIT_OPTIONS = new Set([
  'engine', 'scout-model', 'scout-effort', 'root', 'no-scout', 'no-rules', 'no-allow', 'no-hooks', 'output-hook',
  'agents-md', 'preview', 'dry-run', 'apply', 'undo', 'details', 'yes', 'json',
]);
/** `scout --root` has no effect since the Scout moved to the user's folders; it is still accepted. */
const SCOUT_OPTIONS = new Set(['engine', 'model', 'effort', 'discover', 'status', 'json', 'root']);

/** Why the options cannot be used, checked before anything is written; undefined when they are fine. */
function optionProblem(args: Args, allowed: Set<string>): string | undefined {
  const unknown = [...args.flags, ...args.values.keys()].find((name) => !allowed.has(name));
  if (unknown) return `unknown option --${unknown}.`;
  const short = args.positional.find((arg) => arg.startsWith('-'));
  if (short) return `unknown option ${short}.`;
  for (const [name, given] of args.values) {
    if (given.some((v) => !v || v.startsWith('-'))) return `--${name} needs a value.`;
  }
  const engine = args.values.get('engine')?.find((e) => !ALL_ENGINES.includes(e as EngineName));
  return engine ? `unknown engine "${engine}" (choose from ${ALL_ENGINES.join(', ')}).` : undefined;
}

const value = (args: Args, name: string) => args.values.get(name)?.[0];
const numberValue = (args: Args, name: string) => (value(args, name) === undefined ? undefined : Number(value(args, name)));
const outDir = (args: Args) => path.resolve(value(args, 'out') ?? '.faber-atlas');
const rootDir = (args: Args) => path.resolve(value(args, 'root') ?? path.dirname(outDir(args)));

async function loadMap(args: Args) {
  const out = outDir(args);
  if (args.flags.has('fresh')) return (await ensureFreshIndex(rootDir(args), out)).map;
  return readCodeMap(out);
}

async function loadIndex(args: Args) {
  const out = outDir(args);
  if (args.flags.has('fresh')) return ensureFreshIndex(rootDir(args), out);
  return { map: readCodeMap(out), topology: readTopology(out) };
}

function printSummary(s: ScanSummary): void {
  console.log(`Scanned ${s.files} files (${s.parsed} parsed, ${s.reused} unchanged) in ${s.durationMs} ms; ${s.symbols} declarations.`);
  for (const f of s.failed) console.log(`  failed  ${f.path}: ${f.error}`);
  for (const f of s.partial ?? []) console.log(`  partial  ${f.path}: ${f.error} (declarations outside the broken part are kept)`);
  const unsupported = Object.entries(s.unsupported).map(([ext, n]) => `${ext} (${n})`);
  if (unsupported.length) console.log(`  unsupported (listed without declarations): ${unsupported.join(', ')}`);
  const leftOut = leftOutLine(s);
  if (leftOut) console.log(leftOut);
}

async function runScan(args: Args): Promise<number> {
  const folder = args.positional[1];
  if (!folder) { console.error('scan needs a folder.'); return 2; }
  const out = value(args, 'out');
  const result = await scan({ root: folder, out: out && path.resolve(out), exclude: args.values.get('exclude'), full: args.flags.has('full'), packs: PACKS });
  if (args.flags.has('json')) console.log(JSON.stringify({ out: result.out, generatorVersion: result.map.generatorVersion, schemaVersion: result.map.schemaVersion, summary: result.map.summary }, null, 2));
  else printSummary(result.map.summary);
  return 0;
}

async function runNeighborhood(args: Args): Promise<number> {
  const budget = numberValue(args, 'budget');
  const files = args.positional.slice(1);
  if (!files.length || Number.isNaN(budget)) { console.error('neighborhood needs files, and --budget <tokens> must be a number.'); return 2; }
  const contents = args.flags.has('contents');
  const { map, topology } = await loadIndex(args);
  const result = neighborhood(map, topology, files, { budget, contents });
  if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
  else if (args.flags.has('list')) console.log(neighborhoodList(result));
  else console.log(neighborhoodText(result, contents ? { root: rootDir(args) } : undefined));
  return 0;
}

async function runBrief(args: Args): Promise<number> {
  const files = args.positional.slice(1);
  if (!files.length) { console.error('brief needs files.'); return 2; }
  console.log(briefsText(await loadMap(args), files));
  return 0;
}

async function runFlow(args: Args, direction: 'downstream' | 'upstream'): Promise<number> {
  if (direction === 'upstream' && args.flags.has('diff')) {
    const depth = numberValue(args, 'depth');
    if (Number.isNaN(depth)) { console.error('impact --diff: --depth must be a number.'); return 2; }
    const base = value(args, 'base');
    if (args.values.has('base') && !base) { console.error('impact --diff: --base needs a Git ref.'); return 2; }
    const map = await loadMap(args);
    const result = diffImpact(map, rootDir(args), { base, depth, packs: PACKS });
    if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
    else console.log(renderDiffImpact(result));
    return 0;
  }
  const symbol = args.positional[1];
  const depth = numberValue(args, 'depth');
  if (!symbol || Number.isNaN(depth)) {
    console.error(`${direction === 'downstream' ? 'flow' : 'impact'} needs a symbol (or --diff for impact), and --depth must be a number.`);
    return 2;
  }
  const map = await loadMap(args);
  const opts = { depth, includeTests: args.flags.has('include-tests') };
  const result = direction === 'downstream' ? flow(map, symbol, opts) : impact(map, symbol, opts);
  if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
  else console.log(renderFlow(result));
  return 0;
}

async function runRead(args: Args): Promise<number> {
  const target = args.positional[1];
  const maxLines = numberValue(args, 'max-lines');
  if (!target || Number.isNaN(maxLines)) {
    console.error('read needs a target ("file.ts:84", "file.ts#Symbol", or "Class.method"), and --max-lines must be a number.');
    return 2;
  }
  const map = await loadMap(args);
  const result = readTarget(map, rootDir(args), target, { maxLines });
  if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
  else console.log(renderReadTarget(result));
  return 0;
}

async function runHubs(args: Args): Promise<number> {
  const { topology } = await loadIndex(args);
  const hubs = rankHubs(topology.nodes, numberValue(args, 'top') ?? 10);
  if (args.flags.has('json')) console.log(JSON.stringify(hubs, null, 2));
  else hubs.forEach((h, i) => console.log(`#${i + 1}  ${h.path}  score ${h.centralityScore}  in ${h.inDegree}  out ${h.outDegree}  pagerank ${h.pageRank}`));
  return 0;
}

function runHealth(args: Args): number {
  const folder = args.positional[1];
  if (!folder) { console.error('health needs a folder.'); return 2; }
  const limits = checkLimits(Object.fromEntries(Object.entries(LIMIT_FLAGS).map(([name, flag]) => [name, numberValue(args, flag)])));
  const out = path.resolve(value(args, 'out') ?? path.join(folder, '.faber-atlas'));
  const report = health(readCodeMap(out), readTopology(out), path.resolve(folder), limits, PACKS);
  if (args.flags.has('json')) { console.log(JSON.stringify(report, null, 2)); return 0; }
  const t = report.totals;
  console.log(`${t.files} files, ${t.lines} lines; ${t.filesOverLimit} files over ${limits.maxFileLines} lines; ${t.functionsOverSoft} functions over ${limits.maxFunctionLines} and ${t.functionsOverHard} over ${limits.hardFunctionLines} lines; ${t.functionsOverNesting} functions nested deeper than ${limits.maxNestingDepth}; ${t.duplicateBlocks} duplicated blocks; ${t.cycles} import cycles; ${t.notMeasured} files not measured.`);
  return 0;
}

function runHealthCompare(args: Args): number {
  const [before, after] = args.positional.slice(1);
  if (!before || !after) { console.error('health-compare needs two health reports.'); return 2; }
  const readReport = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as HealthReport;
  const result = compareHealth(readReport(before), readReport(after));
  if (args.flags.has('json')) { console.log(JSON.stringify(result, null, 2)); return 0; }
  console.log(`${result.files.length} files and ${result.functions.length} functions crossed a length limit; ${result.nesting.length} functions crossed the nesting limit; ${result.duplicates.length} new duplicated blocks; ${result.cycles.length} new import cycles; ${result.notMeasured.length} changed files not measured.`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === '--version' || argv[0] === '-v' || argv[0] === 'version') {
    console.log(GENERATOR_VERSION);
    return 0;
  }
  if (argv[0] === 'hygiene') return hygieneCli(argv.slice(1));
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const args = parseArgs(argv);
  switch (args.positional[0]) {
    case 'scan': return runScan(args);
    case 'map': {
      const zoomRaw = numberValue(args, 'zoom');
      if (zoomRaw !== undefined && zoomRaw !== 0 && zoomRaw !== 1 && zoomRaw !== 2) {
        console.error('map --zoom must be 0, 1, or 2.');
        return 2;
      }
      console.log(renderMap(await loadMap(args), {
        folder: args.positional[1],
        fields: args.flags.has('fields'),
        full: args.flags.has('full'),
        depth: numberValue(args, 'depth'),
        foldersOnly: args.flags.has('folders'),
        zoom: zoomRaw as ZoomLevel | undefined,
        includeTests: args.flags.has('include-tests'),
      }));
      return 0;
    }
    case 'neighborhood': return runNeighborhood(args);
    case 'brief': return runBrief(args);
    case 'read': return runRead(args);
    case 'flow': return runFlow(args, 'downstream');
    case 'impact': return runFlow(args, 'upstream');
    case 'hubs': return runHubs(args);
    case 'health': return runHealth(args);
    case 'health-compare': return runHealthCompare(args);
    case 'investigate': {
      const q = args.positional.slice(1).join(' ');
      if (!q.trim()) { console.error('investigate needs a query.'); return 2; }
      const map = await loadMap(args);
      const result = investigate(map, rootDir(args), q, {
        budget: numberValue(args, 'budget'),
        folder: value(args, 'folder'),
        limit: numberValue(args, 'limit'),
        depth: numberValue(args, 'depth'),
        includeTests: args.flags.has('include-tests'),
      });
      if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
      else console.log(renderInvestigate(result));
      return 0;
    }
    case 'search': {
      const q = args.positional.slice(1).join(' ');
      if (!q.trim()) { console.error('search needs a query.'); return 2; }
      const result = search(await loadMap(args), q, {
        folder: value(args, 'folder'),
        limit: numberValue(args, 'limit'),
        includeTests: args.flags.has('include-tests'),
      });
      if (args.flags.has('json')) console.log(JSON.stringify(result, null, 2));
      else console.log(renderSearch(result));
      return 0;
    }
    case 'pre-grep': {
      let input: PreToolUseInput = {};
      if (!process.stdin.isTTY) {
        try {
          const raw = fs.readFileSync(0, 'utf8');
          input = raw.trim() ? (JSON.parse(raw) as PreToolUseInput) : {};
        } catch {
          input = {};
        }
      }
      if (input.cwd === undefined) input = { ...input, cwd: process.cwd() };
      const tool = value(args, 'tool');
      console.log(await preGrepEnrich(input, undefined, { tool: tool === 'grep' || tool === 'rg' ? tool : undefined }));
      return 0;
    }
    case 'pre-prompt': {
      let input: PrePromptInput = {};
      if (!process.stdin.isTTY) {
        try {
          const raw = fs.readFileSync(0, 'utf8');
          input = raw.trim() ? (JSON.parse(raw) as PrePromptInput) : {};
        } catch {
          input = {};
        }
      }
      if (input.cwd === undefined) input = { ...input, cwd: process.cwd() };
      console.log(await prePromptEnrich(input));
      return 0;
    }
    case 'pre-invoke': {
      let input: PreInvocationInput = {};
      if (!process.stdin.isTTY) {
        try {
          const raw = fs.readFileSync(0, 'utf8');
          input = raw.trim() ? (JSON.parse(raw) as PreInvocationInput) : {};
        } catch {
          input = {};
        }
      }
      if (input.cwd === undefined && !Array.isArray(input.workspacePaths)) input = { ...input, cwd: process.cwd() };
      console.log(await preInvokeEnrich(input));
      return 0;
    }
    case 'mcp':
      await serveMcp({
        root: value(args, 'root'),
        out: value(args, 'out'),
        fresh: !args.flags.has('no-fresh'),
      });
      return 0;
    case 'init': {
      const problem = optionProblem(args, INIT_OPTIONS);
      if (problem) { console.error(`init: ${problem} No files were modified.`); return 2; }
      let engines = args.values.get('engine') as EngineName[] | undefined;
      const preview = args.flags.has('preview') || args.flags.has('dry-run');
      const undo = args.flags.has('undo');
      const skipPrompt = args.flags.has('yes') || args.flags.has('json');
      const scoutEffort = value(args, 'scout-effort') as EffortLevel | undefined;
      if (scoutEffort && scoutEffort !== 'low' && scoutEffort !== 'medium' && scoutEffort !== 'high') {
        console.error('init --scout-effort must be low, medium, or high.');
        return 2;
      }
      if (!engines?.length && !preview && !undo && !skipPrompt && process.stdin.isTTY && process.stdout.isTTY) {
        const detected = detectInstalledEngines(defaultUserHome());
        if (!detected.length) {
          console.log(`No supported AI tool found on this machine; no files were modified. Choose one with --engine (${ALL_ENGINES.join(', ')}).`);
          return 0;
        }
        const chosen = await pickEngines(detected);
        if (!chosen) {
          console.log('Cancelled; no files were modified.');
          return 0;
        }
        engines = chosen;
      }
      const result = planOrApplyInit({
        root: value(args, 'root') ?? args.positional[1],
        engines,
        agentsMd: args.flags.has('agents-md'),
        rules: !args.flags.has('no-rules'),
        allow: !args.flags.has('no-allow'),
        hooks: !args.flags.has('no-hooks'),
        outputHook: args.flags.has('output-hook'),
        scout: !args.flags.has('no-scout'),
        scoutModel: value(args, 'scout-model'),
        scoutEffort,
        preview,
        undo,
      });
      if (result.missingCommand) {
        console.error(`init: ${result.notes[0]}`);
        return 1;
      }
      if (args.flags.has('json')) console.log(JSON.stringify(initReport(result), null, 2));
      else console.log(formatInitPlan(result, { details: args.flags.has('details') }));
      return 0;
    }
    case 'scout': {
      const problem = optionProblem(args, SCOUT_OPTIONS);
      if (problem) { console.error(`scout: ${problem} No files were modified.`); return 2; }
      const userHome = defaultUserHome();
      const engine = value(args, 'engine') as ScoutEngine | undefined;
      if (engine && engine !== 'claude-code' && engine !== 'antigravity') {
        console.error('scout --engine must be claude-code or antigravity.');
        return 2;
      }
      const model = value(args, 'model');
      const effort = value(args, 'effort') as EffortLevel | undefined;
      if (effort && effort !== 'low' && effort !== 'medium' && effort !== 'high') {
        console.error('scout --effort must be low, medium, or high.');
        return 2;
      }
      if (args.flags.has('discover')) {
        const live = discoverLiveAgyModels();
        if (args.flags.has('json')) {
          console.log(JSON.stringify(live, null, 2));
        } else if (live.ok) {
          console.log('Live Antigravity models (agy models):\n' + live.lines.join('\n'));
        } else {
          console.log(live.note ?? 'Live discovery unavailable.');
        }
        return 0;
      }
      if (model || effort) {
        const targetEngine: ScoutEngine = engine ?? 'claude-code';
        const saved = setScoutConfig({
          userHome,
          engine: targetEngine,
          model: model ?? (targetEngine === 'claude-code' ? 'haiku' : 'flash'),
          effort,
        });
        if (args.flags.has('json')) console.log(JSON.stringify(saved, null, 2));
        else console.log(`Updated ${saved.engine} Scout -> model: ${saved.model}${saved.effort ? `, effort: ${saved.effort}` : ''} (${saved.filePath})`);
        return 0;
      }
      if (process.stdin.isTTY && !args.flags.has('json') && !args.flags.has('status')) {
        await runInteractiveScout(userHome, engine);
        return 0;
      }
      const configs = readCurrentScoutConfigs(userHome);
      if (args.flags.has('json')) console.log(JSON.stringify(configs, null, 2));
      else console.log(formatScoutStatus(configs));
      return 0;
    }
    case 'stats': {
      const days = numberValue(args, 'days');
      if (days !== undefined && (Number.isNaN(days) || days <= 0)) {
        console.error('stats --days must be a positive number.');
        return 2;
      }
      const out = value(args, 'out')
        ? path.resolve(value(args, 'out')!)
        : path.resolve(value(args, 'root') ?? projectRootFrom('.'), '.faber-atlas');
      const stats = computeStats(out, { days });
      if (args.flags.has('share')) {
        if (args.flags.has('json')) console.log(JSON.stringify(stats, null, 2));
        else console.log(formatShareCard(stats));
      } else if (args.flags.has('json')) {
        console.log(JSON.stringify(stats, null, 2));
      } else {
        console.log(formatStats(stats));
      }
      return 0;
    }
    case 'doctor': {
      const root = value(args, 'root') ?? args.positional[1] ?? projectRootFrom('.');
      const out = value(args, 'out');
      const report = runDoctor(root, out);
      if (args.flags.has('json')) console.log(JSON.stringify(report, null, 2));
      else console.log(formatDoctor(report));
      return report.ok ? 0 : 1;
    }
    default:
      console.log(USAGE);
      return args.positional[0] ? 2 : 0;
  }
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err: Error) => { console.error(`faber-atlas: ${err.message}`); process.exitCode = err instanceof HealthLimitsError || err instanceof UnknownSymbolError ? 2 : 1; },
);
