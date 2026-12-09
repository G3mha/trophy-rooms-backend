# Catalog Model, Plan 1: Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new schema, trophy rule and GraphQL API from the design, built and tested against a local database.

**Architecture:** Fresh Prisma baseline replacing migrations 0-5. The old GraphQL schema is removed in one step and rebuilt per area on the new models, with Pothos as today. Behavior is tested by `scripts/verify-*.ts` scripts that run real GraphQL operations against a disposable local Postgres, the pattern of today's `verify-trophy-progress.ts`.

**Tech Stack:** Node 23, TypeScript, Prisma 6, Pothos 4 (prisma + relay + validation plugins), graphql-yoga 5, Postgres 14 locally (`/opt/homebrew/opt/postgresql@14`), Supabase Postgres 17 in production.

**Spec:** `docs/superpowers/specs/2026-12-08-catalog-model-design.md`

Later plans, written after this one lands: 2 catalog import and data restore, 3 web, 4 iOS, 5 launch.

## Global Constraints

- Work happens in a git worktree, `~/Developer/trophy-rooms/trophy-rooms-backend-catalog`, on branch `catalog-model`. Other sessions use the main checkout, and Railway deploys `main`, so the branch is pushed as a branch and merges into `main` only at launch (Plan 5).
- Never run anything against production in this plan. The `db-guard` hook blocks destructive commands; local commands carry the local URL.
- Local database: `postgresql://postgres@127.0.0.1:5499/trophy_dev`, Postgres 14 data dir `~/Developer/trophy-rooms/.localdb` (outside the repos).
- Keep `notPlatinum`, `countsTowardTrophy` and the published-CUSTOM rule exactly as `src/lib/trophies.ts` has them today.
- `User.email` is `String? @unique`; the `email` field resolves `user.email ?? ""` for the owner and admins, `""` for others.
- Every public table gets RLS enabled; `anon` and `authenticated` hold no privileges on them.
- `npm run lint && npm run build` pass at the end of every task. Commits follow the repo's conventional, stacked style and are pushed to `origin catalog-model`.

## Review Focus

- Ticking an achievement whose list isn't linked to the run's release: rejected (Task 7 check).
- Two runs of one release reaching 100%: exactly one Trophy, pointing at the earlier run (Task 3 check).
- Deleting or unticking the run that earned a trophy: the trophy moves to the earliest other complete run, or goes (Task 3 check).
- Merging two products: every Copy and BuylistItem moves to the survivor, the loser's images are deleted, nothing is left pointing at it (Task 6 check).
- Creating a product with no releases, or a copy-backed run whose product doesn't hold the release: rejected (Tasks 6 and 7 checks).

---

### Task 1: Worktree and local database

**Files:**
- Create: the worktree (`git worktree add ../trophy-rooms-backend-catalog -b catalog-model` from the main checkout) and `npm ci` in it
- Create: `scripts/local-db.sh` (`init`, `start`, `stop`, `reset` on port 5499; `reset` drops and recreates `trophy_dev` only after checking the URL is on 127.0.0.1)
- Create: the worktree's `.env` (gitignored): the main checkout's `.env` with `DATABASE_URL` and `DIRECT_URL` pointing at the local database. The main checkout's `.env` is not changed in this plan.
- Modify: `CLAUDE.md` (a "Databases" section: this branch's `.env` is local; production commands need `db-backup` first)

- [ ] **Step 1:** Create the worktree; write `local-db.sh`; run `scripts/local-db.sh init && scripts/local-db.sh start`. Expected: `psql postgresql://postgres@127.0.0.1:5499/trophy_dev -c 'select 1'` prints 1.
- [ ] **Step 2:** Write the worktree's `.env`. Expected: `npx prisma migrate status` in the worktree names `127.0.0.1:5499`.
- [ ] **Step 3:** The Steam work left uncommitted email changes in the main checkout (`prisma/schema.prisma`, `src/context.ts`, `src/schema/types/user.ts`, `src/generated/pothos-types.ts`, `prisma/migrations/5_optional_user_email/`). Their substance is in Global Constraints; restore those files in the main checkout (`git checkout --` the four, delete the migration folder) so no other session commits them.
- [ ] **Step 4: Commit** `chore: develop against a local database`.

### Task 2: Schema baseline and an empty API

**Files:**
- Modify: `prisma/schema.prisma` (rewrite to the design's model tables, field for field; enums Region, ProductFormat, PlayMethod, Subscription, RunStatus = today's GameStatus values, GameRelationKind, PlatformKind)
- Delete: `prisma/migrations/0_init` … `5_optional_user_email`
- Create: `prisma/migrations/0_baseline/migration.sql` (generated, then appended: `CREATE EXTENSION IF NOT EXISTS pg_trgm`; generated `search_vector tsvector` columns with GIN indexes on `Achievement` (title, description) and trigram GIN indexes on `Game.title`, `Edition.name`, `DLC.name`, `Product.name`; `ALTER TABLE … ENABLE ROW LEVEL SECURITY` for every table; a `DO` block revoking all privileges from `anon` and `authenticated` only if those roles exist)
- Delete: everything under `src/schema/types`, `src/schema/queries`, `src/schema/mutations` except `user.ts` types, `profile.ts`, `account.ts` (trimmed to compile); `src/lib/library.ts`
- Create: `scripts/lib/verify.ts` (the `check`, `run`, `resetDatabase` helpers from `verify-trophy-progress.ts`, refusing any non-local `DATABASE_URL`)
- Create: `scripts/verify-baseline.ts`

**Interfaces:**
- Produces: Prisma models Game, GameRelation, Edition, Release, ReleaseDate, DLC, Platform, PlatformRelease, PlatformCompatibility, Product, AchievementSet, Achievement, Copy, Run, RunAchievement, Trophy, PlaySession, BuylistItem, SellListItem, ProfileShowcaseEntry (gameId), UserSocialLink, User.
- Produces: `run<T>(user, source, variables)`, `check(name, actual, expected)`, `finish()` in `scripts/lib/verify.ts`.

- [ ] **Step 1: Write `verify-baseline.ts`** checking against the local database: zero public tables without RLS; `pg_trgm` installed; `Achievement.search_vector` exists; inserting two Users with `email = NULL` succeeds; `Trophy` rejects a second row for the same (user, release); `Edition` rejects a duplicate (game, slug).
- [ ] **Step 2:** Run it; expect failure (old schema).
- [ ] **Step 3:** Rewrite the schema, `npx prisma migrate dev --create-only --name baseline` with the local URL, append the SQL above, `scripts/local-db.sh reset` then `npx prisma migrate deploy` locally, delete the old resolvers, trim the rest until `npm run build` passes.
- [ ] **Step 4:** Run `verify-baseline.ts`; expect all checks to pass. Lint and build.
- [ ] **Step 5: Commit** in two: `feat(db): new catalog and play model baseline` and `refactor(api): drop resolvers for the old model`.

### Task 3: Trophy rule

**Files:**
- Modify: `src/lib/trophies.ts`
- Modify: `scripts/verify-trophy-progress.ts` (rewritten on the new model with Prisma fixtures; GraphQL comes in Task 7)

**Interfaces:**
- Produces: `gatingSetsWhere(releaseId: string): Prisma.AchievementSetWhereInput`, `runProgress(db, runId): Promise<{ ticked: number; total: number }>`, `settleRun(db, runId): Promise<void>` (sets or clears `completedAt`, creates, moves or removes the Trophy), `settleReleaseTrophies(db, releaseId): Promise<void>` (every run of the release), `settleAfterRunDeleted(db, userId, releaseId)`. Keeps `trophyEligibleSetWhere`, `notPlatinum`, `trophySetsFirstOrderBy`.

- [ ] **Step 1: Write the checks:** vanilla release, DLC list linked, Edition without the DLC: base ticks alone complete the run. GOTY Edition including the DLC: base ticks alone leave it incomplete; base + DLC complete it. A list with `countsTowardTrophy=false` never gates. Platinum-tier items are not counted. A release with no gating lists: `runProgress` total 0, no Trophy ever. Second run of the same release reaching 100%: still one Trophy, `runId` = first run, both runs have `completedAt`. Unticking in the first run: Trophy moves to the second. Deleting the second run too: Trophy gone. Adding a new gating list to a release with a Trophy, then `settleReleaseTrophies` not called: Trophy stays. Status COMPLETED on an incomplete run: no Trophy.
- [ ] **Step 2:** Run; expect failure.
- [ ] **Step 3:** Implement; a Trophy is created with `upsert` on (userId, releaseId) so concurrent completions can't make two.
- [ ] **Step 4:** Run; all pass. Lint, build.
- [ ] **Step 5: Commit** `feat(trophies): one trophy per release, earned by runs`.

### Task 4: Catalog read API

**Files:**
- Create: `src/schema/types/{game,edition,release,dlc,platform,achievement-set,achievement}.ts`, `src/schema/queries/{games,releases,platforms}.ts`
- Modify: `src/lib/fulltext-search.ts` (table and column names for Game, Edition, DLC, Product; same fallbacks)
- Create: `scripts/verify-catalog.ts`

**Interfaces:**
- Produces GraphQL types `Game { id slug title … relations editions releases dlcs }`, `Edition { id slug name isDefault includedDlcs releases }`, `Release { id edition platform releaseDates cover achievementSets gatingAchievementSets products }`, `Platform { id slug name kind hasReleases compatibleWith { platform method note } }`, `AchievementSet { … countsTowardTrophy dlc releases }`.
- Produces queries `game(slug)`, `release(id)`, `games(search, platformSlug, first, after)` (relay), `platforms`.

- [ ] **Step 1: Write checks:** a fixture Game with two Editions and three Releases resolves `game(slug)` with editions → releases nested; `games(search: "ocarina")` finds "The Legend of Zelda: Ocarina of Time" through trigram search and the normalized `searchTitle`; `release.gatingAchievementSets` matches `gatingSetsWhere`.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** `feat(api): catalog read queries for games, editions and releases`.

### Task 5: Catalog curation mutations

**Files:**
- Create: `src/schema/mutations/{games,editions,releases,dlcs,platforms,achievement-sets,achievements}.ts`
- Modify: `scripts/verify-catalog.ts`

**Interfaces:**
- Produces mutations (TRUSTED+ unless noted): `createGame` (also creates its default Edition, "Standard"), `updateGame`, `relateGames(from, to, kind)`, `createEdition`, `updateEdition` (incl. `includedDlcIds`; calls `settleReleaseTrophies` for its releases when DLC changes), `createRelease`, `updateRelease`, `setReleaseDate(releaseId, region, date)`, `createDlc`, `updateDlc`, `createPlatform` (ADMIN), `setCompatibility` (ADMIN), `createAchievementSet` (releases must belong to the set's game), `updateAchievementSet` (settles on `countsTowardTrophy` change), achievement create/update/delete (delete settles). Mutation errors use `MutationErrorRef` as today.

- [ ] **Step 1: Write checks:** a USER can't call `createGame`; a new game has exactly one Edition with `isDefault`; linking a set to a release of another game is rejected; flipping `countsTowardTrophy` off completes a run that only lacked that list; adding a DLC to an Edition's included DLC un-completes a run lacking the DLC ticks; deleting an achievement completes a run that lacked only that one.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** one per area: games and editions, releases and DLC, platforms, achievement lists.

### Task 6: Products and box art

**Files:**
- Create: `src/schema/types/product.ts`, `src/schema/queries/products.ts`, `src/schema/mutations/products.ts`
- Modify: `src/lib/supabase.ts` (generalize the avatar helpers to `signStorageUrl(bucket, path)` and `deleteStorageObjects(bucket, paths)`; avatars keep working)
- Create: `supabase/storage/product-images.sql` (private bucket, 5 MB, jpeg/png/webp; insert allowed to authenticated users under `<productId>/` only)
- Create: `scripts/verify-products.ts`

**Interfaces:**
- Produces type `Product { id name platform format storefront region variant serial barcode releaseDate mediaCount contents releases includedDlcs frontImageUrl backImageUrl createdBy }` (image URLs signed).
- Produces queries `productByBarcode(barcode)`, `products(releaseId)`; mutations `createProduct` (any signed-in user; at least one release), `updateProduct` (creator, TRUSTED, ADMIN), `setProductImage(productId, side, path)` (deletes the image it replaces), `mergeProducts(keepId, mergeId)` (ADMIN), `deleteProduct(id)` (ADMIN, only while no Copy or BuylistItem uses it; deletes its images).

- [ ] **Step 1: Write checks:** `createProduct` without releases fails; a USER can't update someone else's product; `productByBarcode` finds an exact barcode only; `mergeProducts` moves two Copies and a BuylistItem to the survivor, deletes the merged product, and calls `deleteStorageObjects` for its images (stubbed, call recorded).
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** `feat(api): products with box art` and `chore(storage): private product-images bucket`.

### Task 7: Copies, runs and ticking

**Files:**
- Create: `src/schema/types/{copy,run,trophy}.ts`, `src/schema/queries/{collection,library,trophies}.ts`, `src/schema/mutations/{copies,runs}.ts`
- Modify: `scripts/verify-trophy-progress.ts` (now through GraphQL)

**Interfaces:**
- Produces types `Copy { id product hasDisc hasBox hasManual hasExtras isSealed condition purchasePrice purchasedAt notes }`, `Run { id release device method copy subscription status startedAt finishedAt completedAt progress { ticked total } achievements }`, `Trophy { id release run earnedAt history: [Run] }`.
- Produces queries `myCollection`, `myRuns(status)`, `myTrophies`, `userTrophies(userId)`; mutations `addCopy`, `updateCopy`, `removeCopy`, `createRun`, `updateRun`, `deleteRun` (settles), `setRunAchievement(runId, achievementId, earned)` (settles).

- [ ] **Step 1: Write checks:** ticking an achievement from a list not linked to the run's release fails; a run whose copy's product doesn't hold the release fails; the Task 3 trophy scenarios pass again through these mutations; `deleteRun` on the earning run moves the trophy; `myRuns(status: BACKLOG)` lists planned runs with no device.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** `feat(api): collection copies`, `feat(api): runs and achievement ticking`.

### Task 8: Buylist, sell list, play sessions

**Files:**
- Create: `src/schema/{types,queries,mutations}/{buylist,sell-list,play-sessions}.ts`

**Interfaces:**
- Produces `BuylistItem { id product release priority targetPrice notes }` (exactly one of product or release), `SellListItem { id copy price status }`, `PlaySession { id run playedOn minutes notes }`, with the CRUD mutations today's files have, re-pointed at Product, Release, Copy and Run.

- [ ] **Step 1: Write checks** in `scripts/verify-products.ts` and `verify-trophy-progress.ts`: a buylist item with both or neither of product and release is rejected; a play session on someone else's run is rejected; marking a sell list item SOLD keeps the Copy (as today).
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** one per list.

### Task 9: Search, leaderboards, activity, profiles, account deletion

**Files:**
- Create: `src/schema/queries/{global-search,autocomplete,leaderboard,activity}.ts`
- Modify: `src/schema/mutations/{profile,account}.ts`, `src/lib/profile.ts`, `scripts/verify-account-deletion.ts`

**Interfaces:**
- Global search returns games, releases, DLC and products. Leaderboards count Trophies per user. Activity feeds list run status changes and trophies. Showcase lists keep pointing at Game (PLATINUMS: games with a Trophy on any release; COLLECTION: games with a Copy of a product holding one of its releases).
- `deleteMyAccount` deletes runs, copies, trophies and lists, prunes avatars as today, sets `Product.createdBy` and `AchievementSet.createdBy` to null, then deletes the Supabase user.

- [ ] **Step 1: Write checks:** account deletion leaves the user's products in place with no creator and removes every personal row; the PLATINUMS showcase drops a game whose only Trophy was removed; global search finds a product by serial.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** one per area.

### Task 10: Platforms and compatibility seed

**Files:**
- Create: `scripts/seed-platforms.ts` (replaces today's, idempotent, dry run by default, `--apply` writes): every platform today's catalog had, plus Steam Deck, Analogue Pocket and MiSTer with `hasReleases=false`, and the compatibility rows (PS2 → PS1 BACKWARD_COMPATIBLE; PS3 → PS1 BACKWARD_COMPATIBLE; Switch → NES/SNES/N64/GB/GBA/Game Boy Color/Genesis/GameCube OFFICIAL_EMULATION; Switch 2 → Switch BACKWARD_COMPATIBLE; Wii → GameCube BACKWARD_COMPATIBLE; Wii U → Wii BACKWARD_COMPATIBLE; PS4/PS5 → PS1/PS2/PSP OFFICIAL_EMULATION; Xbox One/Series → Xbox/Xbox 360 OFFICIAL_EMULATION; Xbox Series → Xbox One BACKWARD_COMPATIBLE; PS5 → PS4 BACKWARD_COMPATIBLE; Analogue Pocket → GB/GBC/GBA FPGA; MiSTer → NES/SNES/Genesis/GB/GBA FPGA; Steam Deck → PC NATIVE)
- Modify: `scripts/verify-catalog.ts`

- [ ] **Step 1: Write check:** after seeding twice, platform and compatibility counts are unchanged; `platform(slug: "ps2").compatibleWith` includes PS1 BACKWARD_COMPATIBLE.
- [ ] **Step 2-4:** Fail, implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): seed platforms and what plays what`. Then run every `verify-*.ts` once more, `npm run lint && npm run build`, and push `catalog-model`.
