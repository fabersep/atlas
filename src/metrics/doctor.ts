import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { searchHookCheck } from '../context/hook-check.js';
import { installedTextCheck } from '../init/setupCheck.js';
import { startCommandCheck } from '../init/startCheck.js';
import { hygieneChecks } from '../hygiene/doctor.js';
import { OutputMissingError, readCodeMap, readTopology } from '../outputs.js';
import { walk } from '../walk/walk.js';
import { MAX_METRICS_BYTES, metricsPath } from './log.js';

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface DoctorCheck {
  id: string;
  status: CheckStatus;
  message: string;
}

export interface DoctorReport {
  ok: boolean;
  root: string;
  out: string;
  checks: DoctorCheck[];
}

function checkGitignore(root: string, out: string): DoctorCheck {
  const gitDir = path.join(root, '.git');
  if (!fs.existsSync(gitDir)) {
    return { id: 'gitignore-hygiene', status: 'PASS', message: 'Not a git repository (no .gitignore check needed).' };
  }
  const rel = path.relative(root, out);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { id: 'gitignore-hygiene', status: 'PASS', message: 'Index directory is outside the repository root.' };
  }
  const topDir = rel.split(path.sep)[0];
  if (!fs.existsSync(out)) {
    return { id: 'gitignore-hygiene', status: 'PASS', message: `"${topDir}/" will ignore itself in git when it is built.` };
  }
  const selfIgnore = path.join(out, '.gitignore');
  if (fs.existsSync(selfIgnore) && fs.readFileSync(selfIgnore, 'utf8').split('\n').some((l) => l.trim() === '*')) {
    return { id: 'gitignore-hygiene', status: 'PASS', message: `"${topDir}/" ignores itself (its own .gitignore).` };
  }
  const giPath = path.join(root, '.gitignore');
  if (!fs.existsSync(giPath)) {
    return {
      id: 'gitignore-hygiene',
      status: 'WARN',
      message: `No .gitignore found; add "${topDir}/" to avoid committing index artifacts.`,
    };
  }
  const content = fs.readFileSync(giPath, 'utf8');
  const lines = content.split('\n').map((l) => l.trim());
  const ignored = lines.some((l) => l === topDir || l === `${topDir}/` || l === `/${topDir}` || l === `/${topDir}/`);
  return ignored
    ? { id: 'gitignore-hygiene', status: 'PASS', message: `"${topDir}/" is listed in .gitignore.` }
    : {
        id: 'gitignore-hygiene',
        status: 'WARN',
        message: `"${topDir}/" is not listed in .gitignore; add it to keep generated index files out of git.`,
      };
}

/** Read-only health check for a repository's FaberSEP Atlas setup. Never mutates files. */
export function runDoctor(rootInput: string, outInput?: string, userHome = process.env.FABER_USER_HOME ?? os.homedir()): DoctorReport {
  const root = path.resolve(rootInput);
  const out = path.resolve(outInput ?? path.join(root, '.faber-atlas'));
  const checks: DoctorCheck[] = [];

  // 1. Node runtime
  const major = Number(process.versions.node.split('.')[0]);
  checks.push(
    major >= 20
      ? { id: 'node-version', status: 'PASS', message: `Node.js ${process.versions.node} (>=20 required).` }
      : { id: 'node-version', status: 'FAIL', message: `Node.js ${process.versions.node} detected; >=20 is required.` },
  );

  // 2. Index existence & schema compatibility
  let map: ReturnType<typeof readCodeMap> | undefined;
  try {
    map = readCodeMap(out);
    readTopology(out);
    checks.push({
      id: 'index-present',
      status: 'PASS',
      message: `Valid index found (${map.summary.files} files, ${map.summary.symbols} declarations, schema v${map.schemaVersion}).`,
    });
  } catch (err) {
    // A missing index is the normal state right after init: the MCP server builds it on its first call.
    // An index that exists but cannot be read (another schema version, broken JSON) is a real failure.
    checks.push(
      err instanceof OutputMissingError
        ? {
            id: 'index-present',
            status: 'WARN',
            message: 'No index yet. It is built on the first MCP call, or run "faber-atlas scan ." now.',
          }
        : { id: 'index-present', status: 'FAIL', message: err instanceof Error ? err.message : String(err) },
    );
  }

  // 3. Index freshness
  if (map) {
    const liveFiles = walk(root);
    const indexed = new Map(map.files.map((f) => [f.path, f]));
    let stale = 0;
    for (const f of liveFiles) {
      const prev = indexed.get(f.path);
      if (!prev || prev.sizeBytes !== f.sizeBytes || prev.mtimeMs !== f.mtimeMs) stale++;
    }
    const deleted = map.files.filter((f) => !liveFiles.some((l) => l.path === f.path)).length;
    const totalDrift = stale + deleted;
    checks.push(
      totalDrift === 0
        ? { id: 'index-freshness', status: 'PASS', message: 'Index matches all files on disk.' }
        : {
            id: 'index-freshness',
            status: 'WARN',
            message: `${totalDrift} file(s) changed since last scan (${stale} new/modified, ${deleted} removed). Run "faber-atlas scan ." or query with --fresh.`,
          },
    );

    // 4. Parse health
    const failed = map.summary.failed.length;
    const partial = map.summary.partial?.length ?? 0;
    checks.push(
      failed + partial === 0
        ? { id: 'parse-health', status: 'PASS', message: 'Zero parse errors.' }
        : { id: 'parse-health', status: 'WARN', message: `${failed + partial} file(s) had parse errors (${failed} without declarations, ${partial} partial).` },
    );
  }

  // 5. .gitignore hygiene
  checks.push(checkGitignore(root, out));

  // 6. Local metrics log hygiene
  const mPath = metricsPath(out);
  if (!fs.existsSync(mPath)) {
    checks.push({ id: 'metrics-log', status: 'PASS', message: 'No local metrics.jsonl yet (created on first scan/MCP call).' });
  } else {
    const size = fs.statSync(mPath).size;
    checks.push(
      size <= MAX_METRICS_BYTES
        ? { id: 'metrics-log', status: 'PASS', message: `Local metrics.jsonl is ${(size / 1024).toFixed(1)} KB (zero telemetry).` }
        : { id: 'metrics-log', status: 'WARN', message: `Local metrics.jsonl is ${(size / (1024 * 1024)).toFixed(1)} MB; will auto-rotate on next event.` },
    );
  }

  // 7. Output Hygiene (config, log .gitignore, retention, opt-in hook)
  checks.push(...hygieneChecks(root, out, userHome));

  // 8. Claude Code search hook (Grep and grep/rg shell commands)
  checks.push(searchHookCheck(userHome));
  checks.push(startCommandCheck(userHome));
  checks.push(installedTextCheck(userHome));

  return {
    ok: !checks.some((c) => c.status === 'FAIL'),
    root,
    out,
    checks,
  };
}

export function formatDoctor(report: DoctorReport): string {
  const lines = [`FaberSEP Atlas doctor — ${report.ok ? 'OK' : 'ISSUES FOUND'}`, ''];
  for (const c of report.checks) {
    lines.push(`  [${c.status}] ${c.id}: ${c.message}`);
  }
  return lines.join('\n');
}
