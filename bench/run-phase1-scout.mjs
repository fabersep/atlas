#!/usr/bin/env node
/**
 * Phase 1 Scout Benchmark:
 * Compares Primary alone (gemini-4-hydrogen-low) vs.
 * Primary (gemini-4-hydrogen-low) + Cheap Scout (gemini-3.8-flash-low with Zoom 0/1 map + brief + neighborhood)
 * on the 4 plain-language Immich server tasks (commit 7b27863).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const CLI = path.join(REPO, 'dist', 'src', 'cli.js');
const IMMICH_SERVER = '/tmp/immich-bench/server';
const CODEINTEL_OUT = '/tmp/immich-bench/.codeintel';
const RESULTS_DIR = path.join(REPO, 'bench', 'results', 'immich-server-7b27863-phase1-scout');

const PRIMARY_MODEL = 'gemini-4-hydrogen-low';
const SCOUT_MODEL = 'gemini-3.8-flash-low';

const TASKS = [
  {
    id: 'password',
    kind: 'qa',
    prompt: 'When a user changes their password through the API, what happens to their existing sessions? Does the invalidateSessions option actually control this? Cite exact file paths, function names, and line numbers.',
  },
  {
    id: 'expired-link',
    kind: 'qa',
    prompt: 'When a visitor opens an expired shared link, where does the server detect that the link is expired and what HTTP response does the visitor get? Cite exact file paths, function names, and line numbers.',
  },
  {
    id: 'storage-path',
    kind: 'qa',
    prompt: 'When a user uploads a photo/asset, where on disk does the file land initially, and when/how does it move to its final storage template location? Cite exact file paths, function names, and line numbers.',
  },
  {
    id: 'album-limit',
    kind: 'edit',
    prompt: 'Prevent deleting an album if it contains more than 1000 assets: throw a BadRequestException (400) with a clear message stating how many photos the album has and that albums with more than 1000 photos cannot be deleted. Make the edit directly in the codebase. Do not run builds or tests.',
  },
];

function resetImmich() {
  execFileSync('git', ['-C', '/tmp/immich-bench', 'checkout', '--', 'server'], { stdio: 'pipe' });
  execFileSync('git', ['-C', '/tmp/immich-bench', 'clean', '-fd', 'server'], { stdio: 'pipe' });
}

function runAgy(model, prompt, cwd) {
  const stdout = execFileSync('agy', [
    '--model', model,
    '--output-format', 'json',
    '--disable-slash-commands',
    '--dangerously-skip-permissions',
    '--print-timeout', '180s',
    `-p=${prompt}`,
  ], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function buildScoutPrompt(task, zoom0Map) {
  return [
    'You are a fast, read-only codebase scout. Do NOT edit any files.',
    'Your job is to locate the exact files, symbols, and line numbers needed to answer or implement the task below, and return a concise, verified findings brief for the primary engineer.',
    '',
    'You have pre-scanned Code Intelligence outputs at ' + CODEINTEL_OUT + '. Prefer these fast commands via shell before grepping blindly:',
    `  node ${CLI} map <subfolder> --zoom 1 --out ${CODEINTEL_OUT}`,
    `  node ${CLI} brief <file>... --out ${CODEINTEL_OUT}`,
    `  node ${CLI} neighborhood <file> --out ${CODEINTEL_OUT}`,
    '',
    'Zoom 0 module overview (tests excluded):',
    '```',
    zoom0Map.trim(),
    '```',
    '',
    'Task:',
    task.prompt,
    '',
    'Return a concise structured brief (under 400 words) with:',
    '1. Exact file:line pointers and symbol names',
    '2. Key code behavior / exact method signatures & thrown exceptions (verified by reading the relevant lines)',
    '3. Any subtle edge cases or gotchas you observed.',
  ].join('\n');
}

function buildPrimaryWithScoutPrompt(task, scoutReport) {
  return [
    task.prompt,
    '',
    '---',
    'Below is a verified scout brief from a read-only exploration of this repo. Use it to go straight to the answer (or make the exact edit) with minimal extra file reads:',
    '',
    scoutReport.trim(),
  ].join('\n');
}

function main() {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const zoom0Map = execFileSync('node', [CLI, 'map', '--zoom', '0', '--out', CODEINTEL_OUT], { encoding: 'utf8' });

  const rows = [];

  for (const task of TASKS) {
    console.error(`\n=== Task: ${task.id} ===`);

    // Mode A: Primary alone
    resetImmich();
    console.error(`  [A] Primary alone (${PRIMARY_MODEL})...`);
    const baseRes = runAgy(PRIMARY_MODEL, task.prompt, IMMICH_SERVER);
    fs.writeFileSync(path.join(RESULTS_DIR, `${task.id}-primary-alone.json`), JSON.stringify(baseRes, null, 2) + '\n');
    let baseDiff = '';
    if (task.kind === 'edit') {
      baseDiff = execFileSync('git', ['-C', '/tmp/immich-bench', 'diff', 'server'], { encoding: 'utf8' });
      fs.writeFileSync(path.join(RESULTS_DIR, `${task.id}-primary-alone.diff`), baseDiff);
    }
    console.error(`      done: ${baseRes.num_turns} turns, ${baseRes.usage?.total_tokens} tokens, ${baseRes.duration_seconds?.toFixed(1)}s`);

    // Mode B: Cheap Scout + Primary
    resetImmich();
    console.error(`  [B1] Scout (${SCOUT_MODEL})...`);
    const scoutRes = runAgy(SCOUT_MODEL, buildScoutPrompt(task, zoom0Map), IMMICH_SERVER);
    fs.writeFileSync(path.join(RESULTS_DIR, `${task.id}-scout.json`), JSON.stringify(scoutRes, null, 2) + '\n');
    console.error(`      done: ${scoutRes.num_turns} turns, ${scoutRes.usage?.total_tokens} tokens, ${scoutRes.duration_seconds?.toFixed(1)}s`);

    console.error(`  [B2] Primary with scout (${PRIMARY_MODEL})...`);
    const guidedRes = runAgy(PRIMARY_MODEL, buildPrimaryWithScoutPrompt(task, scoutRes.response ?? ''), IMMICH_SERVER);
    fs.writeFileSync(path.join(RESULTS_DIR, `${task.id}-primary-with-scout.json`), JSON.stringify(guidedRes, null, 2) + '\n');
    let guidedDiff = '';
    if (task.kind === 'edit') {
      guidedDiff = execFileSync('git', ['-C', '/tmp/immich-bench', 'diff', 'server'], { encoding: 'utf8' });
      fs.writeFileSync(path.join(RESULTS_DIR, `${task.id}-primary-with-scout.diff`), guidedDiff);
    }
    console.error(`      done: ${guidedRes.num_turns} turns, ${guidedRes.usage?.total_tokens} tokens, ${guidedRes.duration_seconds?.toFixed(1)}s`);

    rows.push({
      task: task.id,
      kind: task.kind,
      alone: {
        turns: baseRes.num_turns,
        input: baseRes.usage?.input_tokens ?? 0,
        cacheRead: baseRes.usage?.cache_read_tokens ?? 0,
        output: baseRes.usage?.output_tokens ?? 0,
        total: baseRes.usage?.total_tokens ?? 0,
        durationSec: +(baseRes.duration_seconds ?? 0).toFixed(1),
        diffLines: baseDiff ? baseDiff.split('\n').length : 0,
      },
      scout: {
        turns: scoutRes.num_turns,
        input: scoutRes.usage?.input_tokens ?? 0,
        cacheRead: scoutRes.usage?.cache_read_tokens ?? 0,
        output: scoutRes.usage?.output_tokens ?? 0,
        total: scoutRes.usage?.total_tokens ?? 0,
        durationSec: +(scoutRes.duration_seconds ?? 0).toFixed(1),
      },
      guided: {
        turns: guidedRes.num_turns,
        input: guidedRes.usage?.input_tokens ?? 0,
        cacheRead: guidedRes.usage?.cache_read_tokens ?? 0,
        output: guidedRes.usage?.output_tokens ?? 0,
        total: guidedRes.usage?.total_tokens ?? 0,
        durationSec: +(guidedRes.duration_seconds ?? 0).toFixed(1),
        diffLines: guidedDiff ? guidedDiff.split('\n').length : 0,
      },
    });
  }

  resetImmich();
  fs.writeFileSync(path.join(RESULTS_DIR, 'metrics.json'), JSON.stringify({ primaryModel: PRIMARY_MODEL, scoutModel: SCOUT_MODEL, rows }, null, 2) + '\n');
  console.log(JSON.stringify(rows, null, 2));
}

main();
