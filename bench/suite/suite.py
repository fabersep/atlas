#!/usr/bin/env python3
"""Atlas benchmark suite runner (feature 04, docs/features/04-bench-suite/).

  suite.py prepare <project> <checkout>          check pin, build Atlas, scan, stamp the index, baseline type check
  suite.py plan    <project> [<checkout>]        list tasks, setups and run counts (no sessions)
  suite.py run     <project> <checkout> [--dry] [--only t1,t2] [--setups A,C] [--allow-dirty-atlas]
  suite.py report  <project>                     write REPORT.md from finished runs

Every run is a fresh `claude -p` session in its own temporary home with a clean environment; B and C are installed
by the local `faber-atlas init`. `--dry` stops each session right after its start event (setup guard only).
"""
import argparse
import glob
import gzip
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ATLAS_ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
ATLAS_CLI = os.path.join(ATLAS_ROOT, "dist", "src", "cli.js")
sys.path.insert(0, HERE)
import scoring  # noqa: E402

STAMP = os.path.join(".faber-atlas", "bench-stamp.json")
ENV_KEEP = ("PATH", "USER", "LOGNAME", "SHELL", "TERM", "LANG", "TMPDIR")


class Stop(Exception):
    """A guard failed before any session started."""


# ---------- helpers ----------

def sh(args, cwd=None, env=None, check=True, timeout=None):
    p = subprocess.run(args, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if check and p.returncode != 0:
        raise Stop(f"command failed ({p.returncode}): {' '.join(args)}\n{p.stderr[-2000:]}")
    return p


def git(repo, *args, check=True):
    return sh(["git", "-C", repo, *args], check=check).stdout.strip()


def load_suite():
    return json.load(open(os.path.join(HERE, "suite.json")))


def load_tasks(project):
    return json.load(open(os.path.join(HERE, "tasks", f"{project}.json")))


def results_dir(suite, project, dry=False):
    major = suite["suite_version"].split(".")[0]
    d = os.path.join(ATLAS_ROOT, "bench", "results", f"suite-{major}", project)
    return os.path.join(d, "dry") if dry else d


def atlas_state():
    sha = git(ATLAS_ROOT, "rev-parse", "HEAD")
    dirty = [l for l in git(ATLAS_ROOT, "status", "--porcelain").splitlines() if not l[3:].startswith("bench/results/")]
    return sha, dirty


def node_bin(major):
    hits = sorted(glob.glob(os.path.expanduser(f"~/.nvm/versions/node/v{major}.*/bin")))
    return hits[-1] if hits else None


def clean_env(home, extra_path=None):
    env = {k: os.environ[k] for k in ENV_KEEP if k in os.environ}
    if extra_path:
        env["PATH"] = extra_path + os.pathsep + env.get("PATH", "")
    env["HOME"] = home
    env["FABER_USER_HOME"] = home
    return env


def sha256_file(path):
    if not os.path.exists(path):
        return None
    return scoring.fingerprint(open(path, encoding="utf-8").read())


def rules_texts():
    js = (f"import('{ATLAS_ROOT}/dist/src/init/init.js').then(m=>process.stdout.write(JSON.stringify("
          "{full:m.renderClaudeRulesBlock(),noscout:m.renderClaudeRulesBlock({scout:false})})))")
    return json.loads(sh(["node", "-e", js]).stdout)


def explore_rule():
    """D's routing rule: Atlas's own Scout sentence with the agent name swapped (D-4, FR-04)."""
    t = rules_texts()
    full, ns = t["full"], t["noscout"]
    i = 0
    while i < len(ns) and full[i] == ns[i]:
        i += 1
    j = 0
    while j < len(ns) - i and full[-1 - j] == ns[-1 - j]:
        j += 1
    sentence = full[i:len(full) - j].strip()
    if "atlas-scout" not in sentence:
        raise Stop("could not derive the Scout routing sentence from Atlas's rules block")
    return "## Code Navigation\n\n" + sentence.replace("`atlas-scout`", "`explore`") + "\n"


# ---------- guards (FR-05) ----------

def setup_fingerprints(suite, project, tasks):
    return {
        "suite_version": suite["suite_version"],
        "project": scoring.fingerprint(suite["projects"][project]),
        "setups": scoring.fingerprint({k: suite[k] for k in ("main", "subagent", "setups", "explore_agent",
                                                              "disallowed_tools")}),
        "tasks": {t["id"]: scoring.fingerprint(t) for t in tasks["tasks"]},
    }


def check_fingerprints(out_dir, fps, write=True):
    path = os.path.join(out_dir, "fingerprints.json")
    if os.path.exists(path):
        old = json.load(open(path))
        changed = [k for k in ("project", "setups") if old.get(k) != fps[k]]
        changed += [f"task {t}" for t, fp in old.get("tasks", {}).items() if fps["tasks"].get(t) not in (None, fp)]
        if changed:
            raise Stop(f"suite changed under existing results of version {old['suite_version']} ({', '.join(changed)}); "
                       "raise the suite's major version")
        merged = dict(old, tasks={**old.get("tasks", {}), **fps["tasks"]})
    else:
        merged = fps
    if write:
        os.makedirs(out_dir, exist_ok=True)
        json.dump(merged, open(path, "w"), indent=1)


def check_keys(tasks):
    missing = [t["id"] for t in tasks["tasks"] if not (t.get("key") and (t["key"].get("paths") or t["key"].get("edit_files")))]
    if missing:
        raise Stop(f"tasks without an answer key: {', '.join(missing)}")
    unchecked = [t["id"] for t in tasks["tasks"] if not tasks.get("key_meta", {}).get("checked_by")]
    if unchecked:
        raise Stop("answer keys are not checked by a second model yet (key_meta.checked_by)")


def check_project(checkout, pin):
    head = git(checkout, "rev-parse", "HEAD")
    if head != pin["commit"]:
        raise Stop(f"project is at {head}, expected {pin['commit']} ({pin['tag']})")
    dirty = git(checkout, "status", "--porcelain")
    if dirty:
        raise Stop(f"project has local changes:\n{dirty[:1000]}")


def check_index(checkout, pin, atlas_sha):
    p = os.path.join(checkout, STAMP)
    if not os.path.exists(p):
        raise Stop("Atlas index missing; run `suite.py prepare` first")
    st = json.load(open(p))
    if st.get("project_commit") != pin["commit"] or st.get("atlas_commit") != atlas_sha:
        raise Stop(f"Atlas index was built at project {st.get('project_commit')} / Atlas {st.get('atlas_commit')}; "
                   f"rebuild with `suite.py prepare` (needs project {pin['commit']} / Atlas {atlas_sha})")


def guard_session(setup_id, setup, init):
    """Setup guard on the session's start event; returns a reason string when the setup is wrong."""
    d = scoring.diagnostics([init])
    servers = {s.get("name"): s.get("status") for s in init.get("mcp_servers") or []}
    atlas = "faber-atlas" in servers and servers["faber-atlas"] not in ("failed", "disconnected")
    others = sorted(n for n in servers if n != "faber-atlas")
    if others:
        return f"unexpected tool servers in setup {setup_id}: {others}"
    if setup["atlas"] and not atlas:
        return f"Atlas tools missing in setup {setup_id} (servers: {servers})"
    if not setup["atlas"] and atlas:
        return f"Atlas tools present in setup {setup_id}"
    if setup["subagent"] is None and d["subagent_offered"]:
        return f"subagent tool offered in setup {setup_id}"
    if setup["subagent"] and setup["subagent"] not in d["agents_listed"]:
        return f"agent {setup['subagent']} missing in setup {setup_id} (agents: {d['agents_listed']})"
    if setup_id == "B" and "atlas-scout" in d["agents_listed"]:
        return "Scout present in setup B"
    plugins = [p.get("name") for p in init.get("plugins") or []]
    if "n8n" in plugins:
        return "project plugin not disabled"
    return None


# ---------- setups (FR-04) ----------

def make_home(project_dir):
    home = tempfile.mkdtemp(prefix="atlas-bench-home-")
    os.makedirs(os.path.join(home, "Library"))
    os.symlink(os.path.expanduser("~/Library/Keychains"), os.path.join(home, "Library", "Keychains"))  # login
    json.dump({"hasCompletedOnboarding": True, "projects": {project_dir: {"hasTrustDialogAccepted": True}}},
              open(os.path.join(home, ".claude.json"), "w"))
    return home


def install_setup(suite, setup_id, home, project_dir):
    setup = suite["setups"][setup_id]
    cdir = os.path.join(home, ".claude")
    os.makedirs(os.path.join(cdir, "agents"), exist_ok=True)
    if setup_id == "D":
        ea = suite["explore_agent"]
        open(os.path.join(cdir, "CLAUDE.md"), "w").write(explore_rule())
        open(os.path.join(cdir, "agents", f"{ea['name']}.md"), "w").write(
            f"---\nname: {ea['name']}\ndescription: {ea['description']}\nmodel: {suite['subagent']['model']}\n"
            f"effort: {suite['subagent']['effort']}\ntools: {ea['tools']}\n---\n\n{ea['prompt']}")
    if setup["init_args"]:
        sh(["node", ATLAS_CLI, "init", *setup["init_args"]], cwd=project_dir, env=clean_env(home))
        node = shutil.which("node")
        cj = os.path.join(home, ".claude.json")
        conf = json.load(open(cj))
        entry = (conf.get("mcpServers") or {}).get("faber-atlas")
        if not entry or entry.get("args", [])[:2] != ["-y", "@fabersep/atlas"]:
            raise Stop(f"init did not write the expected MCP entry: {entry}")
        entry["command"], entry["args"] = node, [ATLAS_CLI, *entry["args"][2:]]
        json.dump(conf, open(cj, "w"), indent=2)
        sp = os.path.join(cdir, "settings.json")
        if os.path.exists(sp):
            text = open(sp).read()
            with open(sp, "w") as f:
                f.write(text.replace("npx -y @fabersep/atlas", f"{node} {ATLAS_CLI}"))
    # static checks of what was installed
    rules = open(os.path.join(cdir, "CLAUDE.md")).read() if os.path.exists(os.path.join(cdir, "CLAUDE.md")) else ""
    settings = open(os.path.join(cdir, "settings.json")).read() if os.path.exists(os.path.join(cdir, "settings.json")) else ""
    scout = os.path.exists(os.path.join(cdir, "agents", "atlas-scout.md"))
    problems = []
    if setup_id in ("B", "C") and "faber-atlas-rules:start" not in rules:
        problems.append("Atlas rules block missing")
    if setup_id == "B" and ("atlas-scout" in rules or scout or "pre-prompt" in settings or "pre-grep" in settings):
        problems.append("B has Scout or hooks")
    if setup_id == "C" and not (scout and "pre-prompt" in settings and "pre-grep" in settings):
        problems.append("C lacks Scout or hooks")
    if "npx" in settings:
        problems.append("a hook still runs the published package")
    return problems


def installed_fingerprints(home):
    c = os.path.join(home, ".claude")
    agents = {os.path.basename(p): sha256_file(p) for p in sorted(glob.glob(os.path.join(c, "agents", "*.md")))}
    mcp = (json.load(open(os.path.join(home, ".claude.json"))).get("mcpServers") or {})
    return {"rules": sha256_file(os.path.join(c, "CLAUDE.md")), "agents": agents,
            "settings": sha256_file(os.path.join(c, "settings.json")), "mcp_servers": scoring.fingerprint(mcp)}


# ---------- one session ----------

def claude_cmd(suite, setup_id, prompt, pin, home):
    setup = suite["setups"][setup_id]
    disallowed = list(suite["disallowed_tools"])
    if setup["subagent"] is None:
        disallowed += ["Agent", "Task"]
    cmd = [shutil.which("claude"), "-p", prompt, "--model", suite["main"]["model"], "--effort", suite["main"]["effort"],
           "--output-format", "stream-json", "--verbose", "--include-hook-events", "--no-session-persistence",
           "--setting-sources", "user,project", "--permission-mode", "bypassPermissions",
           "--settings", json.dumps(pin.get("settings_override") or {}), "--disallowedTools", *disallowed]
    # Only the servers the setup defines: none for A/D, exactly the entry `init` wrote for B/C. Without this the
    # account's claude.ai connectors would load in B/C only.
    servers = {}
    if setup["atlas"]:
        servers = {"faber-atlas": json.load(open(os.path.join(home, ".claude.json")))["mcpServers"]["faber-atlas"]}
    cmd += ["--strict-mcp-config", "--mcp-config", json.dumps({"mcpServers": servers})]
    return cmd


def run_session(cmd, cwd, env, timeout, on_init):
    """Returns (lines, status, reason). on_init(event) -> None to go on, or ('invalid'|'dry', reason) to stop."""
    t0 = time.time()
    p = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                         stdin=subprocess.DEVNULL)
    timed_out = threading.Event()

    def _kill():
        timed_out.set()
        p.kill()

    timer = threading.Timer(timeout, _kill)
    timer.start()
    lines, verdict, seen_init = [], None, False
    try:
        for line in p.stdout:
            lines.append(line)
            if not seen_init and '"subtype":"init"' in line.replace(" ", ""):
                seen_init = True
                try:
                    verdict = on_init(json.loads(line))
                except json.JSONDecodeError:
                    verdict = ("invalid", "unreadable start event")
                if verdict:
                    p.kill()
                    break
        p.wait()
    finally:
        timer.cancel()
    wall = round(time.time() - t0, 1)
    if verdict:
        return lines, verdict[0], verdict[1], wall
    if timed_out.is_set():
        return lines, "failed", f"timed out after {timeout}s", wall
    if not seen_init:
        return lines, "failed", f"no start event; stderr: {p.stderr.read()[-500:]}", wall
    return lines, "ok", None, wall


def toolchain_path(checkout, toolchain):
    """PATH prefix for the project's type check, or None when the toolchain is unavailable.

    Node projects name `node_major` (an nvm install) and need pnpm; other projects list `bin_dirs`
    (relative to the project checkout) and the binaries they `require`."""
    if "node_major" in toolchain:
        dirs, required = [node_bin(toolchain["node_major"])], ["pnpm"]
    else:
        dirs = [os.path.normpath(os.path.join(checkout, d)) for d in toolchain.get("bin_dirs", [])]
        required = toolchain.get("requires", [])
    if not dirs or None in dirs or not all(os.path.isdir(d) for d in dirs):
        return None
    prefix = os.pathsep.join(dirs)
    search = prefix + os.pathsep + os.environ.get("PATH", "")
    return prefix if all(shutil.which(b, path=search) for b in required) else None


def typecheck(checkout, pin, package):
    prefix = toolchain_path(checkout, pin.get("toolchain", {}))
    cmd = pin.get("typecheck", {}).get(package)
    if not prefix or not cmd:
        return {"status": "not_run", "why": "toolchain unavailable"}
    env = dict(os.environ, PATH=prefix + os.pathsep + os.environ["PATH"], COREPACK_ENABLE_DOWNLOAD_PROMPT="0")
    p = subprocess.run(["/bin/sh", "-c", cmd], cwd=os.path.join(checkout, package), env=env, capture_output=True,
                       text=True, timeout=900)
    return {"status": "passed" if p.returncode == 0 else "failed", "tail": (p.stdout + p.stderr)[-1500:]}


def reset_project(checkout):
    git(checkout, "checkout", "--", ".")
    git(checkout, "clean", "-fdq", "-e", ".faber-atlas")


def do_run(suite, project, tasks, task, setup_id, checkout, out_dir, dry, tracked, atlas_sha, atlas_dirty):
    pin = suite["projects"][project]
    setup = suite["setups"][setup_id]
    reset_project(checkout)
    home = make_home(os.path.realpath(checkout))
    manifest = {"suite_version": suite["suite_version"], "project": project, "project_commit": pin["commit"],
                "atlas_commit": atlas_sha, "atlas_dirty": bool(atlas_dirty),
                "claude_version": sh([shutil.which("claude"), "--version"]).stdout.strip(),
                "task": task["id"], "category": task["category"], "setup": setup_id, "home": home,
                "started": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    rec = {"manifest": manifest}
    try:
        problems = install_setup(suite, setup_id, home, os.path.realpath(checkout))
        manifest["installed"] = installed_fingerprints(home)
        if problems:
            rec.update(status="invalid", reason="; ".join(problems))
            return rec

        def on_init(init):
            manifest["main_model_id"] = init.get("model")
            why = guard_session(setup_id, setup, init)
            if why:
                return ("invalid", why)
            if dry:
                return ("dry", "start event passed the setup guard")
            return None

        cmd = claude_cmd(suite, setup_id, task["prompt"], pin, home)
        lines, status, reason, wall = run_session(cmd, checkout, clean_env(home), suite["run_timeout_s"], on_init)
        with gzip.open(os.path.join(out_dir, f"{task['id']}__{setup_id}.transcript.jsonl.gz"), "wt") as f:
            f.writelines(lines)
        events = scoring.parse_events(lines)
        rec.update(status=status, reason=reason, wall_s=wall, diagnostics=scoring.diagnostics(events))
        if status != "ok":
            return rec
        res = scoring.result_event(events) or {}
        if not res or res.get("is_error"):
            rec.update(status="failed", reason=f"session error: {str(res.get('result'))[:300]}")
            return rec
        manifest["model_ids"] = sorted((res.get("modelUsage") or {}).keys())
        answer = res.get("result") or ""
        key = task["key"]
        d = rec["diagnostics"]
        rec.update(answer=answer, turns=res.get("num_turns"), duration_ms=res.get("duration_ms"),
                   costs=scoring.costs(res, suite["prices_usd_per_mtok"]),
                   coverage=scoring.coverage(answer, key), cited=scoring.cited_validity(answer, tracked),
                   routing=scoring.routing_ok(task["category"], setup["subagent"] is not None, setup["atlas"],
                                              bool(d["delegations"]),
                                              any(c["name"] == "mcp__faber-atlas__impact" for c in scoring.main_tool_calls(events))))
        if task["category"] == "d":
            changed = sorted(set(git(checkout, "diff", "--name-only").splitlines()) |
                             set(git(checkout, "ls-files", "--others", "--exclude-standard").splitlines()))
            rec["edit"] = {"changed": changed, "files": scoring.edit_coverage(changed, key["edit_files"]),
                           "diff": git(checkout, "diff")[:20000],
                           "typecheck": typecheck(checkout, pin, key.get("typecheck_package"))}
        return rec
    except Stop as e:
        rec.update(status="invalid", reason=str(e))
        return rec
    finally:
        reset_project(checkout)
        shutil.rmtree(home, ignore_errors=True)


# ---------- commands ----------

def cmd_prepare(a):
    suite = load_suite()
    pin = suite["projects"][a.project]
    check_project(a.checkout, pin)
    sh(["npm", "run", "-s", "build"], cwd=ATLAS_ROOT)
    atlas_sha, _ = atlas_state()
    t0 = time.time()
    sh(["node", ATLAS_CLI, "scan", os.path.join(a.checkout, pin["scan_folder"]), "--full"], cwd=a.checkout, timeout=1800)
    scan_s = round(time.time() - t0, 1)
    tc = {pkg: typecheck(a.checkout, pin, pkg)["status"] for pkg in pin.get("typecheck", {})}
    stamp = {"project_commit": pin["commit"], "atlas_commit": atlas_sha, "scan_s": scan_s, "baseline_typecheck": tc,
             "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    json.dump(stamp, open(os.path.join(a.checkout, STAMP), "w"), indent=1)
    check_project(a.checkout, pin)
    print(json.dumps(stamp, indent=1))


def run_list(suite, tasks, only, setups):
    order = [s for s in suite["setup_order"] if not setups or s in setups]
    out = []
    for ti, t in enumerate(tasks["tasks"]):
        if only and t["id"] not in only:
            continue
        k = ti % len(order)
        for s in order[k:] + order[:k]:  # rotate so no setup always runs first
            out.append((t, s))
    return out


def cmd_plan(a):
    suite, tasks = load_suite(), load_tasks(a.project)
    out_dir = results_dir(suite, a.project)
    pairs = run_list(suite, tasks, None, None)

    def finished(t, s):
        f = os.path.join(out_dir, f"{t['id']}__{s}.json")
        return os.path.exists(f) and json.load(open(f)).get("status") == "ok"

    done = sum(1 for t, s in pairs if finished(t, s))
    pin = suite["projects"][a.project]
    print(f"Suite {suite['suite_version']} · project {a.project} ({pin['tag']}, {pin['commit'][:10]})")
    print(f"Setups: " + "; ".join(f"{k} {v['label']}" for k, v in suite["setups"].items()))
    for t in tasks["tasks"]:
        print(f"  [{t['category']}] {t['id']:<22} expected: {scoring.EXPECTED_ROUTING[t['category']]:<26} {t['prompt'][:90]}")
    print(f"Runs: {len(tasks['tasks'])} tasks x {len(suite['setups'])} setups = {len(pairs)}; finished {done}, left {len(pairs) - done}")
    try:
        check_keys(tasks)
        print("Answer keys: complete and checked")
    except Stop as e:
        print(f"Answer keys: {e}")
    if a.checkout:
        try:
            check_project(a.checkout, pin)
            check_index(a.checkout, pin, atlas_state()[0])
            print("Project and index: ready")
        except Stop as e:
            print(f"Project and index: {e}")


def cmd_run(a):
    suite, tasks = load_suite(), load_tasks(a.project)
    pin = suite["projects"][a.project]
    only = set(a.only.split(",")) if a.only else None
    setups = set(a.setups.split(",")) if a.setups else None
    out_dir = results_dir(suite, a.project, a.dry)
    try:
        atlas_sha, atlas_dirty = atlas_state()
        if atlas_dirty and not (a.dry or a.allow_dirty_atlas):
            raise Stop("Atlas worktree has uncommitted changes; commit first so results name a real commit")
        check_keys(tasks) if not a.dry else None
        check_project(a.checkout, pin)
        check_index(a.checkout, pin, atlas_sha)
        check_fingerprints(results_dir(suite, a.project), setup_fingerprints(suite, a.project, tasks), write=not a.dry)
    except Stop as e:
        print(f"STOP: {e}", file=sys.stderr)
        sys.exit(2)
    os.makedirs(out_dir, exist_ok=True)
    tracked = git(a.checkout, "ls-files").splitlines()
    for task, s in run_list(suite, tasks, only, setups):
        path = os.path.join(out_dir, f"{task['id']}__{s}.json")
        if os.path.exists(path) and json.load(open(path)).get("status") in ("ok",) and not a.dry:
            print(f"skip {task['id']} {s} (finished)")
            continue
        rec = do_run(suite, a.project, tasks, task, s, a.checkout, out_dir, a.dry, tracked, atlas_sha, atlas_dirty)
        json.dump(rec, open(path, "w"), indent=1)
        c = rec.get("costs") or {}
        print(f"{task['id']} {s}: {rec['status']} {rec.get('reason') or ''} ${c.get('real_usd', 0):.3f} "
              f"neutral ${c.get('neutral_usd', 0):.3f} {rec.get('wall_s', 0)}s turns={rec.get('turns')} "
              f"deleg={rec.get('diagnostics', {}).get('delegations')}", flush=True)
    if not a.dry:
        cmd_report(a)


def fmt_frac(x):
    return "-" if not x else f"{x['hit']}/{x['of']}"


def cmd_report(a):
    suite, tasks = load_suite(), load_tasks(a.project)
    out_dir = results_dir(suite, a.project)
    recs = []
    for t in tasks["tasks"]:
        for s in suite["setup_order"]:
            p = os.path.join(out_dir, f"{t['id']}__{s}.json")
            if os.path.exists(p):
                recs.append(json.load(open(p)))
    ok = [r for r in recs if r["status"] == "ok"]
    pin = suite["projects"][a.project]
    L = [f"# Suite {suite['suite_version']} · {a.project} ({pin['tag']}, `{pin['commit'][:10]}`)", "",
         f"Runs: {len(ok)} ok of {len(recs)} recorded. One repetition each: every difference below is **directional**.", ""]
    if ok:
        m = ok[0]["manifest"]
        L += [f"Atlas `{m['atlas_commit'][:10]}`{' (dirty)' if m['atlas_dirty'] else ''} · {m['claude_version']} · "
              f"models {', '.join(sorted({x for r in ok for x in r['manifest'].get('model_ids', [])}))}", ""]
    L += ["## Per setup", "", "| Setup | Runs | Paths | Symbols | Facts | Cited valid | Routing ok | Edit files | Type check | "
          "Neutral $ | Real $ | Turns | Wall s |", "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|"]

    def add(acc, x):
        if x:
            acc[0] += x["hit"] if "hit" in x else x["valid"]
            acc[1] += x["of"]

    for s in suite["setup_order"]:
        rs = [r for r in ok if r["manifest"]["setup"] == s]
        if not rs:
            continue
        acc = {k: [0, 0] for k in ("paths", "symbols", "facts", "cited", "edit")}
        rout = [r["routing"] for r in rs if r.get("routing") is not None]
        tc = [r["edit"]["typecheck"]["status"] for r in rs if r.get("edit")]
        for r in rs:
            for k in ("paths", "symbols", "facts"):
                add(acc[k], r["coverage"][k])
            add(acc["cited"], r["cited"])
            if r.get("edit"):
                add(acc["edit"], r["edit"]["files"])
        f = lambda k: f"{acc[k][0]}/{acc[k][1]}" if acc[k][1] else "-"
        routing_cell = f"{sum(rout)}/{len(rout)}" if rout else "-"
        tc_cell = "-"
        if tc:
            tc_cell = f"{tc.count('passed')}/{len(tc)} passed" + (", some not run" if "not_run" in tc else "")
        L.append(f"| {s} {suite['setups'][s]['label']} | {len(rs)} | {f('paths')} | {f('symbols')} | {f('facts')} | "
                 f"{f('cited')} | {routing_cell} | {f('edit')} | {tc_cell} | "
                 f"{sum(r['costs']['neutral_usd'] for r in rs):.3f} | {sum(r['costs']['real_usd'] for r in rs):.3f} | "
                 f"{sum(r['turns'] or 0 for r in rs)} | {sum(r['wall_s'] for r in rs):.0f} |")
    L += ["", "## Per run", "", "| Task | Cat | Setup | Paths | Symbols | Facts | Cited | Routing | Delegated to | Atlas calls (main) | "
          "Hook tok | Neutral $ | Real $ | Turns | Wall s |", "|---|---|---|--:|--:|--:|--:|---|---|--:|--:|--:|--:|--:|--:|"]
    for r in ok:
        m, d, c = r["manifest"], r["diagnostics"], r["coverage"]
        L.append(f"| {m['task']} | {m['category']} | {m['setup']} | {fmt_frac(c['paths'])} | {fmt_frac(c['symbols'])} | "
                 f"{fmt_frac(c['facts'])} | {r['cited']['valid']}/{r['cited']['of']} | "
                 f"{'-' if r['routing'] is None else ('ok' if r['routing'] else 'WRONG')} | {', '.join(d['delegations']) or '-'} | "
                 f"{d['main_atlas_calls']} | {d['hook_prompt_tokens_approx']} | {r['costs']['neutral_usd']:.3f} | "
                 f"{r['costs']['real_usd']:.3f} | {r['turns']} | {r['wall_s']} |")
    wrong = [r for r in ok if r.get("routing") is False]
    if wrong:
        L += ["", "## Routing not as expected", ""]
        for r in wrong:
            d, m = r["diagnostics"], r["manifest"]
            L.append(f"- **{m['task']} / {m['setup']}** (expected: {scoring.EXPECTED_ROUTING[m['category']]}): subagent offered "
                     f"{d['subagent_offered']}, agents {d['agents_listed']}, delegated {d['delegations'] or 'no'}, hook text "
                     f"~{d['hook_prompt_tokens_approx']} tokens before turn 1, Atlas tools loaded {d['atlas_tools_loaded']}, "
                     f"first calls {d['first_tool_calls']}")
    bad = [r for r in recs if r["status"] != "ok"]
    if bad:
        L += ["", "## Invalid or failed (not in totals; rerun on the next start)", ""]
        L += [f"- {r['manifest']['task']} / {r['manifest']['setup']}: {r['status']} — {r.get('reason')}" for r in bad]
    open(os.path.join(out_dir, "REPORT.md"), "w").write("\n".join(L) + "\n")
    print(os.path.join(out_dir, "REPORT.md"))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare"); p.add_argument("project"); p.add_argument("checkout")
    p = sub.add_parser("plan"); p.add_argument("project"); p.add_argument("checkout", nargs="?")
    p = sub.add_parser("run"); p.add_argument("project"); p.add_argument("checkout")
    p.add_argument("--dry", action="store_true"); p.add_argument("--only"); p.add_argument("--setups")
    p.add_argument("--allow-dirty-atlas", action="store_true")
    p = sub.add_parser("report"); p.add_argument("project")
    a = ap.parse_args()
    if getattr(a, "checkout", None):
        a.checkout = os.path.realpath(a.checkout)
    try:
        {"prepare": cmd_prepare, "plan": cmd_plan, "run": cmd_run, "report": cmd_report}[a.cmd](a)
    except Stop as e:
        print(f"STOP: {e}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
