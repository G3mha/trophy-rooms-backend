# Catalog rebuild runbook

This rebuilds the whole catalog, its achievement lists and the owner's data into one database. Plan 2 runs it on the local `trophy_dev`. Plan 5 replays it on production at launch.

One command runs every step in order:

```bash
scripts/rebuild-catalog.sh <database-url> [--apply] [--platforms a,b] [--skip-restore] [--keep-going]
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
- `../recovery-2026-12-09/owner-id.txt` holds the owner's Supabase user id on one line. It's outside the repo and never committed. Without it the restore is skipped with a message.
- On a database that isn't on 127.0.0.1 or localhost, back it up first. The script refuses to start otherwise:

  ```bash
  ~/.claude/bin/db-backup <path/to/.env> DATABASE_URL
  DB_BACKUP=<the path it printed> scripts/rebuild-catalog.sh <production-url> --apply
  ```

## The run folder

Each run writes to `.rebuild/<UTC time>/` (gitignored):

| File | What it is |
| --- | --- |
| `summary.txt` | Each step's start time, exit code and seconds, and where the run stopped |
| `NN-step.log` | Everything one step printed |
| `platform-games-plan.csv` | Every game that got past the platform import's filters, and what happened to it |
| `physical-extras.csv` | IGDB editions that only add physical extras, for the curated data to turn into Products |
| `switch-2-editions-to-review.csv` | Switch 2 games nobody has reviewed yet |

The restore writes `review.csv` and `cover-ids.json` to `../recovery-2026-12-09/` instead.

## The steps

The script stops at the first step that exits non-zero and names it. Fix the cause and rerun the whole command. The steps that already ran skip what they wrote.

| # | Step | Script | Writes |
| --- | --- | --- | --- |
| 01 | Platforms | `seed-platforms.ts` | Platforms and which devices play which |
| 02 | Launch dates | `import-platform-release-dates.ts` | One PlatformRelease per platform and region |
| 03 | Platform games | `import-platform-games.ts --plan-out` | Games, Standard Editions, Releases and ReleaseDates from IGDB |
| 04 | Game relations | `import-game-relations.ts --extras-out` | Remakes, remasters, ports, editions and DLC from IGDB |
| 05 | Curated catalog | `apply-curated-catalog.ts --switch2-plan` | Special and Switch 2 Editions, covers, dates, removals, compilations as Products |
| 06 | Achievement lists | `import-achievement-lists.ts` | Hand-written and PSN lists |
| 07 | RetroAchievements lists | `import-retroachievements-lists.ts` | One list per RetroAchievements set, plus its Platinum |
| 08 | Restore | `restore-from-app-cache.ts --owner` | The owner's runs, copies and buylist |

Every step gets the database URL as `DATABASE_URL` and `DIRECT_URL` in its own command, and prints `Database host:` near the top of its log. Check that line first.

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

`create` is a new Game. `join` is a new Release of a Game another platform already brought in. `skip` gives the reasons. The plan CSV has one row per game with its `action` and `reason`. Switch 2 games whose Game is on Switch are `needs-edition-name` rows there, and step 05 names them.

### 04 Game relations

The closing line counts what it wrote (for example `remake-game 3, edition 98, release 303, remake-of 3`). Then come the IGDB entries it skipped, each with its reason (`no-shipped-release`, `below-quality-bar`, `no-catalog-platform`). A skip isn't a failure. Read them for a game you expected to see.

`physical-extras.csv` columns: `decision, parent_slug, parent_igdb_id, child_name, child_igdb_id`. These are Collector's Editions and the like. They become Product variants in the curated data, never Editions.

### 05 Curated catalog

Every curated entry gets one line with its status: `created`, `updated`, `removed`, `unchanged`, `absent` (a removal with nothing to remove), `unmatched` or `needs review`. The last line counts them, for example:

```
created 235, updated 3, removed 1, unchanged 1, absent 177, unmatched 402, needs review 0
```

Any `unmatched` makes the step exit 1, but every other entry is still written. Each unmatched line says why, usually `no Game for IGDB #<id>` or a slug IGDB doesn't know. Fix the entry in `scripts/data/curated-catalog.ts`, or the import that should have brought the game in, and rerun. The full run must end with `unmatched 0`.

`switch-2-editions-to-review.csv` has the columns of the reviewed Switch 2 sheet: `decision, game, family_slug, family_date, switch_2_release, igdb_game, edition_name, switch_2_cover, notes`. `decision` is blank. For each row, look up the Nintendo store page and add a row to `switch2Editions` in the curated data: `added` with the Edition name ("Nintendo Switch 2 Edition", or "Standard" when the Switch 2 version is the same game), date and cover, or `skip`. Then rerun. A row listed here doesn't fail the run.

### 06 Achievement lists

It first HEADs every icon URL (10 s timeout each, and the answer must be an image). A `DEAD URL` line fails the step and nothing is written. Then each list gets a line: `CREATED`, `UPDATED`, `UNCHANGED` or `MISSING` (no Game with the list's IGDB id or slug). The summary:

```
Lists: 0 created, 0 updated, 0 unchanged, 78 missing game
Achievements: 0 created, 0 updated, 0 deleted; 0 releases settled
```

A missing game exits 1. Give the list's Game an IGDB id in `scripts/data/achievement-lists/`, or fix the catalog, and rerun.

### 07 RetroAchievements lists

Same report as step 06, plus:

- `UNRESOLVED`: a set with no RetroAchievements id yet, with its candidates. Pick one in `scripts/data/retroachievements-games.ts`.
- `COUNT`: the set's size differs from what the finder saw or from the owner's cached library. Reported, not a failure.
- `OVERRIDE`: a description override whose text RetroAchievements has changed.
- `NO PLATINUM`: the game has another gating list, so no Platinum was added.

RetroAchievements calls are spaced 500 ms apart and retried twice (1 s, then 2 s) on 429, 5xx and network errors.

### 08 Restore

It needs the whole catalog, so it only runs when every step before it exited 0. It prints what it created and a count of `review.csv` rows by reason.

`review.csv` columns: `kind, title, platform, edition, reason`. Each row is a cached library, collection or buylist entry that didn't match one Release or Product, or a guess worth a look (a Switch copy played on Switch 2, a run put on a Game's only Edition). Hand it to the owner. Nothing in it was written.

`cover-ids.json` caches IGDB's answer for each cover image id, misses included. Never run the restore with a broken IGDB connection, because a cached miss is never retried. Delete an entry to look it up again.

## Partial runs

`--platforms atari-7800,neo-geo` imports only those platforms in step 03. Steps 05 to 07 then report most curated entries and lists unmatched, because their games are on other platforms. So `--platforms` turns on `--keep-going`: a step whose only failure is unmatched entries or missing games doesn't stop the run. The run still exits 1 and names those steps, and the restore is skipped. Add `--skip-restore` to say so up front.

`--keep-going` on a full run does the same: one run reports every unmatched entry from steps 05 to 07 instead of stopping at the first. The restore still waits for a clean run.

## Checks after the run

1. Rerun the same command with `--apply`. Every step must report 0 created and 0 updated. One thing can still write on this second pass: a Game that step 05 created from curated data only gets step 04's editions, remakes and DLC on the next pass, and steps 05 to 07 then date and link what that adds. If the second pass writes, run a third. The third must write nothing.
2. Count the catalog per platform:

   ```bash
   npx tsx scripts/platform-counts.ts <database-url>
   ```

3. Step 05 ends with `unmatched 0`, and steps 06 and 07 with `0 missing game`.
4. Hand `review.csv` to the owner.
5. Run every `scripts/verify-*.ts` against `trophy_test`, then `npm run lint` and `npm run build`.

## Timing

The smoke run (`--platforms atari-7800,neo-geo` on a local database, 2026-12-09) took about 2 minutes. Step 03 wrote 172 Games in 1.4 s, about 7,000 a minute. Steps 06 and 07 spend about a minute each checking icon URLs (473 and 429 of them). On production every write is a round trip over the network, so expect step 03 to write many times slower there.

## Counts

Fill these in from the full run.

| Step | Time | Result |
| --- | --- | --- |
| 01 Platforms | _TBD_ | _TBD_ platforms, _TBD_ compatibility rows |
| 02 Launch dates | _TBD_ | _TBD_ launch dates |
| 03 Platform games | _TBD_ | _TBD_ created, _TBD_ joined, _TBD_ skipped |
| 04 Game relations | _TBD_ | _TBD_ |
| 05 Curated catalog | _TBD_ | created _TBD_, updated _TBD_, unmatched _TBD_ |
| 06 Achievement lists | _TBD_ | _TBD_ lists, _TBD_ achievements |
| 07 RetroAchievements lists | _TBD_ | _TBD_ lists, _TBD_ achievements |
| 08 Restore | _TBD_ | _TBD_ runs, _TBD_ copies, _TBD_ buylist items, _TBD_ review rows |

Platform counts (`platform-counts.ts`): _TBD_.
