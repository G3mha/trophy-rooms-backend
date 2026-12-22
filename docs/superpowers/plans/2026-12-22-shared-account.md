# Shared account implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** One name, bio, picture, set of handles and account screen for Trophy Rooms and Shiny Radar.

**Architecture:** The backend owns a `SharedProfile` record and serves it over GraphQL (existing fields) and plain HTTP. A small React package holds the account screen and its logic. Each site passes in its own buttons and inputs.

**Tech stack:** Prisma 6, graphql-yoga, zod; TypeScript + React 19 + Tailwind 4 for the package; Next 15 and Vite 8 hosts; SwiftUI.

**Spec:** `docs/superpowers/specs/2026-12-22-shared-account-design.md`

## Global constraints

- Shipped iOS builds must keep working: no GraphQL field or argument changes shape.
- New tables in `public` get RLS on and no grants for `anon` or `authenticated`.
- Error messages follow this repo's copy rule. No em dashes in UI copy.
- Nothing touches production until the owner says yes, after a backup.

## Review focus

- A Shiny Radar person opens Trophy Rooms for the first time while Supabase is down: their shared profile survives.
- Someone clears their name, then signs in again: it stays cleared.
- A stale tab saves after the login was deleted: no record comes back.
- The Trophy Rooms API is down when a public Shiny Radar profile loads: the page still shows.
- A person whose only sign-in is Steam has no email: the account screen still works.

## Tasks

### 1. The record (backend)
- `prisma/schema.prisma`, `prisma/migrations/11_shared_profile/migration.sql`: create `SharedProfile` and `SharedProfileLink`, copy existing rows, add the foreign key on `User.supabaseId`, RLS lines.
- `src/context.ts`: create or connect the profile on first sign-in; undo only what this request made.
- Readers move to `profile`: `types/user.ts`, `types/profile.ts`, `queries/{users,moderation,activity,leaderboard}.ts`, `mutations/moderation.ts`.
- Test: `scripts/verify-shared-profile.ts` (migration copy), then every existing `verify-*` script.

### 2. One set of rules, and the HTTP API (backend)
- `src/lib/shared-profile.ts`: `saveSharedProfile(prisma, owner, changes): Promise<ProfileError | null>`, used by `updateMyProfile` and the route.
- `src/lib/shared-profile-route.ts`: `handleSharedProfile(request, url): Promise<Response | null>`, plugged into `src/server.ts` like the Steam bridge. CORS lets `shinyradar.org` in, with `PATCH` and `DELETE`.
- `src/schema/mutations/account.ts`: keep the profile when the login uses Shiny Radar.
- Test: `scripts/verify-shared-profile.ts`, `scripts/verify-account-deletion.ts`; add both to CI.

### 3. The package (`G3mha/shared-account`)
- `profile.ts` (limits, networks, HTTP client), `picture.ts` (crop, upload, sign-in picture), `providers.tsx` (list and logos), `use-shared-profile.ts`, `use-sign-in.ts`, `account.tsx` (the sections), `notice.tsx`, `ui.ts` (what the host passes in).
- Test: vitest over the client, the picture address, linking and unlinking, password codes and saving.
- Released as a tarball on a GitHub release, so installs are pinned and need no npm account.

### 4. Trophy Rooms web
- Account page uses the package's sections; the trophy room editor takes its limits, networks and picture code from the package. Notice in the layout, privacy page, delete wording.

### 5. Shiny Radar
- API: the public profile gains `shared: { bio, avatarUrl }`; `DELETE /account` releases the shared profile first.
- Web: account page, profile page, public profile, sign-in providers, notice, privacy page, delete wording.

### 6. iOS
- One-time notice and delete wording. The record comes for free through `updateMyProfile`.

### 7. Together
- Both sites and both APIs run locally on a throwaway database: change the picture in one, see it in the other, delete one account, then the other.

### 8. Production, with the owner's yes
- Back up, apply migration 11, deploy the backend, compare old and new columns, then the two sites. Migration 12 (drop the old columns) after that.
