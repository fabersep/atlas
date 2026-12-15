import fs from 'node:fs';
import path from 'node:path';
import { OutputTracker, StdoutAnalyzer } from './analyze.js';
import { detectBinary, type BinaryType } from './card.js';
import type { HygieneConfig } from './config.js';
import { ensureLogsDir, PART_SUFFIX } from './logs.js';
import { Redactor, stripAnsi } from './redact.js';

/**
 * Streaming capture (05/FR-01..FR-04): stdout and stderr are cut into lines (or bounded segments of very long lines),
 * cleaned and redacted, then kept in memory while the output is small, or written to a `.part` log once it is not.
 * Memory stays bounded: a small-output buffer, one segment per stream, and the bounded trackers.
 */

export type StreamName = 'stdout' | 'stderr';

/** Long lines are cut into segments this size, which keeps every string well under V8's large-object threshold. */
const SEGMENT = 16 * 1024;
const BINARY_PROBE = 8192;
/** Past the capture cap only the preview needs the text: at most this many chars of each line are decoded. */
const DRAIN_KEEP = 4096;
const JSON_PARSE_MAX = 2 * 1024 * 1024;
const MB = 1024 * 1024;

/** A cut point in a long line that does not split a token (and keeps `Bearer` with its token). */
function segmentCut(text: string): number {
  const limit = text.length - 256;
  let cut = -1;
  for (let i = limit; i > limit - 4096 && i > 0; i--) {
    if (/[\s,;"']/.test(text[i])) {
      cut = i + 1;
      break;
    }
  }
  if (cut < 0) return limit;
  const bearer = /Bearer\s*$/i.exec(text.slice(Math.max(0, cut - 16), cut));
  return bearer ? cut - bearer[0].length : cut;
}

export class Capture {
  readonly tracker: OutputTracker;
  readonly analyzer: StdoutAnalyzer;
  readonly redactor: Record<StreamName, Redactor>;
  binary: BinaryType | null = null;
  decided = false;
  bytes = 0;
  binaryBytes = 0;
  truncated = false;
  offloaded = false;
  partPath: string | null = null;
  diskError: string | null = null;
  private memory: string[] = [];
  private pendingStdout: Buffer[] = [];
  private pendingStdoutBytes = 0;
  private partial: Record<StreamName, string> = { stdout: '', stderr: '' };
  private atLineStart: Record<StreamName, boolean> = { stdout: true, stderr: true };
  private lineFed: Record<StreamName, number> = { stdout: 0, stderr: 0 };
  private fd: number | null = null;
  private written = 0;
  private readonly capBytes: number;

  constructor(private readonly config: HygieneConfig, private readonly logsRoot: string | null, private readonly baseName: string) {
    this.tracker = new OutputTracker(config.preview_head, Math.max(10, config.preview_tail), config.preview_line_chars);
    this.analyzer = new StdoutAnalyzer(Math.min(JSON_PARSE_MAX, config.max_capture_mb * MB));
    this.redactor = { stdout: new Redactor(config.redact_secrets), stderr: new Redactor(config.redact_secrets) };
    this.capBytes = Math.floor(config.max_capture_mb * MB);
  }

  get redactions(): number {
    return this.redactor.stdout.count + this.redactor.stderr.count;
  }

  data(stream: StreamName, chunk: Buffer): void {
    if (stream === 'stdout' && !this.decided) {
      this.pendingStdout.push(chunk);
      this.pendingStdoutBytes += chunk.length;
      if (this.pendingStdoutBytes >= BINARY_PROBE) this.decide();
      return;
    }
    if (stream === 'stdout' && this.binary) {
      this.binaryBytes += chunk.length;
      this.writeDisk(chunk);
      return;
    }
    if (this.truncated) this.drain(stream, chunk);
    else this.split(stream, chunk.toString('latin1'));
  }

  /** After the cap nothing more is saved: each line's first `DRAIN_KEEP` bytes still feed the preview, the rest is counted. */
  private drain(stream: StreamName, chunk: Buffer): void {
    for (let start = 0; start < chunk.length;) {
      const nl = chunk.indexOf(10, start);
      const end = nl < 0 ? chunk.length : nl + 1;
      if (this.lineFed[stream] === 0) this.lineFed[stream] = this.partial[stream].length;
      const take = Math.min(end - start, Math.max(0, DRAIN_KEEP - this.lineFed[stream]));
      if (take) this.split(stream, chunk.toString('latin1', start, start + take));
      this.lineFed[stream] += take;
      const skipped = end - start - take;
      if (skipped) {
        this.bytes += skipped - (nl < 0 ? 0 : 1);
        if (nl >= 0) this.split(stream, '\n');
      }
      if (nl >= 0) this.lineFed[stream] = 0;
      start = end;
    }
  }

  /** Binary or text, from the first 8 KB of stdout (or less, when stdout ended or the output must be offloaded). */
  decide(): void {
    if (this.decided) return;
    this.decided = true;
    const head = Buffer.concat(this.pendingStdout);
    this.pendingStdout = [];
    this.binary = detectBinary(head);
    if (this.binary) {
      this.memory = [];
      this.offload();
      this.binaryBytes = head.length;
      this.writeDisk(head);
    } else if (head.length) this.split('stdout', head.toString('latin1'));
  }

  private split(stream: StreamName, text: string): void {
    let buf = this.partial[stream] + text;
    for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl);
      this.emit(stream, line.endsWith('\r') ? line.slice(0, -1) : line, true);
      buf = buf.slice(nl + 1);
    }
    while (buf.length > SEGMENT) {
      const cut = segmentCut(buf);
      this.emit(stream, buf.slice(0, cut), false);
      buf = buf.slice(cut);
    }
    this.partial[stream] = buf;
  }

  private emit(stream: StreamName, raw: string, lineEnd: boolean): void {
    const cleaned = this.redactor[stream].redact(stripAnsi(raw), this.atLineStart[stream]);
    this.atLineStart[stream] = lineEnd;
    this.tracker.assembler.push(cleaned, lineEnd);
    if (stream === 'stdout') this.analyzer.push(cleaned, lineEnd);
    if (this.binary) return;
    const text = lineEnd ? `${cleaned}\n` : cleaned;
    this.bytes += text.length;
    if (!this.offloaded) {
      this.memory.push(text);
      if (this.bytes > this.config.max_bytes || this.tracker.lines > this.config.max_lines) this.offload();
    } else if (this.fd !== null && !this.truncated) this.writeDisk(Buffer.from(text, 'latin1'));
  }

  /** Switches to disk: the decision is made now, and the buffered small output moves to the `.part` log. */
  offload(): void {
    if (this.offloaded) return;
    if (!this.decided) {
      this.decide();
      if (this.offloaded) return;
    }
    this.offloaded = true;
    const buffered = this.memory.join('');
    this.memory = [];
    if (this.logsRoot) {
      try {
        const dir = ensureLogsDir(this.logsRoot);
        this.partPath = path.join(dir, `${this.baseName}${PART_SUFFIX}`);
        this.fd = fs.openSync(this.partPath, 'w');
      } catch (err) {
        this.partPath = null;
        this.diskError = (err as Error).message;
      }
    }
    if (buffered) this.writeDisk(Buffer.from(buffered, 'latin1'));
  }

  private writeDisk(buf: Buffer): void {
    if (this.fd === null) return;
    const room = this.capBytes - this.written;
    if (buf.length > room) this.truncated = true;
    const slice = buf.length > room ? buf.subarray(0, Math.max(0, room)) : buf;
    if (!slice.length) return;
    try {
      fs.writeSync(this.fd, slice);
      this.written += slice.length;
    } catch (err) {
      this.diskError = (err as Error).message;
      this.closeDisk();
    }
  }

  /** Flushes the unterminated last line of each stream. */
  end(): void {
    this.decide();
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.partial[stream]) this.emit(stream, this.partial[stream], false);
      this.partial[stream] = '';
    }
    this.tracker.assembler.flush();
    this.analyzer.assembler.flush();
  }

  /** The small output, ready to print as is. */
  memoryOutput(): Buffer {
    return Buffer.from(this.memory.join(''), 'latin1');
  }

  closeDisk(): void {
    if (this.fd === null) return;
    try {
      fs.closeSync(this.fd);
    } finally {
      this.fd = null;
    }
  }
}
