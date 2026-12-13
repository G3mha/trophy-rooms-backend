# Xbox and PlayStation sign-in and sync

## Why

Steam sign-in and sync are live, and the Sync page was built to hold more
platforms. The owner wants Xbox and PlayStation players to sign in and bring in
their games and achievements the same way, so their library and trophies show
what they've already played without ticking everything by hand.

## Goals

- **Xbox:** "Continue with Xbox" signs in or creates an account, and Xbox can be
  connected to an existing account, like Steam.
- **Xbox:** a connected user can sync their Xbox games and achievement unlocks
  from the Sync page.
- **PlayStation:** a user can link their PlayStation account on the Sync page
  and sync their games and trophies.
- Both work like Steam sync: nothing runs on its own, the user picks the games,
  ticks are only ever added, and trophies settle the usual way.
- The Sync page shows "Last synced" for each platform, like Steam.

## Non-goals

- **Signing in with PlayStation.** Sony only offers sign-in to companies with a
  signed partner agreement (see Approaches). PlayStation is a link, not a login.
- **Xbox 360 achievements.** They use a different API (contract version 1, icons
  as numeric IDs). Xbox 360 titles show as unmatched for now.
- Original Xbox, PS1, PS2 and PSP games. They have no achievements on these
  services.
- Copies. Neither service says whether a game was bought, borrowed, rented or
  played through Game Pass or PlayStation Plus, so sync creates runs only. The
  user can add a copy themself.
- Automatic or scheduled sync, unticking, and changing an existing run.
- Turning playtime into play sessions.
- Moving Steam's `Achievement.steamApiName` into the new mapping table (see
  Schema). That's a later cleanup.

## Anti-goals

- We never ask anyone for a password, a session token or an NPSSO. A user's
  PlayStation token is as good as their password (psn-api's own readme says
  so).
- Nobody can link a PlayStation account they don't control.
- An Xbox sign-in never takes over an existing account. It only joins one when a
  signed-in user connects it, the same rule as Steam.
- The API never trusts the client about what someone played or which release a
  title is. Both come from the platform and our catalog on the server.
- A sync never adds a list that restates one the release already has, and never
  takes a trophy away (backend `CLAUDE.md`).
- Matching never guesses. A title that doesn't match exactly one release shows
  as unmatched, because a wrong match puts one game's achievements on another
  game's release in the shared catalog.

## What exists today

Checked on 2026-12-13 against local `trophy_dev` and the code at backend
`5bb7d59`.

- **Steam's pieces to copy.** The sign-in bridge (`src/lib/steam-bridge.ts`,
  `/auth/steam/*`, state in Redis with `GETDEL`), the Supabase provider script
  (`scripts/steam-provider.ts`), the sync (`src/lib/steam/sync.ts`: preview
  cache, batches of 10, per-game last-sync hash, map-or-create lists under an
  advisory lock, ticks dated by the platform, `settleRun` with the last gating
  unlock date, feed exclusion through `Run.steamAppId`) and `User.steamSyncedAt`.
  See `2026-12-08-steam-sign-in-design.md` and
  `2026-12-12-steam-sync-design.md`.
- **Supabase.** Custom providers are on. The free plan allows 3, and Steam uses
  one.
- **iOS.** supabase-swift 2.x can't name a custom provider, so Steam's URLs are
  built by rewriting the SDK's Google URL (`AuthManager.steamURL(from:)`). The
  app's URL scheme is `trophyrooms` (`trophyrooms://auth-callback`).
- **Catalog.** Releases (and how many have an IGDB ID): `ps4` 11,785 (11,778),
  `xbox-one` 8,867 (8,863), `ps5` 8,768 (8,766), `xbox-series` 6,276 (6,274),
  `ps3` 2,667, `xbox-360` 2,424, `vita` 952.
- **Lists on console releases.** Only 15 lists on `ps4`, 9 on `ps5`, 10 on
  `ps3`, 14 on `xbox-one`, 8 on `xbox-series`. Most synced games will need a new
  list, as with Steam.
- **Run columns:** `steamAppId` is the only sync column. **Achievement
  columns:** `steamApiName` is the only platform key.

### Xbox, from documentation (not tried yet)

- **Sign-in.** Microsoft documents this chain for websites
  ([Learn](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication?view=gdk-2610)):
  an Entra app for personal Microsoft accounts asks for `XboxLive.signin` on the
  `consumers` endpoint, the access token becomes an Xbox user token at
  `user.auth.xboxlive.com` (`RpsTicket: d=<token>`), and that becomes an XSTS
  token. "Other, additional scopes cannot be used for this request", so
  Supabase's built-in Microsoft provider (which asks for `openid email profile`)
  can't do it.
- **XSTS for `http://xboxlive.com`** carries `xid` (XUID), `gtg` (gamertag) and
  `uhs`. Calls send `Authorization: XBL3.0 x=<uhs>;<xsts>`
  ([xbox-webapi-python](https://github.com/OpenXbox/xbox-webapi-python)).
- **Title history:** `titlehub.xboxlive.com/users/xuid(<xuid>)/titles/titlehistory/decoration/achievement,image,productId`,
  contract 2. Each title has `titleId`, `name`, `type`, `devices`,
  `achievement` (current and total), `titleHistory.lastTimePlayed` and, with the
  decoration, product IDs.
- **Achievements:** `achievements.xboxlive.com/users/xuid(<xuid>)/achievements?titleId=<id>`,
  contract 2, paged with `continuationToken`. Each has `id`, `name`,
  `description`, `lockedDescription`, `isSecret`, `progressState`,
  `progression.timeUnlocked`, `mediaAssets` (icon URL) and a Gamerscore reward
  ([docs.xbox.com](https://docs.xbox.com/reference/live/rest/uri/achievements/uri-achievementsusersxuidachievementsgetv2.md)).
  No rarity field is documented for contract 2.
- **Not known:** whether a new Entra app gets the Xbox scope without Partner
  Center (one Microsoft Q&A answer says the scope only appears after Partner
  Center registration, while library authors say any personal-accounts app
  works), whether Microsoft is fine with a non-game site using it, how Xbox 360
  titles are marked in title history, and rate limits.

### PlayStation, from documentation (not tried yet)

- No public API or sign-in. The community library
  [psn-api](https://psn-api.achievements.app) uses Sony's mobile API with the
  PlayStation App's own client, starting from an NPSSO token.
- `exchangeNpssoForAccessCode` → `exchangeAccessCodeForAuthTokens` gives an
  access token and a refresh token, and `exchangeRefreshTokenForAuthTokens`
  renews them. Lifetimes aren't documented.
- `getProfileFromUserName(auth, onlineId)` returns `accountId`, `onlineId` and
  `aboutMe`. `getProfileFromAccountId` also returns `aboutMe`.
- `getUserTitles(auth, accountId)` works for another account when its trophies
  are visible to the reading account. It returns `npCommunicationId`,
  `trophyTitleName`, `trophyTitlePlatform`, `npServiceName`, `progress`,
  `earnedTrophies` and `lastUpdatedDateTime`, up to 800 per call.
- `getTitleTrophies` and `getTitleTrophyGroups` give each trophy's `trophyId`,
  name, detail, icon, `trophyType` (bronze to platinum), `trophyHidden` and
  `trophyGroupId`. `getUserTrophiesEarnedForTitle` gives what a user earned and
  when. PS3, PS4 and Vita need `npServiceName: "trophy"`, PS5 uses `"trophy2"`.
- `getUserPlayedGames` gives `titleId` (`CUSA…`, `PPSA…`), play time and last
  played date, if a better match key is needed.
- Sony's terms say users agree not to use "unauthorized hardware or software to
  access or use PlayStation Services", and a breach can suspend the account
  ([terms](https://www.playstation.com/en-ph/legal/psnterms/)).
- PlatPrices verifies PlayStation accounts with a code in the profile's About Me
  ([help](https://platprices.com/help/library)).
- Wikipedia reports Sony is dropping "PSN" from its branding, so the UI says
  "PlayStation". **Not verified** beyond that one source.

## Approaches

### Xbox

1. **Bridge on our API as `custom:xbox`, asking Microsoft again for each sync
   (picked).** The bridge works like Steam's, so Supabase owns sessions and
   linking. The Xbox token lives in Redis for up to an hour, which covers one
   sync. A later sync asks Microsoft again, which is one click when the user is
   still signed in to Microsoft.
2. **Same bridge, but keep a Microsoft refresh token** (`XboxLive.offline_access`)
   for one-click syncs. Rejected: it's a long-lived token with full Xbox Live
   access that we'd have to encrypt and rotate, and the backend never hears when
   someone disconnects Xbox in Supabase, so cleanup is hard.
3. **OpenXBL**, a paid third-party Xbox API. Rejected: users' tokens and data
   pass through another company.
4. **Supabase's built-in Microsoft provider.** Doesn't work: the Xbox scope
   can't be combined with sign-in scopes.

I recommended 1 in chat, and the owner asked for this design.

### PlayStation

1. **Ask users for their NPSSO.** Rejected: it's their password in all but name.
2. **Link by Online ID, prove it with an About Me code, and read public trophies
   with our own PlayStation account (picked).** It's how trophy sites work. The
   risk sits with our account: Sony's terms forbid unauthorized software, and
   Sony can ban the account or change the API at any time.
3. **Sony partnership.** Not available to us.

I recommended 2 in chat and the owner asked for the design of both. Approving
this design means accepting that risk.

## Design

### What both platforms share with Steam

Unless a section below says otherwise, sync works like Steam sync:

- **Flow:** preview (no writes), pick (new played games start ticked), sync in
  batches of up to 10 with progress, summary.
- **Preview cache:** 15 minutes in Redis per user. The sync mutation only
  accepts IDs from the cache, and an expired cache asks for a new preview.
- **Per-game last sync:** a Redis hash per user, compared to the platform's last
  played time to flag games played since their last sync. **My call:** for Xbox
  and PlayStation, "synced" means the game is in that hash, since there's no
  copy to check. **Shortcut:** if Redis loses the hash, every game shows as new
  once, and syncing them again only adds missing ticks.
- **Lists:** under `pg_advisory_xact_lock(hashtext('<platform>:' || releaseId))`,
  map onto the release's linked OFFICIAL lists by title when at least half of
  the platform's achievements match, or create a list. A list created by sync is
  OFFICIAL, PUBLIC, counts toward the trophy, has no creator and is linked to
  that one release. New achievements get appended to created lists, and only
  logged on mapped ones.
- **Platform keys:** mapping or creating a list writes an `ExternalAchievement`
  row (see Schema) for each achievement it ties to the platform, and ticks look
  achievements up through those rows within the lists linked to the release.
- **Ticks:** added with the platform's unlock time, never removed. `settleRun`
  dates the trophy at the run's last gating unlock.
- **Feed:** runs created by sync stay out of the "started" entries.
- **Icons:** hotlinked from the platform's CDN. **Shortcut**, as for Steam.
- **Last synced:** set on the user when a sync imports at least one game, and
  only the user can read it.
- **Errors:** messages follow the copy rule in backend `CLAUDE.md`.

### Matching a title to a release

1. If the spike shows the platform gives an ID that IGDB knows (Xbox product IDs
   as IGDB's Microsoft source, or PlayStation `CUSA`/`PPSA` IDs inside IGDB's
   PlayStation Store IDs), use it the way Steam uses app IDs.
2. Otherwise, match the normalized title (`titleKey` in `src/lib/steam/rules.ts`)
   against Games that have a release on a candidate platform. Exactly one Game
   must match, or the title is unmatched.

Candidate platforms, in order:
- **Xbox:** from the title's `devices`: `XboxSeries` → `xbox-series`,
  `XboxOne` → `xbox-one`, `PC` → `pc`. The first platform the Game has a release
  on wins. **My call:** we can't tell which console someone played on, so the
  run gets the release's own platform as device with method `NATIVE`.
- **PlayStation:** `trophyTitlePlatform`: `PS5` → `ps5`, `PS4` → `ps4`, `PS3` →
  `ps3`, `PSVITA` → `vita`. A cross-buy title lists several ("PS4,PSVITA"), and
  the first one with a release wins.

Unmatched titles are listed, as with Steam. Xbox 360 titles are always
unmatched.

### Runs

- Use the user's latest run of the matched release, whatever its copy. Leave it
  as it is.
- Otherwise create one with `xboxTitleId` or `psnCommunicationId` set (for the
  feed), no copy, device and method as above.
- **Status (my call):** `PLAYING` if the game was played in the last 14 days
  (Xbox `lastTimePlayed`, PlayStation `lastUpdatedDateTime`), otherwise
  `PAUSED`. Every title in these histories was launched, so never
  `BACKLOG`.

### Xbox

**Setup (the owner):** an Entra app registration for personal Microsoft accounts
only, with redirect `https://api.trophyrooms.org/auth/xbox/return` and a client
secret. Railway gets `XBOX_CLIENT_ID`, `XBOX_CLIENT_SECRET` and
`XBOX_BRIDGE_CLIENT_SECRET`. The owner pastes the secrets in. Claude doesn't
handle them.

**Bridge** (`src/lib/xbox-bridge.ts`, beside Steam's):

| Route | Caller | What it does |
|---|---|---|
| `GET /auth/xbox/authorize` | browser, from Supabase | Same checks as Steam (client, redirect URI, S256 challenge). Stores the flow, then sends the browser to Microsoft's `consumers` authorize endpoint with scope `XboxLive.signin`. |
| `GET /auth/xbox/connect?return=web\|ios` | browser, from our Sync page | Starts a flow with no Supabase step, for refreshing the token before a sync. Uses `prompt=select_account`. `return` only accepts those two values, never a URL. |
| `GET /auth/xbox/return` | browser, from Microsoft | Takes the flow (single use), trades the code for a Microsoft token, then the Xbox user token, then XSTS for `http://xboxlive.com`. Stores `{xsts, uhs}` in Redis under the XUID for 1 hour. For a Supabase flow, stores `{xuid, gamertag, codeChallenge}` under a single-use code and redirects to Supabase's callback, as Steam does. For a connect flow, redirects to `${FRONTEND_URL}/sync/xbox` or `trophyrooms://xbox-sync`. A Microsoft account with no Xbox profile, or a child account that needs family consent, gets `access_denied` and a message saying so. |
| `POST /auth/xbox/token` | Supabase | Same as Steam. |
| `GET /auth/xbox/userinfo` | Supabase | `sub` = XUID, name fields = gamertag, picture from the Xbox profile (`GameDisplayPicRaw`). |

Keying the token by XUID needs no link between the browser and a Trophy Rooms
user: Microsoft decides the XUID, so a flow can only ever store someone's own
token. Sync reads the token for the XUID on the user's `custom:xbox` identity.

**Supabase:** `scripts/xbox-provider.ts` registers `custom:xbox` like
`scripts/steam-provider.ts`, with `email_optional` and PKCE.

**Preview:** `NOT_CONNECTED` without the identity, `NEEDS_AUTHORIZATION`
without a token for that XUID, `NO_GAMES` for an empty history. Only titles with
`type` "Game" count.

**Lists:** created lists are titled "Xbox Achievements". **Tier:** from rarity
with Steam's thresholds if the spike finds the API returns it, otherwise from
Gamerscore with thresholds the spike picks from real data (**my call**). No
Platinum, as with Steam. Secret achievements take whatever description the API
gives once they're unlocked. The spike checks what locked ones return.

**Ticks:** `progressState` "Achieved", dated `progression.timeUnlocked`.

### PlayStation

**Client (my call):** psn-api, since it follows Sony's changes to an API we
don't control.

**Our reading account (the owner):** a new PlayStation account used only for
this, never the owner's own, since Sony may ban it. The owner signs in, copies
its NPSSO and puts it on Railway as `PSN_NPSSO`. The backend trades it for
tokens, keeps them in Redis and refreshes them. If refreshing fails, PlayStation
sync answers `UNAVAILABLE` and logs an error, and the owner sets a fresh NPSSO.
`scripts/check-psn-account.ts` says whether the account still works.

**Linking** (all through our reading account):

1. The user types their Online ID. `startPlayStationLink` looks it up and
   refuses it if another user has linked that account. It returns a code like
   `TR-4F9K2Q`, kept in Redis for 30 minutes with the account ID.
2. The user puts the code in their About Me (PS5: Profile, Edit profile; or the
   PlayStation App).
3. `verifyPlayStationLink` reads the profile again. If About Me contains the
   code, it saves the account ID and Online ID on the user and drops the code.
   At most 10 checks per code. Then the user can remove the code.
4. `unlinkPlayStation` clears both. Imported runs and ticks stay.

The Online ID is refreshed on each sync, since people can change it. The account
ID doesn't change.

**Preview:** `NOT_LINKED`, `PRIVATE` when Sony refuses the trophy list (the copy
tells the user to set trophies to "Anyone" in their PlayStation privacy
settings), `UNAVAILABLE`, `NO_GAMES`, or `READY` with PS3, PS4, PS5 and Vita
titles.

**Lists:** map onto existing lists first. The PSN lists we curated were copied
from PlayStation, so they should match by title. Otherwise create lists from
Sony's trophy groups (**my call**):
- the base group ("default") becomes "PlayStation Trophies", counting toward the
  trophy, with Sony's tiers
- each DLC group becomes its own list, titled with the group's name and with
  `countsTowardTrophy` off, so DLC never gates until a `fix-*` script ties it to
  a DLC

The Platinum comes in with its tier and Sony's icon. It's never ticked, as the
trophy rule says.

**Ticks:** earned trophies, dated by Sony's earned time. The Platinum is
skipped.

**Load:** one reading account serves every user, and Sony's limits are unknown.
Calls within a batch run one at a time. A refusal for too many requests makes
that game fail with a "try again later" message, and the rest of the batch
stops.

### Schema

One migration per platform, each run on production (backup first, owner's OK)
before that platform's backend is pushed:

- **Xbox:** `User.xboxSyncedAt DateTime?`, `Run.xboxTitleId String?`, and a new
  `ExternalAchievement` table: `achievementId` (cascade on delete), `source`
  (enum `XBOX`, `PSN`), `externalId` (`<titleId>:<achievementId>` for Xbox,
  `<npCommunicationId>:<trophyId>` for PlayStation), unique on all three, indexed
  on `source` and `externalId`. A table instead of columns because one curated
  list can be linked to both a PS4 and a PS5 release whose trophy IDs differ.
  It's catalog data, so it gets the baseline's RLS lines.
- **PlayStation:** `User.psnAccountId String? @unique`, `User.psnOnlineId
  String?`, `User.psnSyncedAt DateTime?`, `Run.psnCommunicationId String?`.

### GraphQL contract

Names can change in the plan. The shape is the contract. New enums are on new
fields only, since shipped iOS builds can't decode new values on existing enums.

```graphql
enum XboxSyncStatus { READY NOT_CONNECTED NEEDS_AUTHORIZATION NO_GAMES }
enum PlayStationSyncStatus { READY NOT_LINKED PRIVATE NO_GAMES UNAVAILABLE }

type XboxSyncPreview {
  status: XboxSyncStatus!
  games: [XboxSyncGame!]!
  unmatched: [SyncUnmatchedGame!]!
}
type XboxSyncGame {
  titleId: String!
  name: String!
  release: Release!
  lastPlayedAt: DateTime
  earned: Int!
  total: Int!
  synced: Boolean!
  playedSinceSync: Boolean!
}
# PlayStationSyncPreview and PlayStationSyncGame have the same shape, keyed by
# npCommunicationId.

type SyncUnmatchedGame { id: String! name: String! }
type SyncGameResult { id: String! runId: ID ticked: Int! trophyEarned: Boolean! error: String }
type SyncResult { success: Boolean! error: MutationError games: [SyncGameResult!]! }
type PlayStationLinkStart { success: Boolean! error: MutationError code: String }
type PlayStationLinkResult { success: Boolean! error: MutationError }

extend type User {
  xboxSyncedAt: DateTime           # only for the user themself
  playStationSyncedAt: DateTime    # only for the user themself
  playStationOnlineId: String      # only for the user themself
}

type Query {
  xboxSyncPreview: XboxSyncPreview!
  playStationSyncPreview: PlayStationSyncPreview!
}
type Mutation {
  syncXboxGames(titleIds: [String!]!): SyncResult!              # 1 to 10
  syncPlayStationGames(communicationIds: [String!]!): SyncResult! # 1 to 10
  startPlayStationLink(onlineId: String!): PlayStationLinkStart!
  verifyPlayStationLink: PlayStationLinkResult!
  unlinkPlayStation: PlayStationLinkResult!
}
```

All of these need a signed-in user, and the suspended-user guard covers the
mutations.

### Web and iOS

- **Sync page:** rows for Steam, Xbox and PlayStation, each with its state,
  "Last synced" and a Sync button that opens `/sync/xbox` or
  `/sync/playstation` (iOS: `XboxSyncView`, `PlayStationSyncView`), which work
  like the Steam pages.
- **Xbox:** "Continue with Xbox" on web sign-in and sign-up and the iOS auth
  sheet, and connect or disconnect in account settings, all as Steam does it.
  iOS reuses the Google-URL rewrite for `custom:xbox`. On the Xbox sync page,
  `NEEDS_AUTHORIZATION` shows a button that goes through `/auth/xbox/connect`
  (on iOS in `ASWebAuthenticationSession`, returning to `trophyrooms://xbox-sync`),
  then loads the preview.
- **PlayStation:** the row says "Link". The link screen asks for the Online ID,
  shows the code with where to put it, and has a Verify button. A linked row
  shows the Online ID with Sync and Unlink.
- **Branding:** the buttons follow Microsoft's sign-in branding guidelines. We
  don't use the Xbox or PlayStation logos unless their guidelines allow it.
  Copy says "PlayStation", not "PSN".
- Skeletons while previews load, progress during batches, a summary at the end,
  within the design skills.

### Privacy policy

Web `/privacy` gets an Xbox part and a PlayStation part:

- **Xbox:** signing in with Xbox gives us your Xbox user ID, gamertag and
  picture. When you sync, Microsoft gives us a token for about an hour, and we
  use it to read your Xbox game history and achievements. We keep the games you
  import and their unlocks with unlock times.
- **PlayStation:** we store your PlayStation Online ID and account ID. Our own
  PlayStation account reads your public profile (including About Me, to check
  the code) and your trophies, which have to be visible to anyone. We keep the
  games you import and their earned trophies with dates.
- Microsoft and Sony join the third-party list, and IGDB gets only title IDs, as
  with Steam.

### Deleting and disconnecting

- Deleting an account deletes the PlayStation link with the user row, and the
  Xbox identity with the Supabase user. Xbox tokens in Redis expire within an
  hour, and the per-game hashes within 90 days, as with Steam.
- Disconnecting Xbox or unlinking PlayStation keeps imported runs and ticks.

## Testing

- `scripts/verify-xbox-sync.ts` and `scripts/verify-psn-sync.ts` on
  `trophy_test`, with the platforms and IGDB stubbed, covering the Steam cases
  (create, map, append, duplicate titles, ticks and trophy dates, feed, re-sync,
  reuse of an existing run, two syncs at once, IDs missing from the cache)
  plus:
  - Xbox: a missing token gives `NEEDS_AUTHORIZATION`, and a token stored under
    another XUID isn't used
  - PlayStation: the link refuses an account linked to someone else, a wrong
    code, an expired code and an 11th check
  - PlayStation: a private trophy list gives `PRIVATE`, and DLC groups become
    non-gating lists
  - a title matching two Games, or none, is unmatched
  - only the user themself reads `xboxSyncedAt`, `playStationSyncedAt` and
    `playStationOnlineId`
- Bridge checks for the Xbox routes, like the Steam bridge's, including that
  `return` only accepts `web` and `ios`.
- Steps in `.github/workflows/ci.yml`, `npm run lint` and `npm run build`.
- A real sync of the owner's accounts into local `trophy_dev`.

## Build order

1. **Spikes, read-only and local.** They decide whether each platform goes ahead.
   - **Xbox:** the owner registers the Entra app and puts its ID and secret in
     the backend `.env`. `scripts/try-xbox.ts` signs in through a localhost
     redirect and prints the gamertag, title history, one title's achievements,
     and whether rarity, product IDs and Xbox 360 markers come back. **Gate:** if
     Microsoft refuses the Xbox scope, stop and bring the options (Partner
     Center, OpenXBL, skip Xbox) back to the owner.
   - **PlayStation:** the owner creates the reading account and puts its NPSSO
     in the backend `.env`. `scripts/try-psn.ts` reads a profile's About Me, a
     title list and one title's trophies and groups. **Gate:** About Me must be
     readable, or linking needs another proof.
   - Both measure how many of a real library match a release, and by which rule.
2. Xbox backend: migration, bridge, provider script, sync, GraphQL, verify
   script, a local real sync.
3. Production: the Xbox migration (backup, owner's OK), then Supabase's
   `custom:xbox` and the Railway variables, then push the backend.
4. Xbox on web and iOS, plus privacy copy. iOS waits for the phone check.
5. The same steps for PlayStation.

## Left to the builder

File layout (each outside system in its own module, like `src/lib/steam/`),
whether to share code between the three syncs, GraphQL type names, timeouts,
logging, UI details within the design skills, copy, and commit boundaries.

## Open

- Does the owner have an Xbox account with game history for the spike?
- Sony's and Microsoft's rate limits, and how long an NPSSO and PlayStation
  refresh token last.
- How often a name match is wrong. The spikes measure it.
