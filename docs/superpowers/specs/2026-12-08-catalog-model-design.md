# Catalog and play model redesign

## Why

Trophy Rooms is one place to track what you own (physical copies and digital
purchases), what you play (backlog included), and what you 100%. The current
schema grew one feature at a time and can't say how a game was really played:
a PS1 disc on a PS2, an N64 game through Nintendo Switch Online, Arkham City
GOTY versus vanilla on the same PS3. On 2026-12-09 the production database was
wiped by accident (see the `local-env-is-production-db` memory). The catalog
has to be rebuilt anyway, so this is the moment to model games the way they
exist in real life.

## Goals

- Record each time a game is played, as a **run**: which release, on which
  device, how (native, backward compatible, official emulation, FPGA, emulator,
  streaming), from which copy or subscription, with dates and a checklist.
- **One trophy per release** (a game's edition on the platform it was made
  for). Later runs that also reach 100% join that trophy's history.
- Collectors own **exact products**: one per region, format and variant, with
  serial, barcode and box art. Products are added as you go, while adding a copy.
- Editions are real: GOTY, Master Quest, International, Director's Cut and
  Switch 2 Edition are content variants of one game, each with its own releases.
- NSO, PS Plus, Game Pass and Virtual Console stop being platforms. A
  subscription is how a run was played; a VC purchase is a digital product.

## Non-goals

- Importing products from Redump, No-Intro or GameTDB.
- Syncing PSN, Xbox or Steam accounts. Achievements stay ticked by hand.
- Console-model detail beyond the device list (no "PS3 CECHA vs slim").
- Keeping shipped iOS builds working against the new API.

## Anti-goals

- A trophy that doesn't say where and how it was earned.
- A catalog that forces a choice between "same game" and "different game" for
  things that are really versions of one game.
- Shared edition labels ("Standard" linked to many games), which caused the
  per-game cover workarounds in today's backend.

## Constraints

- The production database is empty and has no Supabase backups. The free plan's
  `_prisma_migrations` table is gone, so migration history can restart.
- `trophy-rooms-backend/.env` points at production. Development runs against a
  local Postgres (`initdb` + `pg_ctl` on a spare port, as in
  `scripts/verify-trophy-progress.ts`). Production only gets the new baseline at
  launch, after `~/.claude/bin/db-backup` (the `db-guard` hook enforces it).
- Shipped iOS builds decode today's API and will break. The user is the only
  user, so a new iOS release covers that.
- Achievement icons live on R2 at `achievements/<game-slug>/...`
  (`achievement-icons-r2` memory). The icon scripts hardcode their full URLs
  (e.g. `ICON_BASE` in `scripts/fix-odyssey-achievement-icons.ts`), so new game
  slugs can come straight from IGDB.
- Supabase Auth survived the wipe (22 users and identities). `User` rows are
  recreated on first sign-in by `createContext`. Profile fields (bio, handles,
  showcases) are lost; the `avatars` bucket was empty.
- The Prisma baseline touches only the `public` schema. Today the `anon` and
  `authenticated` roles have no privileges on any public table (RLS is off on
  all 28, but the Data API can't reach them). The baseline keeps those roles
  without grants and also enables RLS on every table (no policies), since only
  the backend's own connection reads them. Check both after applying it.
- The Steam bridge keeps its state in Redis and adds no tables; only the
  optional `User.email` goes into the baseline.
- Existing rules carry over: online-only content never counts toward 100%
  (`achievement-set-completion-rules` memory), the Platinum-tier achievement is
  derived and never ticked (`notPlatinum` in `src/lib/trophies.ts`), every
  eligible list gates the trophy, and `countsTowardTrophy` marks lists that
  restate another or hold online content.
- Uploaded box art is a user upload: private Supabase Storage bucket, signed
  URLs, files deleted with their record (global rules; same pattern as avatars
  in the `user-profiles` memory).
- Uncommitted work from the Steam sign-in branch (optional `User.email`) goes
  into the new baseline. The Steam bridge itself is committed locally.

## Approaches

1. **Clean rebuild (picked).** New schema as a fresh baseline migration, new
   GraphQL API, web and iOS rewritten against it, catalog rebuilt with new
   import scripts, user data restored from saved caches. No compatibility code
   and nothing built twice. The site stays empty until it ships, which it
   already is, and the App Store iOS build stops working meanwhile.
2. **Staged with a compatibility layer.** Serve today's API shapes from the new
   model while screens move over. Rejected: the old shapes can't express the
   new model (one play record per game), so the layer loses information and is
   thrown away at the end.
3. **Restore the old site first, migrate later.** Rejected: every import script
   is written twice and the data has to be migrated, which the empty database
   lets us skip.

## The model

### Catalog (shared, curated by TRUSTED and ADMIN users)

| Entity | What it is | Key fields | Unique |
|---|---|---|---|
| **Game** (was GameFamily) | The creative work | title, slug (kept from today), searchTitle, igdbId, description, cover, developer, publisher, genre, firstReleaseDate, type (BASE_GAME, FANGAME, ROM_HACK, MOD) | slug, igdbId |
| **GameRelation** | How games relate | fromGame, toGame, kind: REMAKE_OF, BASED_ON | (from, to, kind) |
| **Edition** (was GameVersion) | A content variant of one game | game, name, slug, description, isDefault, includedDlcs (many-to-many DLC) | (game, slug) |
| **Release** (was Game) | An edition on the platform it was made for | edition, platform, igdbId, cover, description override | (edition, platform) |
| **ReleaseDate** | When a release came out where | release, region, date | (release, region) |
| **DLC** | Add-on content for a game | game, name, slug, type (DLC, EXPANSION, FREE_UPDATE), description, cover, releases (many-to-many Release) | (game, slug) |
| **Platform** | What releases are made for, and what you play on | name, slug, kind, `hasReleases` (false for Steam Deck, Analogue Pocket, MiSTer), pictures, launch dates (PlatformRelease, as today) | slug |
| **PlatformCompatibility** | What a device can play, and how | device (Platform), plays (Platform), method, note | (device, plays, method) |
| **Product** | Something that was sold | name as printed, platform it's sold for, format (DISC, CARTRIDGE, CARD, DOWNLOAD_CODE, DIGITAL), storefront (for DIGITAL: PlayStation Store, eShop, Steam, GOG...), region, variant (free text: Original, Greatest Hits, Collector's Edition), serial, barcode (indexed), releaseDate, mediaCount, contents (manual, artbook...), front and back box art paths, releases (many-to-many), includedDlcs (many-to-many), createdBy | none (duplicates are merged by admins) |
| **AchievementSet** | A checklist | title, type (OFFICIAL, COMPLETIONIST, CUSTOM), visibility, countsTowardTrophy, dlc (optional), createdBy, releases (many-to-many: one PSN list can serve vanilla and GOTY on PS3) | as today, per game |
| **Achievement** | One item on a list | as today | (set, title) |

Regions: NORTH_AMERICA, EUROPE, JAPAN, KOREA, ASIA, AUSTRALIA, BRAZIL, WORLDWIDE,
OTHER. The UI may label them NTSC-U, PAL and NTSC-J where that's what collectors say.

Play methods: NATIVE, BACKWARD_COMPATIBLE, OFFICIAL_EMULATION (VC, NSO, PS Plus
Classics, Xbox backward compatibility), FPGA, EMULATOR, STREAMING.

Subscriptions: NINTENDO_SWITCH_ONLINE, PLAYSTATION_PLUS, XBOX_GAME_PASS,
APPLE_ARCADE, OTHER.

**Curation rules** (go in `trophy-rooms-backend/CLAUDE.md`, replacing the
GameFamily/Game/GameVersion section):

- A remake rebuilt from scratch is its own Game, linked REMAKE_OF. A port or
  remaster is a new Release of the same Game (with its own Edition when the
  content differs). Fan games, ROM hacks and mods are Games linked BASED_ON.
- An Edition belongs to one Game. Every Game has one default Edition.
- A Collector's Edition with physical extras is a Product variant, not an
  Edition. A GOTY that adds content is an Edition.
- A compilation (Super Mario 3D All-Stars, the GameCube Ocarina of Time /
  Master Quest disc) is a Product holding several Releases. There is no Bundle
  entity any more.
- A VC or PS one Classic purchase is a DIGITAL Product holding the original
  Release, sold for the platform whose store sells it.
- Backward compatibility is never a Release: a PS1 game played on a PS2 is the
  PS1 Release, played with method BACKWARD_COMPATIBLE.
- Switch 2 Editions are an Edition of the same Game with a Release on Switch 2;
  the Switch 1 Release keeps the original cover.

### Personal

| Entity | What it is | Key fields | Unique |
|---|---|---|---|
| **Copy** (was CollectionItem) | A product you own | user, product, hasDisc, hasBox, hasManual, hasExtras, isSealed, condition, purchasePrice, purchasedAt, notes | none |
| **Run** (was UserGame) | One time you play a release | user, release, device (Platform, null while planned), method, copy (optional), subscription (optional), status (BACKLOG, PLAYING, PAUSED, COMPLETED, DROPPED), startedAt, finishedAt, completedAt (set when its checklist reaches 100%), notes | none: a user can have many runs of one release |
| **RunAchievement** (was UserAchievement) | An item ticked in a run | run, achievement, earnedAt | (run, achievement) |
| **Trophy** | The 100% award for a release | user, release, run that earned it, earnedAt | (user, release) |
| **PlaySession** | Time played | run, playedOn, minutes, notes | as today |
| **BuylistItem** | Something you're hunting | user, exactly one of product or release, priority, target price, notes | (user, product) and (user, release) |
| **SellListItem** | A copy you're selling | copy, price, status | as today |
| ProfileShowcaseEntry, UserSocialLink, User | as today | showcase lists keep pointing at Game | as today |

`UserDLC` goes away: owning DLC means owning a Product that includes it.

### Trophy rule

A run reaches 100% when every achievement (except Platinum-tier ones) in its
release's **gating lists** is ticked in that run. The gating lists of a release
are the lists linked to it with `countsTowardTrophy` (and, for CUSTOM lists,
published, as `trophyEligibleSetWhere` does today), where a list belonging to a
DLC also needs the release's Edition to include that DLC. A DLC list must be
linked to the release and its DLC must be in the release's Edition; if either is
missing it's visible and tickable but doesn't gate. This changes today's rule
(DLC lists never gate) for editions like GOTY.

- When a run reaches 100%: set its `completedAt`; create the Trophy if the user
  has none for that release, pointing at this run. A trophy's history is the
  user's runs of that release with `completedAt` set.
- Unticking in the earning run removes the Trophy only if no other run of that
  release is complete; otherwise the Trophy moves to the earliest complete run.
- A release with no gating lists has no trophy to earn, as today: a PS1 game
  needs a completionist list before anyone can 100% it.
- Status COMPLETED means the game was finished and is independent of
  `completedAt`; setting it never creates or removes a Trophy.
- Settling works per release, ported from `settleFamilyTrophies`: it runs after
  a list or achievement is removed or edited, after `countsTowardTrophy`
  changes, and after an Edition's included DLC changes. As today, adding a new
  list doesn't take existing trophies away.

### Consistency rules

- An AchievementSet belongs to one Game; every release it links to must be a
  release of that game.
- A run's copy, when set, must be a Copy of a Product that holds the run's release.
- A product's platform may differ from its releases' platforms (VC, PS one
  Classics, compilations on newer hardware).
- PlatformCompatibility only suggests devices and methods in pickers. Nothing
  rejects a run because of it, and device equal to the release's platform only
  preselects NATIVE.

## Adding products as you go

- Adding a copy starts with search or a barcode scan (iOS camera; web types the
  number). A barcode only finds products already in the catalog.
- If the product is missing, the user creates it in the same flow: platform,
  format, region, variant, serial, barcode, box photos, and which releases (and
  DLC) it holds, prefilled from the release they came from.
- Any signed-in user can create a product. The creator, TRUSTED and ADMIN users
  can edit it; ADMIN can merge duplicates (moving every Copy and BuylistItem).
- Box art goes to a private `product-images` bucket under the product's id;
  the API serves signed URLs (cached like avatar URLs). Deleting or merging a
  product deletes its files.

## Catalog rebuild

- Platforms and the compatibility table are seeded by a script.
- Games, Editions, Releases, ReleaseDates and DLC come from IGDB per platform,
  reusing the filters of `scripts/seed-all-platforms.ts`,
  `import-platform-region.ts` and `cleanup-shovelware.ts`. IGDB's
  `version_parent` becomes an Edition, `remakes` becomes REMAKE_OF, and
  remasters and ports become Releases of the original Game. `searchTitle` is set
  with `normalizeForSearch`.
- The curated achievement lists are all in `import-*-completionist.ts`,
  `import-*-trophies.ts` and `import-platinum-capstones.ts`, with icons in the
  `fix-*-achievement-icons.ts` scripts. They are ported to the new model (sets
  link to releases; icon URLs are unchanged), along with the later fixes that
  reshaped them (`fix-requiem-merge-lists.ts`, `fix-watch-dogs-2-story-dlc-split.ts`, ...).
- The other `fix-*` scripts are reviewed one by one: port those whose effect the
  new import doesn't already produce (covers, descriptions, platform
  corrections); drop the structural ones (family splits and merges, shared
  version covers) that the new model makes unnecessary. Edits made by hand in
  the admin screens are lost.
- Import scripts are idempotent and dry-run by default, as today.
- The `product-images` bucket is set up by a SQL file next to
  `supabase/storage/avatars.sql`, applied the same way.

## Restoring the user's data

`trophy-rooms/recovery-2026-12-09/` holds the iOS caches: library (87 entries,
Dec 4), collection (87 items, Nov 17), buylist (37, Nov 17), all for the owner
account. Entries carry old ids (useless now), the title, the platform's slug
and name, and the IGDB cover URL. A restore script maps them onto the new model:

- Each entry is matched to a release by its IGDB cover image id (looked up on
  IGDB), then by title and platform. Unmatched or ambiguous entries go to a
  review file for the user to resolve; the script never creates stub releases.
- Library entries become runs, collection items become copies of products it
  creates from each item's region, version and digital flag, and buylist
  entries become buylist items on releases.
- Ticked achievements and trophies weren't cached and are lost.

## Build order

1. Backend: new schema as a fresh baseline migration (old migrations deleted),
   trophy rule, GraphQL API, product images bucket. Developed and tested on a
   local database.
2. Catalog import scripts and the restore script, run against the local database.
3. Web: catalog pages (game, edition, release, product), library as runs,
   collection as copies, trophy room, add-copy flow with product creation.
4. iOS: the same screens and flows, with barcode scanning.
5. Launch: back up production, apply the baseline, run the imports and the
   restore, deploy backend, web and iOS together.
6. Resume Steam sign-in on top.

## Calls Claude made while writing this up

Not discussed with the user; check these first:

- A release with no gating lists can't earn a trophy (today's rule, kept).
- Adding a list never takes a trophy away; settling runs only after removals
  and edits (today's behavior, kept).
- A DLC list gates only when it's linked to the release and its DLC is in the
  release's Edition.
- The compatibility table never blocks a run; a run's copy must hold its release.
- Restore matches by IGDB cover, then title and platform, and sends anything
  unclear to a review file instead of guessing.
- Old `fix-*` scripts are ported only where the new import doesn't already do
  their job.
- RLS goes on for every public table in the baseline.

## Left to the builder

GraphQL type and mutation names, file layout, screen layouts within the trophy
cabinet design system, the exact compatibility table rows, how IGDB fields map
beyond the rules above, and commit boundaries.
