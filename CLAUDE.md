# Trophy Rooms Backend - Development Guidelines

GraphQL API for Trophy Rooms (Node.js, Prisma, Pothos).

## Databases

`.env` points at the local database `trophy_dev` on 127.0.0.1:5499, so the dev server, scripts and Prisma use it by default. Production's URLs are in `.env.production.local` (gitignored), which nothing loads unless a command names it. Start the local server with `scripts/local-db.sh start` (`init` creates `trophy_dev` and `trophy_test`).
The `scripts/verify-*.ts` checks empty every table, so they run against `trophy_test` and refuse any database whose name doesn't end in `_test`. Reset it with `scripts/local-db.sh reset trophy_test`, apply the baseline with `npx prisma migrate deploy`, and pass `DATABASE_URL` and `DIRECT_URL` set to `postgresql://postgres@127.0.0.1:5499/trophy_test` in each command (see `scripts/lib/verify.ts`).
The catalog model went live on 2026-12-12 (`docs/superpowers/plans/2026-12-12-catalog-model-5-launch.md`). Any command against production needs `~/.claude/bin/db-backup .env.production.local DIRECT_URL` first and `DB_BACKUP=<path>` in the command (the db-guard hook enforces this). Load production's URLs for that one command, for example `DB_BACKUP=<path> node --env-file=.env.production.local node_modules/.bin/prisma migrate deploy`.

## Required Workflow

**IMPORTANT: Always follow this workflow after making code changes.**

### 1. Lint and Build

```bash
npm run lint
npm run build
```

Fix any lint errors or build failures before proceeding.

### 2. Commit Strategy

Always maximize the number of commits using stacked diffs style:

- Make small, atomic commits - one logical change per commit
- Each commit should be independently meaningful, reviewable, and testable
- Break large features into multiple smaller commits (e.g., scaffolding, core logic, tests)
- Use clear, concise commit messages following conventional commits:
  - `feat:` - new features
  - `fix:` - bug fixes
  - `refactor:` - code restructuring
  - `chore:` - maintenance tasks
  - `docs:` - documentation
- Never combine unrelated changes into a single commit

### 3. Push

```bash
git push origin main
```

## Error Messages

The web and iOS apps show an error's `message` to people as it is, in toasts and alerts. So every message a query or mutation returns follows the web's copy rule:

- One or two short sentences, each ending in a period, with curly apostrophes (’).
- A failure starts with "Couldn’t": `Couldn’t find that game.` (`notFound` builds this), `Couldn’t update your picture. Try again in a moment.`
- A signed-out refusal says "Sign in to …". A validation message says what to fix: `Title can’t be empty.`
- Never "Failed to", "Unable to", "successfully" or an exclamation mark.
- Errors only developers see (env checks, the IGDB and Steam API clients, scalar parsing) are exempt.

The `scripts/verify-*.ts` checks compare some messages word for word, so update them with the message.

## Data Scripts

One-off database scripts live in `scripts/` and run with `npx tsx scripts/<name>.ts`. Conventions:

- `check-*.ts` - read-only inspection of current data
- `import-*.ts` - add new games, editions, releases and products (idempotent: skip records that already exist)
- `fix-*.ts` - correct existing data (verify no user data is attached before deleting anything)

Game metadata (covers, descriptions, release dates) comes from IGDB via `src/lib/igdb.ts`.

**When a script creates Game rows, set `searchTitle` with `normalizeForSearch` from `src/lib/normalize-search.ts`.** Games without it rank last in search and can be pushed out of results entirely.

## Game Data Model Rules

The catalog is Game, Edition and Release, plus the Products that were sold. A Run is one time a user plays a release, a Copy is a product they own, and a Trophy is the 100% award for a release.

### Curation Rules

- **Game** is the creative work. A remake rebuilt from scratch is its own Game, linked to the original with a `REMAKE_OF` GameRelation. Fan games, ROM hacks and mods are their own Games, linked `BASED_ON`.
- **Edition** is a content variant of one Game: Standard, GOTY, Master Quest, Director's Cut, Switch 2 Edition. An Edition belongs to one Game, and every Game has exactly one default Edition. A GOTY that adds content is an Edition. A Collector's Edition with physical extras is a Product variant, not an Edition.
- **Release** is an Edition on the platform it was made for. A port or remaster is a new Release of the same Game, under its own Edition when the content differs.
- **Backward compatibility is never a Release.** A PS1 game played on a PS2 is the PS1 Release, played in a Run with method `BACKWARD_COMPATIBLE`.
- **Switch 2 Editions** are an Edition of the same Game with a Release on Switch 2. The Switch 1 Release keeps the original cover.
- **Subscriptions aren't platforms.** NSO, PS Plus, Game Pass and Apple Arcade are a Run's `subscription`. Never add them as a Platform or create Releases for them.
- **A compilation is a Product** holding several Releases (Super Mario 3D All-Stars, the GameCube Ocarina of Time / Master Quest disc). There's no Bundle entity.
- **A Virtual Console or PS one Classic purchase** is a `DIGITAL` Product holding the original Release, sold for the platform whose store sells it.
- **Products** are one per region, format and variant. They have no unique rule, so admins merge duplicates.

### Trophy Rule

- A run reaches 100% when every achievement in its release's **gating lists** is ticked in that run, except Platinum-tier ones. The Platinum is derived and never ticked (`notPlatinum` in `src/lib/trophies.ts`).
- A release's gating lists are the AchievementSets linked to it that count toward the trophy: `countsTowardTrophy` set, and published if CUSTOM (`trophyEligibleSetWhere`). A list that belongs to a DLC also needs the release's Edition to include that DLC. If the list isn't linked to the release, or the Edition doesn't include its DLC, it's visible and tickable but doesn't gate.
- When a run reaches 100%, its `completedAt` is set. If the user has no Trophy for that release yet, they get one pointing at this run. A trophy's history is the user's runs of that release with `completedAt` set.
- Unticking in the earning run, or deleting it, moves the Trophy to the earliest other complete run of that release. If there's none, the Trophy goes.
- A raised bar (a new list or achievement, `countsTowardTrophy` turned on, a DLC added to an Edition) never takes a trophy away. Only unticking an item in one of the release's gating lists can clear a run's `completedAt`. Unticking an item in a private, non-counting or excluded-DLC list never does.
- A release with no gating lists has no trophy to earn. A PS1 game needs a completionist list before anyone can 100% it.
- Status `COMPLETED` means the game was finished. It's independent of `completedAt` and never creates or removes a Trophy.

### What Goes in a Gating List

Every achievement in every gating list is required, so deciding what goes in a list is a product decision, not a trivia exercise. The rule is "finish every gating list", never "finish any one of them". Any user can create a custom list and publish it, so crediting a trophy for one completed list would let a one-achievement public list hand out trophies for free. Requiring all of them means an extra list can only raise the bar.

That makes overlapping lists a problem. A game can ship two real lists that restate each other, and transcribing both doubles the ticks without adding accomplishments:

- **Before adding a second list to a game, diff the titles against the existing list.** A publisher's in-game challenge or record list usually mirrors its own trophy list rather than supplementing it. Resident Evil Requiem's 50 in-game Challenges turned out to be the 49 non-Platinum PSN trophies under identical titles, plus one extra.
- When a list restates another, or holds online-only content (online content never counts toward 100%), clear `AchievementSet.countsTowardTrophy` on it. It stays visible and tickable but stops gating, and any achievement unique to it becomes optional.
- Leave the platform-authoritative list gating (the PSN list, whose Platinum already means "obtain all trophies"). Never clear the flag on every list linked to a release, or the release has no trophy to earn.
- The flag is data curation, set by `fix-*` scripts like list creation itself. GraphQL exposes it read-only. Nothing can set it through the API.
- Scripts write through Prisma, so they skip the trophy settling the mutations do. Any script that deletes or edits a list or its achievements, flips `countsTowardTrophy`, or changes an Edition's included DLC ends with `settleReleaseTrophies(prisma, releaseId)` from `src/lib/trophies.ts` for every release it touched. A brand-new list needs no settling, since nobody has ticked it yet, and adding a list never takes a trophy away.

### Consistency Rules

- An AchievementSet belongs to one Game. Every release it links to must be a release of that Game.
- A Run's copy, when set, must be a Copy of a Product that holds the Run's release.
- A Product's platform may differ from its releases' platforms (Virtual Console, PS one Classics, compilations on newer hardware).
- PlatformCompatibility only suggests devices and methods in pickers. Nothing rejects a Run because of it, and a device equal to the release's platform only preselects `NATIVE`.

## Shared profile

Name, bio, picture and social handles are in `SharedProfile`, one row per login, because Shiny Radar shows and edits the same ones. A `User` always has one, and a `SharedProfile` can exist without a `User`.

- Create a `User` with `profile: { create: { supabaseId } }` (or `connectOrCreate`), never with a bare `supabaseId`: the foreign key refuses it.
- Every change to these fields goes through `saveSharedProfile` in `src/lib/shared-profile.ts`, so the limits, word filter and picture cleanup exist once.
- `/shared-profile` (`src/lib/shared-profile-route.ts`) is the plain HTTP API for Shiny Radar and the `shared-account` package. It never creates a `User`.
- Deleting an account in one app keeps the profile and picture while the other app is used.
