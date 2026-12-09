# Catalog Model, Plan 2: Catalog Import and Data Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the full Trophy Rooms catalog and the owner's data on the new model, locally, with scripts that can be replayed on production at launch.

**Architecture:** A per-platform IGDB importer creates Games, default Editions, Releases and ReleaseDates with the old catalog's filters. A second IGDB pass adds editions, remakes and DLC. One curated data file replaces about 40 old fix and import scripts (special editions, covers, dates, compilations as Products). Achievement lists are rebuilt through one shared helper. A restore script turns the owner's cached app data into runs, copies and buylist items. Everything runs against the local `trophy_dev` database; checks run against `trophy_test` with recorded IGDB and RetroAchievements fixtures, never the network.

**Tech Stack:** Node 23, TypeScript, Prisma 6, tsx scripts; IGDB v4 (Twitch client credentials), RetroAchievements web API, Steam Web API (icons only).

**Spec:** `docs/superpowers/specs/2026-12-08-catalog-model-design.md` (sections "Catalog rebuild", "Restoring the user's data", "Curation rules"), with `docs/superpowers/plans/2026-12-08-catalog-model-1-backend-handoff.md`.

Later plans: 3 web, 4 iOS, 5 launch (replays this plan's pipeline on production).

## Global Constraints

- Work on branch `catalog-model` in `~/Developer/trophy-rooms/trophy-rooms-backend-catalog`. Push to `origin catalog-model` (PR #2) at the end. Never merge, never touch production.
- Imports write to `postgresql://postgres@127.0.0.1:5499/trophy_dev`; verify scripts use `.../trophy_test`. Put the URL in every command (the `db-guard` hook requires it).
- Every import script: dry run by default (prints what it would create, update or skip), `--apply` writes, idempotent (a second `--apply` reports 0 created and 0 updated), and exits non-zero on any unmatched curated entry.
- Network calls go through injectable clients (`igdb`, `retroAchievements`, `steam`, `urlCheck`) that verify scripts replace with fixtures from `scripts/fixtures/`. No check may touch the network.
- Env var names only: `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `RETROACHIEVEMENTS_API_KEY`. Never print values.
- Slugs: IGDB slug with its UUID suffix stripped, then `-1`, `-2` on collision. `searchTitle` via `normalizeForSearch` on every Game create or rename.
- Every Game has exactly one default Edition named "Standard" (slug `standard`); import code enforces it.
- Steam, Epic and GOG are storefronts (R22): IGDB PC ids map to the `pc` platform only.
- The old catalog's import rules carry over unchanged: `game_type = 0 & version_parent = null`; drop homebrew/ROM hack/fan game keywords and itch.io/romhacking.net websites; drop Japanese-script titles unless `--include-japanese-titles`; `meetsCatalogQualityBar`; `isShippedRelease`; the weird-title regex and its allowlist from `cleanup-weird-titles.ts`.
- Achievement lists link to every Release of their Game (the old lists applied to the whole family). Online-only content never gates. DLC lists don't gate unless the Release's Edition includes the DLC.
- The restore never creates stub Releases; anything unmatched or ambiguous goes to `recovery-2026-12-09/review.csv`.
- No R2 uploads. Icon URLs are written as the old scripts hardcode them; URL checks are skippable with `--skip-url-check`.

## Review Focus

- IGDB returns 429 or times out mid-platform: the importer retries with backoff, and a rerun after a crash completes without duplicates (Task 2 and Task 4 checks).
- The same game appears on several platforms under IGDB `ports` or different ids: one Game with several Releases, not several Games (Task 4 check).
- A curated entry names a game the IGDB import filtered out: the applier creates it from the entry when the entry carries enough data, otherwise reports it and exits non-zero; it never skips silently (Task 6 check).
- A cached library entry matches two Releases (Super Mario Galaxy and Galaxy 2 share a cover): it goes to the review file, not a guess (Task 10 check).
- Running the whole pipeline twice: the second run changes nothing (Task 11).

---

### Task 1: Clear out the old scripts

**Files:**
- Delete: the scripts the survey classed as structural, superseded or one-off (`migrate-*`, `merge-duplicate-*`, `fix-duplicate-igdb-families`, `fix-imported-duplicates`, `fix-split-families`, `fix-orphan-rows`, `fix-igdb-ids`, `fix-uuid-slugs`, `fix-shared-version-covers`, `fix-unreleased-editions`, `fix-edition-platforms`, `fix-release-dates`, `fix-family-release-dates`, `fix-lunar-bundle`, `set-switch1-covers`, `fix-wrong-cover`, `fix-bowsers-fury-switch2`, `fix-nsmbu`, `fix-metal-slug-tactics-platforms`, `fix-marvel-cosmic`, `fix-remove-unreleased-re`, `seed-games`, `seed-all-platforms`, `cleanup-shovelware`, `backfill-search-titles`, `import-gba-games`, `import-nes-classics-gba`, `import-snes-gba-ports`, every one-game `check-*` and `find-*`, `count-games`, `test-igdb`, `test-search`, `verify-cleanup`, the achievement fixes the survey marked "drop": `import-resident-evil-requiem-challenges`, `fix-requiem-challenges-trophy-gating`, `fix-trophy-list-titles`, `fix-stuck-platinums`, `fix-backfill-platinums`, `check-platinum-backfill`, `fix-duplicate-trophies`, `fix-app-review-*`) and the `scripts/data/*` snapshots keyed by old ids.
- Keep, untouched for now: every script whose data a later task transcribes (listed in Tasks 3, 6, 7, 8, 9), `email-templates.ts`, `generate-apple-secret.ts`, `local-db.sh`, `seed-platforms.ts`, `lib/*`, every `verify-*`, and the data files `switch-2-editions-to-add-2026-10-07.csv`, `platinum-*.json`, `nsmb-house-list-backup.json`, and the manual-correction JSONs.
- Modify: `src/lib/igdb.ts` (drop `steam`/`epic`/`gog` from the slug maps and `HIGH_SHOVELWARE_PLATFORM_SLUGS`; delete the dead helpers the survey lists); `seed-demo-account.ts` moves to `scripts/legacy/` with a header saying it targets the old model.

- [ ] **Step 1:** Delete and modify as listed. `npm run lint && npm run build` pass.
- [ ] **Step 2: Commit** `chore(scripts): remove scripts the new catalog model makes unnecessary`.

### Task 2: IGDB client for the new importer

**Files:**
- Modify: `src/lib/igdb.ts`
- Create: `scripts/lib/igdb-fake.ts`, `scripts/fixtures/igdb/` (recorded responses), `scripts/verify-igdb-client.ts`

**Interfaces:**
- Produces: `igdb.request<T>(endpoint, body): Promise<T>` through a replaceable transport (`setIgdbTransport(fn)`), with a token cache, a limiter of 4 requests per second, and retries with exponential backoff (3 tries) on 429, 5xx and network errors.
- Produces typed fetchers: `fetchPlatformGames(platformIgdbId, { offset })`, `fetchGamesByIds(ids, fields)`, `fetchReleaseDates(gameIds)`, `fetchEditionsOf(parentIds)` (games with `version_parent`), `fetchRelatedGames(ids)` (remakes, remasters, ports, dlcs, expansions), `fetchGameByCoverImageId(imageId)`, `fetchPlatformVersions(platformIgdbIds)`.

- [ ] **Step 1: Write checks:** a fake transport answering 429 twice then 200 makes `request` succeed on the third try; three 429s throw an error naming the endpoint; 20 calls take at least 4.75 s through the limiter (use a fake clock); the token is fetched once for many calls.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** `feat(igdb): rate-limited, retrying client for the catalog import`.

### Task 3: Platform launch dates

**Files:**
- Modify: `scripts/import-platform-release-dates.ts` (port to `PlatformRelease`, keep its hand table and IGDB lookup, drop the storefront entries). Platform pictures (`consolePictureUrl`, `promotionalPictures`) have no source left in the repo; they stay empty until added through the admin API.
- Modify: `scripts/verify-catalog.ts`

- [ ] **Step 1: Check:** with a fixture `platforms` response, the script writes one PlatformRelease per (platform, region) with a full date, skips month- or year-only dates, and a second `--apply` creates nothing.
- [ ] **Step 2-4:** Fail, implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): platform launch dates on the new model`.

### Task 4: Core catalog importer

**Files:**
- Create: `scripts/import-platform-games.ts` (rewrite of `import-platform-region.ts`, then delete the old file)
- Create: `scripts/lib/catalog-import.ts` (pure decision logic: filters, dedupe, slugging), `scripts/verify-catalog-import.ts`, fixtures under `scripts/fixtures/igdb/import/`

**Interfaces:**
- Consumes: Task 2 fetchers; `normalizeForSearch`; `seed-platforms` slugs.
- Produces: CLI `import-platform-games.ts [--platform <slug>...] [--region NA|EU|JP] [--limit n] [--include-japanese-titles] [--plan-out file.csv] [--apply]`. With no `--platform`, platforms run oldest launch first and Switch before Switch 2. Per game: Game (slug, searchTitle, igdbId, description, cover, developer, publisher, genre, firstReleaseDate), the default Edition, a Release on the platform (igdbId, platform cover), ReleaseDates for each Western region from `release_dates`. Switch 2 games whose Game already has a Switch Release are written to the `--plan-out` CSV as `needs-edition-name` (Task 6 names them) instead of creating a Release.
- Produces: `decideGame(candidate, existing): { action: "create" | "join" | "skip", reason }` in `scripts/lib/catalog-import.ts`, carrying the old dedupe rules (same IGDB id; IGDB `ports`; same title on the same platform within 45 days is a duplicate; same title with first releases within 5 years and no igdbId; same title with matching developers within a year).

- [ ] **Step 1: Write checks** (fixtures, `trophy_test`): every filter drops its fixture game with the reason; a ported game on two platforms becomes one Game with two Releases; the same-title rules join or keep apart their fixtures; UUID slug suffixes are stripped and collisions get `-1`; the default Edition exists exactly once; ReleaseDates per region; a run interrupted after half the games (fake transport throws) and rerun completes with no duplicates; a second full `--apply` creates and updates nothing.
- [ ] **Step 2-4:** Fail, implement, pass. Lint, build.
- [ ] **Step 5: Commit** `feat(scripts): import platform games into games, editions and releases`.

### Task 5: Editions, remakes and DLC from IGDB

**Files:**
- Create: `scripts/import-game-relations.ts`, `scripts/verify-game-relations.ts`, fixtures

**Interfaces:**
- For every imported Game with an igdbId: IGDB games whose `version_parent` is it become Editions of that Game (name from IGDB's `version_title`, else the game name minus the parent's), each with Releases on its platforms and their ReleaseDates; `remakes` become `REMAKE_OF` relations (the remake is its own Game, created by Task 4 or here); `remasters` and `ports` of the same game become Releases of the original Game unless Task 4 already made them; `dlcs` and `expansions` become DLC rows linked to the Releases on their platforms. Editions whose IGDB name says GOTY, Complete, Definitive or similar get `includedDlcs` only from the curated file (Task 6), never guessed.

- [ ] **Step 1: Write checks:** a fixture parent with a GOTY version child yields one Game, two Editions (Standard default, GOTY), Releases on the child's platforms; a remake fixture yields two Games and one REMAKE_OF; DLC lands on the right Releases; rerun changes nothing.
- [ ] **Step 2-4:** Fail, implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): import editions, remakes and DLC from IGDB`.

### Task 6: Curated catalog data

**Files:**
- Create: `scripts/data/curated-catalog.ts` (typed data), `scripts/apply-curated-catalog.ts`, `scripts/verify-curated-catalog.ts`
- Delete, after transcribing: every DATA script the survey listed (Switch 1 and Switch 2 special editions and the reviewed CSV, `import-all-platform-editions`, the edition cover maps in `fix-split-shared-edition-versions` and `fix-version-covers`, the Resident Evil, Sifu, TMNT, Final Fantasy, Ace Attorney dates, Batman, Zelda, Live A Live, Metroid, Metal Slug, 2025-2026 wave and series-pass scripts, `fix-remake-descriptions`, `fix-links-awakening-switch`, and the platform-move and date-override JSONs)

**Interfaces:**
- `curated-catalog.ts` exports typed arrays: `editions` (game by igdbId or slug, edition name, platform releases with dates, IGDB cover slug or image id, description override, includedDlc names), `games` (games IGDB lacks or the import filters out, with enough data to create them), `releaseFixes` (move a release to another platform, fix a ReleaseDate, set a cover or description override, remove a backward-compatibility-only release), `dlcs`.
- `apply-curated-catalog.ts [--apply]` applies them idempotently and reports, per entry, created / updated / unchanged / unmatched; any unmatched entry makes it exit non-zero. It also names the Switch 2 rows from Task 4's `needs-edition-name` CSV using `switch-2-editions-to-add-2026-10-07.csv`.

- [ ] **Step 1: Write checks:** one fixture entry of each kind applies, reruns unchanged; an entry naming an unknown game with full data creates it; one without enough data is reported and fails the run; an edition with includedDlcs links them; a backward-compatibility removal deletes only a Release with no runs, copies or products.
- [ ] **Step 2:** Transcribe the data from the source scripts (keep each value exactly as the old script has it, with the source script named in a comment per block).
- [ ] **Step 3-4:** Implement the applier, pass the checks. Lint, build.
- [ ] **Step 5: Commit** `feat(scripts): curated editions, covers, dates and fixes as one data file`, then `chore(scripts): remove the fix scripts the curated data replaces`.

### Task 7: Compilations as products

**Files:**
- Modify: `scripts/data/curated-catalog.ts` (`compilations`), `scripts/apply-curated-catalog.ts`

**Interfaces:**
- Each compilation is a Product (createdBy null) holding its Releases: Ace Attorney Phoenix Wright Trilogy, Apollo Justice Trilogy, Investigations Collection, Great Ace Attorney Chronicles; Castlevania Anniversary, Advance, Requiem, Double Pack; Lunar Remastered; Suikoden I & II HD; Super Mario Galaxy 1+2; Super Mario 3D World + Bowser's Fury; Batman Arkham Trilogy and Return to Arkham; Resident Evil Origins Collection, Triple Pack, Chronicles HD; Metal Slug Anthology; Cowabunga Collection; Final Fantasy Anthology, Chronicles, Origins; Kirby's Dream Collection; Silent Hill HD Collection. Region, format, variant, release date and IGDB cover come from the source scripts; a compilation sold in two regions is two Products. Releases that exist only inside a compilation keep the compilation box art as their cover (curation rule).

- [ ] **Step 1: Check:** a fixture compilation creates one Product holding three Releases; rerun unchanged; a compilation naming a missing Release fails the run.
- [ ] **Step 2-4:** Transcribe, implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): compilations as products`.

### Task 8: Hand-authored and PSN achievement lists

**Files:**
- Create: `scripts/lib/achievement-lists.ts`, `scripts/import-achievement-lists.ts`, `scripts/data/achievement-lists/*.ts` (one per game, transcribed), `scripts/verify-achievement-lists.ts`
- Delete, after transcribing: `import-*-completionist.ts` (except Zelda, Task 9), `import-*-trophies.ts`, `fix-*-achievement-icons.ts`, `fix-requiem-merge-lists`, `fix-requiem-final-puzzle-icon`, `fix-watch-dogs-2-story-dlc-split`, `import-dlcs-for-trophy-lists`, `fix-cup-platinum-icons`

**Interfaces:**
- Produces: `upsertList(db, { game, title, type, countsTowardTrophy, dlc?, releases, achievements: [{ title, description, tier, iconUrl }] })` that finds an existing list by (game, title, type, createdBy null), creates or updates it and its achievements in order, links the releases, and calls `settleReleaseTrophies` for each linked release when it removed or edited anything.
- Lists (final shapes, icons folded in): Super Mario Odyssey, Breath of the Wild + Expansion Pass, Tears of the Kingdom, Metroid Dread, Super Mario RPG (2023), Pokémon Pokopia + Expansion Pass, God of War: Chains of Olympus (RA badge URLs), Elden Ring, Watch Dogs + Online + Bad Blood, Watch Dogs 2 + Online + Human Conditions + No Compromise, Watch Dogs: Legion + Bloodline + Resistance Mode, Resident Evil Requiem as one 51-item PSN list including The Final Puzzle. DLC rows (Bad Blood, Bloodline, Resistance Mode as FREE_UPDATE, BOTW and Pokopia Expansion Passes, Human Conditions, No Compromise) are created here if Task 5 didn't. Platinum icons use the redrawn URLs from `fix-cup-platinum-icons`. Requiem's 49 trophy icons come from the Steam client (app 3764200).

- [ ] **Step 1: Write checks:** each list's achievement count and gating flags match the transcribed data; every list links to all Releases of its Game; DLC lists link their DLC and don't gate a Standard edition; rerun changes nothing; `--skip-url-check` makes the dry run work offline.
- [ ] **Step 2-4:** Transcribe, implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): rebuild hand-authored and PSN achievement lists`.

### Task 9: RetroAchievements lists and Platinums

**Files:**
- Create: `scripts/lib/retroachievements.ts` (client with replaceable transport), `scripts/data/retroachievements-games.ts`, `scripts/find-retroachievements-ids.ts`, `scripts/import-retroachievements-lists.ts`, `scripts/verify-retroachievements.ts`, fixtures
- Delete, after porting: `import-retroachievements-set`, `import-zelda-completionist`, `populate-achievement-icons`, `import-platinum-capstones`, `fix-platinum-descriptions`, `fix-platinum-icons`, `fix-achievement-wording-in-descriptions`, `fix-double-dash-platinum-name`, `fix-nsmb-single-list`, `settle-trophies` (rewrite as `settle-release-trophies.ts`)

**Interfaces:**
- `find-retroachievements-ids.ts` searches RetroAchievements by console and title for every game in `platinum-capstones.json` plus New Super Mario Bros. and Mario Kart: Double Dash, and writes `retroachievements-games.ts` (game slug, RA id, console, expected count); known ids: Ocarina of Time 10113, Majora's Mask 10679, Double Dash 7693. A title with several candidates is written as unresolved for a person to pick.
- `import-retroachievements-lists.ts` imports each list ("RetroAchievements list", OFFICIAL, gating; tiers by points: 25+ GOLD, 10+ SILVER, else BRONZE; duplicate titles suffixed " (2)"), clones Ocarina of Time and Majora's Mask onto their 3DS games as the old Zelda script did, applies the description overrides and adds each game's Platinum from the capstones, descriptions and icons data, with "Perfect Partners" for Double Dash and "Plumber Supreme" for New Super Mario Bros.
- Validation: lists for games in the owner's cached library must match the cached gating counts (New Super Mario Bros. 112, Ocarina of Time 3D 97, Majora's Mask 3D 96, Mario Kart DS 100, Advance Wars 92, Advance Wars 2 72, Circle of the Moon 109, Aria of Sorrow 66, Harmony of Dissonance 93); a mismatch is reported, not fatal.

- [ ] **Step 1: Write checks** with RA fixtures: tiers by points, duplicate-title suffix, Platinum added only where exactly one gating list exists, rerun unchanged, an unresolved id is skipped and reported.
- [ ] **Step 2-4:** Implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): RetroAchievements lists and Platinums on the new model`.

### Task 10: Restore the owner's data

**Files:**
- Create: `scripts/restore-from-app-cache.ts`, `scripts/verify-restore.ts`, fixtures (a trimmed copy of the cache shapes, no personal values)

**Interfaces:**
- Inputs: the newest `library.json`, `collection.json` and `buylist.json` under `recovery-2026-12-09/` (base64 GraphQL payloads), and the owner's Supabase id (argument; the User row is created if missing).
- Matching, in order: the IGDB cover image id (looked up once through `fetchGameByCoverImageId` and cached to `recovery-2026-12-09/cover-ids.json`) to the Game; then the cached platform slug to the Release (old `steam` → `pc`); then the cached edition name to the Edition. Shared covers (Galaxy 1 and 2), several candidate Releases, or no match go to `review.csv` with the reason.
- Library entries become Runs: status as is, `createdAt` from `addedAt`. When the cached platform is Switch 2 but the Game has no Switch 2 Release and the copy is a Switch copy, the Run is on the Switch Release with device Switch 2 and method BACKWARD_COMPATIBLE (these 26 entries are also listed in `review.csv` for a look).
- Collection items become Copies of a Product created per (Release, region, edition): name = the Release's title, format DISC or CARTRIDGE by platform, region NTSC_U → NORTH_AMERICA, PAL → EUROPE, NTSC_J → JAPAN, createdBy the owner; the condition flags and the one note carry over. The four bundle items become Copies of the Task 7 compilation Products.
- Buylist items become BuylistItems on the matched Release (or the compilation Product), priority kept.

- [ ] **Step 1: Write checks** with trimmed fixtures: a plain entry restores a Run, a Copy and a Product; the Switch-copy-played-on-Switch-2 rule; a shared cover goes to the review file; a bundle item lands on its compilation Product; rerun creates nothing.
- [ ] **Step 2-4:** Implement, pass.
- [ ] **Step 5: Commit** `feat(scripts): restore runs, copies and buylist from the app cache`.

### Task 11: Run the whole pipeline locally

**Files:**
- Create: `scripts/rebuild-catalog.sh` (runs Tasks 3-10 in order against a database URL given as an argument, dry run unless `--apply`), `docs/catalog-rebuild.md` (the runbook Plan 5 replays: order, expected counts, how to read the reports and the review file)
- Modify: `scripts/platform-counts.ts` (counts Games, Releases and Products per platform)

- [ ] **Step 1:** `scripts/local-db.sh reset trophy_dev`, apply the baseline, then `scripts/rebuild-catalog.sh postgresql://postgres@127.0.0.1:5499/trophy_dev --apply` (runs in the background; it takes hours). Record each step's report in the runbook.
- [ ] **Step 2:** Run it again with `--apply`; every step must report 0 created and 0 updated.
- [ ] **Step 3:** Audit: platform counts, unmatched curated entries (must be none), the restore's `review.csv` (hand to the owner), the achievement validation report. Then run every `verify-*` against `trophy_test`, lint and build.
- [ ] **Step 4: Commit** `chore(scripts): one command to rebuild the catalog, and its runbook`. Push `catalog-model`.
