import { MCP_TOOLS } from '../mcp/server.js';
import { readCodeMap, readTopology } from '../outputs.js';
import { renderMap } from '../queries/map.js';
import { estimateTokens } from '../tokens.js';
import { GENERATOR_VERSION } from '../version.js';
import { readMetrics, type HygieneMetricEvent, type McpCallMetricEvent, type ScanMetricEvent } from './log.js';

export interface AtlasStats {
  generatorVersion: string;
  windowDays: number;
  index: {
    files: number;
    parsedLanguages: Record<string, number>;
    symbols: number;
    failedFiles: number;
    rawTokens: number;
    skeletonTokens: number;
    skeletonReductionPct: number;
    zoom0Tokens: number;
    zoom1Tokens: number;
    zoom2Tokens: number;
    zoom0ReductionPct: number;
    zoom1ReductionPct: number;
    entrypoints: number;
    thrownExceptions: number;
    roleTaggedFiles: number;
    importCycles: number;
    mcpSchemaTokens: number;
  };
  runtime: {
    scansTotal: number;
    medianFullScanMs: number | null;
    medianRescanMs: number | null;
    mcpCallsTotal: number;
    mcpErrorRatePct: number;
    mcpByTool: Record<string, number>;
    medianMcpLatencyMs: number | null;
    medianMcpResponseTokens: number | null;
  };
  /** Output Hygiene savings: output kept out of the agent's context by offloaded `hygiene run`s (05/FR-07). */
  hygiene: {
    runs: number;
    passLines: number;
    rawLines: number;
    rawBytes: number;
    emittedBytes: number;
    savedBytes: number;
    savedPct: number;
    redactions: number;
  };
}

function hygieneStats(events: HygieneMetricEvent[]): AtlasStats['hygiene'] {
  const valid = events.filter((e) =>
    typeof e.rawBytes === 'number' && Number.isFinite(e.rawBytes) && e.rawBytes >= 0 &&
    typeof e.emittedBytes === 'number' && Number.isFinite(e.emittedBytes) && e.emittedBytes >= 0 &&
    typeof e.rawLines === 'number' && Number.isFinite(e.rawLines) && e.rawLines >= 0 &&
    typeof e.redactions === 'number' && Number.isFinite(e.redactions) && e.redactions >= 0,
  );
  const sum = (f: (e: HygieneMetricEvent) => number) => valid.reduce((s, e) => s + f(e), 0);
  const rawBytes = sum((e) => e.rawBytes);
  const emittedBytes = sum((e) => e.emittedBytes);
  return {
    runs: valid.length,
    passLines: valid.filter((e) => e.outcome === 'pass_line').length,
    rawLines: sum((e) => e.rawLines),
    rawBytes,
    emittedBytes,
    savedBytes: Math.max(0, rawBytes - emittedBytes),
    savedPct: pctReduction(rawBytes, Math.min(rawBytes, emittedBytes)),
    redactions: sum((e) => e.redactions),
  };
}

function pctReduction(raw: number, reduced: number): number {
  if (raw <= 0) return 0;
  return Number((((raw - reduced) / raw) * 100).toFixed(1));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

export function computeStats(out: string, options: { days?: number; nowMs?: number } = {}): AtlasStats {
  const days = options.days ?? 30;
  const map = readCodeMap(out);
  const topology = readTopology(out);
  const events = readMetrics(out, days, options.nowMs);

  const zoom0Tokens = estimateTokens(renderMap(map, { zoom: 0 }));
  const zoom1Tokens = estimateTokens(renderMap(map, { zoom: 1 }));
  const zoom2Tokens = estimateTokens(renderMap(map, { zoom: 2 }));
  const mcpSchemaTokens = estimateTokens(JSON.stringify(MCP_TOOLS));

  let entrypoints = 0;
  let thrownExceptions = 0;
  let roleTaggedFiles = 0;
  for (const f of map.files) {
    if (f.roles && f.roles.length > 0) roleTaggedFiles++;
    const walkSyms = (syms: typeof f.symbols) => {
      for (const s of syms) {
        if (s.entrypoints) entrypoints += s.entrypoints.length;
        if (s.throws) thrownExceptions += s.throws.length;
        if (s.members) walkSyms(s.members);
      }
    };
    walkSyms(f.symbols);
  }

  const parsedLanguages: Record<string, number> = {};
  for (const [lang, count] of Object.entries(map.summary.languages)) {
    if (lang !== 'other') parsedLanguages[lang] = count;
  }

  const scans = events.filter((e): e is ScanMetricEvent => e.event === 'scan');
  const fullScans = scans.filter((s) => !s.incremental).map((s) => s.durationMs);
  const rescans = scans.filter((s) => s.incremental).map((s) => s.durationMs);

  const mcpCalls = events.filter((e): e is McpCallMetricEvent => e.event === 'mcp_call');
  const mcpByTool: Record<string, number> = {};
  let mcpErrors = 0;
  for (const c of mcpCalls) {
    mcpByTool[c.tool] = (mcpByTool[c.tool] ?? 0) + 1;
    if (!c.ok) mcpErrors++;
  }

  const rawTokens = map.summary.rawTokens;
  const skeletonTokens = map.summary.skeletonTokens;

  return {
    generatorVersion: GENERATOR_VERSION,
    windowDays: days,
    index: {
      files: map.summary.files,
      parsedLanguages,
      symbols: map.summary.symbols,
      failedFiles: map.summary.failed.length,
      rawTokens,
      skeletonTokens,
      skeletonReductionPct: pctReduction(rawTokens, skeletonTokens),
      zoom0Tokens,
      zoom1Tokens,
      zoom2Tokens,
      zoom0ReductionPct: pctReduction(rawTokens, zoom0Tokens),
      zoom1ReductionPct: pctReduction(rawTokens, zoom1Tokens),
      entrypoints,
      thrownExceptions,
      roleTaggedFiles,
      importCycles: topology.summary.circularDependencies.length,
      mcpSchemaTokens,
    },
    runtime: {
      scansTotal: scans.length,
      medianFullScanMs: median(fullScans),
      medianRescanMs: median(rescans),
      mcpCallsTotal: mcpCalls.length,
      mcpErrorRatePct: mcpCalls.length ? Number(((mcpErrors / mcpCalls.length) * 100).toFixed(1)) : 0,
      mcpByTool,
      medianMcpLatencyMs: median(mcpCalls.map((c) => c.durationMs)),
      medianMcpResponseTokens: median(mcpCalls.map((c) => c.responseTokens)),
    },
    hygiene: hygieneStats(events.filter((e): e is HygieneMetricEvent => e.event === 'hygiene')),
  };
}

function fmtNum(n: number): string {
  return n.toLocaleString('en-US');
}

export function formatStats(stats: AtlasStats): string {
  const { index: idx, runtime: rt } = stats;
  const langs = Object.entries(idx.parsedLanguages)
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => `${l} (${n})`)
    .join(', ') || 'none';

  const lines: string[] = [
    `FaberSEP Atlas v${stats.generatorVersion} — Local Stats (last ${stats.windowDays}d, 100% local / zero telemetry)`,
    '',
    'Index & Token Compression:',
    `  Files:            ${fmtNum(idx.files)} (${langs})`,
    `  Declarations:     ${fmtNum(idx.symbols)}`,
    `  Source tokens:    ${fmtNum(idx.rawTokens)}`,
    `  Skeleton tokens:  ${fmtNum(idx.skeletonTokens)} (-${idx.skeletonReductionPct}%)`,
    `  Zoom 0 map:       ${fmtNum(idx.zoom0Tokens)} tokens (-${idx.zoom0ReductionPct}%)`,
    `  Zoom 1 map:       ${fmtNum(idx.zoom1Tokens)} tokens (-${idx.zoom1ReductionPct}%)`,
    `  Zoom 2 map:       ${fmtNum(idx.zoom2Tokens)} tokens`,
    `  AST signals:      ${fmtNum(idx.entrypoints)} entrypoints, ${fmtNum(idx.thrownExceptions)} throws, ${fmtNum(idx.roleTaggedFiles)} role-tagged files`,
    `  Import cycles:    ${idx.importCycles}`,
    `  MCP schema cost:  ~${fmtNum(idx.mcpSchemaTokens)} tokens (${MCP_TOOLS.length} tools)`,
    '',
    `Runtime Activity (${stats.windowDays}d):`,
    `  Scans recorded:   ${rt.scansTotal}` +
      (rt.medianFullScanMs !== null ? ` | median full: ${rt.medianFullScanMs} ms` : '') +
      (rt.medianRescanMs !== null ? ` | median rescan: ${rt.medianRescanMs} ms` : ''),
    `  MCP calls:        ${rt.mcpCallsTotal}` +
      (rt.mcpCallsTotal > 0
        ? ` | error rate: ${rt.mcpErrorRatePct}% | median latency: ${rt.medianMcpLatencyMs} ms | median response: ${rt.medianMcpResponseTokens} tokens`
        : ''),
  ];

  const tools = Object.entries(rt.mcpByTool).sort((a, b) => b[1] - a[1]);
  if (tools.length > 0) {
    lines.push(`  Tools used:       ${tools.map(([t, n]) => `${t}=${n}`).join(', ')}`);
  }

  const hy = stats.hygiene;
  if (hy.runs > 0) {
    lines.push(
      `  Output Hygiene:   ${hy.runs} offloaded runs (${hy.passLines} one-line PASS) | ${fmtNum(hy.rawLines)} lines, ` +
        `${fmtNum(hy.rawBytes)} bytes kept out of context -> ${fmtNum(hy.emittedBytes)} bytes shown (-${hy.savedPct}%)` +
        (hy.redactions ? ` | ${hy.redactions} secrets redacted` : ''),
    );
  }

  return lines.join('\n');
}

/**
 * Generates a strictly anonymized Markdown benchmark card safe for public sharing.
 * Contains zero repository names, file paths, symbol names, or user identifiers.
 */
export function formatShareCard(stats: AtlasStats): string {
  const { index: idx, runtime: rt } = stats;
  const langs = Object.entries(idx.parsedLanguages)
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => `${l}: ${n}`)
    .join(', ') || 'none';

  const rows: string[] = [
    `### FaberSEP Atlas Benchmark Card (\`@fabersep/atlas\` v${stats.generatorVersion})`,
    '',
    '| Metric | Value |',
    '| :--- | ---: |',
    `| Files / Declarations | ${fmtNum(idx.files)} files / ${fmtNum(idx.symbols)} symbols |`,
    `| Languages | ${langs} |`,
    `| Raw Source → Skeleton | ${fmtNum(idx.rawTokens)} → ${fmtNum(idx.skeletonTokens)} tokens (**-${idx.skeletonReductionPct}%**) |`,
    `| Layered Map (\`zoom 0\` / \`zoom 1\` / \`zoom 2\`) | ${fmtNum(idx.zoom0Tokens)} / ${fmtNum(idx.zoom1Tokens)} / ${fmtNum(idx.zoom2Tokens)} tokens |`,
    `| AST Signals | ${fmtNum(idx.entrypoints)} entrypoints, ${fmtNum(idx.thrownExceptions)} throws, ${fmtNum(idx.roleTaggedFiles)} role-tagged files |`,
    `| MCP Schema Footprint | ~${fmtNum(idx.mcpSchemaTokens)} tokens (${MCP_TOOLS.length} tools) |`,
  ];

  if (rt.medianFullScanMs !== null || rt.medianRescanMs !== null) {
    const full = rt.medianFullScanMs !== null ? `${rt.medianFullScanMs} ms` : 'n/a';
    const inc = rt.medianRescanMs !== null ? `${rt.medianRescanMs} ms` : 'n/a';
    rows.push(`| Median Scan (full / incremental) | ${full} / ${inc} |`);
  }
  if (rt.mcpCallsTotal > 0) {
    rows.push(
      `| MCP Calls (${stats.windowDays}d) | ${fmtNum(rt.mcpCallsTotal)} calls, median ${rt.medianMcpLatencyMs} ms, median ${rt.medianMcpResponseTokens} tokens |`,
    );
  }

  if (stats.hygiene.runs > 0) {
    rows.push(`| Output Hygiene (${stats.windowDays}d) | ${fmtNum(stats.hygiene.runs)} runs, ${fmtNum(stats.hygiene.rawBytes)} → ${fmtNum(stats.hygiene.emittedBytes)} bytes (**-${stats.hygiene.savedPct}%**) |`);
  }
  rows.push('');
  rows.push('_Generated 100% locally with `faber-atlas stats --share` — zero telemetry, no paths or code included._');
  return rows.join('\n');
}
