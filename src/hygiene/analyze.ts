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

const ERROR_LINE = /error|fail|panic|exception|assert/i;
export const MAX_ERROR_LINES = 10;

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
    if (this.errors.length < MAX_ERROR_LINES && ERROR_LINE.test(text)) this.errors.push(line);
    this.tail.push(line);
    if (this.tail.length > this.tailCount) this.tail.shift();
  }

  /** The last `count` lines that are not already in the head. */
  tailLines(count: number): NumberedLine[] {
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

/** Content-kind evidence from stdout alone: a bounded JSON buffer, NDJSON records, Markdown headings. */
export class StdoutAnalyzer {
  /** Copies (not slices) of stdout, so the buffer never keeps larger parent strings alive. */
  private jsonChunks: Buffer[] = [];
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

  push(piece: string, lineEnd: boolean): void {
    if (!this.jsonOverflow) {
      this.jsonBytes += piece.length + 1;
      if (this.jsonBytes > this.jsonLimit) {
        this.jsonOverflow = true;
        this.jsonChunks = [];
      } else this.jsonChunks.push(Buffer.from(lineEnd ? `${piece}\n` : piece, 'latin1'));
    }
    this.assembler.push(piece, lineEnd);
  }

  /** The whole stdout as a latin1 string, when it fit in the JSON buffer. */
  get json(): string {
    return this.jsonOverflow ? '' : Buffer.concat(this.jsonChunks).toString('latin1');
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

/** JSON (whole stdout parses), NDJSON (every line a JSON value), Markdown (2+ ATX headings outside fences), else text. */
export function detectTextKind(stdout: StdoutAnalyzer, truncated: boolean): TextKind {
  const json = truncated ? '' : stdout.json;
  if (/^\s*[{[]/.test(json)) {
    try {
      return { kind: 'json', json: JSON.parse(json) as unknown };
    } catch {
      // Not a single JSON document; NDJSON or text below.
    }
  }
  if (stdout.records >= 2 && stdout.allRecordsJson) return { kind: 'ndjson' };
  if (stdout.headingCount >= 2) return { kind: 'markdown' };
  return { kind: 'text' };
}
