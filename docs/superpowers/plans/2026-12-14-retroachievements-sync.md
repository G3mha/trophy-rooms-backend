# RetroAchievements Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Link a RetroAchievements account, preview its started games against the catalog, and import the picked ones as runs with their unlocks ticked, on backend, web and iOS.

**Architecture:** A new `src/lib/retroachievements/` beside `xbox/` and `psn/`, reusing `console-sync/` (preview store, batch import, list creation and title mapping, name matcher, PlayStation's add-on rows for subsets). Each user links with their own web API key, kept sealed. Web and iOS reuse `ConsoleSync` and `ConsoleSyncView`.

> **Revised 2026-12-14, after shipping.** The first build linked with a code in the RA Motto and read with our one key. Linking moved to username plus the user's own key (Tasks 2, 3, 5, 6 and 7 below describe what's live now), and subsets moved from "not matched" to optional lists (Task 4). The spec's History has the why.

**Tech Stack:** Node, Prisma, Pothos GraphQL; Next.js with Apollo; SwiftUI.

**Spec:** `docs/superpowers/specs/2026-12-14-retroachievements-sync-design.md`

## Global Constraints

- Error copy follows the backend CLAUDE.md rule: short sentences, curly apostrophes, "Couldn’t …", no "Failed to".
- The RA key only ever goes in the request URL. Errors and logs never include the URL.
- Checks run against `trophy_test` only. Production migration and Railway key need the owner's OK.
- Web: no em dashes in UI copy. iOS: uncommitted until the owner confirms on their phone.
- Commit each repo from a private `GIT_INDEX_FILE` with `commit-tree` and `update-ref refs/heads/main <new> <old>`.

## Review Focus

- A username RA doesn't know (404 `[]`) reads as "Couldn’t find that RetroAchievements user." (Task 3 check)
- A wrong or missing server key (401) reads as UNAVAILABLE, never as a crash. (Task 2 check)
- A " | " title where only one name is in our catalog stays unmatched. (Task 4 check)
- RA's offset-less dates ("2016-03-12 17:47:29") parse as UTC. (Task 2 check)
- Syncing a game twice ticks nothing new and creates no second list. (Task 4 check)

---

### Task 1: Schema and migration

**Files:** Modify `prisma/schema.prisma`, `src/lib/console-sync/{import,store}.ts`, `src/schema/queries/activity.ts`. Create `prisma/migrations/8_retroachievements_sync/migration.sql`.

- [ ] `ExternalSource` gains `RETROACHIEVEMENTS`. User gains `raUlid String? @unique`, `raUsername String?`, `raSyncedAt DateTime?`. Run gains `raGameId Int?`.
- [ ] SQL from `prisma migrate diff --from-schema-datamodel <HEAD schema> --to-schema-datamodel prisma/schema.prisma --script` (no database involved).
- [ ] `RunTag` gains `{ raGameId: number }`; `syncedAtField` gains `"raSyncedAt"`; `ConsoleSource` gains `"ra"`; `importConsoleTitle` input gains optional `play?: { method: PlayMethod; deviceId: string | null }` (default NATIVE on the release's platform). The feed skips `raGameId` runs.
- [ ] `npm run build`, migrate `trophy_test`, run `verify-console-sync.ts` and `verify-psn-sync.ts`. Commit.

### Task 2: RA client and rules

**Files:** Create `src/lib/retroachievements/api.ts`, `src/lib/retroachievements/rules.ts`. Modify `scripts/lib/retroachievements.ts` to take `tierForPoints` and the title rule from `rules.ts`.

**Produces:**
- `RaApi { profile(user: string): Promise<RaProfile | null>; games(ulid: string): Promise<RaUserGame[]>; game(ulid: string, gameId: number): Promise<RaAchievement[]> }`
- Every `RaApi` call takes the user's key first: `profile(key, user)`, `games(key, ulid)`, `game(key, ulid, gameId)`.
- `RaProfile { ulid; username }`, `RaUserGame { gameId; title; consoleId; total; earned; lastUnlockAt: Date | null }`, `RaAchievement` as RA sends it (`ID`, `Title`, `Points`, `BadgeName`, `DisplayOrder`, `DateEarned`…)
- `RaBusyError` (429, 5xx), `RaKeyError` (401, 403), `RaUnavailableError` (network, nonsense body); `setRaTransport(fn | null)`.
- `rules.ts`: `tierForPoints(points)`, `raAchievements(gameId, achievements): ExternalAchievementInput[]` (display order then id, untitled dropped, repeat titles " (2)", badge icon, externalId `<gameId>:<id>`), `raTitle(title): { names; subset } | null` (null for "~…"; a subset's base names and its name; split " | "; trailing article moved front), `subsetListTitle`, `RA_PLATFORMS: Record<number, string>`.
- `key.ts`: `sealRaKey(key)`, `openRaKey(sealed): string | null` (AES-256-GCM under `RA_KEY_SECRET`).

- [ ] Checks in `scripts/verify-retroachievements-sync.ts` ("RetroAchievements client"): paging by `o` at 500 with the user's key, offset-less dates as UTC, 404 profile → null, 401 → RaKeyError, 429 → RaBusyError, `raTitle` cases, sealing round trip. `verify-retroachievements.ts` still passes. Commit.

### Task 3: Linking

**Files:** Create `src/lib/retroachievements/link.ts`, `src/lib/retroachievements/deps.ts`, `src/lib/retroachievements/key.ts`. Migration `9_retroachievements_api_key` (`User.raApiKey`, `raUlid` no longer unique, Motto links cleared).

- [ ] `linkRetroAchievements(db, { ra }, user, username, apiKey)` → `{ username }`: username and key formats, then one `profile(key, username)` call; refusals for a malformed or shortened key, a key RA refuses, an unknown user, RA unreachable. `unlinkRetroAchievements(db, user)` clears the ULID, username and key. `raDeps()` is null without `RA_KEY_SECRET`.
- [ ] Checks ("Linking"): bad username, shortened key, refused key, unknown user, busy RA, key kept sealed, a second account may link the same RA account, unlink keeps runs. Commit.

### Task 4: Preview and sync

**Files:** Create `src/lib/retroachievements/sync.ts`.

- [ ] `previewRetroAchievements(db, deps, user)` → `{ status: "READY" | "NOT_LINKED" | "KEY_REFUSED" | "NO_GAMES" | "UNAVAILABLE", games, unmatched }`. Leaves out games with no set; every `raTitle` name must match one release; shows our Game’s title.
- [ ] `syncRetroAchievements(db, deps, user, ids)`: refreshes the username, then per game one `game()` call, `ensureExternalLists` with list "RetroAchievements list" gating unless the release has a non-custom gating list, then `importConsoleTitle` with EMULATOR and no device, ticking every `earnedAt`.
- [ ] Subsets: a "[Subset - X]" game matches through its base game's names and rides on the base game's row (`ConsoleEntry.addOns`, as PlayStation add-ons do), or gets its own row under RA's name; its list is "Optional: X" and never gates.
- [ ] Checks ("Preview", "Sync"): subsets on and off their base row, the optional list, article and " | " matching, new list gates, curated RA list mapped by title with " (2)", non-gating beside a completionist list, emulator run, softcore tick dated, second sync idempotent, busy stops the batch. Commit.

### Task 5: GraphQL

**Files:** Modify `src/schema/types/{console-sync,user}.ts`, `src/schema/{queries,mutations}/index.ts`. Create `src/schema/queries/retroachievements.ts`, `src/schema/mutations/retroachievements.ts`.

- [ ] `retroAchievementsSyncPreview` (statuses READY, NOT_LINKED, KEY_REFUSED, NO_GAMES, UNAVAILABLE), `linkRetroAchievements(username, apiKey)`, `unlinkRetroAchievements`, `syncRetroAchievementsGames(ids)`; `User.retroAchievementsUsername` and `User.retroAchievementsSyncedAt`, owner-only.
- [ ] Check ("GraphQL"): signed-out refusals and a preview through the schema. Lint, build, all sync checks. Commit, push.

### Task 6: Web

**Files:** Modify `src/graphql/*`, `src/app/account/page.tsx`, `src/app/privacy/page.tsx`. Create `src/app/sync/retroachievements/page.tsx`.

- [ ] Link form (username, web API key, a link to RA's settings), then `ConsoleSync`; `KEY_REFUSED` shows the form with a note; Account row with Link, Sync, Unlink; privacy paragraph naming RetroAchievements, the stored key and what RA receives. Lint, build, commit per piece, push.

### Task 7: iOS

**Files:** Modify `Network/ConsoleSyncAPI.swift`, `Views/AccountView.swift`. Create `Views/RetroAchievementsSyncView.swift`.

- [ ] `ConsoleSyncPlatform.retroAchievements`; link view and sync view like PlayStation's; Account row. `scripts/typecheck.sh`. Leave uncommitted.
