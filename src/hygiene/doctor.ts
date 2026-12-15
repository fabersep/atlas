import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DoctorCheck } from '../metrics/doctor.js';
import { formatBytes } from './card.js';
import { HygieneConfigError, loadHygieneConfig, type HygieneConfig } from './config.js';
import { HYGIENE_HOOK_MARK } from './hook.js';
import { claudeSettingsFile } from './initPlans.js';
import { isGitIgnoredByAtlas, listLogs } from './logs.js';

/** Read-only Output Hygiene checks for `faber-atlas doctor` (05/FR-07): config, `.gitignore`, logs, opt-in hook. */

function configCheck(root: string): { check: DoctorCheck; config?: HygieneConfig } {
  try {
    const config = loadHygieneConfig(root);
    return { check: { id: 'hygiene-config', status: 'PASS', message: `Output Hygiene config is valid (max_lines ${config.max_lines}, max_bytes ${config.max_bytes}, max_logs ${config.max_logs}).` }, config };
  } catch (err) {
    if (!(err instanceof HygieneConfigError)) throw err;
    return { check: { id: 'hygiene-config', status: 'FAIL', message: `Invalid Output Hygiene config: ${err.message}` } };
  }
}

function gitignoreCheck(out: string, logs: string): DoctorCheck {
  if (!fs.existsSync(logs)) return { id: 'hygiene-gitignore', status: 'PASS', message: 'No offloaded logs yet; .faber-atlas/ gets its own .gitignore before the first one.' };
  const ignore = path.join(out, '.gitignore');
  const ok = isGitIgnoredByAtlas(out);
  return ok
    ? { id: 'hygiene-gitignore', status: 'PASS', message: 'Offloaded logs are ignored by git (.faber-atlas/.gitignore).' }
    : { id: 'hygiene-gitignore', status: 'FAIL', message: `${ignore} is missing or does not effectively ignore logs: offloaded logs could be committed.` };
}

function logsCheck(logs: string, config?: HygieneConfig): DoctorCheck {
  const { finished, staleParts, activeParts } = listLogs(logs);
  const total = finished.reduce((s, f) => s + f.size, 0);
  const summary = `${finished.length} saved logs (${formatBytes(total)}), ${activeParts} in progress, ${staleParts.length} stale partial logs`;
  const over = config && (finished.length > config.max_logs || total > config.max_total_mb * 1024 * 1024);
  return staleParts.length || over
    ? { id: 'hygiene-logs', status: 'WARN', message: `${summary}; the next "hygiene run" prunes them to the retention limits.` }
    : { id: 'hygiene-logs', status: 'PASS', message: `${summary}.` };
}

function hookCheck(userHome: string): DoctorCheck {
  const file = claudeSettingsFile(userHome);
  let raw = '';
  try {
    if (fs.existsSync(file)) raw = fs.readFileSync(file, 'utf8');
  } catch {
    return { id: 'hygiene-hook', status: 'PASS', message: 'Opt-in Claude Code Output Hygiene hook status unavailable (settings file unreadable).' };
  }
  return raw.includes(HYGIENE_HOOK_MARK)
    ? { id: 'hygiene-hook', status: 'PASS', message: 'Opt-in Claude Code Output Hygiene hook is on (plain Bash commands run through "hygiene run").' }
    : { id: 'hygiene-hook', status: 'PASS', message: 'Opt-in Claude Code Output Hygiene hook is off ("faber-atlas init --output-hook" turns it on).' };
}

export function hygieneChecks(root: string, out: string, userHome = process.env.FABER_USER_HOME ?? os.homedir()): DoctorCheck[] {
  const { check, config } = configCheck(root);
  const logs = path.join(out, 'logs');
  return [check, gitignoreCheck(out, logs), logsCheck(logs, config), hookCheck(userHome)];
}
