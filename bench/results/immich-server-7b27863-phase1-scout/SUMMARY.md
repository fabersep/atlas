# Phase 1 Scout Benchmark — `immich-server` (`7b27863`)

Measured on `immich-app/immich` `server/` at commit `7b27863` (775 files scanned, 730 parsed, 7,593 declarations).

## 1. Layered Zoom & AST Signals on `immich-server`

| View | Tokens | Lines | Notes |
| :--- | ---: | ---: | :--- |
| `map --zoom 0` | **171** | 18 | Folders with file counts & dominant roles (tests excluded) |
| `map --zoom 1` | **9,930** | 501 | Files + top-level symbols + roles, no method lists (tests excluded; 107 DB migrations account for ~2.8K tokens; `controllers + services + repositories` = 3,095 tokens) |
| `map --zoom 2` (default) | **17,725** | 759 | Method-level compact map (all files) |

Deterministic AST signals extracted (zero LLM calls, 1.68 s full scan):
- **Entrypoints:** 531 (`@Controller`, `@Get/@Post/...`, `@OnEvent`, `@OnJob`, `@Cron`, etc.)
- **Thrown exceptions:** 221
- **File roles:** `db` (329), `http` (70), `auth` (63), `io` (53), `event` (36), `job` (29), `ui` (11)

## 2. Primary Alone vs. Primary + Cheap Scout

- **Primary model:** `gemini-4-hydrogen-low`
- **Scout model:** `gemini-3.8-flash-low` (read-only; given Zoom 0 map inline + `codeintel map --zoom 1`, `brief`, `neighborhood`)
- **Runner:** `node bench/run-phase1-scout.mjs` (fresh isolated session per run via `agy -p --output-format json`)

| Task | Kind | Primary Alone (tokens / cacheRead / time) | Scout (`flash-low`) (tokens / cacheRead / time) | Primary + Scout (tokens / cacheRead / time) | Primary Token Δ | Correctness (Alone vs. Guided) |
| :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| `password` | Q&A | 24,993 / 51,173 / 10.7s | 32,998 / 93,002 / 29.6s | 18,147 / 12,689 / 7.5s | **-27.4%** | Pass / Pass |
| `expired-link` | Q&A | 25,879 / 54,922 / 12.7s | 43,210 / 191,831 / 38.0s | 17,301 / 12,687 / 6.3s | **-33.1%** | Pass / Pass |
| `storage-path` | Q&A | 35,686 / 99,315 / 19.5s | 39,935 / 169,012 / 32.5s | 20,137 / 13,941 / 9.1s | **-43.6%** | Pass / Pass |
| `album-limit` | Edit | 32,857 / 91,817 / 18.9s | 58,630 / 355,296 / 43.8s | 21,361 / 27,317 / 11.0s | **-35.0%** | **Fail** (`album.assetCount` missing) / **Pass** (`getMetadataForIds` + unit tests) |
| **Total** | **4 tasks** | **119,415 / 297,227 / 61.8s** | **174,773 / 809,141 / 143.9s** | **76,946 / 66,634 / 33.9s** | **-35.6%** | **3/4 → 4/4** |

### Key Takeaways
1. **Primary model savings:** Offloading exploration to `gemini-3.8-flash-low` with Zoom 0/1 + `brief` + `neighborhood` cut primary-model tokens by **35.6%** (119.4K → 76.9K), primary cache reads by **77.6%** (297.2K → 66.6K), and primary latency by **45.1%** (61.8s → 33.9s).
2. **Higher accuracy on edits:** On `album-limit`, primary-alone hallucinated `album.assetCount` on the object returned by `findOrFail()` (which returns `albumRepository.getById()` without `assetCount`). The scout inspected the briefs/neighborhood, spotted `albumRepository.getMetadataForIds([id])`, and guided the primary model to a type-safe fix plus two unit tests.
3. **Where the next win lives (Phase 2):** The scout itself still spent 33K–59K tokens tracing indirect flows (`@OnEvent`, `@OnJob`, controller → service → repository). Adding `codeintel flow` and `codeintel impact` in Phase 2 targets cutting scout exploration tokens and latency directly.
