# Phase 2 Execution Flow Benchmark — `immich-server` (`7b27863`)

Measured on `immich-app/immich` `server/` at commit `7b27863` (775 files scanned, 730 parsed, 7,593 declarations).

## 1. Real-World `flow` & `impact` Examples on `immich-server`

`codeintel flow AuthController.changePassword --depth 4` resolves inherited `BaseService` fields, repository calls, and the `@OnEvent('AuthChangePassword')` virtual bridge in one call:

```text
AuthController.changePassword (src/controllers/auth.controller.ts:121) [POST /change-password]
  ──calls──▶ AuthService.changePassword (src/services/auth.service.ts:169) [throws: BadRequestException]
    ──calls──▶ UserRepository.getForChangePassword (src/repositories/user.repository.ts:124)
      ──calls──▶ this.db.selectFrom() [db]
    ──calls──▶ AuthService.validateSecret (src/services/auth.service.ts:602)
      ──calls──▶ CryptoRepository.compareBcrypt (src/repositories/crypto.repository.ts:21)
    ──calls──▶ CryptoRepository.hashBcrypt (src/repositories/crypto.repository.ts:17)
    ──calls──▶ UserRepository.update (src/repositories/user.repository.ts:195)
      ──calls──▶ this.db.updateTable() [db]
    ──emits──▶ event:AuthChangePassword
      ──handles──▶ SessionService.onAuthChangePassword (src/services/session.service.ts:91) [event:AuthChangePassword]
        ──calls──▶ SessionRepository.invalidateAll (src/repositories/session.repository.ts:104)
```

`codeintel impact AlbumRepository.delete --depth 4`:

```text
AlbumRepository.delete (src/repositories/album.repository.ts:346)
  ◀──calls── AlbumService.delete (src/services/album.service.ts:176)
    ◀──calls── AlbumController.deleteAlbum (src/controllers/album.controller.ts:98) [DELETE /:id]
```

## 2. Phase 1 vs. Phase 2 Scout Benchmark

- **Primary model:** `gemini-4-hydrogen-low`
- **Scout model:** `gemini-3.8-flash-low`
- **Runner:** `node bench/run-phase2-flow-scout.mjs` (fresh isolated session per run)

| Task | Primary Alone (tokens / time) | Phase 1 Scout (scout / primary / primary time) | Phase 2 Flow+Impact Scout (scout / primary / primary time) | Primary Token Δ vs. Alone | Correctness (Alone / P1 / P2) |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `password` | 24,993 / 10.7s | 32,998 / 18,147 / 7.5s | 34,873 / 18,121 / 7.6s | **-27.5%** | Pass / Pass / Pass |
| `expired-link` | 25,879 / 12.7s | 43,210 / 17,301 / 6.3s | 58,506 / 17,457 / 5.8s | **-32.5%** | Pass / Pass / Pass |
| `storage-path` | 35,686 / 19.5s | 39,935 / 20,137 / 9.1s | 49,109 / 20,374 / 7.7s | **-42.9%** | Pass / Pass / Pass |
| `album-limit` | 32,857 / 18.9s | 58,630 / 21,361 / 11.0s | 49,766 / 20,805 / 10.4s | **-36.7%** | Fail / Pass / **Pass+** (also fixed existing mocks) |
| **Total** | **119,415 / 61.8s** | **174,773 / 76,946 / 33.9s** | **192,254 / 76,757 / 31.5s** | **-35.7%** | **3/4 → 4/4 → 4/4** |

### Honest Analysis
1. **Primary model stays ~36% cheaper and ~49% faster (61.8s → 31.5s)** with 4/4 accuracy, and on `album-limit` the Phase 2 scout cut its own tokens by **-15.1%** (58.6K → 49.8K) and cache reads by **-36.0%** (355K → 227K), while guiding the primary to also patch the existing test mocks in `album.service.spec.ts`.
2. **Why scout tokens rose on `expired-link` / `storage-path`:** When invoked via shell CLI on plain-language prompts that do not name a symbol, `flash-low` sometimes tried guessing symbol names for `flow` before consulting `map --zoom 1`, adding extra shell round-trips. Exposing `map`/`flow`/`impact`/`brief` as structured MCP tools (Phase 3) with explicit parameter schemas and "find symbol via zoom 1 first, then trace with flow/impact" tool descriptions addresses this directly.
