# Catalog Model, Plan 1: handoff to Plans 2-5

Plan 1 (backend schema, trophy rule, GraphQL API) is built on branch `catalog-model`, tested against a local database, and reviewed task by task and as a whole. This file keeps the decisions and loose ends that the later plans need. It replaces the execution ledger, which was scratch.

## Decisions made while building (rulings)

| # | Decision | Cost if wrong |
|---|---|---|
| R3 | `Release.products` arrived with the Product type (Task 6) | none |
| R5 | CLAUDE.md's data model section replaced with the design's curation, trophy and consistency rules | a docs edit |
| R6 | `Product.createdBy` and `AchievementSet.createdBy` are SetNull on user deletion | none |
| R8 | `countsTowardTrophy` stays read-only in GraphQL; scripts flip it and call `settleReleaseTrophies` | one mutation argument later |
| R9 | Catalog rows that runs, trophies, copies or buylist items point at can't be deleted (Restrict) | admins clear personal rows first |
| R11 | Admin user search and `setUserRole` kept unchanged | delete two files |
| R12 | `Trophy.earnedAt` always equals its earning run's `completedAt`; moving a trophy moves the date | earnedAt semantics change |
| R13 | A raised bar (new list or achievement, `countsTowardTrophy` on, DLC added to an edition) never takes a trophy away | one option flip |
| R14 | Plan Task 5's "adding DLC un-completes a run" check replaced to match R13 | flip back with R13 |
| R15 | Any signed-in user can create CUSTOM lists; OFFICIAL and COMPLETIONIST need TRUSTED+ (as before) | tighten permissions |
| R16 | `updateProduct` refuses to drop a release that a run on one of its copies uses | a few lines |
| R17, R23 | Unticking clears completion only when a tick was really removed and it was in a gating list (not Platinum) | one condition |
| R18 | `Run.notes` added (owner-only) | a field |
| R19, R21, R27 | Deleting an account deletes all its CUSTOM lists (then settles their releases) and purges the whole box-art folder of every product it created; product rows stay with no creator. This also removes art other collectors see, since uploaders aren't tracked | other users lose a public list or box art |
| R20 | `fastestCompletions` restored on runs (first tick to trophy) | one query field |
| R22 | Steam, Epic and GOG are storefronts on DIGITAL products, not platforms | re-add three platforms |
| R24 | Sell list hides REMOVED (withdrawn) items unless asked | a filter default |
| R25 | Verify scripts run against `trophy_test`; they refuse any database not ending in `_test` | one URL in commands |
| R26 | NSO GameCube is Switch 2 only; Switch 2 carries all the NSO emulation rows | picker suggestions only |
| R28 | `coverUrl` everywhere; activity and autocomplete `type` fields are enums | renames |

Accepted as built: enum `RunSubscription` (GraphQL reserves `Subscription`); `Run.copy` and `Run.notes` owner-only; achievement search covers public lists only; run activity dated by `Run.updatedAt`; `run(id)` returns null for someone else's run.

## Open for the user

- A published one-item CUSTOM list can create a trophy for a release that has no other lists. The design allows it; decide whether it should.

## Plan 2 (catalog import and data restore)

- Reset `trophy_dev` first; it holds leftover verify fixtures. Verify scripts now use `trophy_test`, so imports into `trophy_dev` survive them.
- `src/lib/igdb.ts` still maps `steam`, `epic`, `gog` as platform slugs. Map them to the `pc` platform with DIGITAL products whose storefront is Steam, Epic or GOG (R22). Restored cache entries on the `steam` platform need the same mapping.
- Platform launch dates and pictures weren't seeded (the old values came from IGDB at import time).
- Old scripts still target removed models: port or delete them (`scripts/test-search.ts`, `scripts/verify-cleanup.ts`, `scripts/backfill-search-titles.ts`, every `fix-*`/`import-*` that uses `settleFamilyTrophies` or GameFamily).
- Prisma-written imports bypass the "one default edition per game" rule the mutations enforce; keep it in import code (a partial unique index was deferred).

## Plans 3-4 (web and iOS)

- First task: make `setProductImage` reject an OMITTED `path` (only an explicit `null` clears a side). Today an omitted path clears the stored image, and Apollo iOS sends a nil optional as omitted, so a client bug would delete art irreversibly.
- Box art: upload FRONT, save it, then upload BACK and save it. Saving one side prunes unsaved uploads in the folder.
- A run can show `completedAt` with `progress.ticked < total` (a raised bar). Unticking a gating item then takes the trophy; confirm before unticking in that state.
- Fetch pages by id: `game(id | slug)`, `product(id)`, `dlc(id)`, `run(id)`, `platform(slug)`. Catalog mutations return `{ success, id, error }` (read the row back); personal mutations return the changed object.
- Old mutation names are gone: `convertBuylistToCollection` → `markAsPurchased`; `markAsSoldAndRemoveFromCollection` → `markAsSold` then `removeCopy`.

## Plan 5 (launch)

- Production still has the old, empty tables and enum types; drop them (after `~/.claude/bin/db-backup`) before applying `0_baseline`. Check `pg_trgm`'s schema on Supabase (it may live in `extensions`).
- Confirm the backend connects as the table owner (RLS with no policies relies on it). Future tables need their own RLS and revoke lines; consider revoking default privileges on public tables from `anon` and `authenticated` (a production config change: ask).
- Apply `supabase/storage/product-images.sql` by hand; add `drop policy if exists` first so it can be re-run.
- Flush Redis search and autocomplete keys at launch; cached entries hold old-model ids and shapes.
- Add a sweeper for upload folders with no product row (uploads into product-less folders are never cleaned).
- CLAUDE.md's "On this branch `.env` points at the local database" needs rewording once the branch merges.

## Deferred minor findings (reviewed, can wait)

Verify-script type errors under `noUncheckedIndexedAccess`; untested tie order; settle without `orderBy` or row lock; N+1 queries in `Game.releases`, `Game.relations` and `Release.gatingAchievementSets`; search capped at 1,000 title matches; untested search fallbacks; Prisma's 5-second transaction timeout on large settles and account deletion; `relateGames` has no cycle check; FRONT/BACK concurrent saves can prune each other's upload; small races in `deleteProduct`, `deleteRun` and the R16 guard; global search's `ceil(limit/4)` quota can drop the product group at limits 5, 6 and 9 (use `floor`); the cache-invalidation check assumes Redis is unset locally; unindexed activity sorts and uncached leaderboards; batch-signing image URLs.
