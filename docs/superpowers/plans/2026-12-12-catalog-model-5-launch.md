# Catalog Model Launch (Plan 5)

**Goal:** Put the catalog model, with moderation, live on production: database, backend, web and iOS 2.0.0 (the version the owner chose; ASC has it in Prepare for Submission with the new cards).

**Path:** the runbook's "Going to production" (`docs/catalog-rebuild.md`): build locally, back up production, swap production's public schema, load the local build's data, then deploy.

## What production holds today (checked read-only, 2026-12-12)

- Old public schema: 28 tables and 14 enum types, all empty except `User` with 2 rows (the owner, created 2026-12-09, and one other account from 2026-12-12). Neither has a bio or avatar. No `_prisma_migrations` table.
- Extensions: no `pg_trgm` yet (the baseline creates it). Storage: only the `avatars` bucket and its insert policy. No `product-images` bucket.
- Railway `trophy-rooms-backend` deploys from `main` of G3mha/trophy-rooms-backend with the Dockerfile (`node dist/index.js`, no migrations at start). Its variables cover everything the new code reads; Steam sign-in stays off without its variables.
- App Store: 1.0.2 live, nothing being prepared.

## Steps

1. **Local build** (done first, no production access): fresh `trophy_launch`, `migrate deploy` (`0_baseline`, `1_moderation`), `scripts/rebuild-catalog.sh <trophy_launch> --apply`. Every step must exit 0. Then `platform-counts.ts`. The idempotency rerun is skipped to save 16 minutes (2026-12-10's rerun wrote nothing).
2. **Load rehearsal** (local): data-only dump of `trophy_launch`, restored with `pg_restore --data-only --single-transaction` into a second fresh local database with migrations applied. This proves the foreign keys load in order without `--disable-triggers`, which Supabase doesn't allow.
3. **Back up production:** `~/.claude/bin/db-backup ../trophy-rooms-backend/.env DIRECT_URL`. Every write below carries `DB_BACKUP=<that path>`, within the hour.
4. **Drop the old public schema objects** on production: the 28 tables (`DROP TABLE ... CASCADE`) and 14 enum types. `public` itself, `auth`, `storage` and the extensions stay.
5. **Apply migrations** on production: `prisma migrate deploy`, with `DATABASE_URL`/`DIRECT_URL` taken from `../trophy-rooms-backend/.env` by a wrapper, never on a command line. Uses the direct connection (5432).
6. **Load the data:** `pg_restore --data-only --no-owner --single-transaction` of the step-2 dump into production, password through `PGPASSWORD`. A conflict loads nothing.
7. **Check counts:** every public table has the same row count on production as in `trophy_launch`.
8. **Owner is ADMIN:** `UPDATE "User" SET role = 'ADMIN' WHERE "supabaseId" = <owner id from ../recovery-2026-12-09/owner-id.txt>` (read from the file inside psql, never on a command line).
9. **Storage:** apply `supabase/storage/product-images.sql` with `drop policy if exists` first.
10. **Backend:** merge PR #2 into main. Railway builds and deploys. Check the deploy is `SUCCESS`, `/health` answers, and `platforms` returns 41. Redis search and autocomplete entries expire within 10 minutes (their TTLs), so no flush.
11. **Web:** fast-forward `main` to `catalog-model` (main is its ancestor). Vercel deploys. Check the deployment is ready and the home, a game page and `/privacy` load.
12. **iOS 2.0.0 (build 4):** bump the version, fast-forward `main`, `fastlane release`, stage the 11 cards already uploaded to 2.0.0 (copied from the main checkout's `AppStore/generator/upload`), `fastlane store notes:"<owner-approved What's New>"`, `fastlane submit`, tag `v2.0.0`. App Review notes add where Report and Block are.
13. **Owner check:** sign in on the web. The first sign-in fills the restored row's email and name. The admin area shows the reports queue.
14. **After:** reword the backend CLAUDE.md's `.env` line for main, tell the redesign session that main moved, hand the owner `review.csv` and the Switch 2 review CSV, delete the Plan 4 and moderation SDD workspaces.

## Rollback

- Database: restore the step-3 backup (`pg_restore` of the old schema; it held 2 user rows and no catalog).
- Backend: Railway redeploys the previous deployment.
- Web: Vercel promotes the previous deployment.
- iOS: nothing ships until Apple approves; 1.0.2 stays live until then (and breaks against the new API, accepted in the design: a new release covers it).

## Known gaps shipping as-is

From the moderation ledger: iOS admin Edit opens the product page; iOS "Suspend owner" label for products and lists; the iOS suspension banner refreshes only on launch and sign-in; no check for `moderate`'s storage-failure path. From Plan 4: unknown enum values fail decoding, so the backend adds enum values only after the app handles them. 113 Switch 2 games have no Switch 2 release until the owner reviews the CSV.
