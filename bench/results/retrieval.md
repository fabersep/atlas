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

**What changed:** question words no longer count, rare words count more, other forms of a word match, comments inside call chains are not searched, and one file fills at most three places.

**What fell:** the short query of `e-wait-multi-main` (first key file from place 3 to 7) and the `plain` form on n8n, whose only find had been in place 3 below two migrations.

**Limit:** Atlas matches words, not meaning. A question without any word of the code finds nothing useful; the tool description now asks the assistant for 2 to 6 words the code probably uses.
