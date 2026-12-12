# Moderation: reports, blocks and suspensions

## Why

People can now post things other people see: profile names, bios, avatars and
social handles, products with photos, and custom achievement lists they make
public. Apple's App Review guideline 1.2 asks any app with user content for
four things: a way to filter objectionable material, a way to report content
with a timely response, a way to block abusive users, and published contact
details. Trophy Rooms has the contact details (legal@ and privacy@ on the web
legal pages) and none of the other three. The catalog-model launch ships a new
iOS build, so this has to land before it.

The owner chose a full moderation system over an iOS-only version (a report
button that opens an email draft and a block list kept on the phone), so blocks
and reports work the same on web and iOS and admins handle them in one place.

## Goals

- Signed-in people can report a profile, a product or a public custom list.
- Signed-in people can block another person. A block hides each of them from
  the other.
- Admins get a reports queue on web and iOS, and can dismiss a report, remove
  the content, or suspend the person behind it.
- Admins can suspend and unsuspend anyone who isn't an admin, from the queue or
  from the users list.
- Offensive words are refused when a regular user writes public text.
- The terms say there's no tolerance for objectionable content or abuse, and
  iOS sign-in says that continuing means agreeing to them.

## Non-goals

- Emails or push notifications about reports. Admins see an open-report count
  on the admin dashboard.
- Telling the reporter what happened, or telling a person their content was
  removed. Only a suspension shows the person a notice.
- Catching ban evasion (a suspended person signing up again with another email).
- Scanning existing data with the word filter. Only new writes are checked.
- Reporting official or completionist lists, runs, trophies or play sessions.
  Runs and play sessions have no public text, and official lists are curated.
- Rate limits beyond one open report per person per item.

## Anti-goals

- A suspended person must never lose the ability to delete their account.
  Apple requires it, and the privacy policy promises it.
- Moderation must never delete data that an unsuspend should bring back. A
  suspension only hides and refuses writes.
- A block must never be visible to the person blocked: no notice, no "blocked
  you" label. They see the same thing as a missing profile.
- No production change before launch. All of this ships with the catalog-model
  launch (Plan 5).

## Constraints

- It's built on the catalog-model branches: backend PR #2
  (`trophy-rooms-backend-catalog`), web `trophy-rooms-web-catalog` and iOS
  `trophy-rooms-ios-catalog`. The Prisma migration goes live with the launch.
- Shipped iOS builds fail to decode an enum value they don't know. So this adds
  no values to enums the apps already decode (`UserRole`, `ErrorCode`, and the
  rest). New enums in new fields are fine. A refused write uses the existing
  `FORBIDDEN` code.
- The backend has no email sending. Auth emails go through Supabase.
- Avatars and product photos live in private Supabase buckets. Removing one
  must delete the stored file, not just clear the path. The existing profile
  and product photo removal paths already do that, so moderation reuses them.
- Only game and achievement autocomplete and search are cached in Redis. Those
  hold no user rows, so hiding people needs no cache invalidation.
- Backend tests are `scripts/verify-*.ts` scripts that run in CI against a
  fresh database. iOS checks are `scripts/typecheck.sh`,
  `scripts/check-graphql.mjs` and Swift Testing. Web checks are lint and build.

## Approaches

1. **iOS only.** Report opens a prefilled email, block is a list stored on the
   phone. About an hour of work, but blocks don't follow the person to the web
   or another phone, and reports land in an inbox with no record of what was
   done. Not picked.
2. **Full system in the backend** (picked by the owner). Reports, blocks and
   suspensions are stored by the API, so every client gets the same behavior
   and admins work from one queue. Roughly 3 to 4 hours across the three repos.

Inside the picked approach, two calls of mine:

- **Suspension is its own field, not a `SUSPENDED` role.** A role would erase
  whether the person was `TRUSTED`, and adding a `UserRole` value breaks
  shipped iOS builds (see Constraints).
- **A report points at its item with three optional foreign keys** (user,
  product, list), exactly one set, each deleted along with its item. A single
  `targetId` column would leave reports pointing at deleted items.

## Design

### What can be reported

| Item | Who can report it | Covers |
|------|-------------------|--------|
| Profile | anyone signed in, except its owner | name, bio, avatar, social handles |
| Product | anyone signed in | name, variant, storefront, contents, photos |
| Custom list | anyone signed in, except its creator, while it's public | title, description, its achievements' titles, descriptions and icons |

Buylist notes are already shown only to their owner, so they aren't public.

### Reporting

- The report button sits in the item's "more" menu: on another person's
  profile, on a product page, and on a public custom list.
- A sheet asks for a reason (Spam, Offensive, Wrong info, Something else) and
  optional details, up to 500 characters. Sending shows "Thanks. We'll take a
  look."
- One open report per person per item. Reporting the same item again while the
  first is still open updates that report instead of adding one.
- Signed-out visitors don't see the button.

### Blocking

- "Block" sits next to "Report" on another person's profile. It asks once to
  confirm, then hides them.
- A block works both ways, between the two people only. Neither sees the
  other's runs, trophies, buylist, showcase, or rows in the activity feeds,
  leaderboards and fastest completions, and neither finds the other in user
  search.
- The person who was blocked sees the blocker's profile as "not found", the same
  as a deleted account.
- The blocker still sees the blocked person's name and avatar on their profile
  with an Unblock button, and nothing else. Account settings (web `/account`,
  iOS Account Settings) list everyone they've blocked, each with Unblock.
- Products and public custom lists stay visible to both, with their "added by"
  credit hidden when the creator is blocked either way. Products are shared
  catalog entries. A public custom list can gate the trophy for everyone who
  plays its release, so hiding it would make 100% impossible for the viewer, or
  make a trophy depend on who's looking. An offending list is the admin's to
  make private or delete from the queue.
- Everyone's own blocks apply, `TRUSTED` people included. The admin exemption
  only covers admin screens.
- Leaderboard ranks stay as computed. Hiding a row leaves a gap in the numbers
  rather than renumbering.
- Admin screens ignore blocks.

### Suspending

- Only admins can suspend. Nobody can suspend an admin, or themselves.
- The admin can add a reason. The suspended person sees it.
- It takes effect on the person's next request, since the API reads their row
  on every request.
- A suspended person is hidden from everyone except admins, in all the places a
  block hides someone. Products and public custom lists they created stay,
  without the credit, for the same trophy reason as blocks.
- They can still sign in and read everything. Every write is refused with
  `FORBIDDEN` and the message "Your account is suspended.", except deleting
  their account. That includes private tracking (ticks, runs, collection) and
  unblocking: the account is frozen, which keeps the check to one exception.
  The first-sign-in fills in `src/context.ts` aren't GraphQL mutations, so the
  check doesn't touch them.
- Web shows a banner on every page and iOS shows one at the top of the app:
  "Your account is suspended." with the reason if there is one, "Contact
  legal@trophyrooms.app", and a link to delete the account.
- Unsuspending brings everything back as it was.
- The admin users list (web `/admin/users`, iOS admin users) shows who's
  suspended and has Suspend and Unsuspend.

### The word filter

- Server-side, with the `obscenity` package's English preset (MIT, no
  dependencies, catches spaced-out and l33t spellings, and avoids flagging words
  that merely contain a bad one).
- It checks writes by `USER`-role accounts to: profile name, bio and social
  handles; custom list titles and descriptions; custom achievement titles and
  descriptions; product name, variant, storefront and contents.
- `TRUSTED` and `ADMIN` writes skip it, since real product and game titles
  sometimes contain a flagged word.
- It only checks fields that are in the input and change value, so editing a
  product's photo never trips over a name saved before the filter existed.
- A refused write returns `VALIDATION_ERROR` on the offending field with
  "Please remove the offensive language."

### The admin reports queue

- Web `/admin/reports` and an iOS admin "Reports" area, for `ADMIN` only.
- The admin dashboard on both shows "N open reports" linking to it.
- The queue lists items with open reports, the newest report first. Each row
  shows the item (name and avatar, product name and photo, or list title), how
  many open reports it has, and their reasons.
- Opening an item shows each report (reason, details, reporter, date), the
  content itself, and the actions for that kind of item:

| Item | Actions |
|------|---------|
| Profile | Dismiss, clear name, clear bio, remove avatar, remove social handles, suspend |
| Product | Dismiss, edit (the existing product editor), remove photos, delete (only when nobody owns a copy, the existing rule), suspend the creator |
| Custom list | Dismiss, make private, delete, suspend the creator |

- "Suspend" only shows when the item has a person behind it. A product or list
  whose creator deleted their account has none.
- Clearing a name sets it to empty (it's optional, and both apps already show
  their fallback name). Removing social handles deletes them. Removing an avatar
  or photo deletes the stored file. Nothing stops the person typing the same
  thing again. If they do, it gets reported again, and suspension is the next
  step.
- Any action other than editing closes every open report on that item and
  records who closed them, when, and what was done (for example "Cleared bio" or
  "Suspended"). Dismiss closes them as dismissed. Edit leaves them open, so the
  admin dismisses after fixing. Unsuspending later reopens nothing.
- Open reports stay in the queue whatever happens to the item, including its
  owner making a list private. Only an admin action or deleting the item closes
  them.
- Deleting an item deletes its reports with it.

### Terms, privacy and sign-in

- Terms (web `/terms`, User Conduct and User Content sections): we don't
  tolerate objectionable content or abusive users; people can report content
  and block others; reports are reviewed within 24 hours, and content that
  breaks the rules is removed and its owner may be suspended.
- Privacy (web `/privacy`): what's collected now includes reports a person
  files (item, reason, details), the people they block, and a suspension and
  its reason. Retention: a block lasts until it's removed or either account is
  deleted, and reports stay after they're closed, as the moderation record.
- iOS sign-in gets "By continuing, you agree to the Terms of Service and
  Privacy Policy" under the sign-in buttons, linking to the web pages. Web
  sign-up already has this line.

### Deleting an account

- Their blocks go, both ways.
- Reports they filed stay, without their name.
- Reports about their profile go with it. Products they created stay, so
  reports about those stay open.
- The delete-account text on web and iOS adds blocks to what's deleted, and
  says reports you filed stay without your name.

## Data

- `User`: `suspendedAt DateTime?`, `suspensionReason String?`.
- `Block`: blocker, blocked, created time. One per pair and direction. Deleted
  with either user.
- `Report`: reporter (set to null when they delete their account), exactly one
  of user, product or list (deleted with it), reason (new enum: `SPAM`,
  `OFFENSIVE`, `WRONG_INFO`, `OTHER`), details (up to 500 characters), status
  (new enum: `OPEN`, `DISMISSED`, `ACTIONED`), created time, and when closed:
  the closing admin (set to null if they delete their account), the time and
  a short note of the action.

## API

The operations the clients need. Exact names and shapes are the plan's to pin.

- `me` adds `suspendedAt` and `suspensionReason`.
- `User` adds `isBlockedByMe` for the viewer.
- Signed-in: report an item; block and unblock a person; list my blocked people.
- Admin: open-report count; the queue grouped by item; the reports on one item;
  the moderation actions in the tables above; suspend and unsuspend with a
  reason; the users list adds `suspendedAt`.
- One shared backend helper works out which people a viewer can't see
  (suspended people unless the viewer is an admin, plus both directions of the
  viewer's blocks), like `visibleSetWhere` does for lists. Every public query
  that returns people or their content uses it: `user`, `users`,
  `globalSearch`, `userRuns`, `userTrophies`, `userBuylist`, `activityFeed`,
  `recentRunActivity`, `recentTrophyActivity`, the three leaderboards,
  `fastestCompletions`, and the creator of a product or a list. It's separate
  from `visibleSetWhere`, which keeps its private-list rules, and it never
  touches trophy settling (`trophyEligibleSetWhere`).
- One central check refuses writes from suspended people, rather than a check
  in each of the 26 mutations that read the signed-in user. Its only exception
  is `deleteMyAccount`.

## Order

1. Backend: migration, the visibility helper, reports, blocks, suspension, the
   word filter, the admin operations, and a `scripts/verify-moderation.ts` in CI.
2. Web and iOS in parallel, against the local catalog API: report and block
   buttons, the blocked list, the suspension banner, the admin queue and the
   dashboard count, the users list changes, and the text changes.

## Left to the builder

- GraphQL names and shapes, within the rules above.
- How the central write check is wired (a Yoga plugin, a Pothos wrapper or a
  shared resolver helper).
- Whether "one open report per person per item" is a partial unique index or a
  check in code.
- The exact layout of the report sheet, the queue and the banner, following each
  app's design skill.
- Whether the visibility helper filters in SQL or after loading, query by query.

## Notes for launch (Plan 5)

- The App Review notes should say where Report and Block are (another person's
  profile, a product, a public custom list) and how to reach the admin queue.
- With no alerts, keeping the terms' 24-hour promise means checking the admin
  dashboard daily.
