/**
 * Bounded trackers over the cleaned output (05/FR-02). Pieces arrive as latin1 strings: a whole line, or a segment of a
 * very long line. Each tracker keeps only a bounded prefix of the current line, so memory never grows with line length.
 */

/** Joins pieces into lines, keeping at most `limit` chars of each line. */
export class LineAssembler {
  private prefix = '';
  private overflow = false;
  private open = false;

  constructor(private readonly limit: number, private readonly onLine: (text: string, cut: boolean) => void) {}

  push(piece: string, lineEnd: boolean): void {
    if (piece) {
      this.open = true;
      const room = this.limit - this.prefix.length;
      if (room > 0) this.prefix += piece.slice(0, room);
      if (piece.length > room) this.overflow = true;
    }
    if (lineEnd) this.flush(true);
  }

  /** Ends the current line; at end of stream an empty unterminated line is not a line. */
  flush(force = false): void {
    if (!force && !this.open) return;
    this.onLine(this.prefix, this.overflow);
    this.prefix = '';
    this.overflow = false;
    this.open = false;
  }
}

export interface NumberedLine {
  n: number;
  text: string;
  cut: boolean;
}

const ERROR_LINE = /error|fail|panic|exception|assert|^\s*not ok\b/i;
/** A passing or only announced test, whatever its name says (`ok 3 - reports an error`). */
const PASSED_TEST = /^\s*(?:ok \d|# Subtest:|\u2714|\u2713)/;
export const MAX_ERROR_LINES = 10;

/** `latin1` is the raw line; its UTF-8 check marks are only readable after decoding. */
function isErrorLine(latin1: string): boolean {
  return ERROR_LINE.test(latin1) && !PASSED_TEST.test(Buffer.from(latin1, 'latin1').toString('utf8'));
}

/** Head, tail and matching error lines of the combined output. */
export class OutputTracker {
  lines = 0;
  readonly head: NumberedLine[] = [];
  readonly errors: NumberedLine[] = [];
  private tail: NumberedLine[] = [];
  readonly assembler: LineAssembler;

  constructor(private readonly headCount: number, private readonly tailCount: number, lineChars: number) {
    this.assembler = new LineAssembler(lineChars * 4 + 16, (text, cut) => this.add(text, cut));
  }

  private add(text: string, cut: boolean): void {
    const line = { n: ++this.lines, text, cut };
    if (this.head.length < this.headCount) this.head.push(line);
    if (this.errors.length < MAX_ERROR_LINES && isErrorLine(text)) this.errors.push(line);
    this.tail.push(line);
    if (this.tail.length > this.tailCount) this.tail.shift();
  }

  /** The last `count` lines that are not already in the head. */
  tailLines(count: number): NumberedLine[] {
    if (count <= 0) return [];
    return this.tail.slice(-count).filter((l) => l.n > this.head.length);
  }
}

export interface Heading {
  level: number;
  text: string;
}

const MAX_JSON_LINE = 64 * 1024;
const MAX_HEADINGS = 30;
const OPENING_LINES = 8;

const JSON_BLOCK_SIZE = 64 * 1024;

/** Content-kind evidence from stdout alone: a bounded JSON buffer, NDJSON records, Markdown headings. */
export class StdoutAnalyzer {
  /** Fixed-size 64 KB blocks so millions of short lines never create millions of Buffer objects. */
  private jsonBlocks: Buffer[] = [];
  private jsonBlockUsed = 0;
  private jsonBytes = 0;
  jsonOverflow = false;
  records = 0;
  allRecordsJson = true;
  firstRecord: unknown;
  headings: Heading[] = [];
  headingCount = 0;
  readonly opening: string[] = [];
  private inFence = false;
  readonly assembler = new LineAssembler(MAX_JSON_LINE, (text, cut) => this.line(text, cut));

  constructor(private readonly jsonLimit: number) {}

  private appendJsonBytes(str: string): void {
    let offset = 0;
    while (offset < str.length) {
      if (this.jsonBlocks.length === 0 || this.jsonBlockUsed === JSON_BLOCK_SIZE) {
        this.jsonBlocks.push(Buffer.allocUnsafe(JSON_BLOCK_SIZE));
        this.jsonBlockUsed = 0;
      }
      const block = this.jsonBlocks[this.jsonBlocks.length - 1];
      const room = JSON_BLOCK_SIZE - this.jsonBlockUsed;
      const take = Math.min(room, str.length - offset);
      block.write(str.slice(offset, offset + take), this.jsonBlockUsed, take, 'latin1');
      this.jsonBlockUsed += take;
      offset += take;
    }
  }

  push(piece: string, lineEnd: boolean): void {
    if (!this.jsonOverflow) {
      const addLen = piece.length + (lineEnd ? 1 : 0);
      this.jsonBytes += addLen;
      if (this.jsonBytes > this.jsonLimit) {
        this.jsonOverflow = true;
        this.jsonBlocks = [];
        this.jsonBlockUsed = 0;
      } else if (addLen > 0) {
        this.appendJsonBytes(lineEnd ? `${piece}\n` : piece);
      }
    }
    this.assembler.push(piece, lineEnd);
  }

  /** The whole stdout as a latin1 string, when it fit in the JSON buffer. */
  get json(): string {
    if (this.jsonOverflow || this.jsonBlocks.length === 0) return '';
    if (this.jsonBlocks.length === 1) return this.jsonBlocks[0].toString('latin1', 0, this.jsonBlockUsed);
    const parts = this.jsonBlocks.slice(0, -1);
    parts.push(this.jsonBlocks[this.jsonBlocks.length - 1].subarray(0, this.jsonBlockUsed));
    return Buffer.concat(parts, this.jsonBytes).toString('latin1');
  }

  private line(text: string, cut: boolean): void {
    if (this.opening.length < OPENING_LINES) this.opening.push(text);
    const trimmed = text.trim();
    if (/^(```|~~~)/.test(trimmed)) this.inFence = !this.inFence;
    else if (!this.inFence) {
      const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text);
      if (m) {
        this.headingCount++;
        if (this.headings.length < MAX_HEADINGS) this.headings.push({ level: m[1].length, text: m[2] });
      }
    }
    if (!trimmed) return;
    this.records++;
    if (!this.allRecordsJson) return;
    if (cut || !/^[{[]/.test(trimmed)) {
      this.allRecordsJson = false;
      return;
    }
    try {
      const value = JSON.parse(trimmed) as unknown;
      if (this.records === 1) this.firstRecord = value;
    } catch {
      this.allRecordsJson = false;
    }
  }
}

export type ContentKind = 'text' | 'json' | 'ndjson' | 'markdown' | 'binary';

export interface TextKind {
  kind: Exclude<ContentKind, 'binary'>;
  json?: unknown;
}

/**
 * JSON (whole stdout parses), NDJSON (every line a JSON value), Markdown (2+ ATX headings outside fences), else text.
 * A run that failed or was interrupted is never Markdown: `#` lines in a test log (TAP) look like headings, and an outline hides the errors.
 */
export function detectTextKind(stdout: StdoutAnalyzer, truncated: boolean, failed: boolean): TextKind {
  const json = truncated ? '' : stdout.json;
  if (/^\s*[{[]/.test(json)) {
    try {
      return { kind: 'json', json: JSON.parse(json) as unknown };
    } catch {
      // Not a single JSON document; NDJSON or text below.
    }
  }
  if (stdout.records >= 2 && stdout.allRecordsJson) return { kind: 'ndjson' };
  if (!failed && stdout.headingCount >= 2) return { kind: 'markdown' };
  return { kind: 'text' };
}
