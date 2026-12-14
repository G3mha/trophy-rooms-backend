# RetroAchievements sync

## Why

Steam, Xbox and PlayStation sync are live. Retro games have no trophy list on
those services, and RetroAchievements (RA) is where people earn achievements on
them. The owner wants RA sync beside the others: connect an RA account, preview
which RA games match our catalog, and import the ones picked as runs with their
unlocks ticked. Approved by the owner on 2026-12-14, and revised the same day
(see History).

## Goals

- A user links their RA account with their username and their own web API key,
  in one step.
- The preview lists the RA games they've started that match a release, and the
  ones that don't. A subset rides on its game's row.
- An imported game becomes a run with every unlock ticked, softcore included,
  and trophies settle the usual way. A subset becomes an optional list that
  never gates. Syncing again adds new unlocks.

## Non-goals

- Hacks, homebrew, prototypes and consoles we don't have. They show as not
  matched.
- A help page. The link form points at RA's settings page.
- Real last-played dates. The last unlock date stands in.
- Games RA's v1 list leaves out: ones started with no unlock yet, and sets of 5
  achievements or fewer (see Known gaps).
- Automatic sync, unticking, or changing a run once it exists.

## Decisions

- **Each user's own key, never a shared one.** Every RA Web API call needs a
  key. Another RA tracker's docs say RA told them "each user with their own key"
  and no shared app key, so sync reads with the user's key.
  `RETROACHIEVEMENTS_API_KEY` is for the list scripts only.
- **Linking:** `linkRetroAchievements(username, apiKey)` checks both with
  `API_GetUserProfile`. A malformed key gets its own message, and so does the
  shortened "abcd…wxyz" form RA's settings page shows. We store the ULID, the
  username (refreshed each sync, since RA lets people rename) and the key,
  sealed with AES-256-GCM under `RA_KEY_SECRET` (`src/lib/retroachievements/key.ts`).
  Changing that secret makes everyone link again.
- **No ownership proof.** RA has no call that says whose a key is, so `raUlid`
  isn't unique and two Trophy Rooms accounts can link the same RA account.
  Whatever each imports is theirs alone.
- **A refused key:** a key RA refuses later (reset on RA) turns the preview's
  status into `KEY_REFUSED`, and the sync page shows the link form with a note.
- **Preview:** `API_GetUserCompletionProgress` (500 per page). Games with no
  achievements are left out. The last unlock date is `lastPlayedAt`.
- **Import:** `API_GetGameInfoAndUserProgress`, one call per game: the set and
  the user's unlock dates together. `DateEarned` (hardcore or softcore, the
  first unlock) is the tick date. RA's dates without an offset are UTC.
- **Matching:** RA console ID → platform slug, then `matchTitles`. Each " | "
  alternative is tried, and a title only matches when they all land on one
  release. A trailing article moves back ("Legend of Zelda, The: X" → "The
  Legend of Zelda: X").
- **Subsets:** RA lists each subset as a game of its own ("Breath of Fire III
  [Subset - Challenge Runs]"). It matches through its base game's name. When
  the base game is in the preview too, the subset rides on that row, adding to
  its counts, and syncs with it, like PlayStation add-on lists. Otherwise it
  gets its own row under RA's name. Its list is "Optional: <subset name>" and
  never counts toward the trophy.
- **Achievements:** ExternalAchievement rows with source `RETROACHIEVEMENTS` and
  `<raGameId>:<achievementId>`. Titles are built the way the list scripts build
  them (display order, " (2)" for a repeat), so the 33 curated "RetroAchievements
  list" lists map by title. A game without a list gets "RetroAchievements list"
  the first time anyone syncs it. Tiers by points: 25+ Gold, 10+ Silver, else
  Bronze. The badge is the icon.
- **Gating:** a new "RetroAchievements list" counts toward the trophy, unless
  the release already has a non-custom gating list. There it's visible and
  tickable but doesn't gate, since a fan-made set shouldn't raise the bar on a
  curated list.
- **Runs:** method `EMULATOR`, no device, no copy. Playing if the last unlock is
  within 14 days, else Paused. `Run.raGameId` marks it so the feed skips it.

## Approaches

1. **Reuse the console sync (picked).** RA fits the Xbox and PlayStation shape:
   a title list, a per-title set with unlocks, ExternalAchievement IDs.
2. **RA's OAuth sign-in.** It's the best experience, a button like Steam's. But
   it's built in RAWeb behind `FEATURE_OAUTH` and switched off in production
   (`/oauth/authorize` answers 403 as of 2026-12-14). When RA turns it on, the
   owner registers the app at `retroachievements.org/settings?tab=applications`,
   and the key form gives way to a Connect button.
3. Our one key with a Motto code to prove ownership. This was built first and
   replaced the same day (see History).
4. Steam's path (copies, playtime). RA has no ownership or playtime, so nothing
   of it applies.

## Known gaps

RA's v1 completion list skips games with no unlock yet and sets of 5
achievements or fewer, and RA won't change v1. Measured on 2026-12-14:

- On the owner's account, v1 had 7 games and v2's `player-games` had 19. All 12
  missing ones were started with no unlock.
- On a large public account, v1 had 1,721 and v2 had 1,860. Of the missing
  ones, 105 had no unlock, 33 had no set, and 1 was a small set.

RA's v2 API (`api.retroachievements.org/v2`, `X-API-Key`) lists them all and
has real last-played dates, but RA hasn't announced or documented it yet. The
owner chose to stay on v1 until RA announces v2.

## What changes

- Backend: `src/lib/retroachievements/` (client, rules, key sealing, link,
  sync, deps), migrations `8_retroachievements_sync` and
  `9_retroachievements_api_key`, GraphQL fields and mutations, a check script.
- Web: `/sync/retroachievements`, an Account row, the privacy policy.
- iOS: a sync view and an Account row.

## History

- 2026-12-14: shipped with our one key and a Motto code to prove ownership. The
  owner found the code step "cheap". Then the per-user key guidance turned up,
  and linking moved to username plus API key the same day (migration 9 cleared
  the Motto links). Subsets moved from "not matched" to optional lists.
