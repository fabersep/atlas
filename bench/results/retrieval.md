# Retrieval check results

Does Atlas itself find the files of the answer keys? No model is involved. Method and rules: [feature 04, FR-10](../../docs/features/04-bench-suite/prd.md). Projects: n8n `n8n@2.49.8` (ranking is tuned on it) and Immich `v3.4.2` (held out). Each has 10 tasks and 24 queries.

| Date | Atlas | Project | Form | Key file in the first 5 | Mean reciprocal rank | Key files found | Key file in `investigate` |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: |
| 2026-12-25 | 0.3.4 | n8n | short | 10 / 10 | 0.83 | 17/26 | 9 |
| | | | prompt | 3 / 10 | 0.23 | 4/26 | 2 |
| | | | plain | 1 / 4 | 0.08 | 1/13 | 1 |
| | | | **all** | **14 / 24** | **0.46** | **22/65** | **12** |
| | | Immich | short | 9 / 10 | 0.90 | 14/22 | 9 |
| | | | prompt | 7 / 10 | 0.47 | 8/22 | 7 |
| | | | plain | 0 / 4 | 0.00 | 0/10 | 0 |
| | | | **all** | **16 / 24** | **0.57** | **22/54** | **16** |
| 2026-12-25 | after 0.3.4, `01/AC-76` to `AC-78` | n8n | short | 9 / 10 | 0.75 | 19/26 | 9 |
| | | | prompt | 7 / 10 | 0.55 | 10/26 | 7 |
| | | | plain | 0 / 4 | 0.00 | 0/13 | 0 |
| | | | **all** | **16 / 24** | **0.54** | **29/65** | **16** |
| | | Immich | short | 9 / 10 | 0.85 | 17/22 | 10 |
| | | | prompt | 9 / 10 | 0.71 | 12/22 | 9 |
| | | | plain | 0 / 4 | 0.00 | 0/10 | 0 |
| | | | **all** | **18 / 24** | **0.65** | **29/54** | **19** |
| 2026-12-29 | v2 (pre-inverted BM25F v4 + file-corroborated coordination, Suite 2.0) | n8n | short | 9 / 10 | 0.80 | 21/26 | 10 |
| | | | prompt | 9 / 10 | 0.67 | 17/26 | 9 |
| | | | plain | 1 / 4 | 0.05 | 1/13 | 1 |
| | | | **all** | **19 / 24** | **0.62** | **39/65** | **20** |
| | | Immich | short | 10 / 10 | 0.85 | 17/22 | 10 |
| | | | prompt | 8 / 10 | 0.76 | 15/22 | 9 |
| | | | plain | 0 / 4 | 0.00 | 0/10 | 0 |
| | | | **all** | **18 / 24** | **0.67** | **32/54** | **19** |

**What changed (2026-12-29, v2):** full-text cAST-style BM25F sidecar (`search_index.json` v4, pre-inverted for ~427 ms cold load and 53 ms / 5 ms median search on n8n / Immich), gentler code-body length normalization (`b = 0.35`), executable-code kind weighting, and superlinear multi-term coordination with file-level corroboration. Both FR-10 acceptance gates pass on n8n (tuning) and Immich (held-out): combined `short + prompt` improves on every metric in n8n (`16 → 18` top-5, `0.65 → 0.74` MRR, `29 → 38` key files, `16 → 19` `investigate`) and improves or holds on every metric in Immich (`18 → 18` top-5, `0.78 → 0.81` MRR, `29 → 32` key files, `19 → 19` `investigate`), with `short` at `9/10` (n8n, within -1 of best `10/10`) and `10/10` (Immich, new best).

**What fell (2026-12-29, FR-10 disclosure):** on n8n, `d-policy-refusal-log` (`short`) dropped out of top 5 to rank 7 (still found by `investigate`), while `e-wait-multi-main` (`short`) recovered from rank 7 to rank 3 and `prompt` gained `+2` top-5 hits (`7 → 9`). On Immich, `e-photos-not-uploaded` (`prompt`, rank 8) and `e-web-trash-not-on-phone` (`prompt`) were outside top 5 while `short` rose from `9/10` to `10/10`.

**What changed:** question words no longer count, rare words count more, other forms of a word match, comments inside call chains are not searched, and one file fills at most three places.

**What fell:** the short query of `e-wait-multi-main` (first key file from place 3 to 7) and the `plain` form on n8n, whose only find had been in place 3 below two migrations.

**Limit:** Atlas matches words, not meaning. A question without any word of the code finds nothing useful; the tool description now asks the assistant for 2 to 6 words the code probably uses.

### 2026-12-31 review fixes

Suite 2.0, Atlas `8480e53` (package version `0.4.4`), fresh indexes on the pinned project commits. Both projects matched the previous result on every FR-10 metric. No `short` or `prompt` query lost a key file or fell out of the top five.

| Project | Form | Top 5 | MRR | Key files | In `investigate` |
| :--- | :--- | ---: | ---: | ---: | ---: |
| n8n | short | 9 / 10 | 0.80 | 21/26 | 10 |
| n8n | prompt | 9 / 10 | 0.67 | 17/26 | 9 |
| n8n | plain | 1 / 4 | 0.05 | 1/13 | 1 |
| Immich | short | 10 / 10 | 0.85 | 17/22 | 10 |
| Immich | prompt | 8 / 10 | 0.76 | 15/22 | 9 |
| Immich | plain | 0 / 4 | 0.00 | 0/10 | 0 |
