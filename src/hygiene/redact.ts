/**
 * Streaming secret redaction (05/FR-03). Text is handled as latin1 strings (one char per byte), so the ASCII patterns
 * below never corrupt other bytes and the result can be written back byte for byte. Lines arrive one at a time, or in
 * bounded segments for very long lines, so memory stays bounded and nothing unredacted is ever written to disk.
 */

const MASK = '[REDACTED]';

const PEM_INLINE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

/** Patterns replaced anywhere in a line; group 1, when present, is kept. */
const INLINE_PATTERNS: RegExp[] = [
  /\b(Bearer\s+)[A-Za-z0-9\-._~+/]{8,}=*/gi,
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
  /\b[rs]k_live_[A-Za-z0-9]{16,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bnpm_[A-Za-z0-9]{36}/g,
  /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^/\s@]+(?=@)/gi,
];

/** `SECRET`, `TOKEN`, `PASSWORD` or `API_KEY` assignments, anchored at line start (optionally after `export`). */
const ASSIGNMENT = /^(\s*(?:export\s+)?(?=[A-Za-z_])[A-Za-z0-9_.-]*?(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY)[A-Za-z0-9_]*\s*[=:]\s*)(\S.*)$/i;
const SENSITIVE_FLAG = /^--?[A-Za-z0-9_-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API[-_]?KEY|CREDENTIAL|AUTH)[A-Za-z0-9_-]*$/i;
const SENSITIVE_FLAG_EQ = /^(--?[A-Za-z0-9_-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API[-_]?KEY|CREDENTIAL|AUTH)[A-Za-z0-9_-]*=)(.+)$/i;

export class Redactor {
  count = 0;
  private inPem = false;
  /** An assignment's value runs to the end of its line, so later segments of that line are masked too. */
  private maskRestOfLine = false;
  /** When an inline secret reaches the end of a non-final segment, continue masking until the next delimiter. */
  private maskUntilDelimiter = false;

  constructor(private readonly enabled: boolean) {}

  /** Redacts one line, or one segment of a long line (`atLineStart` false for every later segment). */
  redact(text: string, atLineStart = true, lineEnd = true): string {
    if (!this.enabled) return text;
    if (atLineStart) {
      this.maskRestOfLine = false;
      this.maskUntilDelimiter = false;
    } else if (this.maskRestOfLine) return '';
    let input = text;
    if (!atLineStart && this.maskUntilDelimiter) {
      const m = /^[^\s,;"']+/.exec(input);
      if (m) {
        input = input.slice(m[0].length);
        if (input.length === 0) return '';
      }
      this.maskUntilDelimiter = false;
    }
    if (this.inPem) {
      if (PEM_END.test(input)) {
        this.inPem = false;
        return input;
      }
      return input.trim() ? MASK : input;
    }
    let out = input.replace(PEM_INLINE, () => (this.count++, MASK));
    if (PEM_BEGIN.test(out) && !PEM_END.test(out)) {
      this.inPem = true;
      this.count++;
      return out;
    }
    let hitSegmentEnd = false;
    for (const re of INLINE_PATTERNS) {
      out = out.replace(re, (match, ...args) => {
        const offset = args[args.length - 2] as number;
        const full = args[args.length - 1] as string;
        const keep = typeof args[0] === 'string' && args.length > 2 ? args[0] : '';
        if (!lineEnd && offset + match.length === full.length) hitSegmentEnd = true;
        this.count++;
        return `${keep}${MASK}`;
      });
    }
    if (hitSegmentEnd && !lineEnd) this.maskUntilDelimiter = true;
    if (atLineStart) {
      const m = ASSIGNMENT.exec(out);
      if (m && !m[2].startsWith(MASK)) {
        this.count++;
        this.maskRestOfLine = true;
        out = `${m[1]}${MASK}`;
      }
    }
    return out;
  }

  /** Redacts command arguments for display labels (handles inline secrets, `KEY=val`, and `--secret val`). */
  redactArgs(argv: string[]): string[] {
    if (!this.enabled) return argv;
    const out: string[] = [];
    let maskNext = false;
    for (const arg of argv) {
      if (maskNext) {
        this.count++;
        out.push(MASK);
        maskNext = false;
        continue;
      }
      if (SENSITIVE_FLAG.test(arg)) {
        out.push(arg);
        maskNext = true;
        continue;
      }
      const eq = SENSITIVE_FLAG_EQ.exec(arg);
      if (eq) {
        this.count++;
        out.push(`${eq[1]}${MASK}`);
        continue;
      }
      out.push(this.redact(arg, true, true));
    }
    return out;
  }
}

/** ANSI CSI/OSC and two-byte escape sequences. */
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}
