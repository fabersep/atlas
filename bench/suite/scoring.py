"""Pure scoring and transcript helpers for the benchmark suite (feature 04, FR-06 to FR-08).

No I/O except what callers pass in, so every rule here is unit-tested in test_scoring.py.
"""
import hashlib
import json
import re

CATEGORIES = {
    "a": "named file or symbol",
    "b": "behaviour, unknown entry points",
    "c": "impact of a named symbol",
    "d": "small edit",
    "e": "vague bug report",
}
EXPECTED_ROUTING = {"a": "no delegation", "b": "delegate", "c": "impact lookup or delegate", "d": "no delegation", "e": "delegate"}
SUBAGENT_TOOLS = {"Agent", "Task", "invoke_subagent"}
ATLAS_PREFIX = "mcp__faber-atlas__"
ATLAS_PREFIXES = ("mcp__faber-atlas__", "mcp_faber-atlas_")
PATH_RE = re.compile(r"(?<![\w/@.-])((?:[\w@.\-\[\]]+/)*[\w@.\-\[\]]+\.(?:ts|tsx|js|mjs|cjs|vue|dart|json|ya?ml))(?::\d+(?:-\d+)?)?")


def is_atlas_call(call: dict) -> bool:
    name = str(call.get("name") or "")
    if name.startswith(ATLAS_PREFIXES):
        return True
    if name == "call_mcp_tool":
        inp = call.get("input") or {}
        return inp.get("ServerName") == "faber-atlas"
    return False


def is_impact_call(call: dict) -> bool:
    name = str(call.get("name") or "")
    if name in ("mcp__faber-atlas__impact", "mcp_faber-atlas_impact"):
        return True
    if name == "call_mcp_tool":
        inp = call.get("input") or {}
        return inp.get("ServerName") == "faber-atlas" and inp.get("ToolName") == "impact"
    return False


def fingerprint(obj) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


# ---------- transcript ----------

def parse_events(lines):
    out = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            out.append({"type": "_unparsed", "text": line[:500]})
    return out


def init_event(events):
    for e in events:
        if (e.get("type") == "system" and e.get("subtype") == "init") or e.get("event") == "init":
            return e
    return None


def result_event(events):
    for e in reversed(events):
        if e.get("type") == "result":
            return e
        if e.get("event") == "result":
            inner = e.get("result")
            return inner if isinstance(inner, dict) else e
    return None


def _agy_tool_call(e: dict):
    """Extract a tool call dict from an Antigravity stream-json event, if present."""
    ev = e.get("event")
    if ev == "step_update":
        su = e.get("step_update") or {}
        if su.get("state") != "DONE":
            return None
        st = su.get("step_type")
        if st == "tool":
            info = su.get("tool_info") or {}
            name = su.get("tool_name") or info.get("name")
            inp = info.get("parameters") or info.get("arguments") or info.get("input") or {}
            if name:
                return {"name": name, "input": inp if isinstance(inp, dict) else {}, "sub": False}
        elif st == "subagent":
            name = su.get("tool_name") or "invoke_subagent"
            sinfo = su.get("subagent_info") or {}
            subs = sinfo.get("subagents") or []
            first = subs[0] if subs and isinstance(subs[0], dict) else {}
            inp = {"TypeName": first.get("type_name"), "Role": first.get("role")}
            return {"name": name, "input": inp, "sub": False}
    if ev in ("tool_call", "tool_use", "function_call"):
        name = e.get("tool") or e.get("name") or e.get("tool_name")
        inp = e.get("input") or e.get("args") or e.get("arguments") or {}
        if isinstance(inp, str):
            try:
                inp = json.loads(inp)
            except json.JSONDecodeError:
                inp = {"raw": inp}
        if name:
            return {"name": name, "input": inp if isinstance(inp, dict) else {}, "sub": bool(e.get("parent_id") or e.get("subagent"))}
    return None


def main_tool_calls(events):
    """Tool calls made by the main model (not inside a subagent), in order."""
    calls = []
    for e in events:
        if e.get("type") == "assistant" and not e.get("parent_tool_use_id"):
            for c in (e.get("message") or {}).get("content") or []:
                if isinstance(c, dict) and c.get("type") == "tool_use":
                    calls.append({"name": c.get("name"), "input": c.get("input") or {}})
            continue
        ac = _agy_tool_call(e)
        if ac and not ac["sub"]:
            calls.append({"name": ac["name"], "input": ac["input"]})
    return calls


def all_tool_calls(events):
    calls = []
    for e in events:
        if e.get("type") == "assistant":
            for c in (e.get("message") or {}).get("content") or []:
                if isinstance(c, dict) and c.get("type") == "tool_use":
                    calls.append({"name": c.get("name"), "sub": bool(e.get("parent_tool_use_id"))})
            continue
        ac = _agy_tool_call(e)
        if ac:
            calls.append({"name": ac["name"], "sub": ac["sub"]})
    return calls


def hook_prompt_text(events):
    """Text the UserPromptSubmit / PreInvocation hooks returned."""
    parts = []
    for e in events:
        if e.get("type") == "system" and "hook" in str(e.get("subtype", "")):
            if e.get("hook_event_name", e.get("hook_event")) != "UserPromptSubmit":
                continue
            if e.get("subtype") not in ("hook_response", "hook_completed", "hook_result"):
                continue
            for k in ("output", "stdout", "additionalContext", "additional_context"):
                v = e.get(k)
                if isinstance(v, str) and v.strip():
                    parts.append(v)
        elif e.get("event") in ("hook", "hook_result", "pre_invoke"):
            for k in ("output", "stdout", "additionalContext", "additional_context", "text"):
                v = e.get(k)
                if isinstance(v, str) and v.strip():
                    parts.append(v)
    return "\n".join(parts)


def approx_tokens(text: str) -> int:
    return (len(text) + 3) // 4


def _delegation_target(call: dict) -> str:
    inp = call.get("input") or {}
    return (inp.get("subagent_type") or inp.get("agent") or inp.get("TypeName") or inp.get("Role") or "?")


def diagnostics(events):
    init = init_event(events) or {}
    init_body = init.get("init") if isinstance(init.get("init"), dict) else init
    tools = init_body.get("tools") or init.get("tools") or []
    main = main_tool_calls(events)
    delegations = [c for c in main if c["name"] in SUBAGENT_TOOLS]
    hook_text = hook_prompt_text(events)
    mcp_servers = init_body.get("mcp_servers") or init.get("mcp_servers") or []
    atlas_connected = (
        any(s.get("name") == "faber-atlas" and s.get("status") == "connected" for s in mcp_servers)
        or any(str(t).startswith(ATLAS_PREFIXES) for t in tools)
        or any(is_atlas_call(c) for c in main)
    )
    return {
        "subagent_offered": any(t in SUBAGENT_TOOLS for t in tools),
        "agents_listed": init_body.get("agents") or init.get("agents") or [],
        "atlas_connected": atlas_connected,
        "delegations": [_delegation_target(c) for c in delegations],
        "hook_prompt_tokens_approx": approx_tokens(hook_text) if hook_text else 0,
        "atlas_tools_loaded": any(c["name"] == "ToolSearch" and "faber-atlas" in json.dumps(c["input"]) for c in main)
                              or any(is_atlas_call(c) for c in main),
        "main_atlas_calls": sum(1 for c in main if is_atlas_call(c)),
        "sub_tool_calls": sum(1 for c in all_tool_calls(events) if c["sub"]),
        "first_tool_calls": [c["name"] for c in main[:5]],
    }


# ---------- scoring ----------

def path_variants(path: str):
    parts = path.split("/")
    if len(parts) < 3:
        return [path]
    return ["/".join(parts[i:]) for i in range(0, len(parts) - 2)]


def path_found(answer: str, path: str) -> bool:
    """The path or a long enough end of it, as a whole: `price.tsx` is not `price.ts`."""
    return any(re.search(r"(?<![\w.-])" + re.escape(v) + r"(?!\w)", answer) for v in path_variants(path))


def symbol_found(answer: str, sym: str) -> bool:
    return re.search(r"(?<![\w$])" + re.escape(sym) + r"(?![\w$])", answer) is not None


def fact_found(answer: str, pattern: str) -> bool:
    return re.search(pattern, answer, re.IGNORECASE | re.DOTALL) is not None


def coverage(answer: str, key: dict) -> dict:
    def frac(items, fn):
        if not items:
            return None
        hit = [i for i in items if fn(answer, i)]
        return {"hit": len(hit), "of": len(items), "missing": [i for i in items if i not in hit]}

    return {
        "paths": frac(key.get("paths") or [], path_found),
        "symbols": frac(key.get("symbols") or [], symbol_found),
        "facts": frac([f["pattern"] for f in key.get("facts") or []], fact_found),
    }


def cited_paths(answer: str):
    seen = []
    for m in PATH_RE.finditer(answer):
        p = m.group(1).lstrip("./")
        if p.startswith("[") and "]" not in p:
            p = p[1:]
        if p.endswith("]") and "[" not in p:
            p = p[:-1]
        if p not in seen and not p.startswith(("http", "www.")):
            seen.append(p)
    return seen


def cited_validity(answer: str, tracked_files) -> dict:
    tracked = set(tracked_files)
    basenames = {f.rsplit("/", 1)[-1] for f in tracked}
    cited = cited_paths(answer)
    bad = []
    for p in cited:
        if p in tracked:
            continue
        if "/" in p and any(f.endswith("/" + p) for f in tracked):
            continue
        if "/" not in p and p in basenames:
            continue
        bad.append(p)
    return {"valid": len(cited) - len(bad), "of": len(cited), "invalid": bad}


def routing_ok(category: str, has_subagent: bool, has_atlas: bool, delegated: bool, impact_called: bool):
    """None when the setup offers no subagent (routing is not a choice there)."""
    if not has_subagent:
        return None
    if category in ("a", "d"):
        return not delegated
    if category in ("b", "e"):
        return delegated
    if category == "c":
        return delegated or impact_called or not has_atlas
    raise ValueError(f"unknown category {category}")


def edit_coverage(changed_files, must_change) -> dict:
    hit = [f for f in must_change if f in set(changed_files)]
    return {"hit": len(hit), "of": len(must_change), "missing": [f for f in must_change if f not in hit],
            "extra": [f for f in changed_files if f not in set(must_change)]}


def model_family(model_id: str) -> str:
    for fam in ("opus", "sonnet", "haiku", "fable", "hydrogen", "neon", "carbon", "flash"):
        if fam in model_id.lower():
            return fam
    return model_id


def subagent_log_paths(events):
    """Return local file paths of Antigravity subagent transcript.jsonl files referenced in stream-json events."""
    paths = []
    for e in events:
        if e.get("event") != "step_update":
            continue
        su = e.get("step_update") or {}
        if su.get("step_type") != "subagent" or su.get("state") != "DONE":
            continue
        for sub in (su.get("subagent_info") or {}).get("subagents") or []:
            uri = sub.get("log_uri") or ""
            if isinstance(uri, str) and uri.startswith("file://"):
                p = uri[len("file://"):]
                if p not in paths:
                    paths.append(p)
    return paths


def parse_agy_subagent_transcript(lines):
    """Aggregate per-model token usage and tool call counts from an Antigravity subagent transcript.jsonl."""
    by_model = {}
    tool_calls = 0
    atlas_calls = 0
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        tcs = obj.get("tool_calls") or []
        if isinstance(tcs, list):
            tool_calls += len(tcs)
            for tc in tcs:
                if isinstance(tc, dict):
                    name = str(tc.get("name") or "")
                    args = tc.get("arguments") or tc.get("input") or {}
                    if name.startswith(ATLAS_PREFIXES) or (
                        name == "call_mcp_tool" and isinstance(args, dict) and args.get("ServerName") == "faber-atlas"
                    ):
                        atlas_calls += 1
        if "input_tokens" in obj or "output_tokens" in obj:
            mid = str(obj.get("model") or "subagent")
            fam = model_family(mid)
            entry = by_model.setdefault(fam, {"model": mid, "input": 0, "cache_write": 0, "cache_read": 0,
                                              "output": 0, "turns": 0})
            entry["input"] += int(obj.get("input_tokens") or 0)
            entry["cache_read"] += int(obj.get("cache_read_tokens") or 0)
            entry["output"] += int(obj.get("output_tokens") or 0)
            entry["turns"] += 1
    return {"by_model": by_model, "tool_calls": tool_calls, "atlas_calls": atlas_calls}


def costs(result: dict, prices: dict, subagent_usage: dict | None = None, main_model: str | None = None) -> dict:
    """Real cost from the CLI (when reported), cache-neutral cost (when prices exist), and token totals."""
    by_model = {}
    neutral = 0.0
    priced_any = False
    tot_in = tot_out = tot_cr = tot_cw = 0
    if result.get("modelUsage"):
        for mid, u in (result.get("modelUsage") or {}).items():
            fam = model_family(mid)
            inp, cr, cw, out = (u.get("inputTokens", 0), u.get("cacheReadInputTokens", 0),
                                u.get("cacheCreationInputTokens", 0), u.get("outputTokens", 0))
            tot_in += inp; tot_cr += cr; tot_cw += cw; tot_out += out
            entry = {"model": mid, "input": inp, "cache_write": cw, "cache_read": cr, "output": out,
                     "real_usd": round(u.get("costUSD", 0.0), 5)}
            if fam in prices:
                pin, pout = prices[fam]
                n = (inp + cr + cw) / 1e6 * pin + out / 1e6 * pout
                neutral += n
                priced_any = True
                entry["neutral_usd"] = round(n, 5)
            else:
                entry["neutral_usd"] = None
            by_model[fam] = entry
        real = round(result.get("total_cost_usd") or 0.0, 5)
        return {
            "real_usd": real,
            "neutral_usd": round(neutral, 5) if priced_any else None,
            "tokens": {"input": tot_in, "cache_write": tot_cw, "cache_read": tot_cr, "output": tot_out,
                       "total": tot_in + tot_cw + tot_cr + tot_out},
            "by_model": by_model,
        }
    u = result.get("usage") or {}
    if u:
        inp = int(u.get("input_tokens") or 0)
        out = int(u.get("output_tokens") or 0)
        cr = int(u.get("cache_read_tokens") or 0)
        think = int(u.get("thinking_tokens") or 0)
        main_total = int(u.get("total_tokens") or (inp + out + think))
        mfam = model_family(main_model) if main_model else "main"
        by_model[mfam] = {"model": main_model or mfam, "input": inp, "cache_write": 0, "cache_read": cr,
                          "output": out, "thinking": think}
        sub_in = sub_out = sub_cr = 0
        for sfam, su in ((subagent_usage or {}).get("by_model") or {}).items():
            sub_in += su.get("input", 0)
            sub_out += su.get("output", 0)
            sub_cr += su.get("cache_read", 0)
            if sfam in by_model:
                by_model[sfam]["input"] += su.get("input", 0)
                by_model[sfam]["cache_read"] += su.get("cache_read", 0)
                by_model[sfam]["output"] += su.get("output", 0)
            else:
                by_model[sfam] = dict(su)
        sub_total = sub_in + sub_out
        return {
            "real_usd": None,
            "neutral_usd": None,
            "tokens": {
                "input": inp + sub_in,
                "cache_write": 0,
                "cache_read": cr + sub_cr,
                "output": out + sub_out,
                "thinking": think,
                "main_total": main_total,
                "sub_total": sub_total,
                "total": main_total + sub_total,
            },
            "by_model": by_model,
        }
    return {"real_usd": 0.0 if prices else None, "neutral_usd": 0.0 if prices else None,
            "tokens": {"input": 0, "cache_write": 0, "cache_read": 0, "output": 0,
                       "main_total": 0, "sub_total": 0, "total": 0}, "by_model": {}}
