#!/usr/bin/env node
// Real-use check (feature 04, FR-11): how Atlas takes part in the Claude Code sessions stored on this computer.
// Reads transcripts, starts no session and prints counts only: no prompt, path, name or command.
// Usage: node bench/suite/usage.mjs [--since YYYY-MM-DD] [--projects <dir>]   (default: the last 7 days)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const CODE_FILE = /\.(tsx?|[mc]?jsx?|py|dart|cs)\b/i;
const DOC_FILE = /\.(md|json|ya?ml|toml|txt|csv|log|jsonl|html|css|svg|lock)\b/i;
const SEARCH = /(^|[\s;|&(])(e?grep|rg)\s/;
const CHECK = /\b((npm|pnpm|yarn) (run )?(test|build|lint|typecheck)|pytest|unittest|tsc|node --test|flutter (test|analyze|build)|gh run view|hygiene run)\b/;
/** The last line of what the Atlas search hook adds to a search. */
const HOOK_MARK = 'use mcp__faber-atlas__flow(symbol)';

/** Rough class of a tool call, by what its output holds. */
export function classify(name, input = {}) {
  if (name.startsWith('mcp__faber-atlas__')) return 'atlas';
  if (name === 'Agent' || name === 'Task') return /^atlas-/.test(input.subagent_type ?? '') ? 'atlas' : 'other';
  if (name === 'Grep' || name === 'Glob') return 'code search';
  const target = name === 'Read' ? String(input.file_path ?? '') : name === 'Bash' ? String(input.command ?? '') : undefined;
  if (target === undefined) return 'other';
  if (name === 'Bash' && CHECK.test(target)) return 'tests and builds';
  const isSearch = name === 'Bash' && SEARCH.test(target);
  if (name === 'Bash' && !isSearch && !/\b(cat|sed -n|head|tail)\b/.test(target)) return 'other';
  if (DOC_FILE.test(target) && !CODE_FILE.test(target)) return 'documents and data';
  if (isSearch) return 'code search';
  return CODE_FILE.test(target) ? 'code reading' : 'other';
}

const sizeOf = (content) => (typeof content === 'string' ? content.length : (content ?? []).reduce((n, part) => n + (part.text?.length ?? 0), 0));

/** Whether the project of a folder has an Atlas index: looks up to the nearest Git root, as Atlas's own hook does. */
export function hasIndex(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return false; // a deleted worktree says nothing about the project around it
  for (let dir = cwd; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.faber-atlas', 'ast_code_map.json'))) return true;
    if (fs.existsSync(path.join(dir, '.git'))) return false;
  }
  return false;
}

/** Sessions with a code search or an Atlas call, and those Atlas took part in (it added matches or was called). */
export function participation(calls, answered) {
  const sessions = new Map();
  for (const [id, call] of calls) {
    if (!call.isSearch && call.kind !== 'atlas') continue;
    const session = sessions.get(call.session) ?? { atlas: false, cwd: call.cwd };
    session.atlas ||= call.kind === 'atlas' || answered.has(id);
    sessions.set(call.session, session);
  }
  return [...sessions.values()];
}

/** Collects the calls of one transcript; a call repeated in a resumed session counts once. */
export function readEvent(event, since, seen, file) {
  if (event.type === 'attachment' && JSON.stringify(event.attachment ?? '').includes(HOOK_MARK) && event.attachment.toolUseID) {
    seen.answered.add(event.attachment.toolUseID);
  }
  if ((event.timestamp ?? '') < since || !Array.isArray(event.message?.content)) return;
  for (const part of event.message.content) {
    if (part.type === 'tool_use' && !seen.calls.has(part.id)) {
      const isSearch = part.name === 'Grep' || (part.name === 'Bash' && SEARCH.test(String(part.input?.command ?? '')));
      seen.calls.set(part.id, { kind: classify(part.name, part.input), isSearch, chars: 0, session: event.sessionId ?? file, cwd: event.cwd });
    } else if (part.type === 'tool_result' && seen.calls.has(part.tool_use_id)) {
      seen.calls.get(part.tool_use_id).chars = sizeOf(part.content);
    }
  }
}

function* transcripts(dir, sinceMs) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* transcripts(file, sinceMs);
    else if (entry.name.endsWith('.jsonl') && fs.statSync(file).mtimeMs >= sinceMs) yield file;
  }
}

async function main(argv) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const since = option('--since') ?? new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('--since needs a date such as 2026-01-31');
  const seen = { calls: new Map(), answered: new Set() };
  let files = 0;
  for (const file of transcripts(option('--projects') ?? path.join(os.homedir(), '.claude', 'projects'), Date.parse(since))) {
    files++;
    for await (const line of readline.createInterface({ input: fs.createReadStream(file) })) {
      try {
        readEvent(JSON.parse(line), since, seen, file);
      } catch {
        // A line still being written is not JSON yet.
      }
    }
  }

  const calls = [...seen.calls.entries()];
  const chars = calls.reduce((n, [, c]) => n + c.chars, 0);
  const searches = calls.filter(([, c]) => c.isSearch);
  console.log(`Since ${since}: ${files} transcripts, ${calls.length} tool calls\n`);
  console.log(`Searches (grep, rg, Grep):      ${searches.length}`);
  console.log(`  with Atlas matches added:     ${searches.filter(([id]) => seen.answered.has(id)).length}`);
  console.log(`Atlas tools or Scout called:    ${calls.filter(([, c]) => c.kind === 'atlas').length}\n`);
  const sessions = participation(seen.calls, seen.answered);
  const share = (list) => `${list.filter((s) => s.atlas).length} of ${list.length}`;
  console.log('Sessions with a code search or an Atlas call that Atlas took part in:');
  console.log(`  all projects:                 ${share(sessions)}`);
  console.log(`  projects with an index now:   ${share(sessions.filter((s) => hasIndex(s.cwd)))}\n`);
  console.log('| Tool output | Calls | Share of characters |\n| :--- | ---: | ---: |');
  for (const kind of ['code search', 'code reading', 'documents and data', 'tests and builds', 'atlas', 'other']) {
    const own = calls.filter(([, c]) => c.kind === kind);
    console.log(`| ${kind} | ${own.length} | ${chars ? ((100 * own.reduce((n, [, c]) => n + c.chars, 0)) / chars).toFixed(1) : '0.0'}% |`);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
