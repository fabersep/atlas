import type { ContentKind, Heading, NumberedLine, OutputTracker, StdoutAnalyzer } from './analyze.js';

/** The one-line PASS summary and the content-aware Preview Card (05/FR-02). Deterministic, no LLM. */

const MAGIC: { bytes: number[]; offset?: number; mime: string; ext: string }[] = [
  { bytes: [0x89, 0x50, 0x4e, 0x47], mime: 'image/png', ext: 'png' },
  { bytes: [0xff, 0xd8, 0xff], mime: 'image/jpeg', ext: 'jpg' },
  { bytes: [0x47, 0x49, 0x46, 0x38], mime: 'image/gif', ext: 'gif' },
  { bytes: [0x57, 0x45, 0x42, 0x50], offset: 8, mime: 'image/webp', ext: 'webp' },
  { bytes: [0x25, 0x50, 0x44, 0x46], mime: 'application/pdf', ext: 'pdf' },
  { bytes: [0x50, 0x4b, 0x03, 0x04], mime: 'application/zip', ext: 'zip' },
  { bytes: [0x1f, 0x8b], mime: 'application/gzip', ext: 'gz' },
  { bytes: [0x00, 0x61, 0x73, 0x6d], mime: 'application/wasm', ext: 'wasm' },
  { bytes: [0x7f, 0x45, 0x4c, 0x46], mime: 'application/x-elf', ext: 'bin' },
];

export interface BinaryType {
  mime: string;
  ext: string;
}

/** Binary only on recognizable magic bytes or a NUL byte in the first 8 KB of stdout; invalid UTF-8 stays text. */
export function detectBinary(head: Buffer): BinaryType | null {
  const hit = MAGIC.find((m) => m.bytes.every((b, i) => head[(m.offset ?? 0) + i] === b));
  if (hit) return { mime: hit.mime, ext: hit.ext };
  return head.subarray(0, 8192).includes(0) ? { mime: 'binary', ext: 'bin' } : null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const formatDuration = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)}s`);

const TRUNC_SUFFIX = ' …[truncated]';

/** Decodes a latin1 line back to UTF-8 (invalid bytes become U+FFFD) and clamps it strictly to `maxChars`. */
export function displayLine(latin1: string, maxChars: number, cut = false): string {
  const text = Buffer.from(latin1, 'latin1').toString('utf8');
  const chars = [...text];
  if (chars.length <= maxChars && !cut) return text;
  if (maxChars <= TRUNC_SUFFIX.length) return chars.slice(0, Math.max(0, maxChars)).join('');
  return `${chars.slice(0, maxChars - TRUNC_SUFFIX.length).join('')}${TRUNC_SUFFIX}`;
}

export interface RunFacts {
  status: 'OUTPUT OFFLOADED' | 'FAIL (OFFLOADED)' | 'INTERRUPTED';
  exitCode: number;
  kind: ContentKind;
  mime?: string;
  lines: number;
  bytes: number;
  durationMs: number;
  redactions: number;
  truncated: boolean;
  label: string;
  savedPath: string | null;
  stderrSavedPath?: string | null;
  warnings: string[];
}

export interface CardOptions {
  head: number;
  tail: number;
  lineChars: number;
}

export function renderPassLine(f: RunFacts): string {
  return [
    'PASS', `exit=${f.exitCode}`, `${f.lines} lines`, formatBytes(f.bytes), formatDuration(f.durationMs),
    ...(f.redactions > 0 ? [`redacted=${f.redactions}`] : []), f.label, `log: ${f.savedPath}`,
  ].join(' | ');
}

function header(f: RunFacts): string {
  return [
    f.status, `exit=${f.exitCode}`, `kind=${f.kind}${f.mime && f.mime !== 'binary' ? ` (${f.mime})` : ''}`,
    ...(f.kind === 'binary' ? [] : [`${f.lines} lines`]), formatBytes(f.bytes), formatDuration(f.durationMs),
    ...(f.redactions > 0 ? [`redacted=${f.redactions}`] : []), ...(f.truncated ? ['TRUNCATED_AT_CAPTURE_CAP'] : []),
    f.label, f.savedPath ? `saved: ${f.savedPath}` : 'saved: (not saved)',
  ].join(' | ');
}

const numbered = (lines: NumberedLine[], o: CardOptions) => lines.map((l) => displayLine(l.text, o.lineChars, l.cut));

function textBody(f: RunFacts, t: OutputTracker, o: CardOptions): string[] {
  const failing = f.exitCode !== 0 || f.status === 'INTERRUPTED';
  const tail = t.tailLines(failing ? Math.max(10, o.tail) : o.tail);
  const out = [`--- first ${t.head.length} lines ---`, ...numbered(t.head, o)];
  const errors = failing ? t.errors.shown() : [];
  if (errors.length) {
    out.push(`--- matching error lines (${errors.length}) ---`);
    const inHead = new Set(t.head.map((l) => l.n));
    const texts = new Map<number, string>();
    for (const { heading } of errors) if (heading && !inHead.has(heading.n)) texts.set(heading.n, displayLine(heading.text, o.lineChars, heading.cut));
    for (const { line, times } of errors) texts.set(line.n, `${times > 1 ? `(${times}x) ` : ''}${displayLine(line.text, o.lineChars, line.cut)}`);
    for (const [n, text] of [...texts].sort((x, y) => x[0] - y[0])) out.push(`L${n}: ${text}`);
  }
  const omitted = t.lines - t.head.length - tail.length;
  if (omitted > 0) out.push(`--- ${omitted} lines omitted ---`);
  if (tail.length) out.push(`--- last ${tail.length} lines ---`, ...numbered(tail, o));
  return out;
}

const MAX_SHAPE_LINES = 30;
const MAX_KEYS = 20;

function primitive(v: unknown): string {
  return v === null ? 'null' : typeof v;
}

function shapeInto(v: unknown, indent: string, depth: number, out: string[]): void {
  if (out.length >= MAX_SHAPE_LINES) return;
  if (Array.isArray(v)) {
    out.push(`${indent}array[${v.length}]${v.length ? ' of:' : ''}`);
    if (v.length) shapeInto(v[0], `${indent}  `, depth + 1, out);
  } else if (typeof v === 'object' && v !== null) {
    const keys = Object.keys(v);
    if (depth >= 3) {
      out.push(`${indent}object {${keys.length} keys}`);
      return;
    }
    out.push(`${indent}object {${keys.length} keys}:`);
    for (const k of keys.slice(0, MAX_KEYS)) {
      const child = (v as Record<string, unknown>)[k];
      if (typeof child === 'object' && child !== null) {
        out.push(`${indent}  ${k}:`);
        shapeInto(child, `${indent}    `, depth + 1, out);
      } else out.push(`${indent}  ${k}: ${primitive(child)}`);
    }
    if (keys.length > MAX_KEYS) out.push(`${indent}  … +${keys.length - MAX_KEYS} more keys`);
  } else out.push(`${indent}${primitive(v)}`);
}

export function jsonShape(v: unknown): string[] {
  const out: string[] = [];
  shapeInto(v, '', 0, out);
  return out.slice(0, MAX_SHAPE_LINES);
}

function jsonSample(v: unknown, o: CardOptions): string[] {
  const raw = JSON.stringify(v, null, 2);
  if (raw === undefined) return ['(empty)'];
  const lines = raw.split('\n');
  const shown = lines.slice(0, 12).map((l) => displayLine(l, o.lineChars));
  return lines.length > 12 ? [...shown, `… (+${lines.length - 12} lines)`] : shown;
}

function structuredBody(f: RunFacts, s: StdoutAnalyzer, json: unknown, o: CardOptions): string[] {
  if (f.kind === 'json') {
    const shape = jsonShape(json).map((l) => displayLine(l, o.lineChars));
    if (Array.isArray(json) && json.length === 0) {
      return ['--- json shape ---', ...shape, '--- sample (empty array) ---', '[]'];
    }
    const sample = Array.isArray(json) ? json[0] : json;
    return ['--- json shape ---', ...shape, `--- sample (${Array.isArray(json) ? 'first item' : 'top level'}) ---`, ...jsonSample(sample, o)];
  }
  if (f.kind === 'ndjson') {
    const shape = jsonShape(s.firstRecord).map((l) => displayLine(l, o.lineChars));
    return [`--- ndjson: ${s.records} records; shape of the first record ---`, ...shape, '--- first record ---', ...jsonSample(s.firstRecord, o)];
  }
  const outline = s.headings.map((h: Heading) => displayLine(`${'  '.repeat(h.level - 1)}${'#'.repeat(h.level)} ${h.text}`, o.lineChars));
  const more = s.headingCount > s.headings.length ? [`… +${s.headingCount - s.headings.length} more headings`] : [];
  return [`--- markdown outline (${s.headingCount} headings) ---`, ...outline, ...more, '--- opening ---', ...s.opening.map((l) => displayLine(l, o.lineChars))];
}

const HINT = 'Next: the saved file is the output of this command. Grep or read it when a name, cause or detail is missing here, instead of running the command again; for a large failure or multi-job CI log, delegate diagnosis of the saved file to the read-only log-scout subagent.';

export function renderCard(f: RunFacts, t: OutputTracker, s: StdoutAnalyzer, json: unknown, o: CardOptions): string {
  const stderrHeading = f.stderrSavedPath ? `--- stderr (saved: ${f.stderrSavedPath}) ---` : '--- stderr ---';
  const body = f.kind === 'binary'
    ? [`Binary stdout (${f.mime ?? 'binary'}, ${formatBytes(f.bytes)}) saved verbatim; raw bytes are never printed.`,
      ...(t.lines ? [stderrHeading, ...textBody({ ...f, kind: 'text' }, t, o)] : [])]
    : f.kind === 'text' ? textBody(f, t, o) : structuredBody(f, s, json, o);
  return [header(f), ...f.warnings.map((w) => `WARNING: ${w}`), ...body, HINT].join('\n');
}
