#!/usr/bin/env python3
"""Summarize benchmark runs: total cost (all models, incl. the Scout), a cache-neutral cost, time, turns, Scout use.

Cache-neutral cost prices every input token (fresh, cache write, cache read) at the model's base input price, so a
warm or cold prompt cache does not decide the comparison.
Usage: summarize.py <out-dir> [scores.json]
"""
import glob, json, os, sys
from collections import defaultdict

# $/MTok (input, output): Sonnet 5.5 and Haiku 5.5 list prices (Haiku up to 100K-token prompts).
PRICE = {"sonnet": (2.0, 10.0), "haiku": (0.10, 0.50)}


def price(model):
    return PRICE["haiku"] if "haiku" in model else PRICE["sonnet"]


def row(r):
    mu = r.get("modelUsage") or {}
    inp = out = neutral = 0
    by = {}
    for m, u in mu.items():
        i = u["inputTokens"] + u["cacheReadInputTokens"] + u["cacheCreationInputTokens"]
        o = u["outputTokens"]
        pi, po = price(m)
        inp += i; out += o
        neutral += i / 1e6 * pi + o / 1e6 * po
        by[m] = {"in": i, "out": o, "usd": u["costUSD"]}
    ss = r.get("subagent_stats") or {}
    return {"cost": r.get("total_cost_usd") or 0, "neutral": neutral, "in": inp, "out": out,
            "time": r.get("wall_s") or 0, "turns": r.get("num_turns") or 0,
            "scout": ss.get("spawned", 0), "by": by, "err": bool(r.get("is_error") or r.get("parse_error"))}


def main():
    out_dir = sys.argv[1]
    scores = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else {}
    runs = []
    for f in sorted(glob.glob(os.path.join(out_dir, "*-[123].json"))):
        r = json.load(open(f))
        if "arm" not in r:
            continue
        x = row(r); x.update(repo=r["repo"], task=r["task"], arm=r["arm"], rep=r["rep"])
        x["ok"] = scores.get(os.path.basename(f)[:-5])
        runs.append(x)

    def agg(sel):
        n = len(sel)
        ok = [s["ok"] for s in sel if s["ok"] is not None]
        return {"n": n, "cost": sum(s["cost"] for s in sel), "neutral": sum(s["neutral"] for s in sel),
                "in": sum(s["in"] for s in sel), "out": sum(s["out"] for s in sel),
                "time": sum(s["time"] for s in sel), "turns": sum(s["turns"] for s in sel),
                "scout": sum(1 for s in sel if s["scout"]), "ok": sum(ok), "scored": len(ok),
                "err": sum(s["err"] for s in sel)}

    groups = defaultdict(list)
    for x in runs:
        groups[(x["repo"], x["arm"])].append(x)
        groups[("ALL", x["arm"])].append(x)
    print("| Repo | Arm | Runs | Cost $ | Cache-neutral $ | Input tok | Output tok | Time s | Turns | Scout used | Correct |")
    print("|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|")
    for (repo, arm) in sorted(groups):
        a = agg(groups[(repo, arm)])
        print(f"| {repo} | {arm} | {a['n']} | {a['cost']:.2f} | {a['neutral']:.2f} | {a['in']:,} | {a['out']:,} | "
              f"{a['time']:.0f} | {a['turns']} | {a['scout']}/{a['n']} | {a['ok']}/{a['scored']} |")
    print()
    print("| Run | Cost $ | Neutral $ | Time s | Turns | Scout | Correct |")
    print("|---|--:|--:|--:|--:|--:|--:|")
    for x in sorted(runs, key=lambda x: (x["repo"], x["task"], x["rep"], x["arm"])):
        print(f"| {x['repo']}/{x['task']}/{x['arm']}/{x['rep']} | {x['cost']:.3f} | {x['neutral']:.3f} | "
              f"{x['time']:.0f} | {x['turns']} | {x['scout']} | {x['ok']} |")


if __name__ == "__main__":
    main()
