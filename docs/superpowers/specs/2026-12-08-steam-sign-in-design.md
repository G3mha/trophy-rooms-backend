# Sign in with Steam

## Why

Gamers expect to sign in with Steam. Trophy Rooms has Google, Apple and email
today, all through Supabase Auth.

## Goals

- "Continue with Steam" on web sign-in, web sign-up and the iOS auth sheet.
- A Steam login can create a new account with no email.
- Steam can be connected to (and disconnected from) an existing account on web
  `/account` and iOS Account Settings, like Google and Apple.
- Steam users get their Steam display name and avatar, when we have a Steam Web
  API key.

## Non-goals

- Importing Steam games or achievements. The SteamID ends up on the Supabase
  identity (`provider_id`), so a later import can read it, but nothing here uses it.
- Steamworks session tickets (sign-in from inside a Steam game).
- Making the Steam page show "trophyrooms.org" instead of "api.trophyrooms.org".

## Anti-goals

- A Steam login must never take over an existing account. It only joins an
  account when a signed-in user connects it from account settings.
- No fake emails in Supabase.

## Constraints

- Supabase has no Steam provider. Steam only speaks OpenID 2.0, and Supabase's
  custom providers only speak OAuth 2.0 / OIDC
  (https://supabase.com/docs/guides/auth/custom-oauth-providers).
- Supabase checks that a custom provider's URLs are public `https://` URLs, so
  the bridge can only be tested against Supabase once it's deployed.
- `custom_oauth_enabled` is currently `false` on project `bsccjdiirlvpfwtqqbgz`;
  the free plan allows 3 custom providers.
- `User.email` is `String @unique` today. Steam never shares an email.
- Shipped iOS builds decode `User.email` as a non-optional String, so the API
  must keep returning `""` (not `null`) for it.
- Supabase's userinfo parsing reads standard claim names: `sub`, `name`,
  `full_name`, `preferred_username`, `picture`, `avatar_url`, `profile`
  (supabase/auth `internal/api/provider/provider.go`, `Claims`).
- Supabase sends the client secret with HTTP Basic first and falls back to the
  form body (Go `oauth2` auto-detect), and sends a PKCE `code_verifier`.
- Checked in the supabase/auth source: custom providers have `email_optional`,
  and `/user/identities/authorize` (linking) resolves `custom:*` names through
  the same provider lookup as sign-in, so linking works for them.
- supabase-js 2.112 accepts `custom:${string}` as a provider. supabase-swift
  2.54.1 (ours) and 2.55.8 (latest stable) don't: `Provider` is a closed enum.
  Only the unreleased 3.0 line accepts any string.

## Approaches

1. **OAuth bridge on our API, registered as `custom:steam` (picked).** The API
   wraps Steam's OpenID 2.0 in the four OAuth 2.0 endpoints Supabase expects.
   Supabase then owns sessions, identities and linking, and clients just pass
   the provider name. Cost: we own about 150 lines of security code.
2. **Run Steam login ourselves and mint the Supabase session.** Verify Steam on
   the API, create the user with a placeholder email through the admin API,
   hand the app a magic-link token to swap for a session. Rejected: fake emails
   in Supabase, Steam doesn't show as a linked provider, and linking is custom code.
3. **Wait for a native provider.** supabase/auth#2849 has been open since
   October 2026 with no maintainer reply.

The user picked approach 1.

## Design

### The bridge (trophy-rooms-backend)

A Yoga plugin `onRequest` hook in `src/server.ts` sends `/auth/steam/*` to a new
`src/lib/steam-bridge.ts`. State lives in Redis (`getRedis()`, already used in
production) with short TTLs; each key is read with `GETDEL` so it's single use.

| Route | Who calls it | What it does |
|---|---|---|
| `GET /auth/steam/authorize` | browser, sent by Supabase | Checks `client_id`, `response_type=code`, `redirect_uri` equal to `${SUPABASE_URL}/auth/v1/callback`, and an S256 `code_challenge`. Stores `{state, codeChallenge}` under a random flow id (10 min). Redirects to Steam's `checkid_setup` with `return_to=${API_PUBLIC_URL}/auth/steam/return?flow=<id>` and `realm=${API_PUBLIC_URL}`. |
| `GET /auth/steam/return` | browser, sent by Steam | Takes the flow (single use). If Steam says `cancel`, redirects to the Supabase callback with `error=access_denied`. Otherwise checks `mode=id_res`, `op_endpoint` is exactly `https://steamcommunity.com/openid/login`, `return_to` is exactly the URL we sent, `claimed_id` matches `https://steamcommunity.com/openid/id/<17 digits>` and equals `identity`, and `signed` covers `op_endpoint, claimed_id, identity, return_to, response_nonce, assoc_handle`. Then POSTs the same fields back to Steam with `mode=check_authentication` and needs `is_valid:true`. Stores `{steamId, codeChallenge}` under a random code (60 s) and redirects to the Supabase callback with `code` and `state`. |
| `POST /auth/steam/token` | Supabase server | Checks the client secret (Basic or form, constant-time), `grant_type`, `redirect_uri`, takes the code (single use), checks PKCE. Returns a random access token (5 min, stored with the SteamID) as `{access_token, token_type, expires_in}` with `Cache-Control: no-store`. OAuth error JSON on failure. |
| `GET /auth/steam/userinfo` | Supabase server | Bearer token → SteamID. Returns `{sub: steamId}`, plus `name`, `full_name`, `preferred_username`, `picture`, `avatar_url`, `profile` from Steam's `GetPlayerSummaries` when `STEAM_WEB_API_KEY` is set. |

Replays: the flow id is inside the signed `return_to` and is single use, so a
Steam assertion can be redeemed once. The code and PKCE bind the token to
Supabase's own flow.

`GETDEL` needs Redis 6.2+. Check the production version first; on an older one,
use `GET` + `DEL` in a `MULTI`.

New Railway variables: `STEAM_BRIDGE_CLIENT_SECRET` (random), `API_PUBLIC_URL`
(`https://api.trophyrooms.org`), `STEAM_WEB_API_KEY` (optional). The client id
is the constant `supabase`. Without the secret or Redis, the routes answer 503
and the rest of the API is unaffected.

### Supabase

- Turn on `custom_oauth_enabled` through the Management API.
- `scripts/steam-provider.ts` creates or updates `custom:steam` through
  `/auth/v1/admin/custom-providers`: `provider_type: oauth2`, the three URLs,
  `client_id: supabase`, the secret from `.env`, `pkce_enabled: true`,
  `email_optional: true`. Same "compare, then `--push`" style as
  `scripts/email-templates.ts`.

### Email becomes optional (trophy-rooms-backend)

- Migration: `User.email` to `String? @unique` (Postgres allows many NULLs).
- `context.ts` stores `null` instead of `""` for a user with no email. The
  Clerk-era adoption path already skips an empty email.
- The `User.email` resolver returns `user.email ?? ""` so old iOS builds still
  decode. The deprecated `userEmail` shims already return a constant `""`.
- A user with no name already gets the existing `getDisplayName` fallback in
  leaderboards and the activity feed, so nothing new is needed there.

### Web (trophy-rooms-web)

- `SteamButton` + `SteamLogo` next to the Google and Apple ones; sign-in and
  sign-up call `signInWithOAuth({ provider: "custom:steam" })`.
- `/account`: Steam joins the connect/disconnect list. With no email, the email
  row reads "None" and its button says "Add email". It reuses the change-email
  editor, and the confirmation copy names only the new address. Supabase
  rejects an address another account already uses. Our `User.email` isn't
  synced on email changes today, so it can't collide there. The password row
  stays hidden until there's an email, since password sign-in needs one.

### iOS (trophy-rooms-ios)

- supabase-swift 2.x can't name `custom:steam`, and 3.0 is alpha, so
  `AuthManager` works around it:
  - Sign-in: ask the SDK for its Google sign-in URL (which makes it store a
    PKCE verifier), swap `provider=google` for `provider=custom:steam`, run it
    in `ASWebAuthenticationSession`, then `session(from:)` finishes the exchange
    with the stored verifier.
  - Connect: same trick for the verifier, then call
    `/auth/v1/user/identities/authorize?provider=custom:steam&skip_http_redirect=true`
    with the access token, run the returned URL, and `session(from:)`.
  - Marked as a shortcut, to remove when the app moves to supabase-swift 3.
- Steam button on the auth sheet; Steam row in Account Settings' connected
  accounts; same no-email handling as web.

### Build order

1. Backend bridge, email migration, provider registration.
2. Prove it: curl the chain to Steam's login page, then one real Steam sign-in
   by the user on web `localhost:3000` against production Supabase.
3. Web, then iOS.

If Supabase rejects the bridge at step 2 in a way the bridge can't fix, stop
there and come back with options instead of starting client work.

## Testing

- A small `node:test` file for the parts that don't need Steam: assertion checks
  (bad `op_endpoint`, wrong `return_to`, bad `claimed_id`, missing signed
  fields), PKCE, client secret parsing.
- After deploy: curl the chain from Supabase's `/authorize?provider=custom:steam`
  to Steam's login page, and token/userinfo with a seeded code.
- One real Steam sign-in, sign-up and connect, done by the user (Claude can't
  log in to Steam). Web is tested on `localhost:3000` against production
  Supabase before the web commits go live. iOS commits wait for the on-phone check.

## Left to the builder

File layout inside the backend, the exact Steam button styling within the
cabinet design system, error messages, and commit boundaries.

## Open

- The Steam Web API key has to be created by the user at
  https://steamcommunity.com/dev/apikey (needs their Steam login). Until then,
  Steam users start with no name or avatar.
