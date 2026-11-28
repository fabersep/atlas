#!/usr/bin/env python3
"""Scout cost/speed benchmark (Q-B): Sonnet low alone vs Sonnet low + Haiku Explore (no Atlas) vs Sonnet low + Atlas + tightened Haiku Scout.

Each run is a fresh `claude -p` session (no resume), so every number is the full cost of one task.
Usage: python3 bench/run-claude-scout.py outline <outline-checkout> <out-dir> [reps] [task-id ...]
Needs `npm run build` and `node dist/src/cli.js scan <outline-checkout>` first.
"""
import json, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ATLAS_CLI = os.path.join(HERE, "..", "dist", "src", "cli.js")

MCP_ATLAS = {"mcpServers": {"faber-atlas": {"type": "stdio", "command": "node", "args": [ATLAS_CLI, "mcp"]}}}
MCP_NONE = {"mcpServers": {}}
HOOKS = {"hooks": {
    "PreToolUse": [{"matcher": "Grep", "hooks": [
        {"type": "command", "command": f"node {ATLAS_CLI} pre-grep", "timeout": 15}]}],
    "UserPromptSubmit": [{"hooks": [
        {"type": "command", "command": f"node {ATLAS_CLI} pre-prompt", "timeout": 15}]}],
}}

# Exact wording `init` writes into CLAUDE.md (src/init/init.ts renderClaudeRulesBlock).
RULES_SCOUT = (
    "## Code Navigation (FaberSEP Atlas)\n\n"
    "To find code in a project, ask the `faber-atlas` MCP tools before Grep, Glob or reading files "
    "(load them with ToolSearch, query \"faber-atlas\", if they are not loaded yet): "
    "`investigate(query)` for a one-call context pack (search hits + flow/impact chains + budgeted code excerpts + related tests), "
    "`search(query)` to locate symbols, files, routes, events and jobs in one step, "
    "`map` (zoom 0, then zoom 1 on a folder) for folder overviews, "
    "`flow` to see what a function calls, `impact` to see what calls it and what a change breaks, "
    "`brief` for signatures. Delegate to the `atlas-scout` agent only for open-ended, multi-file, "
    "cross-layer exploration with unknown entry points; skip it for a named file or single symbol, "
    "literal text, a local edit, or context already loaded. Use Grep and Read for exact literal text, or when Atlas has no answer."
)

# Matching routing rule for the no-Atlas Haiku Explore control arm (Arm D).
RULES_EXPLORE = (
    "## Code Navigation\n\n"
    "Delegate to the `explore` agent only for open-ended, multi-file, cross-layer exploration with unknown entry points; "
    "skip it for a named file or single symbol, literal text, a local edit, or context already loaded."
)

SCOUT_TOOLS = [
    "mcp__faber-atlas__investigate", "mcp__faber-atlas__search", "mcp__faber-atlas__map",
    "mcp__faber-atlas__brief", "mcp__faber-atlas__neighborhood", "mcp__faber-atlas__flow",
    "mcp__faber-atlas__impact", "mcp__faber-atlas__hubs", "mcp__faber-atlas__health",
    "Read", "Grep", "Glob",
]
SCOUT_PROMPT = open(os.path.join(HERE, "claude-scout-prompt.md")).read()
SCOUT_AGENTS = {"atlas-scout": {
    "description": "Fast, read-only codebase explorer powered by FaberSEP Atlas MCP. Delegate open-ended, multi-file, "
                   "cross-layer exploration with unknown entry points here before editing.",
    "prompt": SCOUT_PROMPT, "tools": SCOUT_TOOLS, "model": "haiku", "effort": "low"}}

EXPLORE_PROMPT = (
    "You are **Explore**, a fast read-only codebase explorer. Locate exact `file:line` targets, call/event chains, "
    "and affected tests for the primary model using minimal turns and tokens. Never edit files.\n\n"
    "## Execution & Budget\n"
    "- Batch independent `Grep`, `Glob`, and `Read` calls in parallel in the same turn.\n"
    "- Target at most 4 tool-calling turns (hard stop at 5). Never spiral into single-file sequential reads.\n"
    "- Keep the final report <= 400 words: verified `file:line` pointers, call/event chains, affected tests, "
    "and a 1-line **Coverage** note listing what you searched and any dynamic links you could not statically verify.\n"
)
EXPLORE_AGENTS = {"explore": {
    "description": "Fast, read-only codebase explorer using Grep, Glob, and Read. Delegate open-ended, multi-file, "
                   "cross-layer exploration with unknown entry points here before editing.",
    "prompt": EXPLORE_PROMPT, "tools": ["Grep", "Glob", "Read"], "model": "haiku", "effort": "low"}}

ARMS = {
    "A-alone": dict(mcp=MCP_NONE, rules=None, hooks=False, agents=None),
    "D-explore": dict(mcp=MCP_NONE, rules=RULES_EXPLORE, hooks=False, agents=EXPLORE_AGENTS),
    "C-scout": dict(mcp=MCP_ATLAS, rules=RULES_SCOUT, hooks=True, agents=SCOUT_AGENTS),
}


def reset(repo):
    subprocess.run(["git", "-C", repo, "checkout", "--", "."], check=True, capture_output=True)
    subprocess.run(["git", "-C", repo, "clean", "-fdq"], check=True, capture_output=True)  # keeps ignored .faber-atlas


def run(arm, prompt, repo, out_dir):
    cfg = ARMS[arm]
    mcp_file = os.path.join(out_dir, f"mcp-{arm}.json")
    json.dump(cfg["mcp"], open(mcp_file, "w"))
    cmd = ["claude", "-p", prompt, "--model", "sonnet", "--effort", "low", "--output-format", "json",
           "--no-session-persistence", "--setting-sources", "project", "--strict-mcp-config",
           "--mcp-config", mcp_file, "--permission-mode", "bypassPermissions"]
    disallowed = ["Bash", "WebFetch", "WebSearch"]
    if not cfg["agents"]:
        disallowed += ["Agent", "Task"]
    cmd += ["--disallowedTools", *disallowed]
    if cfg["rules"]:
        cmd += ["--append-system-prompt", cfg["rules"]]
    if cfg["hooks"]:
        cmd += ["--settings", json.dumps(HOOKS)]
    if cfg["agents"]:
        cmd += ["--agents", json.dumps(cfg["agents"])]
    t0 = time.time()
    p = subprocess.run(cmd, cwd=repo, capture_output=True, text=True, timeout=600)
    wall = time.time() - t0
    try:
        res = json.loads(p.stdout)
    except json.JSONDecodeError:
        res = {"parse_error": True, "stdout": p.stdout[-2000:], "stderr": p.stderr[-2000:]}
    res["wall_s"] = round(wall, 1)
    return res


def main():
    name, repo, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    reps = int(sys.argv[4]) if len(sys.argv) > 4 else 2
    only = set(sys.argv[5:])
    os.makedirs(out_dir, exist_ok=True)
    tasks = json.load(open(os.path.join(HERE, "claude-scout-tasks.json")))[name]
    arms = list(ARMS)
    for rep in range(1, reps + 1):
        for ti, task in enumerate(tasks):
            if only and task["id"] not in only:
                continue
            k = (rep + ti) % len(arms)
            for arm in arms[k:] + arms[:k]:  # rotate arm order so no arm always runs first
                tag = f"{name}-{task['id']}-{arm}-{rep}"
                if os.path.exists(os.path.join(out_dir, tag + ".json")):
                    continue
                reset(repo)
                res = run(arm, task["prompt"], repo, out_dir)
                if task["kind"] == "edit":
                    res["diff"] = subprocess.run(["git", "-C", repo, "diff"], capture_output=True, text=True).stdout
                res.update(repo=name, task=task["id"], kind=task["kind"], arm=arm, rep=rep)
                json.dump(res, open(os.path.join(out_dir, tag + ".json"), "w"), indent=1)
                print(f"{tag}: ${res.get('total_cost_usd', 0):.3f} {res['wall_s']}s turns={res.get('num_turns')}",
                      flush=True)
    reset(repo)


if __name__ == "__main__":
    main()
