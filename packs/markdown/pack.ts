import type { SpecEntry, SpecPath } from '../../src/model.js';
import type { LanguagePack } from '../../src/packs/pack.js';
import { isFeature, specRefs, specScope } from '../../src/packs/specIds.js';
import { oneLine } from '../../src/tokens.js';

/**
 * Markdown (Feature 06): the heading outline as the brief, and the rule and scenario IDs a document declares with the
 * repository paths written in backticks next to them. It declares no symbols, so documents never enter a code search.
 */

const MAX_TEXT = 240;
const OPENING_WORD = /^(?:Scenario|Requirement|Rule|Decision)\s+/i;
/** Characters no plain repository path holds: spaces, globs, placeholders, quotes and shell or URL syntax. */
const NOT_A_PATH = /[\s*<>{}|"'`$\\?=,;!%:#]|\(\)|\/\/|(?:^|\/)\.\.(?:\/|$)|^[/~@#-]/;
const WEB_HOST = /^[\w.-]+\.(?:com|org|net|io|dev|app)\//i;
const ROOT_FILE = /^[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,9}$/;

interface Heading {
  level: number;
  title: string;
  lineStart: number;
  lineEnd: number;
  entry?: SpecEntry;
}

interface Item {
  indent: number;
  entry?: SpecEntry;
}

/** The ID a heading, first cell or bold list item opens with; none when it carries another feature's number. */
function declaredId(text: string, file: string): string | undefined {
  const plain = text.replace(/[*_`[\]]/g, '').trim();
  const ref = specRefs(plain)[0];
  if (!ref || ref.start !== 0) return undefined;
  return ref.feature && !isFeature(specScope(file), ref.feature) ? undefined : ref.id;
}

/** The first cell of a table row; undefined for any other line. */
function firstCell(line: string): string | undefined {
  const row = line.trim();
  if (!row.startsWith('|')) return undefined;
  const end = row.indexOf('|', 1);
  return row.slice(1, end === -1 ? undefined : end);
}

/** A heading's text without its closing `#` marks. */
function headingTitle(text: string): string {
  const title = text.trim();
  let end = title.length;
  while (end > 0 && title[end - 1] === '#') end--;
  return end === 0 || title[end - 1] === ' ' ? title.slice(0, end).trim() : title;
}

/** The code spans of a line: a run of backticks up to the next run of the same length. */
function codeSpans(line: string): string[] {
  const runs = [...line.matchAll(/`+/g)];
  const spans: string[] = [];
  for (let i = 0; i < runs.length; i++) {
    let end = i + 1;
    while (end < runs.length && runs[end][0].length !== runs[i][0].length) end++;
    if (end === runs.length) continue;
    spans.push(line.slice(runs[i].index + runs[i][0].length, runs[end].index));
    i = end;
  }
  return spans;
}

/** The repository paths in a line's backticks, without a closing position (`:12`, `:12:5`, `#L12`) or `#heading`. */
function pathsIn(line: string, lineNumber: number): SpecPath[] {
  return codeSpans(line).flatMap((code) => {
    const path = code.trim().replace(/(?::\d+(?:[:-]\d+)?|#[\w.-]+)$/, '');
    if (NOT_A_PATH.test(path) || WEB_HOST.test(path)) return [];
    return path.includes('/') || ROOT_FILE.test(path) ? [{ path, line: lineNumber }] : [];
  });
}

const cut = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text);

/** The entry of the last holder that declares an ID. */
function innermost(holders: Array<{ entry?: SpecEntry }>): SpecEntry | undefined {
  return holders.reduce<SpecEntry | undefined>((found, h) => h.entry ?? found, undefined);
}

class MarkdownReader {
  readonly headings: Heading[] = [];
  readonly entries: SpecEntry[] = [];
  /** The headings whose section is still open, outermost first. */
  private open: Heading[] = [];
  private items: Item[] = [];
  private fence: { mark: string; length: number } | undefined;
  private afterBlank = false;

  constructor(private readonly file: string, private readonly lines: string[]) {}

  read(): this {
    for (let i = this.bodyStart(); i < this.lines.length; i++) this.line(this.lines[i], i + 1);
    return this;
  }

  /** The first line after the frontmatter. */
  private bodyStart(): number {
    if (this.lines[0]?.trim() !== '---') return 0;
    const end = this.lines.findIndex((line, i) => i > 0 && line.trim() === '---');
    return end + 1;
  }

  private declare(kind: SpecEntry['kind'], id: string | undefined, line: string, number: number): SpecEntry | undefined {
    if (!id) return undefined;
    const entry: SpecEntry = { id, kind, text: cut(oneLine(line)), lineStart: number, lineEnd: number, paths: [] };
    this.entries.push(entry);
    return entry;
  }

  /** Whether the line is fenced code or one of its marks. */
  private fenced(line: string): boolean {
    const text = line.trim();
    const mark = /^(?:`{3,}|~{3,})/.exec(text)?.[0];
    if (this.fence) {
      if (mark && mark[0] === this.fence.mark && mark.length >= this.fence.length && mark === text) this.fence = undefined;
      return true;
    }
    if (!mark || (mark[0] === '`' && text.slice(mark.length).includes('`'))) return false;
    this.fence = { mark: mark[0], length: mark.length };
    return true;
  }

  private line(line: string, number: number): void {
    if (this.fenced(line)) return;
    if (!line.trim()) {
      this.afterBlank = true;
      return;
    }
    const heading = /^ {0,3}(#{1,6})[ \t](.*)$/.exec(line);
    const indent = line.length - line.trimStart().length;
    // A table is outside a list item it is not indented under.
    if (line[indent] === '|') this.items = this.items.filter((i) => i.indent < indent);
    const row = heading ? undefined : this.row(line, number);
    if (heading) this.heading(heading[1].length, headingTitle(heading[2]), line, number);
    else if (!row) this.item(line, number);
    this.afterBlank = false;
    const owner = row ?? innermost(this.items) ?? innermost(this.open);
    owner?.paths.push(...pathsIn(line, number));
    for (const item of this.items) if (item.entry) item.entry.lineEnd = number;
  }

  private heading(level: number, title: string, line: string, number: number): void {
    this.items = [];
    this.close(level, number - 1);
    const entry = this.declare('heading', declaredId(title.replace(OPENING_WORD, ''), this.file), line, number);
    const opened: Heading = { level, title, lineStart: number, lineEnd: number, ...(entry ? { entry } : {}) };
    this.headings.push(opened);
    this.open.push(opened);
  }

  private close(level: number, lineEnd: number): void {
    while (this.open.length && this.open[this.open.length - 1].level >= level) {
      const h = this.open.pop()!;
      h.lineEnd = lineEnd;
      if (h.entry) h.entry.lineEnd = lineEnd;
    }
  }

  private row(line: string, number: number): SpecEntry | undefined {
    const cell = firstCell(line);
    if (cell === undefined || specRefs(cell).length !== 1) return undefined;
    return this.declare('row', declaredId(cell, this.file), line, number);
  }

  /** Opens a list item, and closes the items this line no longer belongs to. */
  private item(line: string, number: number): void {
    const indent = line.length - line.trimStart().length;
    const marker = /^(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(line.trimStart());
    if (marker || this.afterBlank) this.items = this.items.filter((i) => i.indent < indent);
    if (!marker) return;
    const text = line.trimStart().slice(marker[0].length);
    const id = /^(?:\*\*|__)/.test(text) ? declaredId(text, this.file) : undefined;
    const entry = this.declare('item', id, line, number);
    this.items.push({ indent, ...(entry ? { entry } : {}) });
  }

  finish(): this {
    this.close(1, this.lines.length);
    return this;
  }
}

export const markdownPack: LanguagePack = {
  id: 'markdown',
  data: true,
  document: true,
  claims: (file) => file.toLowerCase().endsWith('.md'),
  parse: async ({ path: file, content }) => {
    const lines = content.split(/\r?\n/);
    if (lines[lines.length - 1] === '') lines.pop();
    const { headings, entries } = new MarkdownReader(file, lines).read().finish();
    const outline = headings.map((h) => `${'#'.repeat(h.level)} ${h.title} (${h.lineStart}-${h.lineEnd})`);
    return { symbols: [], imports: [], skeleton: outline.join('\n') || '(no headings)', ...(entries.length ? { specs: entries } : {}) };
  },
};
