# Catalog Model Plan 3a: API additions the web port needs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the fields, queries and mutations the web app still needs on the new API, so Plan 3b can port every page without losing a feature.

**Architecture:** These are additive changes to the Pothos schema on branch `catalog-model`. There are no schema migrations, because every new field is computed from existing tables. A committed `schema.graphql` becomes the contract the web codegen checks against.

**Tech Stack:** Node, TypeScript, Prisma 6, Pothos, GraphQL Yoga. The checks are the `scripts/verify-*.ts` scripts, run on `trophy_test`.

**Spec:** `docs/superpowers/specs/2026-12-08-catalog-model-design.md` (the model and the trophy rule). The gap list comes from the web API mapping, committed at `trophy-rooms-web` branch `catalog-model`, `docs/superpowers/plans/2026-12-11-catalog-model-3-api-mapping.md`, section 5.

## Global Constraints

- Work on branch `catalog-model` in `~/Developer/trophy-rooms/trophy-rooms-backend-catalog`. Push to `origin catalog-model` (PR #2) at the end. Never merge, and never touch production.
- Checks run on `postgresql://postgres@127.0.0.1:5499/trophy_test`, with the URL in every command (CLAUDE.md, "Databases"). `trophy_dev` holds the evidence build. Read it for spot checks, but never write to it.
- Never add a migration. Every field here is computed from existing tables.
- Privacy follows the existing visibility rules. A CUSTOM list is visible only to its owner until published (`publicSetWhere` and `trophyEligibleSetWhere` in `src/lib`). Another user's `Run.notes`, `Copy`, prices and play-session notes are never public. A Trophy's public user fields are the same as the public profile's: id, name, avatarUrl.
- Admin mutations require `ADMIN`, and use the same auth helpers as the existing catalog mutations (`src/schema/mutations/`).
- Delete mutations refuse when user data hangs on the row. User data means Runs, Copies (through Products), Trophies, BuylistItems, RunAchievements, and lists other users created. The refusal is the existing `MutationError` shape, with a message that names the count.
- `npm run lint`, `npm run build` and the touched `verify-*` scripts pass before each commit. `npm run schema:print` output is committed with every schema change.
- Commits are small conventional commits, with no attribution lines.

## Review Focus

- **A private list leaking.** `achievementSets`, `Achievement.earnedPercent`, `Game.achievementCount` and `DLC.achievementSets` must not reveal another user's unpublished CUSTOM list. A reasonable person expects their draft list to stay private. Task 4 and Task 6 checks pin this.
- **A delete that orphans user data.** `deleteGame`, `deleteRelease`, `deleteEdition`, `deleteDlc` and `deletePlatform` on a row with any user data must refuse and leave everything as it was. Task 6 checks pin this.
- **Another player's private fields.** `userRuns` returns progress, status, release and dates, but never notes, copy or subscription. Task 2 checks pin this.
- **A thin catalog.** `popularGames` with fewer recent adds than `limit`, or none at all, still returns up to `limit` games, filled by trophy count. On an empty database it returns an empty list, not an error. Task 3 checks pin this.
- **A slow catalog page.** `achievementCount`, `trophyCount` and `earnedPercent` on a page of 50 games or 100 achievements must not run one query per row. Use grouped counts. The checks count Prisma queries with `$on("query")`, the way the existing verify scripts do where available. If they don't, the check asserts the result and the task report names the approach.

---

### Task 1: Commit the schema as the web's contract

**Files:**
- Create: `scripts/print-schema.ts`, `schema.graphql`
- Modify: `package.json` (script `schema:print`), `.github/workflows/ci.yml` (Lint and build job)

**Interfaces:**
- Produces: `schema.graphql` at the repo root. It's sorted with `lexicographicSortSchema`, then `printSchema`. Plan 3b's codegen reads it.

- [ ] **Step 1:** Write `scripts/print-schema.ts`. It imports `schema` from `src/schema/index.ts` and writes the sorted SDL to `schema.graphql`. It never touches a database, so set no URL. Add `"schema:print": "tsx scripts/print-schema.ts"` to `package.json`.
- [ ] **Step 2:** Run `npm run schema:print` and commit `schema.graphql`.
- [ ] **Step 3:** In CI's "Lint and build" job, after Build, run `npm run schema:print`. The existing "Check generated files are up to date" step then fails a stale `schema.graphql`. Confirm it locally: change one field description, run the two commands, see a dirty tree, then revert.
- [ ] **Step 4:** Lint and build, then commit: `chore: commit the GraphQL schema so the web can check its queries against it`.

### Task 2: Player stats and runs

**Files:**
- Modify: `src/schema/types/` (User, Run), `src/schema/queries/` (runs)
- Test: `scripts/verify-trophy-progress.ts` (or the verify script that already covers runs; name it in the report)

**Interfaces:**
- Produces:
  - `User.trophyCount: Int!`: the user's Trophy rows.
  - `User.achievementCount: Int!`: distinct achievements ticked in any of the user's runs. Platinum tier is excluded, since it's derived (`notPlatinum`).
  - `User.stats: UserStats!`, with `goldCount`, `silverCount` and `bronzeCount`: distinct ticked achievements by tier.
  - `UserStats.completionRate: Float!`: trophies divided by the distinct releases the user has runs of that have at least one gating list. It's 0 when there are none.
  - `Query.userRuns(userId: ID!, status: RunStatus, first: Int = 50, after: ID): [Run!]!`: public. It exposes only id, status, release, startedAt, finishedAt, completedAt and progress. `notes`, `copy`, `subscription`, `device` and `method` resolve to null when the viewer isn't the owner.
  - `Query.myRuns(status: RunStatus, gameId: ID, releaseId: ID): [Run!]`: the existing query, plus the two filters.

- [ ] **Step 1: Write the failing checks.** Seed two users. User A has 2 runs on releases with gating lists, ticks 1 gold, 2 silver and 1 bronze, and earns 1 Trophy. Assert:
  - A's `trophyCount` is 1, `achievementCount` is 4, and the tier counts are 1, 2 and 1.
  - `completionRate` is 0.5.
  - User B calling `userRuns(userId: A)` sees status and progress, with null notes and null copy.
  - `myRuns(gameId:)` returns only that game's runs.
- [ ] **Step 2:** Run the checks and see them fail.
- [ ] **Step 3:** Implement with grouped counts: `groupBy` or `count` with `distinct`, not per-row loops.
- [ ] **Step 4:** Run the checks and see them pass. Then `npm run schema:print`, lint, build and commit: `feat: expose player trophy stats and another player's runs`.

### Task 3: Browsing the catalog

**Files:**
- Modify: `src/schema/types/game.ts` (or wherever `Game` and `Query.games` live), `src/lib/search` helpers if `games` uses them
- Test: `scripts/verify-catalog.ts`

**Interfaces:**
- Produces:
  - `enum GameOrderBy { TITLE_ASC TITLE_DESC CREATED_AT_DESC CREATED_AT_ASC ACHIEVEMENT_COUNT_DESC TROPHY_COUNT_DESC }`. These are the six values the web's games page uses today.
  - `Query.games(..., orderBy: GameOrderBy = TITLE_ASC, hasAchievements: Boolean)`. `hasAchievements: true` keeps games with at least one achievement in a gating-eligible list (`trophyEligibleSetWhere`), and `false` keeps the rest.
  - `Game.achievementCount: Int!`: achievements in the game's trophy-eligible lists, Platinum excluded.
  - `Game.trophyCount: Int!`: Trophy rows on the game's releases.
  - `Query.popularGames(limit: Int = 6): [Game!]!`: games ranked by Runs created in the last 7 days. If fewer than `limit` games have any, fill the rest by `trophyCount` descending, then by title, with no duplicates. This is the web redesign spec's home rule, with Runs in place of the old `UserGame` rows.

- [ ] **Step 1: Write the failing checks:**
  - Each order returns the expected sequence on a seeded set of 5 games.
  - `hasAchievements` splits that set correctly.
  - `popularGames(limit: 3)`: one game with 2 recent runs ranks first, and the rest fill by trophies. With no runs at all, it returns 3 by trophies. On an empty catalog, it returns `[]`.
  - A cursor page with `orderBy: ACHIEVEMENT_COUNT_DESC` gives the same order across `after` pages, with no repeats.
- [ ] **Step 2:** Run the checks and see them fail.
- [ ] **Step 3:** Implement. The count orders need the counts in SQL, through a subquery or raw ordering, so cursor paging stays correct. Keep `searchTitle` ranking when `search` is set, and apply `orderBy` only without a search.
- [ ] **Step 4:** Run the checks and see them pass. Then schema print, lint, build and commit: `feat: sort and filter games by trophies and add the popular games query`.

### Task 4: Trophy holders and achievement rarity

**Files:**
- Modify: the Trophy, Release, Game and Achievement types
- Test: `scripts/verify-trophy-progress.ts`

**Interfaces:**
- Produces:
  - `Trophy.user: PublicUser!`: id, name and avatarUrl only. Reuse the public profile's type if one exists.
  - `Release.trophies(first: Int = 20): [Trophy!]!`: newest first.
  - `Game.trophyHolders(first: Int = 20): [Trophy!]!`: across the game's releases, newest first.
  - `Achievement.earnedPercent: Float`: of the users with a Run on a release the achievement's list links to, the share who ticked it in any run. It's null when no one has such a run. Only lists the viewer can see resolve.

- [ ] **Step 1: Write the failing checks:**
  - 3 users run a release and 1 ticks an achievement, so `earnedPercent` is 33.3 to within 0.1.
  - The holders lists return the earned trophies newest first, with public user fields only.
  - An unpublished CUSTOM list's achievement isn't reachable by another viewer.
- [ ] **Step 2:** Run the checks and see them fail.
- [ ] **Step 3:** Implement. `earnedPercent` for a list's achievements is computed once per list, with two grouped queries, not per achievement.
- [ ] **Step 4:** Run the checks and see them pass. Then schema print, lint, build and commit: `feat: show trophy holders and how many players earned each achievement`.

### Task 5: Products and DLC

**Files:**
- Modify: the Product and DLC types and `Query.products`
- Test: `scripts/verify-products.ts`

**Interfaces:**
- Produces:
  - `Query.products(releaseId: ID, search: String, platformSlug: String, first: Int = 50, after: ID): [Product!]!`. `releaseId` becomes optional. `search` matches the product name, serial or barcode, case-insensitive. Ordered by name, then id.
  - `DLC.releases: [Release!]!`: the releases whose Edition includes the DLC, plus releases linked through a list that belongs to it.
  - `DLC.achievementSets: [AchievementSet!]!`: the lists with `dlcId` equal to this DLC, under the viewer's visibility rules.

- [ ] **Step 1: Write the failing checks:**
  - `products` with no arguments lists every Product, by name.
  - `search` finds by serial and by barcode.
  - `platformSlug` filters.
  - The old call with only `releaseId` still works.
  - A DLC's `releases` and `achievementSets` match a seeded Edition and list.
- [ ] **Step 2:** Run the checks and see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the checks and see them pass. Then schema print, lint, build and commit: `feat: browse products without a release and show where a DLC applies`.

### Task 6: Admin catalog tools

**Files:**
- Modify: `src/schema/mutations/` (catalog), and the AchievementSet and Achievement types
- Test: `scripts/verify-catalog.ts` (admin section)

**Interfaces:**
- Produces:
  - Mutations, all ADMIN-only, each returning the existing catalog mutation result:
    - `deleteGame(id)`, `deleteRelease(id)`, `deleteEdition(id)`, `deleteDlc(id)`
    - `updatePlatform(id, input)`, `deletePlatform(id)`
    - Whatever writes platform launch dates in this model. Read `prisma/schema.prisma` for how platform launch dates are stored, and expose create/update/delete for them under names that match the model.
  - Delete rules:
    - Deleting a Game removes its Editions, Releases, ReleaseDates, DLC, its lists and its GameRelations.
    - Deleting a Release unlinks it from Products and lists.
    - Deleting the default Edition is refused while the Game exists.
    - Every delete refuses on user data (Global Constraints).
  - `Query.achievementSets(gameId: ID, search: String, first: Int = 50, after: ID): [AchievementSet!]!`: under the viewer's visibility rules.
  - `AchievementSet.game: Game!`
  - `Achievement.achievementSet: AchievementSet!`
  - `UpdateAchievementSetInput.type: AchievementSetType`: ADMIN only.
  - Changing the type, or anything that changes what gates a trophy, ends with `settleReleaseTrophies` for the touched releases (CLAUDE.md, the Trophy Rule).

- [ ] **Step 1: Write the failing checks:**
  - For each delete: refused with one Run attached, then allowed when clean, removing exactly the rows listed above.
  - Deleting a default Edition is refused.
  - `updatePlatform` renames a platform.
  - A non-admin gets an auth error.
  - `achievementSets(gameId)` hides another user's draft list.
  - Updating a list's `type` is admin-only.
- [ ] **Step 2:** Run the checks and see them fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the checks and see them pass. Then schema print, lint, build and commit one commit per mutation group:
  - `feat: let admins delete catalog rows that no one's data depends on`
  - `feat: let admins edit and delete platforms and their launch dates`
  - `feat: look up lists and their game for the admin pages`
  - `feat: let admins change a list's type`

### Task 7: Close out

- [ ] **Step 1:** Run every `scripts/verify-*.ts` on `trophy_test`, then lint and build.
- [ ] **Step 2:** Start the API on `trophy_dev` (`npm run dev`, which reads `.env`'s local URL). Spot-check with curl that the following resolve on the evidence build: `popularGames`, `games(orderBy: TROPHY_COUNT_DESC, first: 5)`, `game(slug: "the-legend-of-zelda-breath-of-the-wild") { achievementCount trophyCount }` and `products(search: "zelda", first: 5)`. Stop the server.
- [ ] **Step 3:** Push `catalog-model`.

## Calls Claude made writing this plan

- **Parity, not new features.** Each gap from the mapping is added when a page the web shows today needs it.
- **Gaps skipped:**
  - bulk mutations (the admin pages loop on the client)
  - per-achievement activity rows (the feed shows run and trophy events)
  - age rating and screenshots (no source in the new import)
  - offset paging for admin tables (the admin pages use cursors)
- **Public runs.** `userRuns` is public, because the old public profile showed games in progress. Notes, copy, subscription, device and method stay private.
- **Popular this week** counts Runs created in the last 7 days. That's the web redesign's rule, moved from `UserGame` to `Run`.
