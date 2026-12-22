import fs from 'node:fs';
import { claudeSettingsPath, isPreGrepCurrent, PRE_GREP_HOOK_MARK } from '../init/init.js';
import { hasHook } from '../init/ownership.js';
import type { DoctorCheck } from '../metrics/doctor.js';

/** Read-only `doctor` check for Atlas's PreToolUse search hook in Claude Code's settings (02/AC-32). */
export function searchHookCheck(userHome: string): DoctorCheck {
  const id = 'search-hook';
  let groups: unknown[] = [];
  try {
    const file = claudeSettingsPath(userHome);
    if (fs.existsSync(file)) {
      const hooks = (JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks?: { PreToolUse?: unknown } }).hooks;
      if (Array.isArray(hooks?.PreToolUse)) groups = hooks.PreToolUse;
    }
  } catch {
    return { id, status: 'PASS', message: 'Search hook status unavailable (Claude Code settings are not plain JSON).' };
  }
  if (!hasHook(groups, PRE_GREP_HOOK_MARK)) return { id, status: 'PASS', message: 'Claude Code search hook is not installed ("faber-atlas init" adds it).' };
  if (isPreGrepCurrent(groups)) return { id, status: 'PASS', message: 'Claude Code search hook covers Grep and grep/rg shell commands.' };
  return { id, status: 'WARN', message: 'Claude Code search hook is out of date; run "faber-atlas init" to upgrade it.' };
}
