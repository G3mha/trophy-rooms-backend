# Xbox and PlayStation Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xbox players sign in with Xbox and sync their games and achievements. PlayStation players link their account with an About Me code and sync their games and trophies. Both work like Steam sync and show on the Sync page.

**Architecture:** A shared core in `src/lib/console-sync/` matches titles to releases, keeps the preview cache, creates or maps lists through a new `ExternalAchievement` table, and imports runs and ticks. Each platform adds its own client (`src/lib/xbox/`, `src/lib/psn/`) and a thin sync module that feeds the core. Each sync module gets every outside system through a deps object, so the checks swap them for fakes. Xbox sign-in is a second OAuth bridge beside Steam's. PlayStation reads trophies with our own account through psn-api.

**Tech Stack:** Node.js, TypeScript, Prisma (Postgres), Pothos GraphQL, Redis (ioredis via `getRedis()`), psn-api 2.18.1, `scripts/verify-*.ts` checks on `trophy_test`. Web: Next.js. iOS: SwiftUI with supabase-swift 2.x.

**Spec:** `docs/superpowers/specs/2026-12-13-xbox-playstation-sync-design.md` (approved 2026-12-13). Read it first. This plan only adds what the spec leaves to the builder.

## Global Constraints

- Backend work happens in a worktree on branch `console-sync`: `git worktree add ../trophy-rooms-backend-console-sync -b console-sync origin/main`, then `npm ci` inside it (its own `node_modules`, never a symlink), then copy the main checkout's `.env`. Before any script that writes, check that `SELECT current_database()` prints `trophy_dev` or `trophy_test`.
- Production is touched only in Tasks 12 and 20, and only after the owner's explicit OK in that task. The backup must be under an hour old when the migration runs (db-guard's limit).
- Don't push a platform's backend to `origin/main` before its migration is on production. Railway doesn't migrate at start.
- Claude never types or prints a secret: `XBOX_CLIENT_SECRET`, `XBOX_BRIDGE_CLIENT_SECRET`, `PSN_NPSSO`, Microsoft, Xbox or PlayStation tokens. The owner puts them in `.env` and on Railway. Logs carry our user ID, never an XUID, a PlayStation account ID or a token.
- Verify scripts run as `DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test npx tsx scripts/<name>.ts`. Reset with `scripts/local-db.sh reset trophy_test` and `npx prisma migrate deploy` (same vars) after a schema change.
- New enum values only go in new enums on new fields. Never add a value to an existing GraphQL enum.
- Copy follows backend `CLAUDE.md` (curly apostrophes, "Couldn’t …", "Sign in to …", no "Failed to"). No em dashes in UI copy. The UI says "PlayStation", never "PSN".
- At most 10 IDs per sync call. The preview cache lives 15 minutes, the per-game last-sync hash 90 days, an Xbox token at most 1 hour, a PlayStation link code 30 minutes with at most 10 checks.
- Lists created by sync: `OFFICIAL`, `PUBLIC`, `createdByUserId` null, linked to the one release. Xbox: one list "Xbox Achievements", gating, no Platinum. PlayStation: the "default" group becomes "PlayStation Trophies", gating, with its Platinum. Every other group becomes a list titled with the group's name and `countsTowardTrophy` false.
- Map mode: an incoming list maps onto the release's OFFICIAL lists when `matched * 2 >= incoming` counting non-Platinum achievements on both sides. Our Platinum is never a mapping target.
- Status of a run sync creates: `PLAYING` when last played within 14 days, otherwise `PAUSED`.
- Every backend and web commit: `npm run lint` and `npm run build` pass first. Stacked conventional commits, no attribution lines. iOS commits wait for the owner's phone check.

## Review Focus

1. **The Xbox token expires between preview and sync** (the page sat open for over an hour). The batch is refused or stops with "Sign in with Xbox again to sync.", nothing is half-written, and the page shows the sign-in button again. Pinned in Task 10.
2. **Two users race to link the same PlayStation account.** The second `verifyPlayStationLink` gets the "already linked" message, never a 500 from the unique index. Pinned in Task 17.
3. **A PlayStation user changes their Online ID after linking.** Sync still works, since it reads by account ID, and the stored Online ID updates. Pinned in Task 18.
4. **A cross-gen game whose curated list is linked to both its PS4 and PS5 releases.** Syncing each version maps onto the same list with its own `npCommunicationId` rows, and neither creates a second list. Pinned in Task 5.
5. **An Xbox PC title whose `pc` release already has a Steam list.** Xbox maps onto it instead of adding a list that restates it. Steam and Xbox take the same lock for the release. Pinned in Task 5.

## File Structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/4_xbox_sync/`, `prisma/migrations/5_psn_sync/` | `ExternalAchievement`, Xbox and PlayStation columns |
| `src/lib/console-sync/store.ts` | Preview cache and last-sync times per source (Redis, plus in-memory) |
| `src/lib/console-sync/match.ts` | Title → release by `Game.searchTitle` and candidate platforms |
| `src/lib/console-sync/lists.ts` | Map, create or append lists, and `ExternalAchievement` rows |
| `src/lib/console-sync/import.ts` | Run, ticks and trophy for one title; the batch loop; status rule |
| `src/lib/bridge-helpers.ts` | OAuth helpers moved out of `steam-bridge.ts`, shared by both bridges |
| `src/lib/xbox/auth.ts`, `src/lib/xbox/api.ts`, `src/lib/xbox/sync.ts` | Microsoft and XSTS tokens; title history and achievements; Xbox preview and sync |
| `src/lib/xbox-bridge.ts` | `/auth/xbox/*` routes |
| `src/lib/psn/api.ts`, `src/lib/psn/link.ts`, `src/lib/psn/sync.ts` | psn-api with our account's tokens; linking; PlayStation preview and sync |
| `src/lib/supabase.ts` | `xuidFor` beside `steamIdFor` |
| `src/schema/types/console-sync.ts`, `src/schema/queries/{xbox,playstation}.ts`, `src/schema/mutations/{xbox,playstation}.ts`, `src/schema/types/user.ts` | The GraphQL contract below |
| `src/schema/queries/activity.ts` | Feed skips runs created by any sync |
| `scripts/lib/supabase-provider.ts`, `scripts/steam-provider.ts`, `scripts/xbox-provider.ts` | Shared provider push; Xbox provider |
| `scripts/try-xbox.ts`, `scripts/try-psn.ts`, `scripts/check-psn-account.ts` | Spikes and real local syncs; reading account check |
| `scripts/verify-console-sync.ts`, `scripts/verify-xbox-sync.ts`, `scripts/verify-xbox-bridge.ts`, `scripts/verify-psn-sync.ts` | Checks with fakes on `trophy_test` |

### GraphQL contract

The spec's shape, with the shared game type merged:

```graphql
enum XboxSyncStatus { READY NOT_CONNECTED NEEDS_AUTHORIZATION NO_GAMES }
enum PlayStationSyncStatus { READY NOT_LINKED PRIVATE NO_GAMES UNAVAILABLE }
type ConsoleSyncGame { id: String! name: String! release: Release! lastPlayedAt: DateTime earned: Int! total: Int! synced: Boolean! playedSinceSync: Boolean! }
type SyncUnmatchedGame { id: String! name: String! }
type XboxSyncPreview { status: XboxSyncStatus! games: [ConsoleSyncGame!]! unmatched: [SyncUnmatchedGame!]! }
type PlayStationSyncPreview { status: PlayStationSyncStatus! games: [ConsoleSyncGame!]! unmatched: [SyncUnmatchedGame!]! }
type SyncGameResult { id: String! runId: ID ticked: Int! trophyEarned: Boolean! error: String }
type SyncResult { success: Boolean! error: MutationError games: [SyncGameResult!]! }
type PlayStationLinkStart { success: Boolean! error: MutationError code: String onlineId: String }
type PlayStationLinkResult { success: Boolean! error: MutationError }
# User: xboxSyncedAt, playStationSyncedAt, playStationOnlineId (null unless the viewer is that user)
# Query: xboxSyncPreview, playStationSyncPreview
# Mutation: syncXboxGames(ids: [String!]!), syncPlayStationGames(ids: [String!]!),
#   startPlayStationLink(onlineId: String!), verifyPlayStationLink, unlinkPlayStation
```

---

## Part A: Spikes

Read-only and local. They decide whether each platform goes ahead. Record what they find in a "Spike results" section at the end of this plan. If a finding contradicts a value pinned here, change that line in the plan and say why in Spike results before building on it.

### Task 1: Xbox spike

**Before it starts (the owner):** register an app in Microsoft Entra for "Personal Microsoft accounts only", with web redirect URIs `http://localhost:4400/callback`, `http://localhost:4000/auth/xbox/return` and `https://api.trophyrooms.org/auth/xbox/return`, and a client secret. Put `XBOX_CLIENT_ID` and `XBOX_CLIENT_SECRET` in the backend `.env`.

**Files:**
- Create: `scripts/try-xbox.ts`

- [ ] **Step 1: Write `scripts/try-xbox.ts`.** It listens on `localhost:4400`, prints Microsoft's authorize URL (`consumers` endpoint, scope `XboxLive.signin`, `prompt=select_account`), and on `/callback` trades the code for a token, then the Xbox user token (`user.auth.xboxlive.com`, `RpsTicket: d=<token>`), then XSTS (`RelyingParty` `http://xboxlive.com`). It prints:
  - the gamertag, and whether `xid` and `uhs` came back (never the XUID itself)
  - the XSTS `NotAfter` lifetime
  - title history: count, types, and five titles with `titleId`, `name`, `type`, `devices`, achievement current and total, and whether product IDs came back
  - which `devices` values the Xbox 360 titles carry
  - one Xbox One or Series title's achievements: count, pages, one achievement's keys, whether `rarity` is there, what a locked secret one's name and description say, and the Gamerscore values seen
  - how many of the played titles Task 4's rule would match in local `trophy_dev` (`Game.searchTitle = normalizeForSearch(name)`, exactly one Game, with a release on a candidate platform), with the unmatched names
- [ ] **Step 2: Run it with the owner signing in.** Run `npx tsx scripts/try-xbox.ts`. **Gate:** if Microsoft refuses the scope or XSTS answers 401, stop Part B's Xbox tasks and bring the error and the options (Partner Center, OpenXBL, skip Xbox) back to the owner.
- [ ] **Step 3: Write Spike results.** Include the match rate and the Gamerscore thresholds Task 10 uses when rarity is missing (pinned until then: 50 or more `GOLD`, 20 or more `SILVER`, otherwise `BRONZE`). If more than one in five played titles is unmatched, note how many IGDB knows by product ID, so the owner can decide on an ID matching follow-up.
- [ ] **Step 4: Commit** `chore(xbox): add a script that tries Xbox sign-in and reads a library`.

### Task 2: PlayStation spike

**Before it starts (the owner):** create a new PlayStation account used only for reading (never their own). Sign in to playstation.com with it, open `https://ca.account.sony.com/api/v1/ssocookie`, and put the `npsso` value in the backend `.env` as `PSN_NPSSO`. On their own account, set trophies to "Anyone" and put any short text in About Me.

**Files:**
- Modify: `package.json` (add `psn-api@2.18.1`)
- Create: `scripts/try-psn.ts`

- [ ] **Step 1: `npm install psn-api@2.18.1`.**
- [ ] **Step 2: Write `scripts/try-psn.ts --online-id <id>`.** It trades `PSN_NPSSO` for tokens and prints:
  - the access and refresh token lifetimes (`expiresIn`, `refreshTokenExpiresIn`)
  - whether `getProfileFromUserName` returns `aboutMe` for that Online ID, and its text (the owner's own)
  - the title count, platform split, and five titles with `npCommunicationId`, `trophyTitleName`, `trophyTitlePlatform`, `npServiceName`, earned counts and `lastUpdatedDateTime`
  - for one PS4 and one PS5 title: the groups, the trophy count, what a hidden trophy's name and detail say, and the earned trophies with dates
  - the error psn-api throws for a private trophy list (the owner sets theirs to private for one run)
  - the match rate against `trophy_dev`, as in Task 1
- [ ] **Step 3: Run it.** **Gate:** if About Me isn't readable for the owner's account, stop Part C and bring it back to the owner. Linking needs another proof then.
- [ ] **Step 4: Write Spike results, then commit** `chore(psn): add psn-api and a script that reads a PlayStation profile and trophies`.

---

## Part B: Shared core

If Task 1's gate stopped Xbox, Task 3 becomes `4_psn_sync` with `ExternalAchievement` and Task 15's columns, and Part B's types use the PlayStation names from the start.

### Task 3: Schema and migration `4_xbox_sync`

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/4_xbox_sync/migration.sql`

**Interfaces:**
- Produces: `enum ExternalSource { XBOX PSN }`; `model ExternalAchievement { id String @id @default(cuid()); achievement Achievement @relation(onDelete: Cascade); achievementId String; source ExternalSource; externalId String; createdAt DateTime @default(now()); @@unique([achievementId, source, externalId]); @@index([source, externalId]) }`; `Achievement.externalIds ExternalAchievement[]`; `User.xboxSyncedAt DateTime?`; `Run.xboxTitleId String?`. Comment `externalId`: `<titleId>:<achievementId>` for Xbox, `<npCommunicationId>:<trophyId>` for PlayStation. Comment `Run.xboxTitleId` like `steamAppId`.

- [ ] **Step 1: Add the model, enum and fields.**
- [ ] **Step 2: Reset `trophy_test` and apply the existing migrations.** Expected: `0_baseline` to `3_steam_synced_at` applied.
- [ ] **Step 3: Generate the SQL against `trophy_test`, no shadow database:** `npx prisma migrate diff --from-url postgresql://postgres@127.0.0.1:5499/trophy_test --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/4_xbox_sync/migration.sql`. Expected: one enum, one table with its index, unique index and foreign key, two `ADD COLUMN`s. Use the next free number if another session added `4_` meanwhile.
- [ ] **Step 4: Append the RLS lines** as `1_moderation` does: `ALTER TABLE "ExternalAchievement" ENABLE ROW LEVEL SECURITY;` and the guarded `REVOKE ALL ... FROM anon` and `FROM authenticated`.
- [ ] **Step 5: Apply, then check for drift.** Rerun the diff with `--exit-code`. Expected: `No difference detected`. Then `scripts/verify-baseline.ts`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(schema): add external achievement IDs and Xbox sync columns`.

### Task 4: Store and title matching

**Files:**
- Create: `src/lib/console-sync/store.ts`, `src/lib/console-sync/match.ts`
- Test: `scripts/verify-console-sync.ts` (new; header like `verify-steam-sync.ts`)

**Interfaces:**
- Produces, in `store.ts`:
  - `type ConsoleSource = "xbox" | "psn"`
  - `interface ConsoleEntry { id: string; name: string; releaseId: string; lastPlayedAt: string | null; earned: number; total: number; npServiceName?: "trophy" | "trophy2" }`
  - `interface ConsoleStore { savePreview(source, userId, entries): Promise<void>; loadPreview(source, userId): Promise<ConsoleEntry[] | null>; lastSyncs(source, userId): Promise<Map<string, number>>; markSynced(source, userId, id, at: Date): Promise<void> }`
  - `redisConsoleStore(): ConsoleStore | null` with keys `<source>-sync:preview:<userId>` (15 minutes) and `<source>-sync:last:<userId>` (90 days), and `memoryConsoleStore(): ConsoleStore`
  - `type PreviewGame = Omit<ConsoleEntry, "npServiceName"> & { synced: boolean; playedSinceSync: boolean }`
  - `previewGames(store, source, userId, entries: ConsoleEntry[]): Promise<PreviewGame[]>`: saves the preview, then flags each entry. `synced` means its ID is in the last-sync hash. `playedSinceSync` means synced and last played after that time.
- Produces, in `match.ts`:
  - `const XBOX_PLATFORMS: Array<[device: string, slug: string]>` = `XboxSeries`→`xbox-series`, `XboxOne`→`xbox-one`, `PC`→`pc`
  - `const PSN_PLATFORMS` = `PS5`→`ps5`, `PS4`→`ps4`, `PS3`→`ps3`, `PSVITA`→`vita`
  - `matchTitles(db, titles: Array<{ id: string; name: string; platforms: string[] }>): Promise<Map<string, string>>`: title ID → release ID. `platforms` are slugs in candidate order.

- [ ] **Step 1: Write the failing checks.**
  - `store round-trips per source`: a preview saved for `xbox` isn't loaded for `psn`; `markSynced` then `lastSyncs` gives the epoch ms.
  - `previewGames flags`: an unsynced entry, a synced one played before its sync, and a synced one played after it.
  - `match: one Game wins`: "Halo Infinite™" matches the Game "Halo Infinite", and the release is the default Edition's on the first candidate platform that has one.
  - `match: candidate order`: a Game with `xbox-one` and `xbox-series` releases, title platforms `["xbox-series", "xbox-one"]`, gives the `xbox-series` release.
  - `match: never guess`: two Games with the same `searchTitle` give no match. A Game with no release on any candidate platform gives no match. A title with no platforms gives no match.
- [ ] **Step 2: Run it.** Expected: fails on the missing modules.
- [ ] **Step 3: Implement both files.** `matchTitles` runs one query for Games whose `searchTitle` is in the set of `normalizeForSearch(name)`, with their releases on the candidate slugs ordered as Steam orders them (`edition.isDefault` desc, `createdAt` asc).
- [ ] **Step 4: Run it.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(sync): add a preview store and title matching for console sync`.

### Task 5: Lists through `ExternalAchievement`

**Files:**
- Create: `src/lib/console-sync/lists.ts`
- Modify: `src/lib/steam/sync.ts` (export `lockRelease`)
- Test: `scripts/verify-console-sync.ts`

**Interfaces:**
- Consumes: `lockRelease(tx, releaseId)` from `steam/sync.ts`, `matchByTitle` and `listTitles` from `steam/rules.ts` (pass `{ apiName: externalId, displayName: title }`).
- Produces:
  - `interface ExternalAchievementInput { externalId: string; title: string; description: string | null; iconUrl: string | null; tier: AchievementTier }`
  - `interface ExternalList { title: string; countsTowardTrophy: boolean; achievements: ExternalAchievementInput[] }`
  - `knownExternalIds(db, source: ExternalSource, releaseId: string): Promise<Set<string>>`: IDs with a row on an achievement in an OFFICIAL list linked to the release.
  - `ensureExternalLists(db: PrismaClient, source: ExternalSource, release: { id: string; gameId: string; platformName: string }, lists: ExternalList[]): Promise<void>`

`ensureExternalLists`, under `lockRelease` for the whole call (one lock for Steam and both consoles, since Xbox can land on a `pc` release), for each incoming list in order:
- All its IDs known: skip.
- None known: take our non-Platinum achievements in OFFICIAL lists linked to the release that have no row of this source yet, ordered as Steam orders them. Match the incoming non-Platinum ones by title. If `matched * 2 >= incoming` and incoming isn't empty, write a row per match and log the unmatched. Otherwise create the list with every achievement (Platinum included), titles from `listTitles`, and a row each. If the Game already has a list with that title, the new list's title gets ` (<platformName>)`.
- Some known: if a sync-created list (`createdByUserId` null, the same title or that title with the platform suffix, linked to the release) holds them, append the unknown ones with deduplicated titles and rows. Otherwise log them.

- [ ] **Step 1: Write the failing checks.**
  - `lists: create`: an empty release gets "Xbox Achievements", OFFICIAL, PUBLIC, gating, no creator, linked only to it, with one `XBOX` row per achievement. Two achievements with the same title get distinct titles.
  - `lists: PlayStation groups`: a gating "PlayStation Trophies" with its PLATINUM achievement, and a DLC group list with `countsTowardTrophy` false.
  - `lists: map`: a curated list matching 3 of 4 titles gets 3 rows and no new list. Matching 1 of 4 creates a list.
  - `lists: Platinum never mapped`: an incoming achievement titled like our Platinum gets no row on it.
  - `lists: append`: a second call with one new ID adds it to the sync-created list. On a mapped curated list it only logs.
  - `lists: title suffix`: a second release of the same Game gets "PlayStation Trophies (PlayStation 5)".
  - `lists: cross-gen` (Review Focus 4): a curated list linked to a PS4 and a PS5 release gets rows for both communication IDs and no new list.
  - `lists: Steam list reused` (Review Focus 5): a `pc` release with a Steam list maps Xbox's matching achievements onto it.
  - `lists: concurrent`: two calls at once on an empty release make one list.
- [ ] **Step 2: Run it.** Expected: the new checks fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it, plus `verify-steam-sync.ts`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(sync): create or map console lists through external achievement IDs`.

### Task 6: Import, batch loop and feed

**Files:**
- Create: `src/lib/console-sync/import.ts`
- Modify: `src/schema/queries/activity.ts`
- Test: `scripts/verify-console-sync.ts`

**Interfaces:**
- Produces:
  - `consoleStatusFor(lastPlayedAt: Date | null, now: Date): RunStatus`: `PLAYING` within 14 days, else `PAUSED`
  - `type RunTag = { xboxTitleId: string }`. Task 15 adds `| { psnCommunicationId: string }` once the column exists.
  - `interface Unlock { externalId: string; unlockedAt: Date | null }`
  - `importConsoleTitle(db, userId: string, input: { source: ExternalSource; releaseId: string; lastPlayedAt: Date | null; tag: RunTag; unlocks: Unlock[] }, now?: Date): Promise<{ runId: string; ticked: number; trophyEarned: boolean }>`. In one transaction holding `lockRelease`: the user's latest run of the release whatever its copy, left as it is; else a new run with no copy, device the release's platform, method `NATIVE`, the status above and the tag. Then ticks as Steam does them, found through `ExternalAchievement` within lists linked to the release, `notPlatinum`, then `settleRun` with the last gating unlock.
  - `interface SyncGameResult { id: string; runId: string | null; ticked: number; trophyEarned: boolean; error: string | null }`
  - `runConsoleBatch(db, store: ConsoleStore, source: ConsoleSource, userId: string, ids: string[], opts: { refresh: string; syncedAtField: "xboxSyncedAt"; importOne(entry: ConsoleEntry): Promise<Omit<SyncGameResult, "id" | "error">>; errorFor(error: unknown): { message: string; stopsBatch: boolean } }): Promise<{ error: MutationError } | { games: SyncGameResult[] }>`. Deduplicates IDs, refuses 0 or over 10 (`Pick between 1 and 10 games.`) and IDs missing from the preview (`opts.refresh`). Imports one at a time. A failure takes `errorFor`'s message, and when `stopsBatch` every later game gets the same message unimported. Marks each success in the store, and sets the user's field when at least one succeeded.
- Modify: the feed's started entries add `xboxTitleId: null` (and `psnCommunicationId: null` in Task 15).

- [ ] **Step 1: Write the failing checks.**
  - `import: new run`: no copy, device = release platform, `NATIVE`, tag set, `PLAYING` for 3 days ago, `PAUSED` for 20.
  - `import: existing run`: the latest run is reused whatever its copy, and its status and copy don't change.
  - `import: ticks`: dated by unlock, Platinum never ticked, a second import ticks 0, the trophy is dated at the last gating unlock, and ticks in a non-gating list earn no trophy.
  - `batch: limits`: 0 and 11 IDs refused, an ID not in the preview refused with the refresh copy, a repeated ID imported once.
  - `batch: one failure`: the failing game has its error and the others import. A `stopsBatch` failure gives every later game that message and imports none of them.
  - `batch: synced at`: set when one game succeeded, untouched when all failed.
  - `feed`: a run with `xboxTitleId` isn't a started entry.
- [ ] **Step 2: Run it.** Expected: the new checks fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: all pass.
- [ ] **Step 5: Add `verify-console-sync` to `.github/workflows/ci.yml` beside `verify-steam-sync`, then commit** `feat(sync): import console titles as runs with their unlocks ticked`.

---

## Part C: Xbox

### Task 7: Xbox tokens

**Files:**
- Create: `src/lib/xbox/auth.ts`
- Test: `scripts/verify-xbox-bridge.ts` (new)

**Interfaces:**
- Produces:
  - `interface XboxToken { xuid: string; gamertag: string; uhs: string; xsts: string; expiresAt: string }`
  - `microsoftAuthorizeUrl(opts: { clientId: string; redirectUri: string; state: string; selectAccount: boolean }): URL`: the `consumers` endpoint, scope `XboxLive.signin`
  - `xboxTokenFromMicrosoftCode(code: string, redirectUri: string): Promise<XboxToken>`: the three exchanges, reading `XBOX_CLIENT_ID` and `XBOX_CLIENT_SECRET`
  - `parseXsts(body: unknown): Omit<XboxToken, "expiresAt"> & { notAfter: Date }`
  - `class XboxAccountError extends Error { reason: "NO_XBOX_PROFILE" | "CHILD_ACCOUNT" }`, from XSTS `XErr` 2148916233 and 2148916238
  - `setXboxAuthTransport(fetchLike | null)` for checks
  - `saveXboxToken(redis, token)` and `loadXboxToken(redis, xuid): Promise<XboxToken | null>`, key `xbox-token:<xuid>`, TTL the lesser of an hour and `NotAfter`

- [ ] **Step 1: Write the failing checks:** `parseXsts` reads `xid`, `gtg`, `uhs` and `NotAfter` from a recorded body (from Task 1, with the IDs replaced). Both `XErr` values give `XboxAccountError` with the right reason, through a fake transport. The authorize URL has the scope, the `consumers` host and `prompt=select_account` only when asked.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: pass. **Commit** `feat(xbox): trade a Microsoft sign-in for Xbox tokens`.

### Task 8: Xbox bridge

**Files:**
- Create: `src/lib/bridge-helpers.ts`, `src/lib/xbox-bridge.ts`
- Modify: `src/lib/steam-bridge.ts`, `src/server.ts`, `scripts/verify-steam-bridge.ts` (import path), `.env.example`
- Test: `scripts/verify-xbox-bridge.ts`

**Interfaces:**
- Produces: `bridge-helpers.ts` holds `take`, `randomToken`, `redirect`, `json`, `oauthError`, `sameSecret`, `pkceMatches`, `readClientSecret`, moved from `steam-bridge.ts` unchanged.
- Produces: `handleXboxBridge(request: Request, url: URL): Promise<Response | null>` with the spec's routes. Config: `XBOX_CLIENT_ID`, `XBOX_CLIENT_SECRET`, `XBOX_BRIDGE_CLIENT_SECRET`, `API_PUBLIC_URL`, `SUPABASE_URL`, `FRONTEND_URL`, Redis. Microsoft redirects to `${API_PUBLIC_URL}/auth/xbox/return`, with the flow ID as `state`.
- Produces, for checks: `readAuthorizeRequest(query: URLSearchParams, callback: string): { state: string; codeChallenge: string } | null` and `connectTarget(returnTo: string | null, frontendUrl: string, error?: string): URL | null` (`web` → `<FRONTEND_URL>/sync/xbox`, `ios` → `trophyrooms://xbox-sync`, anything else null, an error as `?error=no_xbox_profile|child_account|cancelled`).
- `/auth/xbox/return` saves the token for every flow. A Supabase flow's grant carries `{ xuid, gamertag, picture, codeChallenge }`, with the picture read from `profile.xboxlive.com` (`GameDisplayPicRaw`) and dropped if that call fails. `XboxAccountError` and a cancel send `access_denied` with "Your Microsoft account has no Xbox profile." or "Xbox needs a parent’s permission for this account." to Supabase, or the error code to the connect target.
- `server.ts`: the bridge plugin tries Steam's handler, then Xbox's.

- [ ] **Step 1: Write the failing checks:** `readAuthorizeRequest` refuses a wrong client, a redirect that isn't Supabase's callback, a missing state and a non-S256 challenge. `connectTarget` accepts only `web` and `ios`. Unknown routes give null.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Move the helpers, then write the Xbox bridge.** Add the three Xbox names, without values, to `.env.example`.
- [ ] **Step 4: Run `verify-xbox-bridge.ts` and `verify-steam-bridge.ts`.** Expected: both pass. **Commit** twice: `refactor: share the OAuth bridge helpers` and `feat(xbox): add the Xbox sign-in bridge for Supabase`.

### Task 9: Xbox API and identity

**Files:**
- Create: `src/lib/xbox/api.ts`
- Modify: `src/lib/supabase.ts`
- Test: `scripts/verify-xbox-sync.ts` (new)

**Interfaces:**
- Produces:
  - `interface XboxTitle { titleId: string; name: string; type: string; devices: string[]; lastPlayedAt: Date | null; earned: number; total: number }`
  - `interface XboxAchievement { id: string; name: string; description: string | null; iconUrl: string | null; achieved: boolean; unlockedAt: Date | null; gamerscore: number; rarityPercent: number | null }`
  - `interface XboxApi { titleHistory(token: XboxToken): Promise<XboxTitle[]>; achievements(token: XboxToken, titleId: string): Promise<XboxAchievement[]> }`, `xboxApi`, `setXboxTransport(fetchLike | null)`
  - `class XboxApiError extends Error { status: number }`. Messages start "Xbox ".
  - In `supabase.ts`: `xuidFromIdentities(identities)` (provider `custom:xbox`, `sub` all digits) and `xuidFor(supabaseId): Promise<string | null>`, sharing the admin-user fetch with `steamIdFor`
- Calls: contract version 2, `Authorization: XBL3.0 x=<uhs>;<xsts>`, `Accept-Language: en-US`, 10 second timeouts. Achievements follow `pagingInfo.continuationToken`.

- [ ] **Step 1: Write the failing checks** with recorded bodies from Task 1: title history parses, achievements parse across two pages, `achieved` is `progressState === "Achieved"`, a missing rarity is null, a 401 throws `XboxApiError` with status 401. `xuidFromIdentities` reads `custom:xbox` and ignores `custom:steam`.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: pass. **Commit** `feat(xbox): read Xbox title history and achievements`.

### Task 10: Xbox preview, sync and GraphQL

**Files:**
- Create: `src/lib/xbox/sync.ts`, `src/schema/types/console-sync.ts`, `src/schema/queries/xbox.ts`, `src/schema/mutations/xbox.ts`
- Modify: `src/schema/types/user.ts`, the query and mutation index files, `schema.graphql`, `src/generated/pothos-types.ts`
- Test: `scripts/verify-xbox-sync.ts`

**Interfaces:**
- Produces:
  - `interface XboxSyncDeps { xbox: XboxApi; xuidFor(supabaseId: string): Promise<string | null>; loadToken(xuid: string): Promise<XboxToken | null>; store: ConsoleStore }`, `setXboxSyncDeps(deps | null)`, `xboxSyncDeps(): XboxSyncDeps | null` (Redis, else in-memory outside production)
  - `previewXbox(db, deps, user): Promise<{ status: "READY" | "NOT_CONNECTED" | "NEEDS_AUTHORIZATION" | "NO_GAMES"; games: PreviewGame[]; unmatched: Array<{ id: string; name: string }> }>`. Only `type === "Game"`. Platforms from `devices` through `XBOX_PLATFORMS`, then `matchTitles`, then `previewGames`. Games sort by last played, newest first, and unmatched ones by name. A 401 gives `NEEDS_AUTHORIZATION`.
  - `syncXbox(db, deps, user, ids: string[])`: `runConsoleBatch` for `xbox`. `importOne` reads the achievements, builds one `ExternalList` ("Xbox Achievements", gating, external IDs `<titleId>:<id>`, tier `tierFor(rarityPercent)` when present, else the Gamerscore thresholds from Spike results), calls `ensureExternalLists` when any ID is unknown, then `importConsoleTitle` with the achieved unlocks. A 401 gives "Sign in with Xbox again to sync." and stops the batch. Other Xbox errors give "Xbox didn’t answer for this game. Try again in a few minutes." No identity: "Connect Xbox first." Refresh: "Open Xbox sync again to refresh your games."
  - GraphQL as the contract, resolvers shaped like Steam's. `xboxSyncedAt` returns null unless the viewer is the user.

- [ ] **Step 1: Write the failing checks.**
  - `preview: states`: no identity, no token, a token saved under another XUID (still `NEEDS_AUTHORIZATION`), an empty history, a 401.
  - `preview: ready`: apps and DLC are left out, a 360-only title is unmatched, a synced title played since then is flagged.
  - `sync: one title`: creates the list with rarity tiers, ticks the achieved ones dated `timeUnlocked`, tags the run, and sets `xboxSyncedAt`.
  - `sync: Gamerscore tiers` when rarity is missing.
  - `sync: token expires mid-batch` (Review Focus 1): game 1 imports, game 2 gets the sign-in message, game 3 isn't attempted.
  - `graphql`: `xboxSyncPreview` signed out is refused, and `xboxSyncedAt` is null for another viewer.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement, then run `scripts/print-schema.ts`.**
- [ ] **Step 4: Run it.** Expected: pass. **Commit** `feat(xbox): preview and sync Xbox games through GraphQL`.

### Task 11: Provider script, CI and a real local sync

**Files:**
- Create: `scripts/lib/supabase-provider.ts`, `scripts/xbox-provider.ts`
- Modify: `scripts/steam-provider.ts`, `scripts/try-xbox.ts`, `.github/workflows/ci.yml`

- [ ] **Step 1: Move the body of `steam-provider.ts` into `syncCustomProvider(wanted, push: boolean)`.** `steam-provider.ts` keeps its config and calls it. `xbox-provider.ts` does the same for `custom:xbox` (name "Xbox", `/auth/xbox/*`, `XBOX_BRIDGE_CLIENT_SECRET`, PKCE, `email_optional`). Run `npx tsx scripts/steam-provider.ts` without `--push`. Expected: no difference from live.
- [ ] **Step 2: Add `verify-xbox-sync` and `verify-xbox-bridge` to CI.**
- [ ] **Step 3: Add `--sync <email>` to `try-xbox.ts`:** after sign-in, run `previewXbox` and `syncXbox` for that user in local `trophy_dev`, ten titles at a time, and print the summary. Run it for the owner. Expected: their played games import with ticks, and the counts match Xbox's.
- [ ] **Step 4: Commit** twice: `refactor: share the Supabase provider script` and `feat(xbox): register the Xbox provider and run its checks in CI`.

### Task 12: Ship Xbox's backend

- [ ] **Step 1: Ask the owner for their OK to apply `4_xbox_sync` to production.** Show the SQL. Stop until they say yes.
- [ ] **Step 2: Ask the owner to set `XBOX_CLIENT_ID`, `XBOX_CLIENT_SECRET` and `XBOX_BRIDGE_CLIENT_SECRET` on Railway**, and the bridge secret in the backend `.env`. Wait until they confirm.
- [ ] **Step 3: Back up, then migrate within the hour:** `~/.claude/bin/db-backup .env.production.local DIRECT_URL`, then `DB_BACKUP=<path> node --env-file=.env.production.local node_modules/.bin/prisma migrate deploy`. Expected: `4_xbox_sync` applied.
- [ ] **Step 4: Rebase `console-sync` onto `origin/main`, rerun lint, build and the verify scripts, then `git push origin console-sync:main`.** Expected: Railway's deploy succeeds.
- [ ] **Step 5: Run `npx tsx scripts/xbox-provider.ts --push`.** Expected: `custom:xbox` created, and the script's compare shows no difference.
- [ ] **Step 6: Smoke test:** `{ me { id xboxSyncedAt } }` with no token gives `me: null` and no validation error, and `GET /auth/xbox/connect?return=web` redirects to `login.microsoftonline.com`.

### Task 13: Xbox on the web

**Files** (in `trophy-rooms-web`): the sign-in and sign-up pages, `src/app/account/page.tsx`, `src/app/sync/page.tsx`, new `src/app/sync/xbox/page.tsx`, `src/lib/routes.ts`, `src/graphql/queries.ts`, `src/graphql/mutations.ts`, `src/app/privacy/page.tsx`.

- [ ] **Step 1: "Continue with Xbox" on sign-in and sign-up, and Xbox in the account page's connections, as Steam does it with `custom:xbox`.** Follow Microsoft's branding rules for the button. Use no Xbox logo unless they allow it.
- [ ] **Step 2: An Xbox row on the Sync page** with its state and "Last synced".
- [ ] **Step 3: `/sync/xbox`, built like `/sync/steam`.** `NEEDS_AUTHORIZATION` shows "Sign in with Xbox as <gamertag> to sync." (the gamertag from the identity) and a button to `<API>/auth/xbox/connect?return=web`. An `?error=` shows its message. Refused batches rerun the preview. Skeleton, progress and summary as on Steam's page. Add `xbox` to the sync route pattern.
- [ ] **Step 4: Add the spec's Xbox lines to `/privacy`**, with Microsoft in the third-party list.
- [ ] **Step 5: Lint, build, an owner sync on `localhost:3000`, then commit and push** per that repo's `CLAUDE.md`.

### Task 14: Xbox on iOS

**Files** (in `trophy-rooms-ios`): `Network/AuthManager.swift`, `Views/AuthView.swift`, `Views/AccountView.swift`, `Views/SyncView.swift`, new `Network/XboxSyncAPI.swift`, `ViewModels/XboxSyncViewModel.swift`, `Views/XboxSyncView.swift`.

- [ ] **Step 1: Generalize `steamURL(from:linking:)` to take the provider, and add `xboxProvider = "custom:xbox"`, sign-in and linking.** Steam's behavior stays the same.
- [ ] **Step 2: Xbox on the auth sheet, in account connections and on the Sync screen.**
- [ ] **Step 3: `XboxSyncView`, built like `SteamSyncView`.** `NEEDS_AUTHORIZATION` opens `<API>/auth/xbox/connect?return=ios` in `ASWebAuthenticationSession` with callback scheme `trophyrooms`, then reloads the preview.
- [ ] **Step 4: Typecheck, then hold the commits until the owner checks on their phone.**

---

## Part D: PlayStation

### Task 15: Schema and migration `5_psn_sync`

**Files:** `prisma/schema.prisma`, `prisma/migrations/5_psn_sync/migration.sql`, `src/schema/queries/activity.ts`

**Interfaces:**
- Produces: `User.psnAccountId String? @unique`, `User.psnOnlineId String?`, `User.psnSyncedAt DateTime?`, `Run.psnCommunicationId String?`.

- [ ] **Step 1: Add the fields, then generate, apply and check drift as in Task 3.** Expected: four `ADD COLUMN`s and one unique index.
- [ ] **Step 2: Widen `RunTag` with `{ psnCommunicationId: string }` and `syncedAtField` with `"psnSyncedAt"`. Add `psnCommunicationId: null` to the feed's started entries, with a `verify-console-sync` check.** Expected: pass.
- [ ] **Step 3: Commit** `feat(schema): add PlayStation link and sync columns`.

### Task 16: PlayStation client

**Files:**
- Create: `src/lib/psn/api.ts`, `scripts/check-psn-account.ts`
- Modify: `.env.example`
- Test: `scripts/verify-psn-sync.ts` (new)

**Interfaces:**
- Produces:
  - `interface PsnTitle { npCommunicationId: string; name: string; platforms: string[]; npServiceName: "trophy" | "trophy2"; lastPlayedAt: Date | null; earned: number; total: number }` (`earned` and `total` from `earnedTrophies` and `definedTrophies`, summed)
  - `interface PsnTrophy { trophyId: number; groupId: string; name: string; detail: string | null; iconUrl: string | null; type: "bronze" | "silver" | "gold" | "platinum" }`
  - `interface PsnApi { profileByOnlineId(onlineId): Promise<{ accountId: string; onlineId: string; aboutMe: string } | null>; profileByAccountId(accountId): Promise<{ onlineId: string; aboutMe: string } | null>; titles(accountId): Promise<PsnTitle[] | "PRIVATE">; groups(id, service): Promise<Array<{ groupId: string; name: string }>>; trophies(id, service): Promise<PsnTrophy[]>; earned(accountId, id, service): Promise<Array<{ trophyId: number; earned: boolean; earnedAt: Date | null }>> }` and `psnApi`
  - `class PsnUnavailableError extends Error`, `class PsnBusyError extends Error` (Sony's 429)
- Our account's tokens live in Redis at `psn-reader:tokens` (in memory without Redis), refreshed before they expire. A failed refresh trades `PSN_NPSSO` again. If that fails too, log an error and throw `PsnUnavailableError`.
- Calls run one at a time through a promise queue. `shortcut: one queue per process, fine with one Railway replica; share it through Redis if we scale out`.
- `titles` pages 800 at a time and maps Sony's private-list error (the one Task 2 recorded) to `"PRIVATE"`.

- [ ] **Step 1: Write the failing checks** with a fake psn-api module: the title mapping, `"PRIVATE"`, a 429 as `PsnBusyError`, a failed NPSSO exchange as `PsnUnavailableError`, and two calls at once running one after the other.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement. `check-psn-account.ts [--online-id <id>]` prints whether the account works, the token lifetimes and whether the profile reads.** Add `PSN_NPSSO`, without a value, to `.env.example`.
- [ ] **Step 4: Run the checks, and `check-psn-account.ts` against the real account.** Expected: pass, and "works". **Commit** `feat(psn): read PlayStation profiles and trophies with our account`.

### Task 17: Linking

**Files:**
- Create: `src/lib/psn/link.ts`, `src/schema/mutations/playstation.ts`
- Modify: `src/schema/types/console-sync.ts`, `src/schema/types/user.ts`, the mutation index, `schema.graphql`, `src/generated/pothos-types.ts`
- Test: `scripts/verify-psn-sync.ts`

**Interfaces:**
- Produces:
  - `interface LinkStore { load(userId): Promise<PendingLink | null>; save(userId, link: PendingLink): Promise<void>; drop(userId): Promise<void> }` with Redis (`psn-link:<userId>`, 30 minutes) and memory versions. `PendingLink = { accountId: string; onlineId: string; code: string; checks: number }`.
  - `startPlayStationLink(db, deps, user, onlineId): Promise<{ error: MutationError } | { code: string; onlineId: string }>`. The code is `TR-` plus 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, drawn with `crypto.randomInt`. A new start replaces the pending one.
  - `verifyPlayStationLink(db, deps, user)` and `unlinkPlayStation(db, user)`
- Copy: "Enter your PlayStation Online ID." (fails `^[A-Za-z][A-Za-z0-9_-]{2,15}$`), "Couldn’t find that PlayStation Online ID.", "That PlayStation account is already linked to another Trophy Rooms account.", "Your code expired. Start linking again.", "Too many checks. Start linking again.", "Couldn’t find the code in your About Me. Save it on PlayStation, then check again in a minute."
- Verify: no pending link gives the expired copy. Ten checks used gives "Too many checks" and drops the link. Otherwise it counts the check, reads the profile by account ID, and matches the code case-insensitively. A match saves both fields and drops the link. A unique violation (P2002) gives the "already linked" copy.
- GraphQL: the three mutations and `playStationOnlineId`, which returns null unless the viewer is the user.

- [ ] **Step 1: Write the failing checks:** a bad format, an unknown ID, an account linked to someone else, the code's format, a wrong code, an expired code, an 11th check refused, success, the race (Review Focus 2: two users both pass the About Me check and the second gets the "already linked" copy), unlink keeping runs, and `playStationOnlineId` hidden from others.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: pass. **Commit** `feat(psn): link a PlayStation account with an About Me code`.

### Task 18: PlayStation preview, sync and GraphQL

**Files:**
- Create: `src/lib/psn/sync.ts`, `src/schema/queries/playstation.ts`
- Modify: `src/schema/mutations/playstation.ts`, `src/schema/types/console-sync.ts`, `src/schema/types/user.ts`, the query index, `schema.graphql`, `src/generated/pothos-types.ts`
- Test: `scripts/verify-psn-sync.ts`

**Interfaces:**
- Produces: `PsnSyncDeps { psn: PsnApi; store: ConsoleStore; links: LinkStore }` with setter and getter as Xbox's. `previewPlayStation(db, deps, user)` and `syncPlayStation(db, deps, user, ids)`.
- Preview: `NOT_LINKED` without `psnAccountId`, `PRIVATE`, `UNAVAILABLE` on `PsnUnavailableError`, `NO_GAMES`, else `READY`. Platforms come from `trophyTitlePlatform` through `PSN_PLATFORMS`, and titles on other platforms are left out. Then `matchTitles` and `previewGames`, sorted as Xbox's.
- Sync: reads the profile once per batch and updates `psnOnlineId` if it changed. For each title it reads `earned` first, and reads groups and trophies only when an ID is unknown. Lists as in Global Constraints, with external IDs `<npCommunicationId>:<trophyId>` and tiers from the trophy type. Unlocks are earned non-Platinum trophies.
- Errors: `PsnBusyError` gives "PlayStation is busy right now. Try again in a few minutes." and stops the batch. `PsnUnavailableError` gives "PlayStation sync isn’t available right now." and stops the batch. Any other error gives "Couldn’t import this game." Not linked: "Link PlayStation first." Refresh: "Open PlayStation sync again to refresh your games."
- GraphQL: `playStationSyncPreview`, `syncPlayStationGames`, `playStationSyncedAt` (null unless the viewer is the user).

- [ ] **Step 1: Write the failing checks:** each preview state, the platform filter, a PS5 title with a DLC group (a gating base list with a Platinum that's never ticked, and a non-gating DLC list), mapping onto a curated PSN list by title, no group or trophy calls when every ID is known, the Online ID refresh (Review Focus 3), a busy error stopping the batch, `psnSyncedAt` and the run's tag.
- [ ] **Step 2: Run it.** Expected: fails.
- [ ] **Step 3: Implement, then run `scripts/print-schema.ts`.**
- [ ] **Step 4: Run it.** Expected: pass. **Commit** `feat(psn): preview and sync PlayStation games through GraphQL`.

### Task 19: CI and a real local sync

- [ ] **Step 1: Add `verify-psn-sync` to CI.**
- [ ] **Step 2: Add `--sync <email>` to `try-psn.ts`:** link the owner's account in `trophy_dev` from their Online ID (the About Me code is checked for real), then preview and sync ten titles at a time. Run it. Expected: their games import, and trophy counts match Sony's.
- [ ] **Step 3: Commit** `feat(psn): run PlayStation sync checks in CI`.

### Task 20: Ship PlayStation's backend

- [ ] **Step 1: Ask the owner for their OK to apply `5_psn_sync`.** Show the SQL, and remind them that Sony may ban our reading account. Stop until they say yes.
- [ ] **Step 2: Ask the owner to set `PSN_NPSSO` on Railway.** Wait until they confirm.
- [ ] **Step 3: Back up and migrate as in Task 12.** Expected: `5_psn_sync` applied.
- [ ] **Step 4: Rebase, rerun checks, push, and wait for Railway.** Expected: deploy succeeds.
- [ ] **Step 5: Smoke test:** `{ me { id playStationOnlineId } }` with no token gives `me: null` and no validation error.

### Task 21: PlayStation on the web

**Files** (in `trophy-rooms-web`): `src/app/sync/page.tsx`, new `src/app/sync/playstation/page.tsx`, `src/lib/routes.ts`, `src/graphql/queries.ts`, `src/graphql/mutations.ts`, `src/app/privacy/page.tsx`.

- [ ] **Step 1: A PlayStation row on the Sync page.** "Link" when unlinked. When linked: the Online ID, "Last synced", Sync and Unlink.
- [ ] **Step 2: `/sync/playstation`.** Unlinked: an Online ID field, then the code with where to put it ("On PS5: Profile, then Edit profile, then About Me. Or in the PlayStation App.") and a Verify button. Linked: the Steam-style flow. `PRIVATE` says to set trophies to "Anyone" in PlayStation's privacy settings. `UNAVAILABLE` says to try again later. Add `playstation` to the sync route pattern.
- [ ] **Step 3: Add the spec's PlayStation lines to `/privacy`**, with Sony in the third-party list.
- [ ] **Step 4: Lint, build, an owner link and sync on `localhost:3000`, then commit and push.**

### Task 22: PlayStation on iOS

**Files** (in `trophy-rooms-ios`): `Views/SyncView.swift`, new `Network/PlayStationSyncAPI.swift`, `ViewModels/PlayStationSyncViewModel.swift`, `Views/PlayStationSyncView.swift`.

- [ ] **Step 1: The same states and flow as Task 21, in the app's design.**
- [ ] **Step 2: Typecheck, then hold the commits until the owner checks on their phone.**

---

## Self-review notes

- **Spec coverage.**
  - Goals: Xbox sign-in in Tasks 8, 12, 13 and 14; Xbox sync in Tasks 9 and 10; PlayStation link in Task 17; PlayStation sync in Task 18; "Last synced" in Tasks 13, 14, 21 and 22.
  - Anti-goals: no passwords or NPSSO from users (Task 17 links by About Me). Ownership proof in Task 17. Account takeover is ruled out because Supabase links identities, as with Steam (Task 8). The server matches titles (Task 4). Lists never restate one (Task 5).
  - Shared behavior: Tasks 4 to 6.
  - Matching: Task 4. The IGDB ID step is left for a follow-up when Task 1's numbers call for it.
  - Runs and status: Task 6.
  - Schema: Tasks 3 and 15.
  - Contract: Tasks 10, 17 and 18.
  - Privacy: Tasks 13 and 21.
  - Deleting: user rows cascade, Supabase drops the identity, and Redis keys expire. No task is needed.
  - The suspended-user guard wraps the whole schema (`guardSuspendedWrites` in `src/schema/index.ts`), so the new mutations get it with no task.
  - Testing: the verify scripts in Tasks 4 to 10 and 16 to 18, plus CI in Tasks 6, 11 and 19.
  - Build order: Parts A to D.
- **Not covered by a check:** the Redis stores, since CI has no Redis. The real local syncs in Tasks 11 and 19 use them only when Redis is set locally. The live Microsoft and Sony calls are covered by the spikes and the real syncs, not by CI.

## Spike results

### Xbox (Task 1, 2026-12-13)

- **Gate passed.** A new Entra app for personal accounts got `XboxLive.signin` with no Partner Center step. Microsoft's token lasts 1 hour; XSTS lasts 16 hours (we keep it 1).
- **XSTS claims:** `gtg`, `xid`, `uhs`, `agg`, `usr`, `utr`, `prv`, `ugc`.
- **Title history:** 44 titles, all `type` "Game". `devices` included `Win32` (PC games the Xbox app only noticed, no achievements), `Android`, `iOS`, `PC`, `XboxOne`, `XboxSeries`, and `Xbox360` on backward-compatible titles (always with `XboxOne`/`XboxSeries`; no 360-only titles). Product IDs (`productIdsWithDeviceTypes`) came back empty, so IGDB matching by product ID isn't possible from title history.
- **Achievements (contract 2):** no `rarity` field. Gamerscore values 10, 20, 30, 40 and 50. Locked secret achievements still carry a real `description`.
- **Changes made (commits 64bc61c, 7869a42):**
  - Titles with none of `XboxSeries`, `XboxOne`, `PC`, `Xbox360` are left out of the preview (Win32, phone).
  - Any title with `Xbox360` is unmatched, so a backward-compatible game never lands on an Xbox One release.
  - Gamerscore tiers changed from the pinned 50/20 to GOLD 50+, SILVER 30+, else BRONZE, so Bronze stays the most common.
  - Matching walks the title's platforms in order and needs exactly one Game on the first platform that has any (Resident Evil 2's remake over the 1998 original), and retries a name without a trailing platform tag ("FIFA 21 Xbox One").
- **Match rate:** 17 of 32 Xbox and PC titles. 7 of the 15 unmatched are Xbox 360 titles; the rest are a demo, an app hub, and titles the local catalog has under another name or not at all.

### PlayStation (Task 2, 2026-12-13)

- **Reading account:** signs in from its NPSSO. Access tokens last 1 hour, refresh tokens 10 days.
- **Gate passed, with a fix.** About Me is readable for another account, but only through `getProfileFromUserName` (by Online ID). `getProfileFromAccountId` returned the Online ID with About Me empty while the text was set. `verifyPlayStationLink` now reads by Online ID and checks the profile's account ID is still the one the code was issued for (commit below).
- **Titles:** 77 on the owner's account: 69 PS4, 2 PS5, 4 Vita, 2 "PS3,PSVITA,PS4". Services `trophy` (75) and `trophy2` (2). `lastUpdatedDateTime` present on every title.
- **Trophies:** groups come back named (Watch Dogs: base and "Bad Blood"; Alan Wake II: base, "Night Springs", "The Lake House"). Hidden trophies carry their real name and detail. Earned trophies carry dates.
- **Match rate:** 54 of 77, then 59 after matching "<game> Trophies" lists to their game. The rest carry edition names ("The Witcher 3: Wild Hunt – Complete Edition", "Minecraft: PlayStation®4 Edition"), are ambiguous in the local catalog (Resident Evil 2 has two Games on PS4), or aren't in it.
- **Not checked:** the error for a private trophy list (the owner's list is public) and Sony's rate limit. Both are matched by code 2240526 and message text in `src/lib/psn/api.ts`.
