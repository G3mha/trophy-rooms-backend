# Sign in with Steam Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Continue with Steam" on web and iOS, through a Steam-to-OAuth bridge on our API registered in Supabase as `custom:steam`.

**Architecture:** The API wraps Steam's OpenID 2.0 in four OAuth 2.0 routes. Supabase treats it as a custom OAuth provider and owns sessions and identities. Clients pass the provider name (iOS borrows the SDK's Google URL because supabase-swift 2.x can't name custom providers).

**Tech Stack:** Node + graphql-yoga + ioredis + Prisma (backend), Next.js + supabase-js 2.112 (web), SwiftUI + supabase-swift 2.54.1 (iOS).

**Spec:** `docs/superpowers/specs/2026-12-08-steam-sign-in-design.md`

## Global Constraints

- Provider identifier `custom:steam`, client id `supabase`, `pkce_enabled: true`, `email_optional: true`.
- Steam endpoint, compared exactly: `https://steamcommunity.com/openid/login`.
- Claimed id pattern: `^https://steamcommunity\.com/openid/id/(\d{17})$`.
- Supabase callback, compared exactly: `${SUPABASE_URL}/auth/v1/callback`.
- TTLs: flow 600 s, code 60 s, access token 300 s. Every key is read once (`MULTI` `GET`+`DEL`).
- Env: `STEAM_BRIDGE_CLIENT_SECRET`, `API_PUBLIC_URL` (`https://api.trophyrooms.org`), optional `STEAM_WEB_API_KEY`. Missing secret or Redis: routes answer 503.
- API keeps returning `""` for a missing `User.email`.
- UI copy: "Continue with Steam". No em dashes in UI copy.
- Shared working trees in web and iOS: commit from a private index, never stash. iOS commits wait for the on-phone check.

## Review Focus

- User cancels on Steam's page: they land back on our sign-in page with a readable error, not a blank callback. (Task 1: `cancel` redirect test.)
- Same Steam login link opened twice (back button, double click): second use fails cleanly. (Task 1: flow is single use, covered by `MULTI` read.)
- A Steam account already connected to another Trophy Rooms account is connected again: Supabase's "already linked" error shows on `/account`. (Task 4 manual check.)
- Steam-only user opens `/account`: no crash on missing email, "Add email" works. (Task 4.)
- Old iOS build signed in as a normal user keeps decoding `User.email`. (Task 2: resolver test via build + `?? ""`.)

---

### Task 1: Steam bridge on the API

**Files:**
- Create: `src/lib/steam-bridge.ts`
- Modify: `src/server.ts` (plugin that calls the bridge)
- Test: `scripts/verify-steam-bridge.ts` (node:assert, like `verify-trophy-progress.ts`)

**Interfaces:**
- Produces: `handleSteamBridge(request: Request, url: URL): Promise<Response | null>` (null when the path isn't `/auth/steam/*`), `readSteamId(params: URLSearchParams, expectedReturnTo: string): string | null`, `pkceMatches(verifier: string, challenge: string): boolean`, `readClientSecret(request: Request, form: URLSearchParams): string | null`.

- [ ] **Step 1: Write `scripts/verify-steam-bridge.ts`**
  - `readSteamId` returns `"76561197960287930"` for a valid `id_res` set; null for: wrong `op_endpoint`, `return_to` differing from expected, `identity` ≠ `claimed_id`, `http://` claimed id, `signed` missing `return_to`, `mode=cancel`.
  - `pkceMatches("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")` is true (RFC 7636 App. B); a changed verifier is false.
  - `readClientSecret`: Basic `supabase:s3cret` → `"s3cret"`; form `client_id=supabase&client_secret=x` → `"x"`; client id `other` → null.
- [ ] **Step 2: Run `npx tsx scripts/verify-steam-bridge.ts`**, expect it to fail on the missing module.
- [ ] **Step 3: Implement `src/lib/steam-bridge.ts`** per the spec's route table; `onRequest` plugin in `server.ts` calls `endResponse` with the bridge's response.
- [ ] **Step 4: Run the script again**, expect "all checks passed". Then `npm run lint && npm run build`.
- [ ] **Step 5: Commit** `feat(auth): add Steam OpenID to OAuth bridge for Supabase`.

### Task 2: Optional email

**Files:**
- Modify: `prisma/schema.prisma` (`email String? @unique`)
- Create: `prisma/migrations/5_optional_user_email/migration.sql`
- Modify: `src/context.ts` (`email: identity.email || null`), `src/schema/types/user.ts` (`user.email ?? ""`)

- [ ] **Step 1:** Edit schema, write the migration (`ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;`), `npx prisma generate`.
- [ ] **Step 2:** `npm run lint && npm run build`, expect no type errors.
- [ ] **Step 3: Commit** `feat(users): allow accounts without an email`.

### Task 3: Deploy and register

**Files:**
- Create: `scripts/steam-provider.ts` (no flags: print live vs wanted; `--push`: create or update through `/auth/v1/admin/custom-providers`)

- [ ] **Step 1:** Set Railway vars `STEAM_BRIDGE_CLIENT_SECRET` (32 random bytes, also in local `.env`) and `API_PUBLIC_URL`.
- [ ] **Step 2:** Push backend; wait for Railway; `npx prisma migrate deploy`.
- [ ] **Step 3:** Management API `PATCH config/auth {"custom_oauth_enabled": true}`; `npx tsx scripts/steam-provider.ts --push`; rerun without flags, expect "matches".
- [ ] **Step 4:** Curl checks: Supabase `/auth/v1/authorize?provider=custom:steam&redirect_to=http://localhost:3000/sso-callback` → our `/auth/steam/authorize` → `steamcommunity.com/openid/login` (302s with the right params); `/auth/steam/token` with a bad secret → 401, bad code → 400; `/auth/steam/userinfo` without a token → 401.
- [ ] **Step 5: Commit** `chore(scripts): register the Steam provider in Supabase`, push.

### Task 4: Web

**Files:**
- Modify: `src/components/auth/BrandLogos.tsx` (`SteamLogo`), `src/components/auth/index.ts`
- Create: `src/components/auth/SteamButton.tsx`, `SteamButton.module.css` (same shape as `AppleButton`)
- Modify: `src/app/sign-in/[[...sign-in]]/page.tsx`, `src/app/sign-up/[[...sign-up]]/page.tsx` (`"custom:steam"` in `OAuthProvider`), `src/app/account/page.tsx` (`PROVIDERS` gets Steam; no-email row and hidden password row)

- [ ] **Step 1:** Implement; `npm run lint && npm run build` (on a git-archive copy if another session's `next dev` is running).
- [ ] **Step 2:** User signs in with Steam on `localhost:3000`, signs out, connects Steam from `/account` on another account, disconnects.
- [ ] **Step 3: Commit** in three commits (button + logo, sign-in/up, account), push.

### Task 5: iOS

**Files:**
- Modify: `Trophy Rooms/Network/AuthManager.swift` (`signInWithSteam()`, `linkSteam(launch:)`, `static let steamProvider = "custom:steam"`)
- Modify: `Trophy Rooms/Views/AuthView.swift` (`SteamSignInButton`), `Trophy Rooms/Views/AccountView.swift` (providers keyed by raw string; Steam row; no-email row)

- [ ] **Step 1:** Implement; typecheck with the `swiftc -typecheck` command from memory.
- [ ] **Step 2:** User builds to phone: Steam sign-in, connect, disconnect.
- [ ] **Step 3: Commit** after the user confirms, push.
