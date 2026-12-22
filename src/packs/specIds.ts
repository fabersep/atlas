import type { SpecPath, TestName } from '../model.js';
import { oneLine } from '../tokens.js';

/**
 * Rule and scenario IDs as documents and test names write them (Feature 06): an upper-case prefix, a hyphen and a
 * number (`ARC-03`, `AC-12`), optionally after the number of its feature folder (`05/AC-07`, `04 AC-02, AC-27`).
 */

const ID = /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d+(?![A-Za-z0-9_]|[-.]\w)/g;
/** Names of common standards that only look like an ID; whole names, so `H-01` or `MD-01` stay IDs. */
const STANDARDS = /^(?:UTF-(?:7|8|16|32)|SHA-(?:1|2|3|224|256|384|512)|AES-(?:128|192|256)|(?:ISO|IEEE|RFC|CVE)-\d{3,}|MD-5|H-26\d|CP-125\d|HTTP-[123]|TLS-1|RSA-\d{4}|GPT-\d|WCAG-[23])$/;
/** What joins the IDs of one list. */
const JOIN = '(?:,\\s*and\\b|and\\b|[,&+/])';
const JOINED = new RegExp(`^\\s*${JOIN}\\s*$`);
const LIST_START = new RegExp(`^\\s*${JOIN}\\s*`);
const MAX_NAME = 300;
/** How much text before an ID is read for its feature; no folder path is longer. */
const MAX_FEATURE = 260;

export interface SpecRef {
  id: string;
  /** What stands before the ID: a feature number, or a folder name or path before a slash. */
  feature?: string;
  /** Where the reference starts (with its feature) and ends in the text. */
  start: number;
  end: number;
}

/** The feature written right before an ID: before a slash anywhere, or a number and a space where a name or list entry starts. */
function featureBefore(between: string, first: boolean): string | undefined {
  const near = between.slice(-MAX_FEATURE);
  const text = near.trimEnd();
  // A slash can also join two references: `04/AC-02/05/AC-03`.
  if (text.endsWith('/')) return /[\w./-]+$/.exec(text.slice(0, -1))?.[0].replace(/^\/+/, '') || undefined;
  if (text === near || near.length < between.length) return undefined;
  return /^\d{1,4}$/.exec(first ? text.trimStart() : text.replace(LIST_START, ''))?.[0];
}

/** Every ID in a text. A feature number also holds for the IDs that follow it in the same list. */
export function specRefs(text: string): SpecRef[] {
  const refs: SpecRef[] = [];
  let end = 0;
  let carried: string | undefined;
  for (const match of text.matchAll(ID)) {
    if (STANDARDS.test(match[0])) continue;
    const between = text.slice(end, match.index);
    const written = featureBefore(between, refs.length === 0);
    const inList = refs.length > 0 && JOINED.test(between);
    carried = written ?? (inList ? carried : undefined);
    const start = written ? end + between.lastIndexOf(written) : match.index;
    end = match.index + match[0].length;
    refs.push({ id: match[0], ...(carried ? { feature: carried } : {}), start, end });
  }
  return refs;
}

export interface SpecScope {
  /** The feature folder, or the document itself outside a feature. */
  key: string;
  /** The number of a numbered feature folder. */
  number?: number;
}

/** What an ID in this document belongs to: the nearest `<number>-<slug>` folder or folder under `features`, else the document. */
export function specScope(file: string): SpecScope {
  const folders = file.split('/').slice(0, -1);
  for (let i = folders.length - 1; i >= 0; i--) {
    const number = /^(\d{1,4})[-_]./.exec(folders[i])?.[1];
    const key = folders.slice(0, i + 1).join('/');
    if (number !== undefined) return { key, number: Number(number) };
    if (folders[i - 1] === 'features') return { key };
  }
  return { key: file };
}

/** Whether a written feature (number, folder name or path) means this scope. */
export function isFeature(scope: SpecScope, feature: string): boolean {
  if (/^\d+$/.test(feature)) return scope.number === Number(feature);
  return scope.key === feature || scope.key.endsWith(`/${feature}`);
}

/** A path as written, without the `./` that marks it and without a closing slash. */
export function plainPath(written: SpecPath['path']): string {
  const path = written.startsWith('./') ? written.slice(2) : written;
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

/** The entry for a test whose name holds an ID; any other test is not recorded. */
export function testNames(name: string, lineStart: number, lineEnd: number, group: boolean): TestName[] {
  const text = oneLine(name).slice(0, MAX_NAME);
  return specRefs(text).length ? [{ name: text, lineStart, lineEnd, ...(group ? { group } : {}) }] : [];
}

/** Whether a file can hold a test name with an ID at all, checked before its tree is searched. */
export const mayNameSpecs = (content: string): boolean => content.search(ID) !== -1;
