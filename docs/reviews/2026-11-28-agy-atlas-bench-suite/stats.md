# Stats: atlas-bench-suite

- Pair: author claude-opus-5-5 (medium), reviewer agy/gemini-4-neon-medium; scenario atlas-bench-suite
- Wall time: 9.3 min; ended: done

| Round | CLI | Model | Gap min | Input | Cache read | Output | Uncached | New findings | Verdict |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| p1-r1 | agy | gemini-4-neon-medium | - | 34175 | 43865 | 7636 | 41811 | 9 | CONTINUE |
| p1-r2 | agy | gemini-4-neon-medium | 0.9 | 11264 | 76278 | 3531 | 14795 | 2 | CONTINUE |
| p1-r3 | agy | gemini-4-neon-medium | 0.3 | 3806 | 45444 | 1612 | 5418 | 0 | DONE |
| p2-r1 | agy | gemini-4-neon-medium | - | 26124 | 12756 | 10391 | 36515 | 9 | CONTINUE |
| p2-r2 | agy | gemini-4-neon-medium | 1.6 | 26054 | 70348 | 3220 | 29274 | 0 | DONE |
| **Total** | | | | 101423 | 248691 | 26390 | 127813 | 20 | cache 71% |

- Findings: 20 (BLOCKER 3, MAJOR 12, MINOR 5)
- Rulings (last per finding): ACCEPT 16, OWNER 1, PARTIAL 3
- Reasons: owner-decides 2, valid 17, wrong-claim 1
- Rulings set by the owner: 0
- Later outcomes: right 0, wrong 0
- Owner questions raised: 7
- Findings with no ruling: none
