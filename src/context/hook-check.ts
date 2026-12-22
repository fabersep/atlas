import fs from 'node:fs';
import { claudeSettingsPath, PRE_GREP_HOOK_MARK, PRE_GREP_MATCHER } from '../init/init.js';
import type { DoctorCheck } from '../metrics/doctor.js';

/** Read-only `doctor` check for Atlas's PreToolUse search hook in Claude Code's settings (02/AC-32). */
export function searchHookCheck(userHome: string): DoctorCheck {
  const id = 'search-hook';
  let matchers: string[] = [];
  try {
    const file = claudeSettingsPath(userHome);
    if (fs.existsSync(file)) {
      const hooks = (JSON.parse(fs.readFileSync(file, 'utf8')) as { hooks?: { PreToolUse?: unknown } }).hooks;
      const groups = Array.isArray(hooks?.PreToolUse) ? (hooks.PreToolUse as Array<{ matcher?: unknown; hooks?: Array<{ command?: unknown }> }>) : [];
      matchers = groups
        .filter((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => typeof h?.command === 'string' && h.command.includes(PRE_GREP_HOOK_MARK)))
        .map((g) => String(g.matcher ?? ''));
    }
  } catch {
    return { id, status: 'PASS', message: 'Search hook status unavailable (Claude Code settings are not plain JSON).' };
  }
  if (matchers.length === 0) return { id, status: 'PASS', message: 'Claude Code search hook is not installed ("faber-atlas init" adds it).' };
  if (matchers.length === 1 && matchers[0] === PRE_GREP_MATCHER) {
    return { id, status: 'PASS', message: 'Claude Code search hook covers Grep and grep/rg shell commands.' };
  }
  return {
    id,
    status: 'WARN',
    message: `Claude Code search hook is out of date (${matchers.length} entr${matchers.length === 1 ? 'y' : 'ies'}, matcher not "${PRE_GREP_MATCHER}"); run "faber-atlas init" to upgrade it.`,
  };
}
