import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Writable } from 'node:stream';
import v8 from 'node:v8';
import vm from 'node:vm';
import { recordHygieneMetric, type HygieneMetricEvent } from '../metrics/log.js';
import { detectTextKind, type ContentKind } from './analyze.js';
import { Capture } from './capture.js';
import { displayLine, renderCard, renderPassLine, type RunFacts } from './card.js';
import { isCheckCommand, type HygieneConfig } from './config.js';
import { atlasDir, logBaseName, PART_SUFFIX, pruneLogs } from './logs.js';
import { Redactor } from './redact.js';

/** `faber-atlas hygiene run` (05/FR-01): spawn without a shell, capture, then pass through, print PASS, or a Preview Card. */

export type HygieneMode = 'auto' | 'check' | 'general';

export interface RunRequest {
  argv: string[];
  mode: HygieneMode;
  config: HygieneConfig;
  /** Null when no project was found (the home folder): nothing is written, large output gets an in-memory card. */
  projectRoot: string | null;
}

export interface RunIo {
  stdout: Writable;
  stderr: Writable;
}

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;
const signalExit = (sig: NodeJS.Signals) => 128 + (os.constants.signals[sig] ?? 0);

/** Windows `.cmd`/`.bat` shims (npm, npx, pnpm) cannot be spawned without `cmd.exe`; everything else is spawned directly. */
function spawnTarget(argv: string[]): ChildProcess {
  const opts = { stdio: ['ignore', 'pipe', 'pipe'] as ('ignore' | 'pipe')[], windowsHide: true };
  if (process.platform !== 'win32') return spawn(argv[0], argv.slice(1), opts);
  const exts = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';');
  const dirs = path.isAbsolute(argv[0]) || argv[0].includes('\\') ? [''] : (process.env.PATH ?? '').split(';');
  const found = dirs.flatMap((d) => ['', ...exts].map((e) => path.join(d, argv[0] + e))).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (!found || !/\.(cmd|bat)$/i.test(found)) return spawn(found ?? argv[0], argv.slice(1), opts);
  const quote = (a: string) => `"${a.replace(/"/g, '""')}"`;
  return spawn([found, ...argv.slice(1)].map(quote).join(' '), { ...opts, shell: true });
}

const COLLECT_EVERY = 2 * 1024 * 1024;

/**
 * Pipe chunks are external memory, and V8 only collects them after tens of MB pile up. A minor collection every 2 MB
 * read keeps the wrapper's peak memory bounded however much the command prints (05/FR-01).
 */
function pipeCollector(): (bytes: number) => void {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc') as (opts?: { type: 'minor' | 'major' }) => void;
  let sinceLast = 0;
  return (bytes) => {
    sinceLast += bytes;
    if (sinceLast < COLLECT_EVERY) return;
    sinceLast = 0;
    gc();
  };
}

function commandLabel(argv: string[], redact: boolean): string {
  const text = new Redactor(redact).redact(argv.join(' '), false);
  return displayLine(text, 80);
}

interface Finished {
  exitCode: number;
  interrupted: NodeJS.Signals | null;
  durationMs: number;
}

function finishLog(capture: Capture, kind: ContentKind, ext: string, config: HygieneConfig): string | null {
  capture.closeDisk();
  if (!capture.partPath) return null;
  const finalPath = capture.partPath.slice(0, -PART_SUFFIX.length) + `.${ext}`;
  fs.renameSync(capture.partPath, finalPath);
  pruneLogs(path.dirname(finalPath), { maxLogs: config.max_logs, maxTotalBytes: config.max_total_mb * 1024 * 1024 }, finalPath);
  return finalPath;
}

const EXT: Record<ContentKind, string> = { text: 'log', json: 'json', ndjson: 'json', markdown: 'md', binary: 'bin' };

type Outcome = HygieneMetricEvent['outcome'];

function report(req: RunRequest, capture: Capture, done: Finished): { text: string; outcome: Outcome; kind: ContentKind; lines: number } {
  const text = capture.binary ? null : detectTextKind(capture.analyzer, capture.truncated);
  const kind: ContentKind = text?.kind ?? 'binary';
  const savedPath = finishLog(capture, kind, capture.binary?.ext ?? EXT[kind], req.config);
  const isCheck = req.mode === 'check' || (req.mode === 'auto' && isCheckCommand(req.argv, req.config.check_commands));
  const warnings: string[] = [];
  if (capture.truncated) warnings.push(`TRUNCATED_AT_CAPTURE_CAP: the saved log stops at max_capture_mb (${req.config.max_capture_mb} MB); the lines shown still cover the whole output.`);
  if (!req.projectRoot) warnings.push('No project root found (the home folder is not a project), so the output was not saved to disk.');
  else if (!savedPath) warnings.push(`The log could not be saved to disk (${capture.diskError ?? 'unknown error'}); only this preview remains.`);
  const facts: RunFacts = {
    status: done.interrupted ? 'INTERRUPTED' : done.exitCode !== 0 ? 'FAIL (OFFLOADED)' : 'OUTPUT OFFLOADED',
    exitCode: done.exitCode, kind, mime: capture.binary?.mime, lines: capture.tracker.lines,
    bytes: capture.binary ? capture.binaryBytes : capture.bytes, durationMs: done.durationMs,
    redactions: capture.redactions, truncated: capture.truncated, label: commandLabel(req.argv, req.config.redact_secrets),
    savedPath, warnings,
  };
  if (isCheck && done.exitCode === 0 && !done.interrupted && !capture.binary && savedPath && !capture.truncated) {
    return { text: renderPassLine(facts), outcome: 'pass_line', kind, lines: facts.lines };
  }
  const opts = { head: req.config.preview_head, tail: req.config.preview_tail, lineChars: req.config.preview_line_chars };
  const outcome: Outcome = done.interrupted ? 'interrupted' : done.exitCode !== 0 ? 'fail_card' : 'card';
  return { text: renderCard(facts, capture.tracker, capture.analyzer, text?.json, opts), outcome, kind, lines: facts.lines };
}

type ChildResult = { code: number; interrupted: NodeJS.Signals | null } | { spawnError: NodeJS.ErrnoException };

/** Feeds the child's output to the capture and waits for it; SIGINT/SIGTERM are forwarded (a second one kills). */
function watchChild(child: ChildProcess, capture: Capture): Promise<ChildResult> {
  let interrupted: NodeJS.Signals | null = null;
  const onSignal = (sig: NodeJS.Signals) => {
    child.kill(interrupted ? 'SIGKILL' : sig);
    interrupted ??= sig;
  };
  for (const s of SIGNALS) process.on(s, onSignal);
  const collect = pipeCollector();
  for (const stream of ['stdout', 'stderr'] as const) {
    child[stream]!.on('data', (c: Buffer) => {
      capture.data(stream, c);
      collect(c.length);
    });
  }
  child.stdout!.on('end', () => capture.decide());
  return new Promise<ChildResult>((resolve) => {
    child.once('error', (err) => resolve({ spawnError: err }));
    child.once('close', (code, signal) => resolve({
      code: interrupted ? signalExit(interrupted) : code ?? (signal ? signalExit(signal) : 1),
      interrupted,
    }));
  }).finally(() => {
    for (const s of SIGNALS) process.off(s, onSignal);
  });
}

function recordRun(req: RunRequest, capture: Capture, out: ReturnType<typeof report>, durationMs: number): void {
  if (!req.projectRoot) return;
  recordHygieneMetric(atlasDir(req.projectRoot), {
    mode: req.mode === 'auto' ? (isCheckCommand(req.argv, req.config.check_commands) ? 'check' : 'general') : req.mode,
    outcome: out.outcome, kind: out.kind, rawLines: out.lines,
    rawBytes: capture.binary ? capture.binaryBytes : capture.bytes,
    emittedLines: out.text.split('\n').length, emittedBytes: Buffer.byteLength(out.text) + 1,
    redactions: capture.redactions, durationMs,
  });
}

export async function runHygiene(req: RunRequest, io: RunIo): Promise<number> {
  const started = Date.now();
  const capture = new Capture(req.config, req.projectRoot, logBaseName(req.argv));
  const result = await watchChild(spawnTarget(req.argv), capture);
  if ('spawnError' in result) {
    const code = result.spawnError.code;
    io.stderr.write(`faber-atlas hygiene: cannot run "${req.argv[0]}": ${code === 'ENOENT' ? 'command not found' : result.spawnError.message}\n`);
    capture.closeDisk();
    return code === 'ENOENT' || code === 'EACCES' ? 127 : 1;
  }
  capture.end();
  const done: Finished = { exitCode: result.code, interrupted: result.interrupted, durationMs: Date.now() - started };
  if (done.interrupted) capture.offload();
  if (!capture.offloaded) {
    io.stdout.write(capture.memoryOutput());
    return done.exitCode;
  }
  const out = report(req, capture, done);
  io.stdout.write(`${out.text}\n`);
  recordRun(req, capture, out, done.durationMs);
  return done.exitCode;
}
