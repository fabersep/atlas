import fs from 'node:fs';
import path from 'node:path';
import type { ScanSummary } from '../model.js';

export const METRICS_FILE = 'metrics.jsonl';
export const MAX_METRICS_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_METRICS_DAYS = 90;

/**
 * Strictly numeric/enum local telemetry event.
 * INVARIANT: Never store repository names, file paths, symbol names, or source code.
 */
export interface ScanMetricEvent {
  ts: string;
  event: 'scan';
  incremental: boolean;
  files: number;
  parsed: number;
  reused: number;
  symbols: number;
  rawTokens: number;
  skeletonTokens: number;
  durationMs: number;
  failedCount: number;
  languages: Record<string, number>;
}

export interface McpCallMetricEvent {
  ts: string;
  event: 'mcp_call';
  tool: string;
  zoom?: number;
  durationMs: number;
  responseTokens: number;
  ok: boolean;
}

/** One offloaded `hygiene run` (05/FR-07): closed enums and counters only, never commands, paths or output. */
export interface HygieneMetricEvent {
  ts: string;
  event: 'hygiene';
  mode: 'check' | 'general';
  outcome: 'pass_line' | 'card' | 'fail_card' | 'interrupted';
  kind: 'text' | 'json' | 'ndjson' | 'markdown' | 'binary';
  rawLines: number;
  rawBytes: number;
  emittedLines: number;
  emittedBytes: number;
  redactions: number;
  durationMs: number;
}

export type MetricEvent = ScanMetricEvent | McpCallMetricEvent | HygieneMetricEvent;

export function metricsPath(out: string): string {
  return path.join(out, METRICS_FILE);
}

function pruneIfNeeded(file: string, nowMs: number): void {
  if (!fs.existsSync(file)) return;
  const stat = fs.statSync(file);
  const cutoff = nowMs - MAX_METRICS_DAYS * 24 * 60 * 60 * 1000;
  const raw = fs.readFileSync(file, 'utf8');
  const lines = raw.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return;

  let needsRewrite = stat.size > MAX_METRICS_BYTES;
  const kept: string[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as { ts?: string };
      const tsMs = parsed.ts ? Date.parse(parsed.ts) : NaN;
      if (!Number.isNaN(tsMs) && tsMs >= cutoff) kept.push(line);
      else needsRewrite = true;
    } catch {
      needsRewrite = true;
    }
  }

  if (!needsRewrite) return;

  // If still above size cap after age pruning, drop oldest lines until within cap.
  let payload = kept.length ? `${kept.join('\n')}\n` : '';
  while (Buffer.byteLength(payload, 'utf8') > MAX_METRICS_BYTES && kept.length > 1) {
    kept.shift();
    payload = `${kept.join('\n')}\n`;
  }
  fs.writeFileSync(file, payload, 'utf8');
}

export function appendMetric(out: string, event: MetricEvent, nowMs = Date.now()): void {
  try {
    fs.mkdirSync(out, { recursive: true });
    const file = metricsPath(out);
    pruneIfNeeded(file, nowMs);
    fs.appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf8');
  } catch {
    // Metrics logging must never break scans or MCP calls.
  }
}

export function recordScanMetric(out: string, summary: ScanSummary, incremental = false, now = new Date()): void {
  appendMetric(
    out,
    {
      ts: now.toISOString(),
      event: 'scan',
      incremental,
      files: summary.files,
      parsed: summary.parsed,
      reused: summary.reused,
      symbols: summary.symbols,
      rawTokens: summary.rawTokens,
      skeletonTokens: summary.skeletonTokens,
      durationMs: summary.durationMs,
      failedCount: summary.failed.length,
      languages: { ...summary.languages },
    },
    now.getTime(),
  );
}

export function recordMcpMetric(
  out: string,
  data: { tool: string; zoom?: number; durationMs: number; responseTokens: number; ok: boolean },
  now = new Date(),
): void {
  appendMetric(
    out,
    {
      ts: now.toISOString(),
      event: 'mcp_call',
      tool: data.tool,
      ...(data.zoom !== undefined ? { zoom: data.zoom } : {}),
      durationMs: data.durationMs,
      responseTokens: data.responseTokens,
      ok: data.ok,
    },
    now.getTime(),
  );
}

export function recordHygieneMetric(out: string, data: Omit<HygieneMetricEvent, 'ts' | 'event'>, now = new Date()): void {
  appendMetric(out, { ts: now.toISOString(), event: 'hygiene', ...data }, now.getTime());
}

const HYGIENE_MODES = new Set(['check', 'general']);
const HYGIENE_OUTCOMES = new Set(['pass_line', 'card', 'fail_card', 'interrupted']);
const HYGIENE_KINDS = new Set(['text', 'json', 'ndjson', 'markdown', 'binary']);
const isNonNegFinite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function isValidHygieneEvent(e: unknown): e is HygieneMetricEvent {
  if (typeof e !== 'object' || e === null) return false;
  const r = e as Record<string, unknown>;
  return (
    r.event === 'hygiene' &&
    typeof r.ts === 'string' &&
    typeof r.mode === 'string' && HYGIENE_MODES.has(r.mode) &&
    typeof r.outcome === 'string' && HYGIENE_OUTCOMES.has(r.outcome) &&
    typeof r.kind === 'string' && HYGIENE_KINDS.has(r.kind) &&
    isNonNegFinite(r.rawLines) &&
    isNonNegFinite(r.rawBytes) &&
    isNonNegFinite(r.emittedLines) &&
    isNonNegFinite(r.emittedBytes) &&
    isNonNegFinite(r.redactions) &&
    isNonNegFinite(r.durationMs)
  );
}

export function readMetrics(out: string, days = 30, nowMs = Date.now()): MetricEvent[] {
  const file = metricsPath(out);
  if (!fs.existsSync(file)) return [];
  const cutoff = nowMs - days * 24 * 60 * 60 * 1000;
  const events: MetricEvent[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      if (typeof parsed !== 'object' || parsed === null || typeof parsed.ts !== 'string') continue;
      if (parsed.event === 'hygiene' && !isValidHygieneEvent(parsed)) continue;
      const tsMs = Date.parse(parsed.ts);
      if (!Number.isNaN(tsMs) && tsMs >= cutoff) events.push(parsed as unknown as MetricEvent);
    } catch {
      // Skip malformed lines.
    }
  }
  return events;
}
