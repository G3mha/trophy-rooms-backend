# Plan 3a rulings

These are the calls made while running Plan 3a (API additions for the web port), in the order they were made. The plan and spec didn't settle them. Each says what was decided, why, and what it costs if it's wrong.

- Ruling R1 (3a): before review; Platinum's earnedPercent is the share of those players who hold the Trophy for a release the list links to (the Platinum is derived, so 'earned' means the trophy); Game.trophyHolders returns one row per user (their newest trophy on the game); a holders list that repeats a person reads as a bug; cost if wrong: two small resolver changes.
- Ruling R2 (3a, Task 5 NEEDS_CONTEXT): DLC.releases = union of the direct DLCReleases link (6,470 of 8,548 DLCs on trophy_dev), Edition-includes and visible list-linked releases; the plan missed the direct link; cost if wrong: none (superset). Implementer's defaults accepted: platformSlug filters the Product's own platform; list path uses visibleSetWhere; search normalizes barcodes; first clamped 1-100.
- Ruling R3 (3a): fix by refusing the delete while any product would be left with no release ('N products hold only this release; delete them first'), like deletePlatform; smallest change, no file cleanup path needed; cost if wrong: an admin deletes products first.
- Ruling R4 (3a): completionRate = percent 0-100 one decimal; denominator = gated releases with a non-BACKLOG run (matches main and the GAMES_PLAYED leaderboard); overrides the plan's 'releases the user has runs of'; cost if wrong: a one-line change.
- Ruling R5 (3a): dlcId stays create-only (the old admin never edited a list's DLC); fix the 3b plan text, no backend change.
- Ruling R6 (3a): the final fix wave takes Important 1-2 and Minors orderBy-with-search, CI steps, SDL descriptions, private-draft type guard, leaderboard Platinum, userRuns createdAt order; everything else as the final review triaged it.

## Deferred minor findings

The final review triaged these. The ones it said to fix before the web port relied on them were fixed in the final fix wave (R6). The rest can wait.

- Task 1: minor (deferred): print-schema writes schema.graphql relative to cwd (anchor with import.meta.url); CI ::error:: text says 'Build changed tracked files'.
- Task 2: minor (deferred): per-user stats resolvers run per row if ever selected on a user list (loader keyed by userId); userRuns{progress} counts one query per distinct release (pre-existing batchProgress); achievementCount and stats each run tickedByTier; userRuns orders by updatedAt (private edits reorder the public list, cursor skips); consider createdAt/startedAt; leaderboard ACHIEVEMENTS SQL counts Platinum ticks while User.achievementCount excludes them (outside task); Run.achievements still public under visibleSetWhere.
- Task 3: minor (deferred): countsTowardTrophy branch of trophyEligibleAchievementSql not pinned by a check (move the non-counting list to a lower-ranked game); schema descriptions missing for 'orderBy ignored with search' and popularGames limit cap 50; after-paging untested on descending forward orders; trophy-count join cost unmeasured (0 trophies on trophy_dev); popularGames counts runs not distinct players.
- Task 4: minor (deferred): holders cap 50 undocumented in the schema (tell Plan 3b: first > 50 returns 50); no check for same-earnedAt ties in trophyHolders; earnedPercent batches per list, not per request (60 queries if selected on a 30-game run list); per-holder avatar signing on a cold cache; report's original concerns text stale.
- Task 5: minor (deferred): products(releaseId:) default now 50 rows (tell Plan 3b to pass first or use Release.products); no trigram index on Product serial/barcode; DLC.releases one query per DLC (not reached by any planned page).
- Task 6: minor (deferred): check-then-delete not atomic (transaction alone doesn't close it; leave); ownerless OFFICIAL/COMPLETIONIST list can be changed to CUSTOM (refuse when createdByUserId null); admin can publish a user's private draft by making it OFFICIAL (intended; owner should know); no assertion that a type revert keeps the trophy; verify-catalog header stale.
- Task 6: minor (deferred): no direct check for deleteEdition's empty-product refusal; refuseOnEmptyProducts outside the delete transaction (same shape as refuseOnUserData); compilation can keep a DLC whose game lost its release in it (R3 allows).
