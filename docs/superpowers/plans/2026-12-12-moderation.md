# Moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reports, blocks, suspensions, a word filter and an admin reports queue across the backend, web and iOS, ready for the catalog-model launch.

**Architecture:** The backend stores blocks, reports and suspensions. One helper decides which people a viewer can't see, and every public query that returns people uses it. One wrapper around the built schema refuses writes from suspended people. Web and iOS add the buttons, the banner and the admin queue against the new API, in parallel once the backend is done.

**Tech Stack:** Pothos + Prisma 6 + graphql-yoga (backend), Next.js + Apollo + graphql-codegen (web), SwiftUI on iOS 26 with GraphQL documents as Swift strings (iOS), `obscenity` 0.4.x for the word filter.

**Spec:** `docs/superpowers/specs/2026-12-12-moderation-design.md` (backend repo)

## Global Constraints

- Repos and branches: backend `~/Developer/trophy-rooms/trophy-rooms-backend-catalog`, web `~/Developer/trophy-rooms/trophy-rooms-web-catalog`, iOS `~/Developer/trophy-rooms/trophy-rooms-ios-catalog`, all on `catalog-model`. Push with `git push origin catalog-model:catalog-model` (the web branch's upstream is origin/main).
- Production is never touched. No command reads `.env` URLs except the local ones (`127.0.0.1:5499`).
- Shorthand `T=postgresql://postgres@127.0.0.1:5499/trophy_test`. Verify scripts run with `DATABASE_URL=$T DIRECT_URL=$T`.
- No new values on enums the apps already decode (`UserRole`, `ErrorCode` and every existing enum). New enums only.
- Refused writes from suspended people: `FORBIDDEN`, message exactly `Your account is suspended.` The only mutation that passes is `deleteMyAccount`.
- Word filter message exactly `Please remove the offensive language.`, code `VALIDATION_ERROR`, `field` set to the input field name.
- Report reasons and their labels: `SPAM` "Spam", `OFFENSIVE` "Offensive", `WRONG_INFO` "Wrong info", `OTHER` "Something else". Details up to 500 characters, trimmed, empty means none.
- After sending a report: `Thanks. We'll take a look.`
- Suspension banner: `Your account is suspended.`, then the reason if there is one, then `Contact legal@trophyrooms.app`, then a link to delete the account.
- iOS sign-in line: `By continuing, you agree to the Terms of Service and Privacy Policy`, linking https://trophyrooms.org/terms and https://trophyrooms.org/privacy.
- No em dashes in UI copy. Sentence case.
- Visual work follows each repo's `.claude/skills/trophy-rooms-design/SKILL.md`. Web icons follow `trophy-rooms-web-catalog/.claude/skills/lucide-icons.md`.
- Backend checks after each task: `npm run lint`, `npm run build`, `npm run schema:print` (commit `schema.graphql` when it changes; CI fails on a stale one).
- Web checks: `npm run codegen`, `npm run lint`, `npm run build` (stop any `next dev` on the checkout first).
- iOS checks: `scripts/typecheck.sh` (0 errors) and `node scripts/check-graphql.mjs` (all documents valid). Never run `xcodebuild`, never boot a simulator.
- Commits: small, conventional (`feat:`, `fix:`, `docs:`...), no attribution lines.

## Review Focus

- Two people who block each other: one unblocking must leave the other's block in force, so both stay hidden.
- A leaderboard whose top N includes hidden people must still return N rows, so hidden people are excluded in SQL, not filtered after `LIMIT`.
- A suspended person must still be able to delete their account.
- An admin acting on an item deleted since the queue loaded gets `NOT_FOUND`, and the client reloads the queue instead of showing a stale row.
- Admins must still see a suspended person's profile, or they can't unsuspend from it.

---

## Backend

### Task 1: Data, the visibility helper and blocks

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/1_moderation/migration.sql`
- Create: `src/lib/moderation.ts`
- Create: `src/schema/mutations/moderation.ts` (and register it in `src/schema/mutations/index.ts`)
- Create: `src/schema/queries/moderation.ts` (and register it in `src/schema/queries/index.ts`)
- Modify: `src/schema/types/user.ts`, `src/schema/types/product.ts`, `src/schema/types/game.ts`, `src/schema/types/release.ts`
- Modify: `src/schema/queries/user.ts`, `library.ts`, `trophies.ts`, `buylist.ts`, `activity.ts`, `leaderboard.ts`
- Create: `scripts/verify-moderation.ts`
- Modify: `.github/workflows/ci.yml` (run `verify-moderation` after `verify-products`)

**Interfaces:**
- Produces (Prisma):
  - `User.suspendedAt DateTime?`, `User.suspensionReason String?`
  - `model Block { blockerId, blockedId, createdAt; @@id([blockerId, blockedId]) }`, both relations `onDelete: Cascade`
  - `enum ReportReason { SPAM OFFENSIVE WRONG_INFO OTHER }`, `enum ReportStatus { OPEN DISMISSED ACTIONED }`
  - `model Report { id cuid; reporterId String? (SetNull); userId String? (Cascade); productId String? (Cascade); achievementSetId String? (Cascade); reason ReportReason; details String?; status ReportStatus @default(OPEN); createdAt; resolvedAt DateTime?; resolvedById String? (SetNull); resolution String?; @@index([status]) }` with indexes on the three target ids
- Produces (`src/lib/moderation.ts`):
  - `hiddenUserIds(ctx: Context): Promise<string[]>`: suspended people (skipped when the viewer is `ADMIN`) plus both directions of the viewer's blocks. Memoized per `ctx` in a `WeakMap`, since one request calls it many times.
  - `profileAccess(ctx: Context, userId: string): Promise<"visible" | "blockedByMe" | "hidden">`: `blockedByMe` when the viewer blocked them and they didn't block the viewer back and aren't suspended; `hidden` when they're in `hiddenUserIds` otherwise.
  - `ModerationResult` object type `{ success: Boolean!, error: MutationError }` and helpers `done()` returning `{ success: true, error: null }` and `refuse(code: ErrorCode, message: string, field?: string)` returning `{ success: false, error }`
- Produces (GraphQL): `blockUser(userId: ID!): ModerationResult!`, `unblockUser(userId: ID!): ModerationResult!`, `myBlockedUsers: [PublicUser!]!` (newest block first), `User.isBlockedByMe: Boolean!` (false when signed out)

- [ ] **Step 1: Write the failing checks** in `scripts/verify-moderation.ts`, following `scripts/verify-products.ts` (`resetDatabase`, fixtures through `prisma`, `run(user, query)`, `check(name, actual, expected)`, `finish()`). Fixtures: users `ana`, `ben`, `cai`, `admin` (role `ADMIN`); a game with one release; each of ana, ben, cai has one run of it with `completedAt` set and a Trophy, and a buylist item. Section "blocks and visibility":
  - `blockUser(ben)` as ana returns `{ success: true, error: null }`; again returns success (idempotent); blocking yourself returns `VALIDATION_ERROR`.
  - as ben: `user(id: ana)` is `null`; `userRuns(userId: ana)`, `userTrophies(userId: ana)` (edges) and `userBuylist(userId: ana)` are empty.
  - as ana: `user(id: ben) { isBlockedByMe }` is `{ isBlockedByMe: true }`; `userRuns(userId: ben)` is empty; `myBlockedUsers` is `[{ id: ben }]`.
  - as cai: both visible, `isBlockedByMe` false.
  - `leaderboardByTrophies(limit: 2)` as ana returns 2 rows and neither is ben (Review Focus: SQL exclusion).
  - `recentTrophyActivity`, `recentRunActivity` and `activityFeed` as ana hold no row with `userId` ben; the game's `trophies` holders and the release's `trophies` as ana hold no ben.
  - a product created by ben: `product(id) { createdBy { id } }` as ana is `{ createdBy: null }`, as cai is ben.
  - mutual blocks: ben blocks ana too, then ana unblocks ben; as ana, `user(id: ben)` is `null` (Review Focus).
  - as admin: `user(id: ben)` is not null, with ana blocking ben.
  - suspended: set `cai.suspendedAt` through prisma; as ana `user(id: cai)` is `null` and cai is gone from `leaderboardByTrophies`; as admin `user(id: cai)` is not null (Review Focus).
  - deleting ana's row through prisma removes her `Block` rows in both directions.

- [ ] **Step 2: Run it and see it fail**
  Run: `scripts/local-db.sh reset trophy_test && DATABASE_URL=$T DIRECT_URL=$T npx prisma migrate deploy && DATABASE_URL=$T DIRECT_URL=$T npx tsx scripts/verify-moderation.ts`
  Expected: fails (no `blockUser` field).

- [ ] **Step 3: Add the Prisma models above**, then generate the migration against a throwaway local database:
  `scripts/local-db.sh reset trophy_shadow && mkdir -p prisma/migrations/1_moderation && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url postgresql://postgres@127.0.0.1:5499/trophy_shadow --script > prisma/migrations/1_moderation/migration.sql`
  Append to the migration: `ALTER TABLE "Report" ADD CONSTRAINT "Report_one_target" CHECK (num_nonnulls("userId", "productId", "achievementSetId") = 1);`

- [ ] **Step 4: Implement the helper, the block mutations and the filtering.**
  - `user(id)`: `null` when `profileAccess` is `hidden`. `me` is never filtered.
  - `userRuns`, `userTrophies` (both `totalCount` and the list), `userBuylist`: empty when the `userId` is in `hiddenUserIds`.
  - activity queries: add `userId: { notIn: hidden }` to every `findMany` where the list isn't empty.
  - leaderboards: the three SQL fragments and `fastestCompletions` take the hidden ids and add `AND "userId" NOT IN (...)` (with `Prisma.join`) only when there are any. Ranks are numbered by position on the clients, so excluding renumbers them. This supersedes the spec's "leave a gap": the API has no rank field to leave a gap in.
  - `Game.trophies` (raw SQL) and `Release.trophies`: exclude hidden holders.
  - `Product.createdBy`: `null` when the creator is hidden.
  - Lists are not filtered, and `trophyEligibleSetWhere` and trophy settling are not touched (spec, Blocking). The API exposes no list creator, so there's no list credit to hide.

- [ ] **Step 5: Run the checks and see them pass** (same command as Step 2). Expected: `N passed, 0 failed`.

- [ ] **Step 6: Lint, build, print the schema, add the CI step, commit**
  Run: `npm run lint && npm run build && npm run schema:print`
  Commit in at least three commits: the schema and migration (`feat: add moderation tables`), the helper and filtering (`feat: hide blocked and suspended people`), the block API with its checks and CI (`feat: let people block each other`).

### Task 2: Reports

**Files:**
- Modify: `src/schema/mutations/moderation.ts`, `scripts/verify-moderation.ts`

**Interfaces:**
- Consumes: `ModerationResult`, `done`, `refuse` (Task 1); Prisma `Report`, `ReportReason`.
- Produces (GraphQL): `enum ReportTarget { USER PRODUCT LIST }`, `enum ReportReason`, `input ReportContentInput { target: ReportTarget!, targetId: ID!, reason: ReportReason!, details: String }`, `reportContent(input: ReportContentInput!): ModerationResult!`
- Produces (TS, `src/lib/moderation.ts`): `reportTargetWhere(target: ReportTarget, targetId: string): Prisma.ReportWhereInput` (maps `USER` to `userId`, `PRODUCT` to `productId`, `LIST` to `achievementSetId`), reused by Task 5.

- [ ] **Step 1: Write the failing checks**, section "reports":
  - signed out: `UNAUTHORIZED`.
  - ana reports ben (`OFFENSIVE`, details `"  rude bio  "`): success; one `Report` row with `details` `"rude bio"`, status `OPEN`, `userId` ben.
  - ana reports ben again with `SPAM`: success, still one open row, reason now `SPAM`.
  - ana reports herself: `VALIDATION_ERROR`.
  - details of 501 characters: `VALIDATION_ERROR` with `field` `"details"`.
  - a missing target id: `NOT_FOUND`.
  - a `CUSTOM` `PRIVATE` list by ben, reported by ana: `NOT_FOUND`. The same list made `PUBLIC`: success. ben reporting his own public list: `VALIDATION_ERROR`. An `OFFICIAL` list: `VALIDATION_ERROR`.
  - any product, reported by ana: success.
  - deleting the product through prisma deletes its report.

- [ ] **Step 2: Run it and see it fail.** Expected: no `reportContent` field.

- [ ] **Step 3: Implement `reportContent`.** One open report per reporter per item: find the open one and update its reason and details, else create. A double tap can race into two open rows; that only raises the count, so no unique index.

- [ ] **Step 4: Run the checks and see them pass.**

- [ ] **Step 5: Lint, build, print the schema, commit** (`feat: let people report profiles, products and lists`).

### Task 3: Suspension

**Files:**
- Modify: `src/lib/moderation.ts`, `src/schema/index.ts`, `src/schema/types/user.ts`, `src/schema/mutations/moderation.ts`, `scripts/verify-moderation.ts`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces (TS): `guardSuspendedWrites(schema: GraphQLSchema): GraphQLSchema` wraps every `Mutation` field's `resolve` except `deleteMyAccount`, throwing `new ForbiddenError("Your account is suspended.")` when `ctx.user?.suspendedAt` is set. `src/schema/index.ts` exports `guardSuspendedWrites(builder.toSchema())`, so the verify scripts (which import `schema`) exercise it. `suspendPerson(prisma, admin: User, userId: string, reason: string | null): Promise<MutationError | null>`, reused by Task 5.
- Produces (GraphQL): `User.suspendedAt: DateTime`, `User.suspensionReason: String` (both `null` unless the viewer is that person or an `ADMIN`, like `email`); `suspendUser(userId: ID!, reason: String): ModerationResult!`, `unsuspendUser(userId: ID!): ModerationResult!` (`ADMIN` only).

- [ ] **Step 1: Write the failing checks**, section "suspension":
  - as `USER` ana: `suspendUser(ben)` is `FORBIDDEN`.
  - as admin: suspending yourself is `VALIDATION_ERROR`; suspending another `ADMIN` is `FORBIDDEN`; a reason over 300 characters is `VALIDATION_ERROR`.
  - admin suspends ben with reason `"Spam"`: success; `me { suspendedAt suspensionReason }` as ben has a date and `"Spam"`; `user(id: ben) { suspensionReason }` as admin is `"Spam"`.
  - as ben: `blockUser(cai)` fails with message `Your account is suspended.`; `updateMyProfile` fails the same way.
  - as ben: `deleteMyAccount` gets past the guard. Its Supabase call fails against the stub URL, so catch `run`'s throw (or read the result's `error`); the check is that no error message is `Your account is suspended.` (Review Focus).
  - admin unsuspends ben: `user(id: ben)` as ana is visible again and ben's run is back in `userRuns`.

- [ ] **Step 2: Run it and see it fail.**

- [ ] **Step 3: Implement the fields, the guard and the two mutations.** Reason trimmed, empty means none, max 300 characters.

- [ ] **Step 4: Run the checks and see them pass.**

- [ ] **Step 5: Lint, build, print the schema, commit** in two commits: the guard (`feat: refuse writes from suspended accounts`) and the admin mutations (`feat: let admins suspend and unsuspend`).

### Task 4: The word filter

**Files:**
- Modify: `package.json`, `package-lock.json` (`npm install obscenity@^0.4.6`)
- Create: `src/lib/word-filter.ts`
- Modify: `src/schema/mutations/profile.ts`, `achievement-sets.ts`, `achievements.ts`, `products.ts`, `scripts/verify-moderation.ts`

**Interfaces:**
- Produces: `OFFENSIVE_MESSAGE = "Please remove the offensive language."`; `offensiveField(user: User, next: Record<string, string | string[] | null | undefined>, current?: Record<string, string | string[] | null | undefined>): string | null` returns the first key whose `next` value is present, differs from `current`, and matches; always `null` unless `user.role === USER`. One matcher built once: `new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers })`.
- Checked fields: `updateMyProfile` `name`, `bio`, each social `handle` (field `socialLinks`); `createAchievementSet`/`updateAchievementSet` `title`; `createAchievement`/`updateAchievement` `title`, `description`; `createProduct`/`updateProduct` `name`, `variant`, `storefront`, `contents`. A hit returns the mutation's own failure shape with `VALIDATION_ERROR`, the field name and `OFFENSIVE_MESSAGE`.

- [ ] **Step 1: Write the failing checks**, section "word filter":
  - ana `updateMyProfile(bio: "what the fuck")`: `VALIDATION_ERROR`, field `bio`, message `Please remove the offensive language.`
  - ana `updateMyProfile(name: "Scunthorpe fan")`: success.
  - a `TRUSTED` user creates a product named `"Fuck"`: success.
  - a product created through prisma by ana with name `"shit edition"`; ana's `updateProduct` changing only `variant` to `"Gold"`: success.
  - ana creating a custom list titled `"bitch list"`: `VALIDATION_ERROR`, field `title`.

- [ ] **Step 2: Run it and see it fail.**

- [ ] **Step 3: Implement `src/lib/word-filter.ts` and call it in each mutation**, comparing against the stored row on updates.

- [ ] **Step 4: Run the checks and see them pass.**

- [ ] **Step 5: Lint, build, commit** (`feat: refuse offensive words in public text`).

### Task 5: The admin queue and its actions

**Files:**
- Modify: `src/schema/queries/moderation.ts`, `src/schema/mutations/moderation.ts`, `scripts/verify-moderation.ts`

**Interfaces:**
- Consumes: `reportTargetWhere` (Task 2), `suspendPerson` (Task 3), `pruneAvatars` and `pruneStorageFolder` + `PRODUCT_IMAGE_BUCKET` from `src/lib/supabase.ts`, `settleReleaseTrophies` from `src/lib/trophies.ts`.
- Produces (GraphQL, all `ADMIN` only; others get `0`, `[]` or `FORBIDDEN`):
  - `openReportCount: Int!` (open reports, not items)
  - `reportQueue: [ReportGroup!]!`: one per item with open reports, newest report first, at most 200. `ReportGroup { target: ReportTarget!, targetId: ID!, title: String!, imageUrl: String, count: Int!, reasons: [ReportReason!]!, latestAt: DateTime!, ownerId: ID, ownerSuspended: Boolean!, gameSlug: String }`. `title` is the person's name (or `"Unnamed"`), the product name, or the list title; `imageUrl` the signed avatar or front image; `ownerId` the person, the product's creator or the list's creator; `gameSlug` only for lists.
  - `reportsFor(target: ReportTarget!, targetId: ID!): [Report!]!` with `Report { id: ID!, reason: ReportReason!, details: String, createdAt: DateTime!, reporter: PublicUser }`, open ones only, newest first.
  - `enum ModerationAction { DISMISS CLEAR_NAME CLEAR_BIO REMOVE_AVATAR REMOVE_SOCIAL_LINKS REMOVE_PRODUCT_PHOTOS MAKE_LIST_PRIVATE SUSPEND_OWNER }`, `input ModerateInput { target: ReportTarget!, targetId: ID!, action: ModerationAction!, reason: String }`, `moderate(input: ModerateInput!): ModerationResult!`.
- Effects: `CLEAR_NAME` sets `name` to `null`, `CLEAR_BIO` sets `bio` to `null`, `REMOVE_SOCIAL_LINKS` deletes the person's `UserSocialLink` rows, `REMOVE_AVATAR` runs `pruneAvatars(supabaseId, null)` then sets `avatarPath` to `null`, `REMOVE_PRODUCT_PHOTOS` runs `pruneStorageFolder(PRODUCT_IMAGE_BUCKET, productId, [])` then sets both paths to `null`, `SUSPEND_OWNER` calls `suspendPerson` with the input's `reason`.
- Rules: `USER` allows `DISMISS CLEAR_NAME CLEAR_BIO REMOVE_AVATAR REMOVE_SOCIAL_LINKS SUSPEND_OWNER`; `PRODUCT` allows `DISMISS REMOVE_PRODUCT_PHOTOS SUSPEND_OWNER`; `LIST` allows `DISMISS MAKE_LIST_PRIVATE SUSPEND_OWNER`. Others are `VALIDATION_ERROR` on `action`. A missing item is `NOT_FOUND`. `SUSPEND_OWNER` with no owner is `VALIDATION_ERROR`. `MAKE_LIST_PRIVATE` sets `PRIVATE` and settles every linked release in one transaction, as `updateAchievementSet` does. A storage failure is `INTERNAL_ERROR` and leaves the reports open. Success closes every open report on the item: `DISMISSED` for `DISMISS`, else `ACTIONED`; `resolvedAt` now, `resolvedById` the admin, `resolution` one of `Dismissed`, `Cleared name`, `Cleared bio`, `Removed avatar`, `Removed social handles`, `Removed product photos`, `Made private`, `Suspended`.
- Deleting a product or list stays on the existing `deleteProduct` and `deleteAchievementSet`, and its reports go with it.

- [ ] **Step 1: Write the failing checks**, section "admin queue" (stub `storage` like `verify-products`):
  - ana and cai report ben; ana reports a product; as `USER` ana, `openReportCount` is `0` and `reportQueue` is `[]`.
  - as admin: `openReportCount` is `3`; `reportQueue` has 2 groups, the newest first, ben's with `count` 2 and `reasons` holding both.
  - `moderate(USER ben, CLEAR_BIO)`: success; ben's bio is `null`; ben's reports are `ACTIONED` with resolution `Cleared bio`; `openReportCount` is `1`.
  - `moderate(PRODUCT, CLEAR_NAME)`: `VALIDATION_ERROR`.
  - `moderate(PRODUCT, REMOVE_PRODUCT_PHOTOS)`: both image paths `null`, the stubbed bucket folder empty.
  - a public custom list linked to the release and holding one achievement that ana ticked in a run missing only that achievement: `MAKE_LIST_PRIVATE` makes it `PRIVATE` and ana's run gains `completedAt`.
  - `moderate(USER ben, SUSPEND_OWNER, reason "Spam")`: ben's `suspendedAt` is set and his remaining reports are `ACTIONED` with `Suspended`.
  - `moderate` on a deleted product's id: `NOT_FOUND` (Review Focus).
  - deleting cai through prisma keeps her report on the product with `reporterId` `null`.

- [ ] **Step 2: Run it and see it fail.**

- [ ] **Step 3: Implement the queries and `moderate`.**

- [ ] **Step 4: Run the checks and see them pass.** Then run every verify script on a fresh `trophy_test` to be sure nothing else broke: `verify-trophy-progress`, `verify-catalog`, `verify-products`, `verify-moderation`.

- [ ] **Step 5: Lint, build, print the schema, commit, push** (`feat: add the admin reports queue`), then `git push origin catalog-model:catalog-model`.

---

## Web (after Task 5; runs in parallel with iOS)

### Task 6: Report, block, banner and text on web

**Files:**
- Modify: `src/graphql/queries.ts`, `src/graphql/mutations.ts`, `src/generated/graphql.ts` (codegen)
- Create: `src/components/ReportDialog.tsx`, `src/components/SuspensionBanner.tsx`
- Modify: `src/components/ProfileHeader.tsx` and `src/app/users/[id]/page.tsx` (more menu with Report and Block; the blocked stub), `src/app/products/[id]/page.tsx` (Report), `src/components/TrophyLists.tsx` (Report on a public custom list the viewer didn't make), `src/app/account/page.tsx` (Blocked people with Unblock; delete-account text), `src/app/layout.tsx` (banner), `src/app/terms/page.tsx`, `src/app/privacy/page.tsx`

**Interfaces:**
- Consumes: `reportContent`, `blockUser`, `unblockUser`, `myBlockedUsers`, `User.isBlockedByMe`, `me { suspendedAt suspensionReason }`.
- Produces: `<ReportDialog target={"USER" | "PRODUCT" | "LIST"} targetId={string} open onOpenChange />`, reused nowhere else.

- [ ] **Step 1: Add the documents and run codegen.** Run: `npm run codegen`. Expected: no errors.
- [ ] **Step 2: Build `ReportDialog`** on `components/ui/dialog`, `select` and `textarea`: reason labels and the thank-you line from Global Constraints, a 500-character counter, the server's error message on failure. Hidden when signed out.
- [ ] **Step 3: Profile.** A "more" dropdown (`components/ui/dropdown-menu`) on someone else's profile with Report and Block (a confirm: "Block <name>? You won't see each other's profiles or activity."). When `isBlockedByMe`, the page shows only the name, avatar and an Unblock button. A `null` user stays the existing not-found state.
- [ ] **Step 4: Product page and custom lists.** Report in each one's existing menu or header actions.
- [ ] **Step 5: Account page.** A "Blocked people" section listing `myBlockedUsers` with Unblock, and an empty line "You haven't blocked anyone." The delete-account text adds blocks to what's deleted and the sentence "Reports you've filed stay, without your name."
- [ ] **Step 6: The banner** in the root layout for a suspended `me`, with the copy from Global Constraints and a link to `/account` for deletion.
- [ ] **Step 7: Terms and privacy.** Terms, section 4 User Conduct gets: "We don't tolerate objectionable content or abusive users. You can report content and block other people. We review reports within 24 hours, remove content that breaks these terms, and may suspend the account that posted it." Privacy, section 2 gets reports you file (the item, reason and details), the people you block, and whether your account is suspended and why. Section 6 gets: "A block lasts until you remove it or either account is deleted. Reports stay after they're closed, as our moderation record. If you delete your account, reports you filed stay without your name."
- [ ] **Step 8: Checks.** Run: `npm run lint && npm run build`. Expected: both pass.
- [ ] **Step 9: Commit** in separate commits (dialog and buttons, account page, banner, legal text), then push.

### Task 7: Admin reports on web

**Files:**
- Modify: `src/graphql/admin_queries.ts`, `src/graphql/admin_mutations.ts`, `src/generated/graphql.ts`
- Create: `src/app/admin/reports/page.tsx`
- Modify: `src/app/admin/page.tsx` (open-report count linking to `/admin/reports`), `src/app/admin/layout.tsx` (nav entry, `ADMIN` only), `src/app/admin/users/page.tsx` (Suspended badge, Suspend with an optional reason, Unsuspend), `src/lib/routes.ts` if admin routes are listed there

**Interfaces:**
- Consumes: `openReportCount`, `reportQueue`, `reportsFor`, `moderate`, `suspendUser`, `unsuspendUser`, `User.suspendedAt`, existing `deleteProduct`, `deleteAchievementSet`.

- [ ] **Step 1: Documents and codegen.**
- [ ] **Step 2: The queue page.** Rows from `reportQueue`; opening one loads `reportsFor` and shows each report, a link to the item (`/users/<id>`, `/products/<id>`, `/games/<gameSlug>`), and the actions allowed for its type (labels: Dismiss, Clear name, Clear bio, Remove avatar, Remove social handles, Remove photos, Make private, Suspend <owner name>, plus Edit for products opening the existing product editor and Delete for products and lists calling the existing mutations). Suspend shows only when `ownerId` isn't null, and asks for an optional reason. After any action, or a `NOT_FOUND`, reload the queue (Review Focus). Empty state: "No open reports."
- [ ] **Step 3: Dashboard count and nav.**
- [ ] **Step 4: Users page suspend and unsuspend.**
- [ ] **Step 5: Checks.** `npm run lint && npm run build` pass.
- [ ] **Step 6: Commit and push.**

---

## iOS (after Task 5; runs in parallel with web)

### Task 8: Report, block, banner and text on iOS

**Files:**
- Create: `Trophy Rooms/Network/ModerationAPI.swift` (documents and calls), `Trophy Rooms/Models/Moderation.swift`, `Trophy Rooms/Views/ReportSheet.swift`, `Trophy Rooms/Views/Components/SuspensionBanner.swift`
- Modify: `Trophy Rooms/Views/UserProfileView.swift` and `ViewModels/UserProfileViewModel.swift` (menu with Report and Block; the blocked stub), `Views/ProductView.swift` (Report), `Views/GameView.swift` (`TrophyLists`: Report on a public custom list the viewer didn't make), `Views/AccountView.swift` (Blocked people with Unblock), `Views/Components/NavigationBarModifier.swift` (delete-account text), `Views/RootView.swift` (banner), `Views/AuthView.swift` (terms line)
- Test: `Trophy RoomsTests/ModerationTests.swift`

**Interfaces:**
- Consumes: the same API as Task 6.
- Produces: `enum ReportTarget: String, Codable { case user = "USER", product = "PRODUCT", list = "LIST" }`, `enum ReportReason: String, Codable, CaseIterable { case spam = "SPAM", offensive = "OFFENSIVE", wrongInfo = "WRONG_INFO", other = "OTHER" }` with `var label: String` from Global Constraints; `ReportSheet(target: ReportTarget, targetId: String)`.
- Pure logic to test: `ReportDraft.trimmedDetails: String?` (trim, empty is `nil`) and `ReportDraft.isTooLong: Bool` (over 500).

- [ ] **Step 1: Write the failing tests** in `ModerationTests.swift`: `ReportReason.allCases.map(\.label) == ["Spam", "Offensive", "Wrong info", "Something else"]`; `ReportDraft(details: "  hi  ").trimmedDetails == "hi"`; `ReportDraft(details: "   ").trimmedDetails == nil`; `ReportDraft(details: String(repeating: "a", count: 501)).isTooLong`.
- [ ] **Step 2: Implement the models and `ReportDraft`.** Run `scripts/typecheck.sh`. Expected: 0 errors.
- [ ] **Step 3: `ReportSheet`** (a `Form` with a reason `Picker`, a `TextField` axis vertical with a counter, Send), the thank-you line, the server's error on failure.
- [ ] **Step 4: Profile, product and list buttons** in each screen's existing toolbar `Menu`. Block confirms with the same wording as web. When `isBlockedByMe`, the profile shows only the name, avatar and Unblock.
- [ ] **Step 5: Account Settings "Blocked people"**, the delete-account text, the banner in `RootView` and the sign-in line in `AuthView`, all with the copy from Global Constraints and Task 6 Step 5.
- [ ] **Step 6: Checks.** Run `scripts/typecheck.sh` (0 errors) and `node scripts/check-graphql.mjs` (all documents valid). Run the pure tests the way Plan 4 did (a scratch `swiftc` program over the model file), since Cmd+U needs Xcode.
- [ ] **Step 7: Commit** in separate commits (models and sheet, buttons, account and banner, sign-in line), then push.

### Task 9: Admin reports on iOS

**Files:**
- Modify: `Trophy Rooms/Network/AdminAPI.swift`, `Trophy Rooms/Models/AdminData.swift`, `Trophy Rooms/ViewModels/AdminViewModel.swift`, `ViewModels/AdminUsersViewModel.swift`, `Views/Admin/AdminDashboardView.swift` (count row, `ADMIN` only), `Views/Admin/AdminUsersView.swift` (Suspended label, Suspend with reason, Unsuspend)
- Create: `Trophy Rooms/Views/Admin/AdminReportsView.swift`
- Test: `Trophy RoomsTests/AdminTests.swift`

**Interfaces:**
- Consumes: the same admin API as Task 7; `ModerationAction` as a new Swift enum mirroring the GraphQL one.
- Pure logic to test: `ModerationAction.allowed(for: ReportTarget) -> [ModerationAction]` matching Task 5's rules, in that order.

- [ ] **Step 1: Write the failing test**: `ModerationAction.allowed(for: .product) == [.dismiss, .removeProductPhotos, .suspendOwner]`, and the user and list cases from Task 5's rules.
- [ ] **Step 2: Implement the enum and `allowed(for:)`.**
- [ ] **Step 3: `AdminReportsView`**: the queue list, a detail screen with the reports, a link to the item through the existing `Route`s (`Route.user`, `Route.product`, the game route by slug), and the actions with the web labels. Suspend shows only when `ownerId` isn't null. Edit opens the existing product editor; Delete calls the existing product and list deletes. Reload after any action or `NOT_FOUND`.
- [ ] **Step 4: Dashboard count and users suspend/unsuspend.**
- [ ] **Step 5: Checks** as Task 8 Step 6.
- [ ] **Step 6: Commit and push.**

---

## After all tasks

- One whole-branch review per repo, as in Plan 4, then one fix wave.
- Add to the Plan 5 notes: App Review notes say where Report and Block are; the owner checks the admin dashboard daily; the new migration `1_moderation` goes live with the launch.
