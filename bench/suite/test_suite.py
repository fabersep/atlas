"""Unit tests for the benchmark suite (feature 04). Run: python3 -m unittest bench/suite/test_suite.py"""
import argparse
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scoring  # noqa: E402
import suite  # noqa: E402

PRICES = {"sonnet": (2.0, 10.0), "haiku": (0.1, 0.5)}


def ev_init(tools=("Read",), agents=(), servers=(), plugins=()):
    return {"type": "system", "subtype": "init", "tools": list(tools), "agents": list(agents),
            "mcp_servers": [{"name": n, "status": s} for n, s in servers], "plugins": [{"name": p} for p in plugins]}


def ev_tool(name, inp=None, parent=None):
    return {"type": "assistant", "parent_tool_use_id": parent,
            "message": {"content": [{"type": "tool_use", "name": name, "input": inp or {}}]}}


class Scoring(unittest.TestCase):
    def test_ac16_key_coverage(self):
        ans = "See packages/cli/src/a/x.ts and src/b/y.ts."
        key = {"paths": ["packages/cli/src/a/x.ts", "packages/cli/src/b/y.ts", "packages/cli/src/c/z.ts"]}
        self.assertEqual(scoring.coverage(ans, key)["paths"]["hit"], 2)
        self.assertEqual(scoring.coverage(ans, key)["paths"]["of"], 3)

    def test_short_suffix_does_not_match(self):
        self.assertFalse(scoring.path_found("look in x.ts", "packages/cli/src/a/x.ts"))

    def test_ac16_a_path_counts_only_as_a_whole(self):
        self.assertFalse(scoring.path_found("see src/data/price.tsx:3", "src/data/price.ts"))
        self.assertFalse(scoring.path_found("see my-src/data/price.ts", "src/data/price.ts"))
        self.assertTrue(scoring.path_found("see `packages/a/src/data/price.ts:3`", "packages/a/src/data/price.ts"))

    def test_ac28_cited_path_validity(self):
        tracked = ["packages/cli/src/a.ts", "packages/cli/src/b.ts", "packages/core/src/c.ts"]
        ans = "packages/cli/src/a.ts:10, src/b.ts, c.ts and packages/cli/src/missing.ts:3"
        v = scoring.cited_validity(ans, tracked)
        self.assertEqual((v["valid"], v["of"]), (3, 4))
        self.assertEqual(v["invalid"], ["packages/cli/src/missing.ts"])

    def test_dart_paths_are_cited(self):
        tracked = ["mobile/lib/services/api.service.dart"]
        v = scoring.cited_validity("See mobile/lib/services/api.service.dart:102 and lib/missing.dart", tracked)
        self.assertEqual((v["valid"], v["of"]), (1, 2))

    def test_symbols_whole_word_and_facts(self):
        self.assertTrue(scoring.symbol_found("calls `throttle()` first", "throttle"))
        self.assertFalse(scoring.symbol_found("throttled", "throttle"))
        self.assertTrue(scoring.fact_found("max age is 336 hours", r"\b336\b"))

    def test_ac17_named_file_delegation_is_wrong(self):
        self.assertIs(scoring.routing_ok("a", True, True, delegated=True, impact_called=False), False)

    def test_ac32_category_c_direct_impact_is_right(self):
        self.assertIs(scoring.routing_ok("c", True, True, delegated=False, impact_called=True), True)
        self.assertIs(scoring.routing_ok("c", True, True, delegated=False, impact_called=False), False)

    def test_routing_not_scored_without_subagent(self):
        self.assertIsNone(scoring.routing_ok("b", False, True, False, False))

    def test_ac30_edit_changed_file_coverage(self):
        e = scoring.edit_coverage(["a.ts"], ["a.ts", "b.ts"])
        self.assertEqual((e["hit"], e["of"], e["missing"]), (1, 2, ["b.ts"]))

    def test_ac34_cache_neutral_cost(self):
        res = {"total_cost_usd": 0.01, "modelUsage": {"claude-sonnet-5-5": {
            "inputTokens": 1000, "cacheReadInputTokens": 500_000, "cacheCreationInputTokens": 499_000,
            "outputTokens": 100_000, "costUSD": 0.01}}}
        c = scoring.costs(res, PRICES)
        self.assertAlmostEqual(c["neutral_usd"], 1_000_000 / 1e6 * 2.0 + 100_000 / 1e6 * 10.0)
        self.assertEqual(c["real_usd"], 0.01)

    def test_ac19_cost_per_model(self):
        res = {"modelUsage": {"claude-sonnet-5-5": {"inputTokens": 1, "outputTokens": 1},
                              "claude-haiku-5-5": {"inputTokens": 2, "outputTokens": 2, "cacheReadInputTokens": 3}}}
        by = scoring.costs(res, PRICES)["by_model"]
        self.assertEqual(set(by), {"sonnet", "haiku"})
        self.assertEqual(by["haiku"]["cache_read"], 3)

    def test_ac15_diagnostics(self):
        events = [ev_init(tools=("Read", "Agent", "ToolSearch"), agents=("atlas-scout",), servers=[("faber-atlas", "connected")]),
                  {"type": "system", "subtype": "hook_response", "hook_event_name": "UserPromptSubmit", "output": "x" * 400},
                  ev_tool("ToolSearch", {"query": "faber-atlas"}), ev_tool("Grep"), ev_tool("Read", parent="t1")]
        d = scoring.diagnostics(events)
        self.assertTrue(d["subagent_offered"] and d["atlas_connected"] and d["atlas_tools_loaded"])
        self.assertEqual(d["delegations"], [])
        self.assertEqual(d["hook_prompt_tokens_approx"], 100)
        self.assertEqual(d["first_tool_calls"], ["ToolSearch", "Grep"])
        self.assertEqual(d["sub_tool_calls"], 1)


class Guards(unittest.TestCase):
    S = {"A": {"atlas": False, "subagent": None}, "B": {"atlas": True, "subagent": None},
         "C": {"atlas": True, "subagent": "atlas-scout"}, "D": {"atlas": False, "subagent": "explore"}}

    def test_ac13_atlas_in_a_is_invalid(self):
        self.assertIn("present", suite.guard_session("A", self.S["A"], ev_init(servers=[("faber-atlas", "connected")])))

    def test_ac27_atlas_missing_in_b_is_invalid(self):
        self.assertIn("missing", suite.guard_session("B", self.S["B"], ev_init()))

    def test_ac09_subagent_in_a_is_invalid(self):
        self.assertIn("subagent", suite.guard_session("A", self.S["A"], ev_init(tools=("Agent",))))

    def test_c_and_d_pass(self):
        self.assertIsNone(suite.guard_session("C", self.S["C"], ev_init(tools=("Agent",), agents=("atlas-scout",),
                                                                       servers=[("faber-atlas", "connected")])))
        self.assertIsNone(suite.guard_session("D", self.S["D"], ev_init(tools=("Agent",), agents=("explore",))))

    def test_ac35_other_servers_are_invalid(self):
        self.assertIn("unexpected", suite.guard_session("C", self.S["C"], ev_init(
            tools=("Agent",), agents=("atlas-scout",), servers=[("faber-atlas", "connected"), ("claude.ai Docs", "pending")])))

    def test_project_plugin_must_be_off(self):
        self.assertIn("plugin", suite.guard_session("A", self.S["A"], ev_init(plugins=("n8n",))))

    def test_ac04_missing_key_stops(self):
        with self.assertRaises(suite.Stop):
            suite.check_keys({"key_meta": {"checked_by": "x"}, "tasks": [{"id": "t", "key": {}}]})

    def test_ac36_path_named_by_the_question_is_not_scored(self):
        key = {"paths": [], "given_paths": ["src/data/price.ts"], "symbols": ["total"]}
        self.assertIsNone(scoring.coverage("total adds the lines", key)["paths"])
        suite.check_keys({"key_meta": {"checked_by": "x"}, "tasks": [{"id": "a", "key": key}]})

    def test_unchecked_keys_stop(self):
        with self.assertRaises(suite.Stop):
            suite.check_keys({"key_meta": {}, "tasks": [{"id": "t", "key": {"paths": ["a"]}}]})

    def test_ac02_changed_task_under_same_major_stops(self):
        with tempfile.TemporaryDirectory() as d:
            fps = {"suite_version": "1.0", "project": "p", "setups": "s", "tasks": {"t1": "aaa"}}
            suite.check_fingerprints(d, fps)
            suite.check_fingerprints(d, dict(fps, tasks={"t1": "aaa", "t2": "bbb"}))  # a new task is fine
            with self.assertRaises(suite.Stop):
                suite.check_fingerprints(d, dict(fps, tasks={"t1": "changed"}))

    def test_ac11_project_off_pin_stops(self):
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["git", "init", "-q", d], check=True)
            subprocess.run(["git", "-C", d, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-q",
                            "--allow-empty", "-m", "x"], check=True)
            with self.assertRaises(suite.Stop) as cm:
                suite.check_project(d, {"commit": "0" * 40, "tag": "t"})
            self.assertIn("expected", str(cm.exception))

    def test_ac12_missing_index_stops(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(suite.Stop):
                suite.check_index(d, {"commit": "c"}, "a")
            os.makedirs(os.path.join(d, ".faber-atlas"))
            json.dump({"project_commit": "c", "atlas_commit": "old"}, open(os.path.join(d, suite.STAMP), "w"))
            with self.assertRaises(suite.Stop):
                suite.check_index(d, {"commit": "c"}, "new")
            suite.check_index(d, {"commit": "c"}, "old")


class Runs(unittest.TestCase):
    """`run` with the session itself replaced: which runs start, and where their results go."""

    def start(self, results, atlas_sha, setups=None, dirty=()):
        started = []

        def fake_run(cfg, project, tasks, task, setup_id, *_args, **_kw):
            started.append(setup_id)
            return {"status": "ok", "by": atlas_sha}

        args = argparse.Namespace(project="n8n", checkout="/none", engine=None, dry=False, only=None, setups=setups,
                                  allow_dirty_atlas=bool(dirty))
        with mock.patch.multiple(suite, results_dir=lambda *a, **k: results, atlas_state=lambda: (atlas_sha, list(dirty)),
                                 check_project=mock.DEFAULT, check_index=mock.DEFAULT, git=lambda *a, **k: "",
                                 do_run=fake_run, write_report=mock.DEFAULT), \
                contextlib.redirect_stdout(io.StringIO()):
            suite.cmd_run(args)
        return started

    def test_ac42_a_changed_atlas_starts_new_results(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(len(self.start(d, "a" * 40)), 10)
            self.assertEqual(self.start(d, "a" * 40), [], "the same commit keeps its finished runs")
            old = os.path.join(d, "a" * 10, "a-webhook-sanitizer__C.json")
            before = open(old).read()
            self.assertEqual(len(self.start(d, "b" * 40)), 10)
            self.assertEqual(open(old).read(), before)

    def test_ac42_uncommitted_changes_are_never_finished(self):
        with tempfile.TemporaryDirectory() as d:
            self.start(d, "a" * 40)
            for _ in range(2):
                self.assertEqual(len(self.start(d, "a" * 40, dirty=[" M src/x.ts"])), 10)

    def test_ac43_only_c_runs_without_a_named_setup(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(set(self.start(d, "a" * 40)), {"C"})
            self.assertEqual(set(self.start(d, "a" * 40, setups="A")), {"A"})


class Toolchain(unittest.TestCase):
    def _project_with_bin(self, root, name):
        bin_dir = os.path.join(root, "tools", "bin")
        os.makedirs(bin_dir)
        tool = os.path.join(bin_dir, name)
        with open(tool, "w") as f:
            f.write("#!/bin/sh\nexit 0\n")
        os.chmod(tool, 0o755)
        checkout = os.path.join(root, "project")
        os.makedirs(checkout)
        return checkout

    def test_bin_dirs_relative_to_checkout(self):
        with tempfile.TemporaryDirectory() as d:
            checkout = self._project_with_bin(d, "faketool")
            tc = {"bin_dirs": ["../tools/bin"], "requires": ["faketool"]}
            self.assertEqual(suite.toolchain_path(checkout, tc), os.path.join(d, "tools", "bin"))

    def test_ac18_missing_bin_dir_or_binary_is_not_run(self):
        with tempfile.TemporaryDirectory() as d:
            checkout = self._project_with_bin(d, "faketool")
            self.assertIsNone(suite.toolchain_path(checkout, {"bin_dirs": ["../nope/bin"], "requires": []}))
            self.assertIsNone(suite.toolchain_path(checkout, {"bin_dirs": ["../tools/bin"], "requires": ["missingtool"]}))
            pin = {"toolchain": {"bin_dirs": ["../nope/bin"]}, "typecheck": {"app": "true"}}
            self.assertEqual(suite.typecheck(checkout, pin, "app")["status"], "not_run")

    def test_ac31_bin_dirs_type_check_runs_and_fails(self):
        with tempfile.TemporaryDirectory() as d:
            checkout = self._project_with_bin(d, "faketool")
            os.makedirs(os.path.join(checkout, "app"))
            pin = {"toolchain": {"bin_dirs": ["../tools/bin"], "requires": ["faketool"]},
                   "typecheck": {"app": "faketool && exit 3"}}
            self.assertEqual(suite.typecheck(checkout, pin, "app")["status"], "failed")
            pin["typecheck"]["app"] = "faketool"
            self.assertEqual(suite.typecheck(checkout, pin, "app")["status"], "passed")


class AntigravityProfile(unittest.TestCase):
    def test_profile_resolution_and_results_dir(self):
        cfg = suite.load_suite()
        name, prof = suite.resolve_profile(cfg, "antigravity")
        self.assertEqual(name, "antigravity")
        self.assertEqual(prof["engine"], "antigravity")
        self.assertEqual(prof["main"]["model"], "gemini-4-hydrogen-low")
        self.assertEqual(prof["subagent"]["model"], "flash_lite")
        self.assertTrue(suite.results_dir(cfg, "immich", engine="antigravity").endswith("suite-2/antigravity/immich"))
        self.assertTrue(suite.results_dir(cfg, "immich", engine="claude-code").endswith("suite-2/immich"))

    def test_agy_events_diagnostics_and_tokens(self):
        events = [
            {"event": "init", "init": {"model": "gemini-4-hydrogen-low", "tools": ["view_file", "invoke_subagent", "call_mcp_tool"]}},
            {"event": "step_update", "step_update": {
                "state": "DONE", "step_type": "subagent", "tool_name": "invoke_subagent",
                "subagent_info": {"subagents": [{"type_name": "research", "role": "Atlas Scout"}]}}},
            {"event": "step_update", "step_update": {
                "state": "DONE", "step_type": "tool", "tool_name": "call_mcp_tool",
                "tool_info": {"name": "call_mcp_tool", "parameters": {"ServerName": "faber-atlas", "ToolName": "impact"}}}},
            {"event": "result", "result": {"status": "SUCCESS", "response": "ok", "num_turns": 3,
                                           "usage": {"input_tokens": 1000, "output_tokens": 200,
                                                     "thinking_tokens": 50, "cache_read_tokens": 500, "total_tokens": 1250}}},
        ]
        d = scoring.diagnostics(events)
        self.assertTrue(d["subagent_offered"])
        self.assertTrue(d["atlas_connected"])
        self.assertEqual(d["delegations"], ["research"])
        self.assertEqual(d["main_atlas_calls"], 1)
        self.assertTrue(any(scoring.is_impact_call(c) for c in scoring.main_tool_calls(events)))
        v = scoring.cited_validity("See [hash.service.dart](file:///repo/mobile/lib/domain/services/hash.service.dart)",
                                   ["mobile/lib/domain/services/hash.service.dart"])
        self.assertEqual((v["valid"], v["of"]), (1, 1))
        res = scoring.result_event(events)
        sub = scoring.parse_agy_subagent_transcript([
            json.dumps({"model": "gemini-3.8-flash-low", "input_tokens": 3000, "cache_read_tokens": 2000,
                        "output_tokens": 400, "tool_calls": [{"name": "call_mcp_tool", "arguments": {"ServerName": "faber-atlas"}}]}),
        ])
        self.assertEqual((sub["tool_calls"], sub["atlas_calls"]), (1, 1))
        c = scoring.costs(res, {}, subagent_usage=sub, main_model="gemini-4-hydrogen-low")
        self.assertIsNone(c["real_usd"])
        self.assertIsNone(c["neutral_usd"])
        self.assertEqual(c["tokens"]["main_total"], 1250)
        self.assertEqual(c["tokens"]["sub_total"], 3400)
        self.assertEqual(c["tokens"]["total"], 4650)
        self.assertEqual(set(c["by_model"]), {"hydrogen", "flash"})


if __name__ == "__main__":
    unittest.main()
