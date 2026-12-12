# Steam Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user with Steam connected preview their Steam library, pick games, and import them as Steam copies and runs with their Steam achievement unlocks ticked, creating a game's Steam list the first time anyone syncs it.

**Architecture:** Each outside system gets its own small module: the Steam Web API (`src/lib/steam/web-api.ts`), Supabase identities (`src/lib/supabase.ts`), IGDB (`src/lib/igdb.ts`) and Redis (`src/lib/steam/store.ts`). `src/lib/steam/sync.ts` ties them together behind a `SyncDeps` object, so the verify script swaps every outside system for a fake. GraphQL exposes one query (preview) and one mutation (sync up to 10 apps per call).

**Tech Stack:** Node.js, TypeScript, Prisma (Postgres), Pothos GraphQL, Redis (ioredis via `getRedis()`), `scripts/verify-*.ts` checks on `trophy_test`.

**Spec:** `docs/superpowers/specs/2026-12-12-steam-sync-design.md` (approved 2026-12-12). Read it first. This plan only adds what the spec leaves to the builder.

## Global Constraints

- Work in a worktree on branch `steam-sync`: `git worktree add ../trophy-rooms-backend-steam-sync -b steam-sync origin/main`, then `npm ci` inside it (its own `node_modules`, never a symlink), and copy the main checkout's `.env` (it points at local `trophy_dev`). Before any script that writes, check that `SELECT current_database()` prints `trophy_dev` or `trophy_test`.
- Never run anything against production except the two commands in Task 12, and only after the owner's explicit OK in that task.
- Don't push to `origin/main` before Task 12 has applied `2_steam_sync` to production. Railway doesn't migrate at start, and code that knows `steamApiName` breaks achievement queries on a database without the column.
- Verify scripts run as: `DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test npx tsx scripts/verify-steam-sync.ts`. Reset first with `scripts/local-db.sh reset trophy_test` and `npx prisma migrate deploy` (same env vars) whenever the schema changed.
- Never print `STEAM_WEB_API_KEY`, `SUPABASE_SECRET_KEY` or a user's SteamID. The key goes in the `x-webapi-key` header, never in a URL.
- New enum values only go in new enums on new fields (`SteamSyncStatus`). Never add a value to an existing enum: shipped iOS builds fail to decode it.
- Steam list values: title `Steam Achievements`, `OFFICIAL`, `PUBLIC`, `countsTowardTrophy` true, `createdByUserId` null, linked to the `pc` Release only, no Platinum entry. Tiers: percent < 10 → `GOLD`, < 35 → `SILVER`, otherwise `BRONZE`.
- Steam Product values: `DIGITAL`, platform `pc`, storefront `Steam`, region `WORLDWIDE`, `createdByUserId` null, name = Steam's app name, holding exactly the one Release.
- Map mode applies when matched ≥ half of Steam's achievements (`matched * 2 >= steam.length`), counting only non-Platinum achievements in `OFFICIAL` lists linked to the release.
- Batch limit 10 app IDs per `syncSteamGames` call. The preview cache lives 15 minutes.
- Every commit: `npm run lint` and `npm run build` pass first. Stacked, conventional messages, no attribution lines.
- No em dashes in any user-facing copy.

## Review Focus

1. **Steam fails for one app mid-batch** (429, 5xx, timeout). That game's result carries an `error`, the other games in the batch still import, and the failed game leaves no half-written copy or run. Pinned in Task 8.
2. **A game with no Steam stats** (`has_community_visible_stats` false). It imports as a copy and run with 0 ticks, and makes no achievement calls. Pinned in Task 10.
3. **The same app ID twice in one call.** It's processed once: one copy, one run. Pinned in Task 8.
4. **Steam renames an achievement after its list exists.** Ticks still land, because mapping is by API name, and the stored title doesn't change. Pinned in Task 9.
5. **Steam's "unlock everything" achievement has the same title as our Platinum** (Elden Ring). It's never mapped onto the Platinum. It's logged as unmatched instead. Pinned in Task 9.

## File Structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/2_steam_sync/migration.sql` | `Achievement.steamApiName`, `Run.steamAppId` |
| `src/lib/trophies.ts` | `settleRun` takes an optional completion date |
| `src/schema/queries/activity.ts` | "started" entries skip runs created by sync |
| `src/lib/steam/web-api.ts` | Steam HTTP and response parsing, swappable transport |
| `src/lib/supabase.ts` | `steamIdFor`: the SteamID from the `custom:steam` identity |
| `src/lib/igdb.ts` | `igdbIdsForSteamApps`: app ID → IGDB game |
| `src/lib/steam/rules.ts` | Pure rules: title keys, tiers, device, status, title matching |
| `src/lib/steam/store.ts` | Preview cache and last-sync times (Redis, plus an in-memory one for checks) |
| `src/lib/steam/sync.ts` | Preview, import, list, ticks; `SyncDeps` |
| `src/schema/types/steam.ts`, `src/schema/queries/steam.ts`, `src/schema/mutations/steam.ts` | GraphQL contract from the spec |
| `scripts/verify-steam-sync.ts` | Every check below, with fakes, on `trophy_test` |
| `scripts/try-steam-sync.ts` | One real sync of the owner into local `trophy_dev` |
| `.github/workflows/ci.yml` | Runs `verify-steam-sync` |

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/2_steam_sync/migration.sql`

**Interfaces:**
- Produces: `Achievement.steamApiName String?` with `@@unique([achievementSetId, steamApiName])`, and `Run.steamAppId Int?`. Comment both: the API name from Steam's schema, and "set when Steam sync created this run; the feed's started entries skip it".

- [ ] **Step 1: Add the two fields to `prisma/schema.prisma`.**
- [ ] **Step 2: Bring `trophy_test` up to the existing migrations.** Run `scripts/local-db.sh reset trophy_test`, then `npx prisma migrate deploy` with the `trophy_test` env vars. Expected: `0_baseline` and `1_moderation` applied.
- [ ] **Step 3: Generate the SQL against `trophy_test` (no shadow database).** Run `npx prisma migrate diff --from-url postgresql://postgres@127.0.0.1:5499/trophy_test --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/2_steam_sync/migration.sql`. Expected: two `ALTER TABLE ... ADD COLUMN` statements and one `CREATE UNIQUE INDEX "Achievement_achievementSetId_steamApiName_key"`, nothing else.
- [ ] **Step 4: Apply and confirm no drift.** Run `npx prisma migrate deploy`, then the same `migrate diff` command with `--exit-code` instead of `--script` (all with the `trophy_test` vars). Expected: `No difference detected`, exit 0.
- [ ] **Step 5: Run `npx tsx scripts/verify-baseline.ts` (trophy_test vars).** Expected: all pass. There are no new tables, so no RLS lines.
- [ ] **Step 6: Commit** `feat(schema): add Steam API names to achievements and a Steam app to runs`.

### Task 2: Completion date option on `settleRun`

**Files:**
- Modify: `src/lib/trophies.ts`
- Test: `scripts/verify-trophy-progress.ts`

**Interfaces:**
- Produces: `settleRun(db: Db, runId: string, options: { unticked?: boolean; completedAt?: Date } = {}): Promise<void>`. `completedAt` is used only when the run becomes complete. Otherwise the current time is used, as today. The doc comment says sync is the only caller that passes it.

- [ ] **Step 1: Add the failing checks to `verify-trophy-progress.ts`.** Use its own `fixture()` and `list()` helpers, with a run whose gating list is fully ticked:

```ts
await settleRun(prisma, run.id, { completedAt: new Date("2020-05-01T00:00:00Z") });
check("settleRun uses the given completion date", (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).completedAt?.toISOString(), "2020-05-01T00:00:00.000Z");
check("the trophy is dated the same", (await prisma.trophy.findFirstOrThrow({ where: { runId: run.id } })).earnedAt.toISOString(), "2020-05-01T00:00:00.000Z");
await settleRun(prisma, run.id, { completedAt: new Date("2021-01-01T00:00:00Z") });
check("a complete run keeps its first date", (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).completedAt?.toISOString(), "2020-05-01T00:00:00.000Z");
```

  Add one check that a second fixture completed without the option gets a `completedAt` within the last minute.
- [ ] **Step 2: Run it.** Expected: the new checks FAIL. The date is today's.
- [ ] **Step 3: Implement the option in `settleRun`.**
- [ ] **Step 4: Run it.** Expected: all pass, including the existing checks.
- [ ] **Step 5: Commit** `feat(trophies): let settleRun take the completion date`.

### Task 3: Feed skips runs created by sync

**Files:**
- Modify: `src/schema/queries/activity.ts` (the `started` query in `runEntries`)
- Create: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Produces: `scripts/verify-steam-sync.ts` with its fixture helpers, which later tasks extend:
  - `pcPlatform()`: the `pc` platform (kind `PC`), created once.
  - `steamDeck()`: `steam-deck` with `hasReleases` false.
  - `pcRelease(igdbId: number, opts?: { defaultEdition?: boolean })`: Game, Edition and a `pc` Release with that `igdbId`.
  - `user()`: a User with a unique `supabaseId`.
  - `resetDatabase()` at the start.

- [ ] **Step 1: Write the failing check.** Make two `PLAYING` runs on one release by two users, one with `steamAppId: 243470`. Query `{ recentRunActivity(limit: 50) { id } }` with `run(null, ...)`:

```ts
const ids = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
check("a manual run's start is in the feed", ids.includes(`run-${manual.id}-started`), true);
check("a run created by sync isn't", ids.includes(`run-${synced.id}-started`), false);
```

- [ ] **Step 2: Run it.** Expected: the second check FAILS.
- [ ] **Step 3: Add `steamAppId: null` to the `started` `where`.**
- [ ] **Step 4: Run it.** Expected: PASS. Also run `verify-discovery.ts` and `verify-moderation.ts` (they cover the feed). Expected: PASS.
- [ ] **Step 5: Commit** `feat(activity): leave runs created by Steam sync out of started entries`.

### Task 4: Steam Web API client

**Files:**
- Create: `src/lib/steam/web-api.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Produces:

```ts
export interface OwnedGame { appId: number; name: string; playtimeMinutes: number; deckMinutes: number; recentMinutes: number; lastPlayedAt: Date | null; hasStats: boolean }
export interface PlayerAchievement { apiName: string; unlockedAt: Date | null } // null when not achieved
export interface SchemaAchievement { apiName: string; displayName: string; description: string | null; iconUrl: string | null; hidden: boolean }
export interface SteamApi {
  ownedGames(steamId: string): Promise<OwnedGame[] | null>; // null when Steam returns no games list (private or empty)
  playerAchievements(steamId: string, appId: number): Promise<PlayerAchievement[]>; // every achievement, locked ones too
  schema(appId: number): Promise<SchemaAchievement[]>; // [] when the app has no achievements
  globalPercentages(appId: number): Promise<Map<string, number>>;
}
export interface SteamTransport { get(path: string, params: Record<string, string>, withKey: boolean): Promise<{ status: number; body: unknown }> }
export function setSteamTransport(next: SteamTransport | null): void; // null restores the real one
export const steamApi: SteamApi;
```

  Paths: `IPlayerService/GetOwnedGames/v1/` (`steamid`, `include_appinfo=1`, `include_played_free_games=1`), `ISteamUserStats/GetPlayerAchievements/v1/` (`steamid`, `appid`), `ISteamUserStats/GetSchemaForGame/v2/` (`appid`, `l=english`), and `ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/` (`gameid`, `withKey` false). The real transport GETs `https://api.steampowered.com/<path>?<params>` with `x-webapi-key` when `withKey`, and `AbortSignal.timeout(10_000)`. Any non-200 status throws `Error("Steam <path> answered <status>")`.

- [ ] **Step 1: Write failing checks with a scripted transport.** Checks, comparing with JSON-serialized results:
  - **`ownedGames`.** Given `{ response: { game_count: 1, games: [{ appid: 243470, name: "Watch_Dogs", playtime_forever: 600, playtime_deck_forever: 400, playtime_2weeks: 30, rtime_last_played: 1700000000, has_community_visible_stats: true }] } }`, it returns `{ appId: 243470, name: "Watch_Dogs", playtimeMinutes: 600, deckMinutes: 400, recentMinutes: 30, lastPlayedAt: new Date(1700000000 * 1000), hasStats: true }`.
  - **Missing fields.** With the deck, 2-week and stats fields missing and `rtime_last_played: 0`, it gives `deckMinutes: 0, recentMinutes: 0, hasStats: false, lastPlayedAt: null`.
  - **No games list.** `{ response: {} }` gives `null`.
  - **`playerAchievements`.** `{ playerstats: { achievements: [{ apiname: "A", achieved: 1, unlocktime: 1600000000 }, { apiname: "B", achieved: 0, unlocktime: 0 }] } }` gives `[{ apiName: "A", unlockedAt: new Date(1600000000000) }, { apiName: "B", unlockedAt: null }]`.
  - **`schema`.** `{ game: { availableGameStats: { achievements: [{ name: "A", displayName: "Alpha", description: "d", hidden: 0, icon: "https://x/a.jpg" }] } } }` gives `[{ apiName: "A", displayName: "Alpha", description: "d", iconUrl: "https://x/a.jpg", hidden: false }]`. `{ game: {} }` gives `[]`.
  - **`globalPercentages`.** `{ achievementpercentages: { achievements: [{ name: "A", percent: "12.5" }] } }` gives a Map of `A → 12.5`, and the transport saw `withKey === false`.
  - **Errors.** A 500 rejects with a message containing `500`.
- [ ] **Step 2: Run it.** Expected: FAIL, because the module doesn't exist.
- [ ] **Step 3: Implement `web-api.ts`.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(steam): add a Steam Web API client for owned games and achievements`.

### Task 5: SteamID and app-to-IGDB lookups

**Files:**
- Modify: `src/lib/supabase.ts`, `src/lib/igdb.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Produces:
  - `steamIdFromIdentities(identities: Array<{ provider: string; identity_data?: { sub?: unknown } }> | undefined): string | null`. It returns `identity_data.sub` of the `custom:steam` identity when it matches `/^\d{17}$/`, else null.
  - `steamIdFor(supabaseId: string): Promise<string | null>`. It does `GET /auth/v1/admin/users/<id>` with `adminHeaders`, and returns null on a non-200.
  - `igdbIdsForSteamApps(appIds: number[]): Promise<Map<number, number>>`. It sends `igdbRequest("external_games", 'fields game, uid; where external_game_source = 1 & uid = ("…","…"); limit 500;')` in chunks of 500, and the first row per uid wins.

- [ ] **Step 1: Write failing checks.**
  - `steamIdFromIdentities([{ provider: "google" }, { provider: "custom:steam", identity_data: { sub: "76561197960287930" } }])` gives `"76561197960287930"`.
  - A `sub` of `"123"` gives `null`, and `undefined` gives `null`.
  - With `setIgdbClock(fakeClock())` and a transport whose `post` returns `[{ game: 119133, uid: "1245620" }, { game: 999, uid: "1245620" }]`, `igdbIdsForSteamApps([1245620])` gives a Map of `1245620 → 119133`, and the posted body contains `external_game_source = 1`.
  - 501 IDs make 2 posts.
  - Reset the transport and clock with `null` afterwards.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement both.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(steam): read the SteamID from Supabase and map Steam apps to IGDB`.

### Task 6: Pure sync rules

**Files:**
- Create: `src/lib/steam/rules.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Consumes: `OwnedGame` and `SchemaAchievement` from Task 4.
- Produces:

```ts
export function titleKey(title: string): string; // lowercase, NFKD, keep only [a-z0-9]
export function tierFor(percent: number | undefined): AchievementTier; // <10 GOLD, <35 SILVER, else BRONZE; undefined → BRONZE
export function deviceSlugFor(game: OwnedGame): "pc" | "steam-deck"; // steam-deck when deckMinutes * 2 > playtimeMinutes
export function statusFor(game: OwnedGame): RunStatus; // 0 playtime → BACKLOG, recentMinutes > 0 → PLAYING, else PAUSED
export function listTitles(steam: SchemaAchievement[]): string[]; // displayName; a repeat becomes `${displayName} (${apiName})`
export function matchByTitle(steam: SchemaAchievement[], ours: Array<{ id: string; title: string }>): { byApiName: Map<string, string>; unmatched: string[] };
```

  `matchByTitle` matches on `titleKey`. When two of ours share a key, the first one wins. It doesn't filter tiers: the caller passes only non-Platinum achievements.

- [ ] **Step 1: Write failing checks.**
  - `titleKey("Bad Blood: Déjà Vu!")` gives `"badblooddejavu"`.
  - `tierFor(5)` gives `GOLD`, `tierFor(10)` gives `SILVER`, `tierFor(34.9)` gives `SILVER`, `tierFor(35)` gives `BRONZE`, and `tierFor(undefined)` gives `BRONZE`.
  - Device is `steam-deck` for 400 deck minutes of 600, and `pc` for 300 of 600.
  - Status is `BACKLOG` for 0 playtime, `PLAYING` with recent minutes, and `PAUSED` otherwise.
  - `listTitles` on two "Hero" entries with API names `H1` and `H2` gives `["Hero", "Hero (H2)"]`.
  - `matchByTitle` on Steam `[A "Alpha", B "Beta", C "Gamma"]` against ours `[{ id: "1", title: "alpha" }, { id: "2", title: "BETA!" }]` maps `A→1` and `B→2`, with `unmatched: ["C"]`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement `rules.ts`.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(steam): add the rules for tiers, devices, statuses and title matching`.

### Task 7: Preview (store, sync deps, GraphQL query)

**Files:**
- Create: `src/lib/steam/store.ts`, `src/lib/steam/sync.ts`, `src/schema/types/steam.ts`, `src/schema/queries/steam.ts`
- Modify: `src/schema/types/index.ts`, `src/schema/queries/index.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:

```ts
// store.ts
export interface PreviewEntry { appId: number; name: string; releaseId: string; playtimeMinutes: number; deckMinutes: number; recentMinutes: number; lastPlayedAt: string | null; hasStats: boolean }
export interface SyncStore {
  savePreview(userId: string, entries: PreviewEntry[]): Promise<void>; // 15 min
  loadPreview(userId: string): Promise<PreviewEntry[] | null>;
  lastSyncs(userId: string): Promise<Map<number, number>>; // appId → epoch ms
  markSynced(userId: string, appId: number, at: Date): Promise<void>;
}
export function redisSyncStore(): SyncStore | null; // null without Redis. Keys steam-sync:preview:<userId> (EX 900) and hash steam-sync:last:<userId> (EXPIRE 90 days on each write)
export function memorySyncStore(): SyncStore;

// sync.ts
export interface SyncDeps { steam: SteamApi; igdbIdsForSteamApps(ids: number[]): Promise<Map<number, number>>; steamIdFor(supabaseId: string): Promise<string | null>; store: SyncStore }
export function setSteamSyncDeps(next: SyncDeps | null): void;
export function steamSyncDeps(): SyncDeps | null; // the override, else real modules with redisSyncStore(); null without Redis
export interface PreviewGame { appId: number; name: string; releaseId: string; playtimeMinutes: number; lastPlayedAt: Date | null; synced: boolean; playedSinceSync: boolean }
export interface Preview { status: "READY" | "NOT_CONNECTED" | "NO_GAMES"; games: PreviewGame[]; unmatched: Array<{ appId: number; name: string }> }
export async function previewSteamLibrary(db: PrismaClient, deps: SyncDeps, user: Pick<User, "id" | "supabaseId">): Promise<Preview>;
export function isSteamCopyWhere(releaseId: string): Prisma.CopyWhereInput; // product DIGITAL, storefront "Steam", holds the release
```

  The GraphQL types follow the spec's contract exactly: `SteamSyncStatus`, `SteamSyncPreview`, `SteamSyncGame` (with `release: Release!`) and `SteamUnmatchedGame`. Load the releases with one `findMany` by id, not one query per game. `steamSyncPreview` needs a signed-in user, the same way `library.ts` does. Without deps (no Redis), it throws `AppError("Steam sync isn't available right now", ErrorCode.INTERNAL_ERROR)`.

  The release choice: `pc` Releases whose `igdbId` is in the map, preferring `edition.isDefault`. `synced` means the user has a copy matching `isSteamCopyWhere`. `playedSinceSync` is `synced && lastPlayedAt && lastPlayedAt > (lastSyncs.get(appId) ?? 0)`. Games sort by playtime, descending.

- [ ] **Step 1: Write failing checks.** Use `setSteamSyncDeps` with a fake `SteamApi`, a fake IGDB map, `steamIdFor` returning a fixed ID, and `memorySyncStore()`. Query through `run(user, "{ steamSyncPreview { status games { appId synced playedSinceSync release { id } } unmatched { appId } } }")`.
  - `steamIdFor` returning null gives `status: "NOT_CONNECTED"` and `games: []`.
  - `ownedGames` returning null gives `status: "NO_GAMES"`.
  - Owned apps: 243470 (IGDB 100, a `pc` release), 999 (no IGDB ID) and 555 (IGDB 200, the Game has only a `ps4` release). The result has `games` with appId 243470 only, and `unmatched` with appIds `[999, 555]`, sorted.
  - When two `pc` releases have IGDB 100, the default edition's wins.
  - After the user gets a Steam copy of that release: `synced: true`. With `markSynced` before `lastPlayedAt`, `playedSinceSync` is `true`. With it after, `false`.
  - `loadPreview(user.id)` has the entry with its `releaseId`.
  - Product, Copy and Run counts are unchanged by the preview.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the store, the preview and the GraphQL types and query.**
- [ ] **Step 4: Run it.** Expected: PASS. `npm run build` passes, and the printed schema has `steamSyncPreview`.
- [ ] **Step 5: Commit** `feat(steam): preview a user's Steam library against the catalog`.

### Task 8: Import copies and runs (mutation)

**Files:**
- Modify: `src/lib/steam/sync.ts`
- Create: `src/schema/mutations/steam.ts`
- Modify: `src/schema/mutations/index.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Consumes: Task 7's `SyncDeps`, `PreviewEntry` and `isSteamCopyWhere`. Task 6's `deviceSlugFor` and `statusFor`.
- Produces:

```ts
export const MAX_APPS_PER_SYNC = 10;
export interface GameResult { appId: number; runId: string | null; ticked: number; trophyEarned: boolean; error: string | null }
export async function syncSteamApps(db: PrismaClient, deps: SyncDeps, user: Pick<User, "id" | "supabaseId">, appIds: number[]): Promise<{ error: MutationError } | { games: GameResult[] }>;
// internal: importApp(db, deps, user, steamId, entry): Promise<GameResult>
```

  `syncSteamGames(appIds: [Int!]!): SteamSyncResult!` maps it onto `{ success, error, games }`.

  Refusals, as `error` with `success: false`:
  - signed out: `UNAUTHORIZED`
  - 0 or more than 10 distinct IDs: `VALIDATION_ERROR`, field `appIds`
  - no Steam identity: `VALIDATION_ERROR` "Connect Steam first"
  - no preview, or an ID missing from it: `VALIDATION_ERROR` "Open Steam sync again to refresh your games", field `appIds`
  - no deps: `INTERNAL_ERROR`

  Duplicate IDs are dropped before counting. Each app's writes (Product, Copy, Run) happen in one transaction. Any throw becomes that game's `error` (the message, with no key), and the next app goes on. `markSynced(user.id, appId, new Date())` runs after each successful app.

  Product lookup:
  1. A Product with `format: DIGITAL`, `storefront: "Steam"`, platform `pc`, that holds the release and exactly one release. Count the releases in the query, or filter after fetching candidates.
  2. Else create one with the Global Constraints values.

  Both happen inside `pg_advisory_xact_lock(hashtext('steam:' || releaseId))`, taken with `tx.$queryRaw`.

  Run choice:
  1. The latest run of the release linked to a copy matching `isSteamCopyWhere`.
  2. Else the latest copy-less run of the release. Set its `copyId` and change nothing else.
  3. Else create one: `{ releaseId, deviceId: <deviceSlugFor platform id>, method: NATIVE, copyId, status: statusFor(game), steamAppId: appId }`.

- [ ] **Step 1: Write failing checks.** Use `run(user, 'mutation($ids: [Int!]!) { syncSteamGames(appIds: $ids) { success error { code } games { appId runId error } } }', { ids })` after a preview.
  - **Refusals.**
    - signed out gives `UNAUTHORIZED`
    - `[]` gives `VALIDATION_ERROR`
    - 11 IDs give `VALIDATION_ERROR`
    - an app not in the preview gives `VALIDATION_ERROR`
    - no preview gives `VALIDATION_ERROR`
  - **First import.** The Product has `{ name: "Watch_Dogs", format: "DIGITAL", storefront: "Steam", region: "WORLDWIDE", createdByUserId: null }` with releases `[release.id]`. The user has 1 copy of it. The run has `{ status: "PAUSED", method: "NATIVE", steamAppId: 243470 }`, the `pc` device, and `copyId` set.
  - **Steam Deck.** With 400 of 600 minutes on the Deck, the run's device is `steam-deck`.
  - **Second user.** A second user syncing the same app reuses the Product, so there's still 1 Product.
  - **Compilations.** A Steam Product holding this release plus another isn't used. A new single-release Product is created.
  - **Existing manual run.** A copy-less `PLAYING` run made before the sync gets the copy. Its status stays `PLAYING`, `steamAppId` stays null, and no second run is made.
  - **Re-sync.** Syncing again gives the same copy and run counts.
  - **(Review Focus 3)** `[243470, 243470]` gives one game result and one run.
  - **(Review Focus 1)** With the fake throwing for app 111 in `[111, 243470]`, the 111 result has `error` set and `runId: null`, nothing is written for 111, and 243470 is imported.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement `importApp`'s product, copy and run part, `syncSteamApps`, and the mutation.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(steam): import picked Steam games as copies and runs`.

### Task 9: Steam lists (map, create, append)

**Files:**
- Modify: `src/lib/steam/sync.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Consumes: Task 6's `listTitles`, `matchByTitle` and `tierFor`. Task 4's `SteamApi`.
- Produces: `ensureSteamList(db: PrismaClient, steam: SteamApi, release: { id: string; gameId: string }, appId: number, apiNames: string[]): Promise<void>`. `importApp` calls it with every API name from `playerAchievements` when `hasStats`.

  1. **Known API names.** These are the `steamApiName`s on achievements in `OFFICIAL` lists linked to the release. If every one of `apiNames` is known, it returns without calling Steam.
  2. **Fetch first.** Otherwise it fetches `schema` and `globalPercentages` outside the transaction.
  3. **Lock and decide.** Then, in a transaction holding the release's advisory lock, it recomputes the known names and does one of these:
     - **No achievement mapped yet:** run `matchByTitle` against the non-Platinum achievements of the release's `OFFICIAL` lists. With `matched * 2 >= schema.length`, write `steamApiName` on the matches and log the unmatched with `logger.info`. Otherwise create the list with the Global Constraints values and `listTitles` for titles.
     - **A sync-created list exists** (title `Steam Achievements`, `createdByUserId` null, linked to the release): append the schema entries whose API names are missing.
     - **Otherwise:** log the unknown names.

- [ ] **Step 1: Write failing checks.** Call `ensureSteamList` directly, and through the mutation where noted.
  - **Create.** A release with no lists gets one list `{ title: "Steam Achievements", type: "OFFICIAL", visibility: "PUBLIC", countsTowardTrophy: true, createdByUserId: null }`, linked to `[release.id]`. Its achievements carry title, description, icon and API name from the schema. With percentages 5, 20 and 50, the tiers are `GOLD`, `SILVER` and `BRONZE`. No achievement is `PLATINUM`.
  - **Duplicate display names** give titles `["Hero", "Hero (H2)"]`.
  - **Map.** A release with an `OFFICIAL` list titled like 3 of 4 Steam achievements gets `steamApiName` on those 3 and no new list.
  - **Custom list.** A `CUSTOM` `PUBLIC` list with all 4 titles ends with no `steamApiName` anywhere in it.
  - **Below the threshold.** Matching 1 of 4 creates the Steam list.
  - **(Review Focus 5)** An `OFFICIAL` list whose `PLATINUM` achievement is titled "Elden Ring", plus a Steam achievement "Elden Ring", leaves the Platinum's `steamApiName` null.
  - **Append.** A later call with a new API name `NEW` (the schema now has it) adds one achievement to the Steam list and leaves the others unchanged.
  - **Mapped lists aren't appended.** The same on a mapped release adds no achievement anywhere.
  - **(Review Focus 4)** A later schema renaming `A` to "Alpha Prime" leaves the stored title as it was.
  - **Concurrency.** `Promise.all` of two `ensureSteamList` calls for one fresh release gives exactly 1 list.
  - **Skip Steam when known.** A call where every API name is known makes 0 Steam schema calls (count them on the fake).
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement `ensureSteamList`.**
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(steam): create, map and extend Steam achievement lists on first sync`.

### Task 10: Ticks and trophies

**Files:**
- Modify: `src/lib/steam/sync.ts`
- Test: `scripts/verify-steam-sync.ts`

**Interfaces:**
- Consumes: Task 2's `settleRun(..., { completedAt })`, `gatingSetsWhere` and `notPlatinum` from `src/lib/trophies.ts`, and Task 9's `ensureSteamList`.
- Produces: `importApp` fills `ticked` and `trophyEarned`.

  When `hasStats`, after `ensureSteamList`, it ticks every achievement with `unlockedAt` whose API name maps to a non-Platinum achievement in any list linked to the release: `createMany({ skipDuplicates: true })` with `earnedAt: unlockedAt`. `ticked` is the created count. Then `settleRun(tx, run.id, { completedAt })`, where `completedAt` is the max `earnedAt` of the run's ticks in `gatingSetsWhere(releaseId)` and `notPlatinum`. `trophyEarned` means the user had no Trophy for the release before and has one after. Without `hasStats`, there are no achievement calls and `ticked` is 0.

- [ ] **Step 1: Write failing checks.**
  - **Ticks.** With unlocks `A@2016-01-01` and `B@2016-02-01` and `C` locked, the run has ticks A and B with those `earnedAt` values, C isn't ticked, and `ticked` is 2.
  - **Trophy.** When A and B are the whole Steam list: `completedAt` is `2016-02-01T00:00:00.000Z`, the Trophy's `earnedAt` is the same, and `trophyEarned` is true.
  - **Re-sync.** `ticked` is 0 and `trophyEarned` false. When Steam now reports B locked, the B tick stays.
  - **Mapped.** A PSN-style gating list plus a non-gating DLC list: ticks land in both, and the trophy comes when the gating list is done, even with DLC achievements locked.
  - **(Review Focus 2)** `hasStats: false` gives a run, `ticked: 0`, and 0 calls to `playerAchievements` and `schema`.
  - **Feed.** After a sync that earned a trophy, `recentTrophyActivity` has it with `happenedAt` `2016-02-01T00:00:00.000Z`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the ticking and settling in `importApp`.**
- [ ] **Step 4: Run it.** Expected: PASS. Rerun `verify-trophy-progress.ts`: PASS.
- [ ] **Step 5: Commit** `feat(steam): tick Steam unlocks and date trophies at the last unlock`.

### Task 11: CI and one real sync on local data

**Files:**
- Modify: `.github/workflows/ci.yml` (a `Run verify-steam-sync` step after `verify-moderation`, same job and env)
- Create: `scripts/try-steam-sync.ts`

**Interfaces:**
- Consumes: `previewSteamLibrary`, `syncSteamApps` and `steamSyncDeps`. Uses `memorySyncStore()` when Redis is missing.

  `try-steam-sync.ts` refuses unless `DATABASE_URL`'s host is `127.0.0.1:5499` and its database is `trophy_dev`. It reads the owner's Supabase ID from `../recovery-2026-12-09/owner-id.txt` and finds or creates the matching User. It previews, then syncs every game with playtime > 0 in batches of 10. It prints only counts, per-game `ticked`, `trophyEarned` and `error`, and the earliest and latest tick dates.

- [ ] **Step 1: Add the CI step.** Run the whole `verify-steam-sync.ts` locally. Expected: every check PASS.
- [ ] **Step 2: Write `try-steam-sync.ts` and run it** with `.env` (trophy_dev) and the real `STEAM_WEB_API_KEY`. Expected:
  - The preview has 155 owned games and about 127 matched, per the spec's 2026-12-12 numbers.
  - Every played match imports with no `error`.
  - Watch Dogs ticks 45.
  - Every tick date falls between 2009 and today, which confirms `unlocktime` is Unix seconds.
- [ ] **Step 3: Answer the spec's open items from that run, and write them into the spec's Open section.**
  - How many created lists have hidden achievements with an empty description.
  - Whether any game's `playerAchievements` call failed, and with what status.
  - How long the sync took.
- [ ] **Step 4: Run it a second time.** Expected: every game `ticked: 0`, `trophyEarned: false`, and no new Products, Copies or Runs.
- [ ] **Step 5: `npm run lint`, `npm run build`, commit** `chore(steam): check Steam sync in CI and against the owner's real library`, then commit the spec update separately as `docs: record what the first real Steam sync showed`.

### Task 12: Production migration, then ship

**Files:** none.

- [ ] **Step 1: Ask the owner for their OK to apply `2_steam_sync` to production.** Show the migration SQL, and say it only adds two nullable columns and one index. Stop until they say yes.
- [ ] **Step 2: Back up.** Run `~/.claude/bin/db-backup .env.production.local DIRECT_URL`. Expected: a verified dump path under `~/Backups/databases`.
- [ ] **Step 3: Migrate.** Run `DB_BACKUP=<that path> node --env-file=.env.production.local node_modules/.bin/prisma migrate deploy`. Expected: `Applying migration 2_steam_sync` and `All migrations have been successfully applied`.
- [ ] **Step 4: Ship from the worktree.** Rebase `steam-sync` onto `origin/main`, rerun lint, build and `verify-steam-sync.ts`, then `git push origin steam-sync:main`. Don't touch the shared main checkout, where other sessions work. Expected: the push succeeds, and Railway's deploy for that commit reaches SUCCESS.
- [ ] **Step 5: Smoke test against the deployed API.** POST `{ steamSyncPreview { status } }` without a token. Expected: the not-signed-in error, which proves the field exists.
- [ ] **Step 6: Message the Steam login session** that the backend is live, with the commit and the contract.

### Task 13: Web (Steam login session)

**Files:** in `trophy-rooms-web`, chosen by that session.

- [ ] **Step 1: Steam sync next to the library.**
  - Without Steam connected, a link to account settings.
  - The preview: synced games apart from new ones. New ones have checkboxes, with played ones ticked, sorted by playtime. Unmatched names go in a collapsed list.
  - `NO_GAMES` copy tells the user to make "Game details" public in Steam's privacy settings.
  - A skeleton while the preview loads.
  - Batches of up to 10 (the picked games plus synced ones with `playedSinceSync`), with progress between them.
  - A final summary: games imported, achievements ticked, trophies earned.
  - A refused batch with "Open Steam sync again" reruns the preview.
- [ ] **Step 2: Update `/privacy` with the spec's three Steam lines, and remove "we never see ... other Steam account data".**
- [ ] **Step 3: That repo's checks, a real sync on `localhost:3000` by the owner, then commit and push** per its `CLAUDE.md`.

### Task 14: iOS (Steam login session)

**Files:** in `trophy-rooms-ios`, chosen by that session.

- [ ] **Step 1: The same flow and states as Task 13, in the app's design.**
- [ ] **Step 2: Typecheck, then hold the commits until the owner's on-phone check, per that repo's rules.**

---

## Self-review notes

- **Spec coverage.**
  - Flow: Tasks 7, 8 and 13.
  - Matching and cache: Task 7.
  - Product, copy and run: Task 8.
  - Lists: Task 9.
  - Ticks and dating: Tasks 2 and 10.
  - Feed: Task 3.
  - Schema: Task 1.
  - Contract: Tasks 7 and 8.
  - Privacy: Task 13.
  - Disconnect gives `NOT_CONNECTED` and keeps data: Task 7, plus Task 8's refusal.
  - Open items: Task 11.
  - Production order: Task 12.
- **Not covered by a check:** the Redis store, since CI has no Redis. Task 11 exercises the real modules only when Redis is set locally, so the first production sync is its first real use.
