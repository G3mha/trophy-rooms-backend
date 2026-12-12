# Steam sync

## Why

Sign in with Steam is live on web and iOS. The owner wants people who connect
Steam to bring in their Steam games and achievements, so their library and
trophies show what they've already played without ticking hundreds of
achievements by hand.

## Goals

- A user with Steam connected can sync when they choose to. Nothing runs on its
  own.
- Before anything is written, they see the Steam games we matched and pick which
  ones to import. Games we couldn't match are listed too.
- An imported game becomes a Steam copy and a run on its PC release. Its Steam
  achievement unlocks become ticks in that run, and trophies settle the usual
  way.
- Syncing again picks up new unlocks for games already imported, and offers
  games that weren't imported yet.

## Non-goals

- Automatic or scheduled sync.
- Unticking anything, or changing a run's status, device or dates once it
  exists.
- Turning Steam playtime into play sessions.
- Steam apps that are compilations (the Ace Attorney trilogies are Products
  holding several Releases). They show as unmatched for now.
- Steam games whose Game has no PC release (FIFA 22 in the owner's library), or
  that aren't in the catalog. They show as unmatched.
- Splitting a Steam list into DLC or online lists automatically. That stays
  curation done by `fix-*` scripts.
- Copying Steam's achievement icons to R2 (see Icons).
- Other stores.

## Anti-goals

- The API never trusts the client about what the user owns on Steam, or about
  which release a Steam app is. Both come from Steam and IGDB on the server. A
  wrong mapping would put one game's achievements on another game's release, in
  the shared catalog.
- Two people syncing the same game at once never create two lists or two
  Products for it.
- A sync never adds a list that restates a list the release already has. It maps
  onto the existing achievements instead (backend `CLAUDE.md`, "What Goes in a
  Gating List").
- A sync never takes a trophy away. It only adds ticks and achievements.

## What exists today

Checked on 2026-12-12 against `trophy_dev` (the launch build) and the code at
`0035600`.

- **Model.** Game → Edition → Release (an Edition on a Platform). Ownership is a
  Copy of a Product. The library is Runs. Ticks are RunAchievements in a run.
  `settleRun` in `src/lib/trophies.ts` sets `completedAt` and gives or moves
  the Trophy. `setRunAchievement` in `src/schema/mutations/runs.ts` refuses to
  tick a Platinum-tier achievement, and refuses an achievement whose list isn't
  linked to the run's release.
- **PC catalog.** About 4,840 `pc` Releases, 4,830 with an `igdbId`. 2,712 of
  those have a Steam app on IGDB (`external_games`, source 1).
- **Lists on PC.** 16 lists across 7 games are linked to `pc` Releases: PSN lists
  for Elden Ring, Resident Evil Requiem and the three Watch Dogs games (plus their
  non-gating DLC and online lists), and RetroAchievements lists for four older
  games. Ownerless OFFICIAL lists are `PUBLIC`.
- **Steam Products.** 7 `DIGITAL` Products with storefront "Steam" exist. The 3
  I looked at are compilations, `WORLDWIDE`, with no creator.
- **Steam Deck.** `steam-deck` is a device with `hasReleases` false.
  PlatformCompatibility says it plays `pc` with method `NATIVE`.
- **SteamID.** The Supabase admin API (`GET /auth/v1/admin/users/<id>`) returns
  the `custom:steam` identity with the SteamID64 in `identity_data.sub` (also in
  `id`). There's no `provider_id` field in that response. The backend already
  calls the admin API in `src/lib/supabase.ts`.
- **Redis.** `getRedis()` in `src/lib/redis.ts`, used in production by the
  sign-in bridge.
- **Activity feed.** `src/schema/queries/activity.ts` posts a "started" entry for
  every run that isn't `BACKLOG`, dated when the run was created, and lists
  trophies by `earnedAt`. Nothing filters out bulk imports. `settleRun` dates
  `completedAt`, and so the Trophy's `earnedAt`, at the time it runs.
  `fastestCompletions` in `leaderboard.ts` measures from a run's first tick to
  its trophy.
- **Privacy page.** `/privacy` on web says that apart from the account ID and the
  public name and avatar, "we never see your Steam password or other Steam
  account data". Sync makes that untrue, so the page has to change.

### Steam, checked with real calls on 2026-12-12

The owner's account was used, and every call was read-only.
`STEAM_WEB_API_KEY` is set on Railway.

- `IPlayerService/GetOwnedGames/v1` (`include_appinfo=1`,
  `include_played_free_games=1`): 155 games. Each has `appid`, `name`,
  `playtime_forever` (minutes), `rtime_last_played`, per-platform playtime
  including `playtime_deck_forever`, and `playtime_disconnected`. 123 have
  `has_community_visible_stats`, and 4 have `playtime_2weeks`.
- Matching through IGDB: 154 of 155 apps map to an IGDB game, and 127 match a
  `pc` Release by `Release.igdbId`. Falling back to `Game.igdbId` found nothing
  more. 10 are Games with no PC release, and 17 aren't in the catalog. 47 of the
  50 played games match.
- `ISteamUserStats/GetPlayerAchievements/v1` (Watch Dogs, app 243470):
  `playerstats` has `achievements[]` with `apiname`, `achieved` (0 or 1) and
  `unlocktime` (a number). The owner has 45 of 49.
- `ISteamUserStats/GetSchemaForGame/v2`: `game.availableGameStats.achievements[]`
  with `name` (the API name), `displayName`, `description`, `hidden`, `icon` and
  `icongray`. The icons are on `steamcdn-a.akamaihd.net`.
- `ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2` works without a key.
  It returns `name` and `percent`, and `percent` is a string.
- Watch Dogs' 49 Steam achievements are spread over three of our lists: 34 of 34
  on the gating PSN list, 5 of 5 on the non-gating online list, and 9 of 10 on
  the non-gating Bad Blood list. That's an exact match after lowercasing and
  dropping everything but letters and digits.

Not verified:
- what a private profile or private game details return
- what a hidden achievement's description looks like (Watch Dogs has none)
- that `unlocktime` is Unix seconds
- Steam's rate limits, which Valve's docs don't state

## Approaches

The question was how Steam's achievement lists get into the catalog, since only
7 games have lists on PC today.

1. **Import every list ahead of time with a catalog script.** It reviews well
   and keeps user actions out of the catalog, but it's a one-time job of about
   5,400 Steam calls, and it needs reruns for new games.
2. **Create a game's list the first time anyone syncs it (picked).** Only lists
   people own get made, and there's no big job. The catch is that a user's sync
   writes OFFICIAL lists to the shared catalog with nobody reviewing them.
3. **Only sync achievements where lists already exist.** That covers 7 games.

The owner picked approach 2. They also decided that:
- sync runs only when the user asks
- the user picks which games to import
- lists created by sync count toward trophies
- a trophy earned by sync is dated at the run's last gating unlock
- runs created by sync stay out of the feed's "started" entries

## Design

### Flow

1. **Preview.** The user opens Steam sync. The server reads their SteamID,
   calls `GetOwnedGames`, maps app IDs to `pc` Releases through IGDB, and
   returns the matched and unmatched games. It writes nothing to the database.
2. **Pick.** New games that have been played start ticked. Unplayed ones start
   unticked. Games already imported show as synced.
3. **Sync.** The client sends the picked app IDs, plus synced games played since
   their last sync, in batches of up to 10. It shows progress between batches.
4. **Done.** It shows a summary: games imported, achievements ticked, trophies
   earned.

### Matching an app to a release

- App ID → IGDB game through `external_games` (`external_game_source = 1`), up
  to 500 IDs per request.
- IGDB game → the `pc` Release with that `igdbId`. If several match, prefer the
  default Edition's.
- The preview keeps the result in Redis for 15 minutes, keyed by user: each
  app's release ID, name, playtime, deck playtime, recent playtime and last
  played time. `syncSteamGames` only accepts app IDs that are in that cache.
  That way ownership and mapping always come from the server, with no second
  round of Steam and IGDB calls per batch. A missing or expired cache gets an
  error that tells the client to run the preview again, using an existing
  `ErrorCode`.

### Importing one game

For each app in a batch, in order:

1. **Product.** Find a `DIGITAL` Product on `pc` with storefront "Steam" that
   holds exactly this one Release. If there isn't one, create it: name is
   Steam's app name, region `WORLDWIDE`, no creator. A compilation holding the
   release doesn't count, because owning the standalone app isn't owning the
   trilogy.
2. **Copy.** If the user has no copy of that Product, add one.
3. **Run.** Use the user's latest run of the release that's linked to a Steam
   copy. Failing that, use their latest run of the release with no copy, and
   link it to the Steam copy. Failing that, create a run with `steamAppId` set
   to the app (see Dates and the feed):
   - **Device:** `steam-deck` if more than half of `playtime_forever` is
     `playtime_deck_forever`, else `pc`. Method `NATIVE`.
   - **Status:** `BACKLOG` with no playtime, `PLAYING` with `playtime_2weeks`,
     and `PAUSED` otherwise. **My call.** Steam can't say whether a game was
     finished.
   - An existing run is never changed beyond getting its copy set.
4. **List** (only when the app has achievements). The release has a Steam list
   when any achievement in an OFFICIAL list linked to it has a `steamApiName`.
   If it doesn't, fetch `GetSchemaForGame` and the global percentages first,
   outside any transaction. Then, in a transaction holding
   `pg_advisory_xact_lock(hashtext('steam:' || releaseId))`, check again and do
   one of these:
   - **Map.** If at least half of Steam's achievements match an achievement in
     the release's linked OFFICIAL lists by title, write `steamApiName` onto
     each matching achievement. Only OFFICIAL lists count, so a user's custom
     list that copies Steam's titles can't capture the mapping. Steam
     achievements that match nothing are skipped and logged with `logger`, for
     curation. **My call** on the half threshold.
   - **Create.** Otherwise, create a list: title "Steam Achievements", type
     `OFFICIAL`, `PUBLIC`, `countsTowardTrophy` true, no creator, linked to
     this `pc` Release only. The owner decided these lists count toward
     trophies, even though a Steam list can hold DLC and online achievements
     that our curated lists would split out. A `fix-*` script can split a list
     later, and lowering the bar never takes a trophy away. It has one
     achievement per Steam achievement:
     - title from `displayName`, `description`, `iconUrl` from `icon`,
       `steamApiName` from `name`
     - tier from the global percentage: under 10% Gold, under 35% Silver,
       otherwise Bronze (**my call**)
     - no Platinum entry (see Platinum)
     - if two Steam achievements share a display name, the second one's title
       gets its API name in brackets, because titles are unique per list

   **Keeping a created list current (my call):** when a later sync's
   `GetPlayerAchievements` returns API names the release doesn't have, and the
   release's Steam list was created by sync, the sync fetches the schema and
   appends the new achievements under the same lock. That raises the bar, which
   never takes a trophy away. A mapped list is curated, so new API names are
   only logged.

   The same lock covers creating the Product in step 1.
5. **Ticks.** Call `GetPlayerAchievements`. For each achievement with
   `achieved = 1` whose API name maps to a non-Platinum achievement in a list
   linked to the release, add a RunAchievement with `earnedAt` from
   `unlocktime`, using `createMany` with `skipDuplicates`. Unknown API names are
   logged. Then call `settleRun` with the run's last gating unlock as the
   completion date (see Dates and the feed). Ticks are never removed.

One game failing (Steam down for that app, say) is reported in that game's
result, and the rest of the batch goes on. After each game, Redis stores its
last sync time in a hash per user. The preview compares it to
`rtime_last_played` to flag synced games that need a refresh. Because it's per
game, a sync abandoned halfway still flags the games it didn't reach.
**Shortcut:** if Redis loses the hash, the next sync refreshes every synced game
once.

### Dates and the feed

The owner's decisions. A first sync can finish dozens of runs and trophies at
once, and these keep that from looking like it all happened on sync day.

- **Trophy date.** `settleRun` dates `completedAt` at the time it runs, and
  `settleTrophy` copies that into the Trophy's `earnedAt`. `settleRun` gets an
  optional `completedAt` date, used only when it sets `completedAt`. Sync passes
  the latest `earnedAt` among the run's ticks in gating, non-Platinum
  achievements (`gatingSetsWhere(releaseId)` and `notPlatinum`). Every other
  caller leaves the option off and keeps dating at the current time. Old Steam
  100%s then sit at their real dates in the feed, and `fastestCompletions` ranks
  synced runs by Steam's real unlock times.
- **Feed.** The feed's "started" entries are runs that aren't `BACKLOG`, dated
  at `createdAt` (`src/schema/queries/activity.ts`). Runs created by sync carry
  `Run.steamAppId`, and the "started" query leaves them out. Their trophies
  still show, at their real dates. Synced runs never get status `COMPLETED`, so
  the "completed" entries aren't affected. An existing run that a sync only
  links to a copy keeps its feed entries.

### Schema

Migration `2_steam_sync`:

- `Achievement.steamApiName String?`, unique together with `achievementSetId`.
- `Run.steamAppId Int?`: the Steam app a sync created the run for.

It adds no new table, so no new RLS lines are needed.

### GraphQL contract (for web and iOS)

Names can change in the plan. The shape is the contract.

```graphql
enum SteamSyncStatus { READY NOT_CONNECTED NO_GAMES }

type SteamSyncPreview {
  status: SteamSyncStatus!
  games: [SteamSyncGame!]!          # matched to a PC release
  unmatched: [SteamUnmatchedGame!]!
}

type SteamSyncGame {
  appId: Int!
  name: String!                     # Steam's name
  release: Release!
  playtimeMinutes: Int!
  lastPlayedAt: DateTime
  synced: Boolean!                  # the user already has a Steam copy of this release
  playedSinceSync: Boolean!         # synced, and played since its last sync
}

type SteamUnmatchedGame { appId: Int! name: String! }

type SteamSyncGameResult {
  appId: Int!
  runId: ID
  ticked: Int!                      # new ticks
  trophyEarned: Boolean!
  error: String
}

type SteamSyncResult {
  success: Boolean!
  error: MutationError              # cache expired, not connected, too many ids
  games: [SteamSyncGameResult!]!
}

type Query { steamSyncPreview: SteamSyncPreview! }
type Mutation { syncSteamGames(appIds: [Int!]!): SteamSyncResult! }  # 1 to 10 ids
```

`SteamSyncStatus` is a new enum on new fields only. Shipped iOS builds can't
decode new values on existing enums, so none get added. Both operations need a
signed-in user. The suspended-user guard covers the mutation automatically.

### Web and iOS (built by the Steam login session)

- Steam sync lives with the library. Without Steam connected, it points to
  account settings to connect it.
- The preview shows synced games apart from new ones. New ones have checkboxes,
  with played games ticked, sorted by playtime. Unmatched names go in a
  collapsed list.
- `NO_GAMES` tells the user to check that "Game details" is public in Steam's
  privacy settings.
- Skeletons while the preview loads, and progress while batches run.
- A summary at the end.

### Icons

Steam lists use Steam's icon URLs as they are. **Shortcut:** they're hotlinked
from Steam's CDN, unlike our other icons, which are on R2. A later script can
copy them to R2 if Steam's URLs turn out to be unstable.

### Platinum

Steam lists get no Platinum entry. The Trophy is still earned when every gating
achievement is ticked, since the Platinum is derived and never ticked.
**My call:** a generated Platinum would need art, and the rule is never a
generic cup.

### Privacy policy

Web `/privacy`, in the Steam part:
- When you sync, we read the games you own on Steam, your playtime and your
  achievement unlocks.
- We keep the games you choose to import (as copies and runs), and their
  unlocked achievements with unlock times. Playtime only sets the defaults in
  the preview, and we don't keep it.
- IGDB (Twitch) receives Steam app IDs, not who you are.

The sentence saying we never see other Steam account data goes.

### Disconnecting Steam

The preview says `NOT_CONNECTED`. Copies, runs and ticks the user already
imported stay.

## Testing

- `scripts/verify-steam-sync.ts`, following `scripts/lib/verify.ts`
  (`trophy_test` only), with Steam and IGDB stubbed. Cases:
  - a first sync creates one list
  - another user's sync of the same app maps onto it
  - map mode on a release with a PSN-style list, ignoring a custom list with
    the same titles
  - new Steam achievements get appended to a created list
  - duplicate display names
  - tier thresholds and device choice
  - ticks carry Steam's unlock time, and a full set earns the trophy through
    `settleRun`, dated at the last gating unlock
  - manual ticks still date the trophy at the current time
  - runs created by sync are missing from the feed's "started" entries, and a
    linked existing run isn't
  - a re-sync adds only new ticks and never unticks
  - an existing copy-less run gets linked
  - two first syncs of one app at once make one list and one Product
  - app IDs missing from the preview cache are refused

  It gets a step in `.github/workflows/ci.yml`.
- One real sync of the owner's account into the local `trophy_dev` with the
  real key. That writes locally only.
- `npm run lint` and `npm run build`.

## Build order

1. Backend on a branch or held locally: migration, Steam and IGDB helpers, sync
   logic, GraphQL, verify script, the local real sync.
2. The production migration, after a backup and the owner's OK. It goes in
   **before** the backend code is pushed. Railway's start command doesn't
   migrate, and once `steamApiName` is in the Prisma schema, every query that
   loads achievements without a `select` asks for the column. The migration
   only adds nullable columns and an index, so the code that's live keeps
   working.
3. Push the backend to main.
4. Web and iOS against the contract, plus the privacy copy. iOS waits for the
   on-phone check.

## Left to the builder

File layout (keep each outside system in its own module), GraphQL type names,
concurrency inside a batch, timeouts, logging, UI details within the design
skills, copy, and commit boundaries.

## Open

What the first real sync showed (2026-12-12, the owner's library into local
`trophy_dev`, `scripts/try-steam-sync.ts`):

- **Matching.** 155 owned, 127 matched, 28 unmatched. 47 of the matches had
  playtime, and all 47 imported with no error.
- **`unlocktime` is Unix seconds.** Tick dates ran from 2017-02-17 to
  2026-12-10.
- **Hidden achievements.** `GetSchemaForGame` returned 416 hidden achievements
  across 43 games, and none had a description. Their `description` is null in
  the created lists.
- **Rate limits.** About 135 Steam calls in 21 seconds (47 player achievement
  calls, 43 schemas, 43 percentage calls, 1 owned games call), with no 429 or
  other failure.
- **Mapping.** Watch Dogs mapped onto its curated lists: 48 of 49 Steam
  achievements matched, and the one that didn't (`WatchDogs_Ach_44`) is logged
  and never ticked. Every other game with achievements got a Steam list, 42 in
  all. 21 played games ticked nothing, and each had 0 unlocks on Steam or no
  stats.
- **Second run.** 0 ticks, 0 trophies, no new rows. It refetched one schema
  (Watch Dogs, for its unmatched achievement).
- **Still unconfirmed:** what `GetOwnedGames` and `GetPlayerAchievements`
  return for a private profile. The owner's profile is public. The code reads a
  missing games list as `NO_GAMES` and a failed achievements call as that
  game's error.
