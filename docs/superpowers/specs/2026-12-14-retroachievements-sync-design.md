# RetroAchievements sync

## Why

Steam, Xbox and PlayStation sync are live. Retro games have no trophy list on
those services, and RetroAchievements (RA) is where people earn achievements on
them. The owner wants RA sync beside the others: connect an RA account, preview
which RA games match our catalog, and import the ones picked as runs with their
unlocks ticked. Approved by the owner on 2026-12-14.

## Goals

- A user links their RA account by username and proves it's theirs with a code
  in their RA Motto, the way PlayStation uses About Me.
- The preview lists the RA games they've started that match a release, and the
  ones that don't.
- An imported game becomes a run with every unlock ticked, softcore included,
  and trophies settle the usual way. Syncing again adds new unlocks.

## Non-goals

- Subsets ("[Subset - ...]"), hacks, homebrew, prototypes and consoles we don't
  have. They show as not matched.
- A help page. The link screen points at RA's settings page.
- Real last-played dates. The last unlock date stands in.
- Automatic sync, unticking, or changing a run once it exists.

## Decisions

- **No password, no user key.** Every RA Web API call needs a key, and any
  account's key reads anyone's public data, so the server uses ours
  (`RETROACHIEVEMENTS_API_KEY`, which the list scripts already use).
- **Linking:** username, then a `TR-XXXXXX` code in the RA Motto, read back with
  `API_GetUserProfile`. We store the ULID (stable, unique per Trophy Rooms
  account) and the username (refreshed each sync, since RA lets people rename).
- **Preview:** `API_GetUserCompletionProgress` (500 per page). Games with no
  achievements are left out. The last unlock date is `lastPlayedAt`.
- **Import:** `API_GetGameInfoAndUserProgress`, one call per game: the set and
  the user's unlock dates together. `DateEarned` (hardcore or softcore, the
  first unlock) is the tick date. RA's dates without an offset are UTC.
- **Matching:** RA console ID → platform slug, then `matchTitles`. Each " | "
  alternative is tried, and a title only matches when they all land on one
  release. A trailing article moves back ("Legend of Zelda, The: X" → "The
  Legend of Zelda: X").
- **Achievements:** ExternalAchievement rows with source `RETROACHIEVEMENTS` and
  `<raGameId>:<achievementId>`. Titles are built the way the list scripts build
  them (display order, " (2)" for a repeat), so the 33 curated "RetroAchievements
  list" lists map by title. A game without a list gets "RetroAchievements list"
  the first time anyone syncs it. Tiers by points: 25+ Gold, 10+ Silver, else
  Bronze. The badge is the icon.
- **Gating:** a new RA list counts toward the trophy, unless the release already
  has a non-custom gating list. There it's visible and tickable but doesn't gate,
  since a fan-made set shouldn't raise the bar on a curated list.
- **Runs:** method `EMULATOR`, no device, no copy. Playing if the last unlock is
  within 14 days, else Paused. `Run.raGameId` marks it so the feed skips it.

## Approaches

1. **Reuse the console sync (picked).** RA fits the Xbox and PlayStation shape:
   a title list, a per-title set with unlocks, ExternalAchievement IDs. The link
   flow is PlayStation's with the Motto in place of About Me.
2. Username only, no check. Less friction, but anyone could claim anyone's
   progress, and the ULID couldn't be unique.
3. Steam's path (copies, playtime). RA has no ownership or playtime, so nothing
   of it applies.

## What changes

- Backend: `src/lib/retroachievements/` (client, link, sync, deps), migration
  `8_retroachievements_sync`, GraphQL fields and mutations, a check script.
- Web: `/sync/retroachievements`, an Account row, the privacy policy.
- iOS: a sync view and an Account row.

## Going live

The production migration and `RETROACHIEVEMENTS_API_KEY` on Railway need the
owner's OK.
