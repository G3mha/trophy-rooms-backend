# Web Redesign, Plan 2: Backend Additions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the GraphQL fields the redesigned game page and home page read: earned dates, "Your copy", editions and family platforms, and `popularGames`.

**Architecture:** New fields on the existing Pothos types (`Achievement`, `Game`) and one new query, all reading data that's already stored. No Prisma migration. Per-request lookups are memoized on the request context, the way `countPlayers` in `src/schema/types/achievement.ts` already does it, so a game page with 50 trophies doesn't run 50 extra queries. Behavior is pinned by a new `scripts/verify-game-page.ts` that runs real GraphQL operations against a throwaway local Postgres.

**Tech Stack:** Node 23, TypeScript, Prisma 6, Pothos 4, graphql-yoga 5, Postgres 14 locally (`/opt/homebrew/opt/postgresql@14`).

**Spec:** `trophy-rooms-web/docs/superpowers/specs/2026-12-09-web-redesign-design.md`, sections "Content (decided)" and "0b. Backend additions".

## Global Constraints

- No migrations. Everything reads columns that exist today.
- Production was emptied on 2026-12-09 and this checkout's `.env` points at it. Never use it as a test, seed, shadow or reset target. Tests run against a throwaway cluster on port **5497** (5499 belongs to the `catalog-model` session).
- Other sessions share this checkout. Never `git stash`; commit only this plan's files from a private `GIT_INDEX_FILE`.
- `npm run lint && npm run build` pass before every commit. Conventional, stacked commits, pushed to `origin main`. Railway deploys `main`.
- Don't touch `trophy-rooms-web`. Plan 3 consumes these fields through the contract below.
- The `catalog-model` branch rewrites these models and merges only at launch. This plan targets today's models on `main`; the catalog plans port the fields when they rebuild the schema.

## Contract for Plan 3 (the web)

New:

```graphql
type Achievement {
  # When the signed-in player earned it. Null when signed out, not earned,
  # or the completion came from a bulk import (it shares its timestamp with
  # another of the player's completions, the rule withoutBulkMarked in
  # src/schema/queries/activity.ts uses for the feed).
  earnedAt: DateTime
}

type Game {
  # The signed-in player's copy. Null when signed out or the game isn't in
  # their library (no UserGame row).
  myCopy: GameCopy
}

type GameCopy {
  platform: Platform        # UserGame.platform, where they play it. Null if unset.
  isDigital: Boolean        # Null: no collection item. True: every item is digital. False: at least one physical.
  firstPlayedOn: DateTime   # Earliest PlaySession.playedOn. A calendar date at 00:00 UTC: format it in UTC.
  lastTrophyAt: DateTime    # Latest earnedAt in this family's visible lists. Bulk-imported completions don't count.
}

type Query {
  # Most UserGame rows created in the last 7 days, most first. When fewer than
  # `limit` games have any, the rest are the games with the most trophies
  # (games with none are left out). Can return fewer than `limit`, or none.
  # limit is clamped to 1..24.
  popularGames(limit: Int = 6): [Game!]!
}
```

Already in the schema (item 3 needs no backend change). `GET_GAME` selects them:

```graphql
game(id: $id) {
  versions { id name slug coverUrl isDefault digitalOnly releaseDateFor(gameId: $id) }
  gameFamily { platforms { id name slug } }
}
```

## Decisions to confirm

1. **"Last trophy" skips bulk-imported completions**, so it never shows an import timestamp as a trophy date. A game whose completions are all bulk-imported shows no last trophy.
2. **Mixed ownership reads as physical:** owning a digital and a physical copy gives `isDigital: false`.
3. **A compilation counts as a copy:** a collection item for a bundle that contains the game's family on the game's platform (Super Mario 3D World + Bowser's Fury) counts toward `isDigital`.
4. **The `popularGames` fill skips games with no trophies.** On today's empty production it returns an empty list, and the web should hide the shelf.

## Review Focus

- A family with two counting lists, each with a Platinum: both Platinums are written in one `createMany`, share a timestamp and so read as bulk, so `earnedAt` is null on them. Accepted: it's the feed's existing rule, and Task 1 pins it.
- Signed out: `earnedAt` and `myCopy` are null, never another player's data. Tasks 1 and 2 check it.
- Another player's completions on the same game must not leak into the signed-in player's `earnedAt` or `lastTrophyAt`. Tasks 1 and 2 check it.
- A `UserGame` added 8 days ago doesn't count as this week. Task 3 checks it.
- `popularGames(limit: 1000)` or `limit: 0` must not run an unbounded query or return nothing silently. Task 3 checks the clamp.

---

### Task 1: Earned dates on achievements

**Files:**
- Create: `src/lib/earned-dates.ts`
- Modify: `src/schema/types/achievement.ts` (add `earnedAt` next to `isCompleted`)
- Create: `scripts/verify-game-page.ts`

**Interfaces:**
- Produces: `earnedDatesInSet(ctx: Context, achievementSetId: string): Promise<Map<string, Date>>` (achievementId to createdAt, the signed-in player's non-bulk completions in that set; empty map when signed out) and `bulkMarkedTimes(ctx: Context): Promise<Set<number>>` (`getTime()` of every createdAt the signed-in player has on more than one completion). Both memoized per context in `WeakMap`s.
- Produces: `scripts/verify-game-page.ts` with the `check` / `run` harness and local-host guard copied from `verify-trophy-progress.ts`, a `main()` that deletes fixtures (`slug` / `supabaseId` prefixed `verify-gp-`) in `finally`, and one section per task. Each section deletes its own fixtures when it ends, so later sections start from an empty database.

- [ ] **Step 1: Start the throwaway database**

```bash
PG=/opt/homebrew/opt/postgresql@14/bin
D=/private/tmp/claude-501/s/744118322614/scratchpad/pg-verify
$PG/initdb -D $D -U postgres --auth=trust
$PG/pg_ctl -D $D -o "-p 5497" -l $D/log -w start
$PG/createdb -h 127.0.0.1 -p 5497 -U postgres trophy_verify
export DATABASE_URL=postgresql://postgres@127.0.0.1:5497/trophy_verify DIRECT_URL=postgresql://postgres@127.0.0.1:5497/trophy_verify
npx prisma db push --skip-generate
```

Expected: "Your database is now in sync with your Prisma schema", host 127.0.0.1:5497.

- [ ] **Step 2: Write the failing checks** in `scripts/verify-game-page.ts`, section "earnedAt". Fixtures: a family with one OFFICIAL set of 3 achievements plus a Platinum, and a second counting set with its own Platinum; users `ana`, `ben` and `gus`. `ana` ticks achievement A through `markAchievementComplete`; achievements B and C get one `createMany` for `ana` (bulk); `ben` ticks C; `gus` ticks every regular achievement through the mutation, which awards both Platinums in one `createMany`.

```ts
check("earnedAt is ana's own tick time", earned(ana, A), aTick.toISOString());
check("bulk-imported completions have no date", [earned(ana, B), earned(ana, C)], [null, null]);
check("ben's tick does not show on ana's page", earned(ana, C), null);
check("unearned has no date", earned(ben, A), null);
check("signed out has no date", earned(null, A), null);
check("two Platinums awarded together read as bulk", [earned(gus, plat1), earned(gus, plat2)], [null, null]);
```

(`earned(user, id)` reads `game(id) { achievementSets { achievements { id earnedAt } } }` as that user.)

- [ ] **Step 3: Run to see it fail**

Run: `npx tsx scripts/verify-game-page.ts`
Expected: GraphQL error `Cannot query field "earnedAt" on type "Achievement"`.

- [ ] **Step 4: Implement** `src/lib/earned-dates.ts` and `Achievement.earnedAt: DateTime` (nullable, `select: { achievementSetId: true }`, resolves `(await earnedDatesInSet(ctx, setId)).get(id) ?? null`). `bulkMarkedTimes` is one `userAchievement.groupBy({ by: ["createdAt"], where: { userId }, having: { achievementId: { _count: { gt: 1 } } } })`, with no `take` cap: it's one player's rows, unlike the feed's global query.

- [ ] **Step 5: Run to see it pass**, then `npm run lint && npm run build`.

- [ ] **Step 6: Commit** `feat: expose the signed-in player's earned date on achievements`

### Task 2: "Your copy", editions and family platforms

**Files:**
- Modify: `src/schema/types/game.ts` (a `GameCopy` object ref and `Game.myCopy`)
- Modify: `scripts/verify-game-page.ts` (section "myCopy")

**Interfaces:**
- Consumes: `bulkMarkedTimes(ctx)` from Task 1.
- Produces: `Game.myCopy: GameCopy` (nullable). `myCopy` resolves to `{ userId, gameId, gameFamilyId, gamePlatformId, platformId }` from the `UserGame` row, or null. Each `GameCopy` field runs its own query, so a page that doesn't select one doesn't pay for it.

- [ ] **Step 1: Write the failing checks.** Fixtures: games G1 (platform P1) and G2 (P2) in one family, a bundle on P1 containing the family; `ana` has a UserGame on G1 played on P2, two play sessions (2026-03-05 and 2026-01-20), a physical bundle item and a digital G1 item; `cal` has a UserGame on G1 and only a digital item; `dee` has a collection item but no UserGame; `eve` has a UserGame on G1 and nothing else; `fay` has a UserGame on G1 and completions written only by one `createMany`; `ben` ticks an achievement after ana's last tick.

```ts
check("signed out has no copy", copy(null, G1), null);
check("no library entry, no copy", copy(dee, G1), null);
check("platform is where ana plays it", copy(ana, G1).platform.id, P2.id);
check("a physical bundle makes it physical", copy(ana, G1).isDigital, false);
check("digital only", copy(cal, G1).isDigital, true);
check("no collection item", copy(eve, G1).isDigital, null);
check("first played is the earliest session", copy(ana, G1).firstPlayedOn, "2026-01-20T00:00:00.000Z");
check("never played", copy(cal, G1).firstPlayedOn, null);
check("ben's later tick is not ana's last trophy", copy(ana, G1).lastTrophyAt, latestTick.toISOString());
check("bulk rows don't count as last trophy", copy(fay, G1).lastTrophyAt, null);
check("editions reachable", game(G1).versions.map((v) => v.name), ["Standard", "Deluxe Edition"]);
check("family platforms reachable", game(G1).gameFamily.platforms.map((p) => p.slug), [P1.slug, P2.slug].sort());
```

- [ ] **Step 2: Run to see it fail** (`Cannot query field "myCopy"`).

- [ ] **Step 3: Implement** the fields:
  - `platform`: `t.prismaField` → `platform.findUnique` by `platformId`, null if unset.
  - `isDigital`: `collectionItem.findMany({ where: { userId, OR: [{ gameId }, { bundle: { gameFamilies: { some: { id: gameFamilyId } }, platforms: { some: { id: gamePlatformId } } } }] }, select: { isDigital: true } })`, then `items.length ? items.every((i) => i.isDigital) : null`.
  - `firstPlayedOn`: `playSession.aggregate({ where: { userId, gameId }, _min: { playedOn: true } })`.
  - `lastTrophyAt`: the player's completions in `achievementSet: { gameFamilyId, AND: [visibleSetWhere(ctx.user)] }`, newest first, `select: { createdAt: true }`; the first whose time isn't in `bulkMarkedTimes(ctx)`, else null.

- [ ] **Step 4: Run to see it pass**, then lint and build.

- [ ] **Step 5: Commit** `feat: add the signed-in player's copy to the game query`

### Task 3: `popularGames`

**Files:**
- Modify: `src/schema/queries/games.ts` (new `popularGames` query field)
- Modify: `scripts/verify-game-page.ts` (section "popularGames")

**Interfaces:**
- Produces: `popularGames(limit: Int = 6): [Game!]!` as in the contract.

- [ ] **Step 1: Write the failing checks.** Fixtures: games W1..W3 with UserGame rows created 1 day ago (W2: 3 rows, W1: 2, W3: 1), W4 with 5 rows created 8 days ago and no trophies; T1 with 2 trophies, T2 with 1, Z with none. Earlier sections have cleaned up, so the database holds nothing else and the expected lists are exact.

```ts
check("this week's adds first, most first", ids(popular(3)), [W2, W1, W3]);
check("topped up by trophies", ids(popular(6)), [W2, W1, W3, T1, T2]);
check("adds from 8 days ago are not this week", ids(popular(6)).includes(W4), false);
check("games without trophies are not filler", ids(popular(24)).includes(Z), false);
check("limit 0 is clamped to 1", ids(popular(0)), [W2]);
check("limit above 24 is clamped", popular(1000).length <= 24, true);
```


- [ ] **Step 2: Run to see it fail** (`Cannot query field "popularGames"`).

- [ ] **Step 3: Implement.** `limit = Math.min(Math.max(args.limit ?? 6, 1), 24)`. `userGame.groupBy({ by: ["gameId"], where: { createdAt: { gte: sevenDaysAgo } }, _count: { gameId: true }, orderBy: [{ _count: { gameId: "desc" } }, { gameId: "asc" }], take: limit })`; then, if short, `game.findMany({ where: { id: { notIn: weekIds }, trophies: { some: {} } }, orderBy: [{ trophies: { _count: "desc" } }, { id: "asc" }], take: limit - weekIds.length, select: { id: true } })`. Load the final ids with `game.findMany({ ...query, where: { id: { in: ids } } })` and return them in `ids` order.

- [ ] **Step 4: Run to see it pass**, then lint and build.

- [ ] **Step 5: Commit** `feat: add a popularGames query for the home page`

### Task 4: Ship

- [ ] **Step 1: Run every verify script** against the 5497 database: `verify-game-page`, `verify-trophy-progress`, `verify-account-deletion` (need the local `DATABASE_URL`), then `verify-http-routes`, `verify-profile-validation`, `verify-steam-bridge` (no database). Expected: each exits 0. `verify-cleanup.ts` (`db:verify`) isn't a test: it samples production rows against IGDB, so it's skipped.
- [ ] **Step 2:** `npm run lint && npm run build`. Commit this plan as `docs: add backend plan for the web redesign`, then push the four commits: `git push origin main`.
- [ ] **Step 3:** Check the Railway deploy of the pushed commit reaches SUCCESS and the API answers `{ popularGames { id } }` with no errors.
- [ ] **Step 4:** Stop the throwaway cluster (`pg_ctl -D $D stop`) and delete its directory.
- [ ] **Step 5:** Leave a hand-over note in the shared notes folder pointing Plan 3 at the contract section above.
