import type { Redis } from "ioredis";
import { CLIENT_ID, json, oauthError, pkceMatches, randomToken, readClientSecret, redirect, sameSecret, take } from "./bridge-helpers.js";
import { logger } from "./logger.js";
import { getRedis } from "./redis.js";
import { microsoftAuthorizeUrl, saveXboxToken, XboxAccountError, xboxTokenFromMicrosoftCode, type XboxToken } from "./xbox/auth.js";

// Supabase's built-in Microsoft provider can't ask for the Xbox scope, so,
// as with Steam, these routes are the OAuth provider Supabase talks to
// ("custom:xbox", registered by scripts/xbox-provider.ts). Behind them the
// user signs in with Microsoft. The identity's provider_id is the XUID.
//
//   browser  -> GET  /auth/xbox/authorize  (sent by Supabase)
//   browser  -> GET  /auth/xbox/connect    (sent by our Sync page, for a fresh token)
//   browser  -> GET  /auth/xbox/return     (sent back by Microsoft)
//   Supabase -> POST /auth/xbox/token
//   Supabase -> GET  /auth/xbox/userinfo
//
// Every sign-in also keeps the Xbox token under its XUID for up to an hour,
// which is what sync reads.

const FLOW_TTL_SECONDS = 10 * 60;
const CODE_TTL_SECONDS = 60;
const TOKEN_TTL_SECONDS = 5 * 60;
const KEY_PREFIX = "xbox-bridge:";

interface Config {
  secret: string;
  clientId: string;
  apiUrl: string;
  frontendUrl: string;
  callback: string;
  redis: Redis;
}

type Flow = { kind: "supabase"; state: string; codeChallenge: string } | { kind: "connect"; returnTo: "web" | "ios" };

interface Grant {
  xuid: string;
  gamertag: string;
  picture?: string;
  codeChallenge: string;
}

type Route = (request: Request, url: URL, config: Config) => Promise<Response>;

const routes: Record<string, Route> = {
  "GET /auth/xbox/authorize": authorize,
  "GET /auth/xbox/connect": connect,
  "GET /auth/xbox/return": xboxReturn,
  "POST /auth/xbox/token": token,
  "GET /auth/xbox/userinfo": userinfo,
};

/// The bridge's response, or null when the request isn't one of its routes
export async function handleXboxBridge(request: Request, url: URL): Promise<Response | null> {
  const route = routes[`${request.method} ${url.pathname}`];
  if (!route) return null;

  const config = readConfig();
  if (!config) return new Response("Xbox sign-in is not configured", { status: 503 });

  try {
    return await route(request, url, config);
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error), path: url.pathname }, "Xbox bridge failed");
    return new Response("Xbox sign-in failed", { status: 502 });
  }
}

function readConfig(): Config | null {
  const secret = process.env.XBOX_BRIDGE_CLIENT_SECRET;
  const clientId = process.env.XBOX_CLIENT_ID;
  const apiUrl = process.env.API_PUBLIC_URL;
  const supabaseUrl = process.env.SUPABASE_URL;
  const redis = getRedis();
  if (!secret || !clientId || !process.env.XBOX_CLIENT_SECRET || !apiUrl || !supabaseUrl || !redis) return null;
  return { secret, clientId, apiUrl, frontendUrl: frontendUrlFrom(process.env.FRONTEND_URL), callback: `${supabaseUrl}/auth/v1/callback`, redis };
}

// MARK: - Checks

/// The web app's address: FRONTEND_URL lists CORS origins, and the first is the app.
export function frontendUrlFrom(value: string | undefined): string {
  return value?.split(",")[0]?.trim() || "http://localhost:3000";
}

/// The state and PKCE challenge of an authorize request only Supabase could
/// have made, or null.
export function readAuthorizeRequest(query: URLSearchParams, callback: string): { state: string; codeChallenge: string } | null {
  const state = query.get("state");
  const codeChallenge = query.get("code_challenge");
  if (
    query.get("client_id") !== CLIENT_ID ||
    query.get("response_type") !== "code" ||
    // Only ever send codes to Supabase
    query.get("redirect_uri") !== callback ||
    query.get("code_challenge_method") !== "S256" ||
    !state ||
    !codeChallenge
  ) {
    return null;
  }
  return { state, codeChallenge };
}

/// Where a connect flow goes back to: our Sync page or the app, never a URL
/// from the request.
export function connectTarget(returnTo: string | null, frontendUrl: string, error?: string): URL | null {
  const target = returnTo === "web" ? new URL("/sync/xbox", frontendUrl) : returnTo === "ios" ? new URL("trophyrooms://xbox-sync") : null;
  if (target && error) target.searchParams.set("error", error);
  return target;
}

/// The error code a connect flow returns and the sentence Supabase shows.
export function accountErrorFor(reason: XboxAccountError["reason"] | "CANCELLED"): { code: string; description: string } {
  switch (reason) {
    case "NO_XBOX_PROFILE":
      return { code: "no_xbox_profile", description: "Your Microsoft account has no Xbox profile." };
    case "CHILD_ACCOUNT":
      return { code: "child_account", description: "Xbox needs a parent’s permission for this account." };
    case "CANCELLED":
      return { code: "cancelled", description: "Xbox sign-in was cancelled." };
  }
}

// MARK: - Routes

async function authorize(_request: Request, url: URL, config: Config) {
  const supabase = readAuthorizeRequest(url.searchParams, config.callback);
  if (!supabase) return new Response("Invalid authorization request", { status: 400 });
  return startFlow(config, { kind: "supabase", ...supabase }, false);
}

async function connect(_request: Request, url: URL, config: Config) {
  const returnTo = url.searchParams.get("return");
  if (returnTo !== "web" && returnTo !== "ios") return new Response("Invalid return", { status: 400 });
  return startFlow(config, { kind: "connect", returnTo }, true);
}

async function startFlow(config: Config, flow: Flow, selectAccount: boolean) {
  const flowId = randomToken();
  await config.redis.set(`${KEY_PREFIX}flow:${flowId}`, JSON.stringify(flow), "EX", FLOW_TTL_SECONDS);
  return redirect(microsoftAuthorizeUrl({ clientId: config.clientId, redirectUri: returnUri(config), state: flowId, selectAccount }));
}

async function xboxReturn(_request: Request, url: URL, config: Config) {
  const query = url.searchParams;
  const stored = await take(config.redis, `${KEY_PREFIX}flow:${query.get("state") ?? ""}`);
  if (!stored) return new Response("This Xbox sign-in expired. Please start again.", { status: 400 });
  const flow = JSON.parse(stored) as Flow;

  const code = query.get("code");
  let xbox: XboxToken | null = null;
  let refusal: ReturnType<typeof accountErrorFor> | null = null;
  if (query.get("error") || !code) {
    refusal = accountErrorFor("CANCELLED");
  } else {
    try {
      xbox = await xboxTokenFromMicrosoftCode(code, returnUri(config));
    } catch (error) {
      if (!(error instanceof XboxAccountError)) throw error;
      refusal = accountErrorFor(error.reason);
    }
  }

  if (flow.kind === "connect") {
    if (xbox) await saveXboxToken(config.redis, xbox);
    return redirect(connectTarget(flow.returnTo, config.frontendUrl, refusal?.code)!);
  }

  const back = new URL(config.callback);
  back.searchParams.set("state", flow.state);
  if (!xbox) {
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("error_description", refusal!.description);
    return redirect(back);
  }
  await saveXboxToken(config.redis, xbox);
  const grant: Grant = { xuid: xbox.xuid, gamertag: xbox.gamertag, picture: await xboxPicture(xbox), codeChallenge: flow.codeChallenge };
  const supabaseCode = randomToken();
  await config.redis.set(`${KEY_PREFIX}code:${supabaseCode}`, JSON.stringify(grant), "EX", CODE_TTL_SECONDS);
  back.searchParams.set("code", supabaseCode);
  return redirect(back);
}

async function token(request: Request, _url: URL, config: Config) {
  const form = new URLSearchParams(await request.text());
  const secret = readClientSecret(request, form);
  if (!secret || !sameSecret(secret, config.secret)) return oauthError(401, "invalid_client");
  if (form.get("grant_type") !== "authorization_code" || form.get("redirect_uri") !== config.callback) {
    return oauthError(400, "invalid_request");
  }

  const stored = await take(config.redis, `${KEY_PREFIX}code:${form.get("code") ?? ""}`);
  if (!stored) return oauthError(400, "invalid_grant");
  const { codeChallenge, ...profile } = JSON.parse(stored) as Grant;
  if (!pkceMatches(form.get("code_verifier") ?? "", codeChallenge)) return oauthError(400, "invalid_grant");

  const accessToken = randomToken();
  await config.redis.set(`${KEY_PREFIX}token:${accessToken}`, JSON.stringify(profile), "EX", TOKEN_TTL_SECONDS);
  return json({ access_token: accessToken, token_type: "Bearer", expires_in: TOKEN_TTL_SECONDS });
}

async function userinfo(request: Request, _url: URL, config: Config) {
  const header = request.headers.get("authorization") ?? "";
  const stored = header.startsWith("Bearer ") ? await config.redis.get(`${KEY_PREFIX}token:${header.slice(7)}`) : null;
  if (!stored) return oauthError(401, "invalid_token");

  const { xuid, gamertag, picture } = JSON.parse(stored) as Omit<Grant, "codeChallenge">;
  return json({
    sub: xuid,
    name: gamertag,
    full_name: gamertag,
    preferred_username: gamertag,
    ...(picture ? { picture, avatar_url: picture } : {}),
  });
}

// MARK: - Helpers

function returnUri(config: Config): string {
  return `${config.apiUrl}/auth/xbox/return`;
}

/// The Xbox profile picture, or undefined when Xbox can't say: sign-in works either way.
async function xboxPicture(xbox: XboxToken): Promise<string | undefined> {
  try {
    const response = await fetch(`https://profile.xboxlive.com/users/xuid(${xbox.xuid})/profile/settings?settings=GameDisplayPicRaw`, {
      headers: { Authorization: `XBL3.0 x=${xbox.uhs};${xbox.xsts}`, "x-xbl-contract-version": "2", Accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { profileUsers?: Array<{ settings?: Array<{ id: string; value: string }> }> };
    return body.profileUsers?.[0]?.settings?.find((setting) => setting.id === "GameDisplayPicRaw")?.value || undefined;
  } catch (error) {
    logger.warn({ error: error instanceof Error ? error.message : String(error) }, "Could not load the Xbox profile picture");
    return undefined;
  }
}
