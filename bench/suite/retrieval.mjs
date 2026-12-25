#!/usr/bin/env node
// Retrieval check (feature 04, FR-10): does Atlas itself find the right files for the suite's fixed questions?
// No model and no session. Usage: node bench/suite/retrieval.mjs <project> <checkout> [--index <dir>] [--detail]
// `npm run build` first. Without --index the checkout is scanned into a temporary folder; nothing is written to it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, '..', '..', 'dist');
const TOP_FILES = 5;
const FORMS = ['short', 'prompt', 'plain'];

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(HERE, file), 'utf8'));
const load = (file) => import(path.join(DIST, file));

/** The question of a task without its instructions to the assistant. */
export const questionOf = (prompt) => prompt.replace(/ (Cite exact|Make the edit directly)[\s\S]*$/, '');

/** Key files among the hit files, and the place (from 1) of the first one, or 0. */
export function scoreFiles(files, key) {
  const ranked = [...new Set(files)];
  return { found: key.filter((k) => ranked.includes(k)).length, first: ranked.findIndex((f) => key.includes(f)) + 1 };
}

/** One line of totals for a list of scores. */
export function summarize(rows) {
  const sum = (pick) => rows.reduce((n, r) => n + pick(r), 0);
  return {
    queries: rows.length,
    top: sum((r) => (r.first > 0 && r.first <= TOP_FILES ? 1 : 0)),
    meanReciprocalRank: rows.length ? sum((r) => (r.first ? 1 / r.first : 0)) / rows.length : 0,
    found: sum((r) => r.found),
    of: sum((r) => r.of),
    inPack: sum((r) => (r.inPack ? 1 : 0)),
  };
}

async function main(argv) {
  const at = argv.indexOf('--index');
  const index = at < 0 ? undefined : argv[at + 1];
  const [project, checkout] = argv.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  const pin = readJson('suite.json').projects[project];
  if (!pin || !checkout) throw new Error('usage: retrieval.mjs <project> <checkout> [--index <dir>] [--detail]');
  const head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (head !== pin.commit) throw new Error(`project is at ${head}, expected ${pin.commit} (${pin.tag})`);

  const [{ search }, { investigate }, { scan }, { readCodeMap }, { PACKS }] = await Promise.all(
    ['src/queries/search.js', 'src/queries/investigate.js', 'src/scan/scan.js', 'src/outputs.js', 'packs/index.js'].map(load),
  );
  const out = index ?? fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-retrieval-'));
  // Unchanged files are reused, so a kept index follows a changed pack only after it is deleted.
  if (!fs.existsSync(path.join(out, 'ast_code_map.json'))) await scan({ root: checkout, out, packs: PACKS });
  const map = readCodeMap(out);

  const queries = readJson('retrieval.json').queries[project];
  const rows = [];
  const times = [];
  for (const task of readJson(`tasks/${project}.json`).tasks) {
    const key = [task.key.paths, task.key.given_paths, task.key.edit_files].find((files) => files?.length);
    for (const form of FORMS) {
      const query = form === 'prompt' ? questionOf(task.prompt) : queries[task.id]?.[form];
      if (!query) continue;
      const start = performance.now();
      const { hits } = search(map, query, { specs: false });
      times.push(performance.now() - start);
      const pack = investigate(map, checkout, query);
      const inPack = key.some((k) => JSON.stringify(pack).includes(k));
      rows.push({ id: task.id, form, of: key.length, inPack, ...scoreFiles(hits.map((h) => h.file), key), top: hits[0]?.label ?? '-' });
    }
  }
  if (!index) fs.rmSync(out, { recursive: true, force: true });

  if (argv.includes('--detail')) {
    for (const r of rows) console.log(`${r.id.padEnd(30)} ${r.form.padEnd(7)} first ${String(r.first || '-').padStart(2)}  files ${r.found}/${r.of}  pack ${r.inPack ? 'yes' : 'no '}  top: ${r.top}`);
    console.log('');
  }
  console.log(`| ${project} | Queries | Key file in the first ${TOP_FILES} | Mean reciprocal rank | Key files found | Key file in \`investigate\` |`);
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: |');
  for (const form of [...FORMS, 'all']) {
    const s = summarize(rows.filter((r) => form === 'all' || r.form === form));
    console.log(`| ${form} | ${s.queries} | ${s.top} | ${s.meanReciprocalRank.toFixed(2)} | ${s.found}/${s.of} | ${s.inPack} |`);
  }
  console.log(`\nMedian search time: ${times.sort((a, b) => a - b)[times.length >> 1].toFixed(0)} ms`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
