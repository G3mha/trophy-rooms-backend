# Catalog rebuild runbook

This rebuilds the whole catalog, its achievement lists and the owner's data into one database. Plan 2 runs it on the local `trophy_dev`. Production never runs it: at launch, Plan 5 builds on a fresh local database and copies that build's data to production (see [Going to production](#going-to-production)).

One command runs every step in order:

```bash
scripts/rebuild-catalog.sh <local-database-url> [--apply] [--platforms a,b] [--skip-restore] [--keep-going]
```

Without `--apply` every step is a dry run. Each step is idempotent, so a second `--apply` should report 0 created and 0 updated everywhere.

## Before you start

- The database has the baseline schema. For a local one:

  ```bash
  scripts/local-db.sh reset trophy_dev
  DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
  DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
  npx prisma migrate deploy
  ```

- `.env` has `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` and `RETROACHIEVEMENTS_API_KEY`. Never print them.
- `../recovery-2026-12-09/owner-id.txt` holds the owner's Supabase user id on one line. It's outside the repo and never committed. The restore reads it with `--owner-file`, so the id never shows up in a command line. Without it the restore is skipped with a message.
- Only 127.0.0.1 or localhost on port 5499 counts as local, and only a local database can be given as a URL. Any other database is named by an env file and a variable, so its URL and password never show up in a command line or in `ps`. Back it up first. The script refuses to start unless `DB_BACKUP` names a dump that `db-backup` made under `~/Backups/databases`, verified, less than an hour ago. That's the same test the db-guard hook uses. It always refuses a URL with a `host` query parameter, since that parameter picks the server:

  ```bash
  ~/.claude/bin/db-backup <path/to/.env> DATABASE_URL
  DB_BACKUP=<the path it printed> scripts/rebuild-catalog.sh --env-file <path/to/.env> DATABASE_URL --apply
  ```

## The run folder

Each run writes to `.rebuild/<UTC time>/` (gitignored):

| File | What it is |
| --- | --- |
| `summary.txt` | Each step's start time, exit code and seconds, and where the run stopped |
| `NN-step.log` | Everything one step printed |
| `platform-games-plan.csv` | Every game that got past the platform import's filters, and what happened to it |
| `extras.csv` | IGDB entries that become Products, not Editions: physical extras and emulated store re-releases |
| `switch-2-editions-to-review.csv` | Switch 2 games nobody has reviewed yet |

The restore writes `review.csv` and `cover-ids.json` to `../recovery-2026-12-09/` instead.

## The steps

The script stops at the first step that exits non-zero and names it. Fix the cause and rerun the whole command. The steps that already ran skip what they wrote.

| # | Step | Script | Writes |
| --- | --- | --- | --- |
| 01 | Platforms | `seed-platforms.ts` | Platforms and which devices play which |
| 02 | Launch dates | `import-platform-release-dates.ts` | One PlatformRelease per platform and region |
| 03 | Platform games | `import-platform-games.ts --plan-out` | Games, Standard Editions, Releases and ReleaseDates from IGDB |
| 04 | Game relations | `import-game-relations.ts --extras-out` | Remakes, remasters, ports, expanded games, editions and DLC from IGDB |
| 05 | Curated catalog | `apply-curated-catalog.ts --switch2-plan` | Special and Switch 2 Editions, covers, dates, removals, compilations as Products |
| 06 | Game relations again | `import-game-relations.ts --extras-out` | The same for the Games step 05 created |
| 07 | Achievement lists | `import-achievement-lists.ts` | Hand-written and PSN lists |
| 08 | RetroAchievements lists | `import-retroachievements-lists.ts` | One list per RetroAchievements set, plus its Platinum |
| 09 | Restore | `restore-from-app-cache.ts --owner-file` | The owner's runs, copies and buylist |
| 10 | Release search names | `import-release-search-names.ts` | Each Release's IGDB name and alternative names, which console sync matches by |

Every step gets the database URL as `DATABASE_URL` and `DIRECT_URL` in its environment, never on its command line. Steps 02 to 10 print `Database host:` near the top of their logs, so check that line first. Step 01 doesn't print it.

### 01 Platforms

The last lines are the counts: `created`, `updated`, `unchanged`, and the same for compatibility rows. A fresh database creates every platform.

### 02 Launch dates

Each platform lists its regions. `+` is a date it adds and `=` one already there. `No dates found for:` names the platforms IGDB has no full date for. They stay without a launch date, which is fine.

### 03 Platform games

Per platform:

```
Neo Geo (neo-geo)
  156 retail-looking IGDB games, 156 past the filters; fetching release dates
  create: 120
  join: 0
  skip: 43 (no-shipped-release 36, non-retail 7)
```

`create` is a new Game. `join` is a new Release of a Game another platform already brought in. `skip` gives the reasons. The plan CSV has one row per game with its `action` and `reason`. Switch 2 games whose Game is on Switch are `needs-edition-name` rows there, and step 05 names them. PlayStation VR and VR2 games are PS4 and PS5 games, so they come in with those platforms.

### 04 Game relations

An IGDB expanded game (Ultimate Marvel vs. Capcom 3, FIFA 14 on PS4) is handled like a port: an Edition of the original Game named past the original's name, or the default Edition when the names match. One the catalog already has as a Game of its own stays one, and one the curated data makes a Game, such as Metal Slug XX, is skipped as `curated-game` for step 05 to make.

The closing line counts what it wrote (for example `remake-game 3, edition 98, release 303, remake-of 3`). Then come the IGDB entries it skipped, each with its reason (`no-shipped-release`, `below-quality-bar`, `no-catalog-platform`). A skip isn't a failure. Read them for a game you expected to see.

`extras.csv` columns: `decision, kind, parent_slug, parent_igdb_id, child_name, child_igdb_id`. `kind` is one of:

- `physical-extras`: a Collector's Edition and the like. It becomes a Product variant in the curated data, never an Edition.
- `emulated-re-release`: an emulated store re-release (ACA NeoGeo, Arcade Archives, Virtual Console, Sega Ages, Capcom Arcade Stadium). It becomes a DIGITAL Product holding the original Release (R32), never an Edition or Release.

The log counts both, for example `Extras skipped: 57 physical-extras, 93 emulated re-releases`.

### 05 Curated catalog

Every curated entry gets one line with its status: `created`, `updated`, `removed`, `unchanged`, `absent` (a removal with nothing to remove), `unmatched` or `needs review`. The last line counts them, for example:

```
created 235, updated 3, removed 1, unchanged 1, absent 177, unmatched 402, needs review 0
```

A games entry whose date or cover would land on another Edition's Release leaves it to that Edition and is `needs review`, with the Releases it left in its line. Move those dates to an Edition entry for that Edition, as Resident Evil 5's are under Remastered. Any `unmatched` makes the step exit 1, but every other entry is still written. Each unmatched line says why, usually `no Game for IGDB #<id>` or a slug IGDB doesn't know. Fix the entry in `scripts/data/curated-catalog.ts`, or the import that should have brought the game in, and rerun. The full run must end with `unmatched 0`.

`switch-2-editions-to-review.csv` has the columns of the reviewed Switch 2 sheet: `decision, game, family_slug, family_date, switch_2_release, igdb_game, edition_name, switch_2_cover, notes`. `decision` is blank. For each row, look up the Nintendo store page and add a row to `switch2Editions` in the curated data: `added` with the Edition name ("Nintendo Switch 2 Edition", or "Standard" when the Switch 2 version is the same game), date and cover, or `skip`. Then rerun. A row listed here doesn't fail the run. The full run from empty listed 113 rows. Those games have no Switch 2 Release in the catalog until the owner reviews the CSV and the rows go into the curated data.

### 06 Game relations again

Step 05 creates the Games the import left out. This second run gives them their editions, remakes and DLC, and folds one that IGDB calls a port of another Game into that Game, the same as step 04. The curated data still finds a folded Game, because the Releases step 05 made carry its IGDB id. Read the log like step 04's. It rewrites `extras.csv` with every row, step 05's Games included.

### 07 Achievement lists

It first HEADs every icon URL it would write: a new achievement's, or one whose icon changed, so a rerun that changes nothing checks none. The answer must be an image, within 30 s. A 429 or 5xx is tried twice more, 2 s then 4 s apart or after the 429's Retry-After. With no answer at all (DNS down, a reset connection, the timeout), the check keeps retrying with backoff up to 30 s, for about five minutes from its first failure. A 404, or an answer that isn't an image, fails at once. A `DEAD URL` line fails the step and nothing is written. Then each list gets a line: `CREATED`, `UPDATED`, `UNCHANGED` or `MISSING` (no Game with the list's IGDB id or slug). The summary:

```
Lists: 0 created, 0 updated, 0 unchanged, 78 missing game
Achievements: 0 created, 0 updated, 0 deleted; 0 releases settled
```

A missing game exits 1. Give the list's Game an IGDB id in `scripts/data/achievement-lists/`, or fix the catalog, and rerun.

A rename is a delete and a create, so an achievement the data drops or renames loses its ticks. Before it writes anything, the step names each one that runs have ticked in a `TICK LOSS` line, with its tick count. Then it exits 1 with nothing written, and `--keep-going` doesn't go past it. If the loss is meant, run the step's script on its own with `--allow-tick-loss --apply`, then rerun the whole command. Step 08 does the same when RetroAchievements renames an achievement.

### 08 RetroAchievements lists

Same report as step 07, except that it doesn't check RetroAchievements' badge URLs: its API gives the badge ids they're built from. It does check the hand-written Platinum icons. Its `Checking N icon URLs` line still counts the badges it skips. Plus:

- `UNRESOLVED`: a set with no RetroAchievements id yet, with its candidates. Pick one in `scripts/data/retroachievements-games.ts`.
- `COUNT`: the set's size differs from what the finder saw or from the owner's cached library. Reported, not a failure.
- `OVERRIDE`: a description override whose text RetroAchievements has changed.
- `NO PLATINUM`: the game has another curated gating list, so no Platinum was added. A user's published custom list doesn't count.

RetroAchievements calls are spaced 500 ms apart and retried twice (1 s, then 2 s) on a 429 or 5xx. Each request times out after 30 s. With no answer at all (DNS down, a reset connection, the timeout), a call keeps retrying with backoff up to 30 s, for about five minutes from its first failure, before the step fails. A missing key or an answer that isn't JSON fails at once. IGDB calls work the same way.

### 09 Restore

It needs the whole catalog, so it only runs when every step before it exited 0. It prints what it created and a count of `review.csv` rows by reason.

`review.csv` columns: `kind, title, platform, edition, reason`. Each row is a cached library, collection or buylist entry that didn't match one Release or Product, and wasn't written, or a guess that was restored and is worth a look (a Switch copy played on Switch 2, an entry put on a Game's only Edition, or on another Edition's Release when the cached one has none on the platform). Hand it to the owner.

`cover-ids.json` caches IGDB's answer for each cover image id, misses included. Never run the restore with a broken IGDB connection, because a cached miss is never retried. Delete an entry to look it up again.

### 10 Release search names

It runs whether or not the restore did. It asks IGDB for the name and alternative names of every Release's IGDB id and writes them, normalized, to `Release.searchNames`. Xbox and PlayStation sync fall back on them when no Game has a title's name, so "The Last of Us™ Remastered" finds The Last of Us' Remastered Edition. It only fills Releases with no names yet, and a rerun only asks again about the few IGDB ids with no Latin name. On the full catalog it takes about 30 seconds.

## Partial runs

`--platforms atari-7800,neo-geo` imports only those platforms in step 03. Steps 05, 07 and 08 then report most curated entries and lists unmatched, because their games are on other platforms. So `--platforms` turns on `--keep-going`: a step whose only failure is unmatched entries or missing games doesn't stop the run. The run still exits 1 and names those steps, and the restore is skipped. Add `--skip-restore` to say so up front.

`--keep-going` on a full run does the same: one run reports every unmatched entry from steps 05, 07 and 08 instead of stopping at the first. The restore still waits for a clean run.

## Checks after the run

1. Rerun the same command with `--apply`. Every step must report 0 created and 0 updated.
2. Count the catalog per platform:

   ```bash
   npx tsx scripts/platform-counts.ts <database-url>
   ```

3. Step 05 ends with `unmatched 0`, and steps 07 and 08 with `0 missing game`.
4. Hand `review.csv` and `switch-2-editions-to-review.csv` to the owner.
5. Run every `scripts/verify-*.ts` against `trophy_test`, then `npm run lint` and `npm run build`.

## Going to production

This path is untested. Plan 5 rehearses it before launch, and until then the commands here are a sketch.

Production doesn't run the pipeline. Step 03 took 22 minutes on a local database, and against production every write is a round trip over the network, so it would take far longer. IGDB's data also changes while a long run goes on. So the catalog is built locally on launch day and copied over. The script's `--env-file` mode still works on a remote database, but it isn't this path.

1. Build on a fresh local database on launch day. That build is the rehearsal.

   ```bash
   scripts/local-db.sh reset trophy_launch
   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_launch \
   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_launch \
   npx prisma migrate deploy
   scripts/rebuild-catalog.sh postgresql://postgres@127.0.0.1:5499/trophy_launch --apply
   ```

2. Run the [checks](#checks-after-the-run) on it. Every step exits 0, the second run writes nothing, and the owner has both CSVs.
3. Back up production. Keep the path it prints. Every command below that writes to production needs `DB_BACKUP=<that path>` in front of it, within the hour.

   ```bash
   ~/.claude/bin/db-backup <path/to/production.env> DATABASE_URL
   ```

4. Apply the migrations to production with Prisma's `migrate deploy`. Take `DATABASE_URL` and `DIRECT_URL` from production's env file, not the command line.
5. Load production's public schema from a data-only dump of the local build. Production's public tables must be empty. With `--single-transaction`, a conflict loads nothing.

   ```bash
   pg_dump --data-only --schema=public --exclude-table=_prisma_migrations --format=custom \
     --file=catalog-data.dump postgresql://postgres@127.0.0.1:5499/trophy_launch
   DB_BACKUP=<the backup> pg_restore --data-only --no-owner --single-transaction --dbname=<production> catalog-data.dump
   ```

6. Check that the counts match: every public table has as many rows in production as in the local build. `platform-counts.ts` gives a per-platform view of both, but it takes the URL as an argument, so on production it needs another way in.

Plan 5 has to settle these before it runs this for real:

- Which connection the load uses: Supabase's direct connection or its pooler.
- How the password reaches `pg_restore` without showing up in a command line. `db-backup` passes it through `PGPASSWORD`.
- Whether the foreign keys load in order without `--disable-triggers`, which needs a superuser that Supabase doesn't give.
- The load must leave Supabase's `auth` schema untouched. Only `public` is dumped, and the owner's sign-in lives in `auth`.
- The owner signs in after the load, to check that their Supabase account finds the User row the restore made. The restore leaves that row's email and name empty, and this first sign-in fills them in from the account.
- The restore makes that row with the default role, USER. Plan 5 sets the owner's role to ADMIN on production, by their Supabase id (`../recovery-2026-12-09/owner-id.txt`), with a backup first.

## Timing

The smoke run (`--platforms atari-7800,neo-geo,wii-u` on a local database, 2026-12-09) took about 4 minutes. Back then steps 07 and 08 checked every icon URL. Now they check only the icons they're about to write, and step 08 doesn't check RetroAchievements' badges at all. So the times for 07 and 08 come from the two full runs of 2026-12-10, one from empty and one again on top of it:

| Step | Time |
| --- | --- |
| 01 to 02 | 1 s |
| 03 Platform games | 10 s (1,101 Games, about 7,000 a minute) |
| 04 Game relations | 12 s |
| 05 Curated catalog | 2 s |
| 06 Game relations again | 10 s |
| 07 Achievement lists | 56 s from empty, nearly all checking 473 icon URLs. 0 s on the second run, which checked none |
| 08 RetroAchievements lists | 19 s from empty, 17 s on the second run. Most of it is the 500 ms spacing between RetroAchievements calls |

## Counts

From the full run on a local database, from empty (2026-12-10). It took 26.6 minutes in all, and every step exited 0.

| Step | Time | Result |
| --- | --- | --- |
| 01 Platforms | 1 s | 41 platforms, 41 compatibility rows |
| 02 Launch dates | 2 s | 118 launch dates |
| 03 Platform games | 1,293 s | 38,812 created, 36,037 joined, 295,442 skipped |
| 04 Game relations | 123 s | 299 remake Games, 444 remake Releases, 4,924 Editions, 12,811 Releases, 8,519 DLCs |
| 05 Curated catalog | 3 s | created 289, updated 175, unmatched 0, needs review 113 (the Switch 2 rows) |
| 06 Game relations again | 98 s | 4 remake Games, 3 remake Releases, 13 Editions, 44 Releases, 24 DLCs, 1 fold |
| 07 Achievement lists | 56 s | 21 lists, 473 achievements |
| 08 RetroAchievements lists | 19 s | 33 lists, 2,835 achievements |
| 09 Restore | 1 s | 87 runs, 87 copies, 37 buylist items, 31 review rows |

A second run of the same command took 16 minutes. Every step wrote nothing except 2 joins in step 03 (XS Junior League Dodgeball on psp and ps3). IGDB added those two release dates while the first run's step 03 was still going, so that's IGDB data changing between runs, not a defect.

Platform counts (`platform-counts.ts`): 39,081 Games, 88,807 Releases and 161 Products in all. The largest platforms by Games are switch (16,333), ps4 (10,571), ps5 (7,808), xbox-one (7,652) and xbox-series (5,320).
