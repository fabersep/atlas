import type { NumberedLine } from './analyze.js';

/**
 * Chooses the error lines a Preview Card shows (05/FR-02). The rules hold for the output of any command: real errors
 * before lines that only mention one, a repeated error once with its count, and the heading above an indented error.
 */

export const MAX_ERROR_LINES = 10;
/** Distinct errors that are counted; later ones are left out, so memory stays bounded. */
const MAX_COUNTED = 200;
const MAX_DEPTH = 20;

const MENTION = /error|fail|panic|exception|assert|^\s*not ok\b/i;
/** A line that states an error itself: `TypeError: x`, `error TS2322: x`, `12:5  error  x`, `ERROR [api] x`, `not ok 3`. */
const STATEMENT = new RegExp(
  [
    /(?:Error|Exception|\berror)(?: [A-Z]+\d+)?\s*:/, /^\s*\w*(?:Error|Exception)\b/, /\berror\[\w+\]/, /(?:^\s*|:)\d+:\d+:?\s+error\b/,
    /\b(?:ERROR|FATAL|CRITICAL)\b/, /\bpanic(?:ked)?\b/, /^\s*not ok\b/, /^\s*--- FAIL\b/,
  ].map((r) => r.source).join('|'),
);
/** A passing or only announced test, whatever its name says (`ok 3 - reports an error`). */
const PASSED_TEST = /^\s*(?:ok \d|# Subtest:|\u2714|\u2713)/;

export interface ErrorLine {
  line: NumberedLine;
  times: number;
  /**
   * Only for a line that states an error: the nearest less indented line above, such as the file name over a linter's findings; without one, the matching
   * line right above, such as the name of the failed test.
   */
  heading?: NumberedLine;
}

interface OpenBlock {
  indent: number;
  line: NumberedLine;
  isError: boolean;
  hasDetail: boolean;
}

export class ErrorLines {
  private readonly statements = new Map<string, ErrorLine>();
  private readonly mentions: ErrorLine[] = [];
  private last?: ErrorLine;
  private blocks: OpenBlock[] = [];
  /** The line above (blank lines left out), when it only mentions a failure. */
  private above?: NumberedLine;

  add(line: NumberedLine): void {
    const indent = line.text.search(/\S/);
    if (indent < 0) return;
    while (this.blocks.length && this.blocks[this.blocks.length - 1].indent >= indent) this.blocks.pop();
    const block = this.blocks[this.blocks.length - 1];
    // The line is raw latin1; its check marks are only readable after decoding.
    const isMatch = MENTION.test(line.text) && !PASSED_TEST.test(Buffer.from(line.text, 'latin1').toString('utf8'));
    const isStatement = isMatch && STATEMENT.test(line.text);
    if (this.blocks.length < MAX_DEPTH) this.blocks.push({ indent, line, isError: isStatement, hasDetail: false });
    const above = this.above;
    this.above = isMatch && !isStatement ? line : undefined;
    if (!isMatch) return;
    const found: ErrorLine = { line, times: 1, heading: isStatement ? block?.line ?? above : undefined };
    this.last = found;
    // Of the details below an error, such as the fields under a TAP `not ok`, the first says enough.
    if (block?.isError) {
      if (block.hasDetail) return;
      block.hasDetail = true;
    }
    if (isStatement) this.count(found, `${block?.line.text ?? ''}\n${line.text}`);
    else if (this.mentions.length < MAX_ERROR_LINES) this.mentions.push(found);
  }

  private count(found: ErrorLine, key: string): void {
    const known = this.statements.get(key);
    if (known) known.times++;
    else if (this.statements.size < MAX_COUNTED) this.statements.set(key, found);
  }

  /** At most `MAX_ERROR_LINES` in the order of the output: the most frequent errors, then mentions, and always the last match. */
  shown(): ErrorLine[] {
    const byCount = [...this.statements.values()].sort((a, b) => b.times - a.times || a.line.n - b.line.n);
    const ranked = [...byCount, ...this.mentions];
    const picked = ranked.slice(0, MAX_ERROR_LINES);
    // The last match is often the summary (`Tests  7 failed | 578 passed`); a repeat of a shown error adds nothing.
    const last = this.last;
    if (ranked.length > MAX_ERROR_LINES && last && !picked.some((e) => e.line.text === last.line.text)) {
      picked[MAX_ERROR_LINES - 1] = { line: last.line, times: 1 };
    }
    return picked.sort((a, b) => a.line.n - b.line.n);
  }
}
