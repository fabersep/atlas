# Summary — Atlas benchmark suite v1 discussion (2026-11-28)

Author Claude (opus-5-5) with reviewer agy gemini-4-neon-medium; Phase 1 three rounds, Phase 2 two rounds, both ended DONE; 20 findings (3 blocker, 12 major, 5 minor), 127.8K uncached tokens.

Outcome: draft spec `docs/features/04-bench-suite/` (FR-01…FR-09, AC-01…AC-35) and `decisions.md` (D-1…D-12).

Key points: pinned open-source projects; 5 task categories × 2 tasks with answer keys written before runs; four setups (A alone, D Haiku Explore, B Atlas via `init --no-hooks --no-scout`, C full `init`) each in its own throwaway home with the shipped install; guards before and at session start; full transcript + manifest + routing diagnostics per run; deterministic scoring in separate columns, cache-neutral cost primary; resume reruns failed/invalid runs. Prerequisite product fix: `init --no-scout` rules omit the Scout sentence.

Open for the owner: OQ-01 TS project (held-out repo recommended, Outline 227f85c as dev set); OQ-02 Flutter project (Immich mobile or LocalSend). Author-owned: DEP-01 server toolchain (Node, type check, Claude Code CLI).

Latest conversation ids: Phase 1 7cd783ad-3c50-41e6-a614-28a213cd9543, Phase 2 47ff37f6-ffb2-4c85-9881-27e265889464.
