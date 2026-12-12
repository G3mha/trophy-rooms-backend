import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Redis } from "ioredis";
import { getRedis } from "./redis.js";
import { logger } from "./logger.js";

// Steam only speaks OpenID 2.0, and Supabase's custom providers only speak
// OAuth 2.0. These routes are the OAuth provider Supabase talks to
// ("custom:steam", registered by scripts/steam-provider.ts); behind them,
// the user signs in on Steam. Supabase then owns the session and the identity,
// whose provider_id is the SteamID64.
//
//   browser  -> GET  /auth/steam/authorize  (sent by Supabase)
//   browser  -> GET  /auth/steam/return     (sent back by Steam)
//   Supabase -> POST /auth/steam/token
//   Supabase -> GET  /auth/steam/userinfo

const STEAM_OPENID = "https://steamcommunity.com/openid/login";
const OPENID_NS = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT = "http://specs.openid.net/auth/2.0/identifier_select";
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
// Steam signs all of these; one it didn't sign could have been swapped in
const SIGNED_FIELDS = [
  "op_endpoint",
  "claimed_id",
  "identity",
  "return_to",
  "response_nonce",
  "assoc_handle",
];

// Not a secret: Supabase is the only client, and the secret authenticates it
const CLIENT_ID = "supabase";
const FLOW_TTL_SECONDS = 10 * 60;
const CODE_TTL_SECONDS = 60;
const TOKEN_TTL_SECONDS = 5 * 60;
const KEY_PREFIX = "steam-bridge:";

interface Config {
  secret: string;
  apiUrl: string;
  callback: string;
  redis: Redis;
}

interface Flow {
  state: string;
  codeChallenge: string;
}

interface Grant {
  steamId: string;
  codeChallenge: string;
}

type Route = (request: Request, url: URL, config: Config) => Promise<Response>;

const routes: Record<string, Route> = {
  "GET /auth/steam/authorize": authorize,
  "GET /auth/steam/return": steamReturn,
  "POST /auth/steam/token": token,
  "GET /auth/steam/userinfo": userinfo,
};

/// The bridge's response, or null when the request isn't one of its routes
export async function handleSteamBridge(
  request: Request,
  url: URL
): Promise<Response | null> {
  const route = routes[`${request.method} ${url.pathname}`];
  if (!route) return null;

  const config = readConfig();
  if (!config) {
    return new Response("Steam sign-in is not configured", { status: 503 });
  }

  try {
    return await route(request, url, config);
  } catch (error) {
    logger.error({ error, path: url.pathname }, "Steam bridge failed");
    return new Response("Steam sign-in failed", { status: 502 });
  }
}

function readConfig(): Config | null {
  const secret = process.env.STEAM_BRIDGE_CLIENT_SECRET;
  const apiUrl = process.env.API_PUBLIC_URL;
  const supabaseUrl = process.env.SUPABASE_URL;
  const redis = getRedis();
  if (!secret || !apiUrl || !supabaseUrl || !redis) return null;
  return { secret, apiUrl, callback: `${supabaseUrl}/auth/v1/callback`, redis };
}

// MARK: - Routes

async function authorize(_request: Request, url: URL, config: Config) {
  const query = url.searchParams;
  const state = query.get("state");
  const codeChallenge = query.get("code_challenge");
  if (
    query.get("client_id") !== CLIENT_ID ||
    query.get("response_type") !== "code" ||
    // Only ever send codes to Supabase
    query.get("redirect_uri") !== config.callback ||
    query.get("code_challenge_method") !== "S256" ||
    !state ||
    !codeChallenge
  ) {
    return new Response("Invalid authorization request", { status: 400 });
  }

  const flowId = randomToken();
  const flow: Flow = { state, codeChallenge };
  await config.redis.set(
    `${KEY_PREFIX}flow:${flowId}`,
    JSON.stringify(flow),
    "EX",
    FLOW_TTL_SECONDS
  );

  const steam = new URL(STEAM_OPENID);
  steam.search = new URLSearchParams({
    "openid.ns": OPENID_NS,
    "openid.mode": "checkid_setup",
    "openid.return_to": returnTo(config, flowId),
    "openid.realm": config.apiUrl,
    "openid.identity": IDENTIFIER_SELECT,
    "openid.claimed_id": IDENTIFIER_SELECT,
  }).toString();
  return redirect(steam);
}

async function steamReturn(_request: Request, url: URL, config: Config) {
  const query = url.searchParams;
  const flowId = query.get("flow") ?? "";
  const stored = await take(config.redis, `${KEY_PREFIX}flow:${flowId}`);
  if (!stored) {
    return new Response("This Steam sign-in expired. Please start again.", {
      status: 400,
    });
  }
  const flow = JSON.parse(stored) as Flow;

  const back = new URL(config.callback);
  back.searchParams.set("state", flow.state);

  const steamId =
    query.get("openid.mode") === "cancel"
      ? null
      : readSteamId(query, returnTo(config, flowId));
  if (!steamId || !(await confirmWithSteam(query))) {
    back.searchParams.set("error", "access_denied");
    back.searchParams.set("error_description", "Steam sign-in was cancelled or could not be confirmed");
    return redirect(back);
  }

  const code = randomToken();
  const grant: Grant = { steamId, codeChallenge: flow.codeChallenge };
  await config.redis.set(
    `${KEY_PREFIX}code:${code}`,
    JSON.stringify(grant),
    "EX",
    CODE_TTL_SECONDS
  );
  back.searchParams.set("code", code);
  return redirect(back);
}

async function token(request: Request, _url: URL, config: Config) {
  const form = new URLSearchParams(await request.text());
  const secret = readClientSecret(request, form);
  if (!secret || !sameSecret(secret, config.secret)) {
    return oauthError(401, "invalid_client");
  }
  if (
    form.get("grant_type") !== "authorization_code" ||
    form.get("redirect_uri") !== config.callback
  ) {
    return oauthError(400, "invalid_request");
  }

  const stored = await take(config.redis, `${KEY_PREFIX}code:${form.get("code") ?? ""}`);
  if (!stored) return oauthError(400, "invalid_grant");
  const grant = JSON.parse(stored) as Grant;
  if (!pkceMatches(form.get("code_verifier") ?? "", grant.codeChallenge)) {
    return oauthError(400, "invalid_grant");
  }

  const accessToken = randomToken();
  await config.redis.set(
    `${KEY_PREFIX}token:${accessToken}`,
    grant.steamId,
    "EX",
    TOKEN_TTL_SECONDS
  );
  return json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: TOKEN_TTL_SECONDS,
  });
}

async function userinfo(request: Request, _url: URL, config: Config) {
  const header = request.headers.get("authorization") ?? "";
  const steamId = header.startsWith("Bearer ")
    ? await config.redis.get(`${KEY_PREFIX}token:${header.slice(7)}`)
    : null;
  if (!steamId) return oauthError(401, "invalid_token");

  return json({ sub: steamId, ...(await steamProfile(steamId)) });
}

// MARK: - Checks

/// The SteamID64 a positive Steam assertion vouches for, or null when it isn't
/// one Steam made for `expectedReturnTo`. Steam still has to confirm the
/// signature (confirmWithSteam) before the ID can be trusted.
export function readSteamId(
  params: URLSearchParams,
  expectedReturnTo: string
): string | null {
  if (params.get("openid.mode") !== "id_res") return null;
  if (params.get("openid.op_endpoint") !== STEAM_OPENID) return null;
  if (params.get("openid.return_to") !== expectedReturnTo) return null;

  const signed = (params.get("openid.signed") ?? "").split(",");
  if (!SIGNED_FIELDS.every((field) => signed.includes(field))) return null;

  const claimedId = params.get("openid.claimed_id") ?? "";
  if (params.get("openid.identity") !== claimedId) return null;
  return CLAIMED_ID.exec(claimedId)?.[1] ?? null;
}

/// Asks Steam itself whether it signed this assertion. Always Steam's own
/// endpoint, never the op_endpoint the assertion names.
async function confirmWithSteam(params: URLSearchParams): Promise<boolean> {
  const body = new URLSearchParams();
  for (const [key, value] of params) {
    if (key.startsWith("openid.")) body.set(key, value);
  }
  body.set("openid.mode", "check_authentication");

  const response = await fetch(STEAM_OPENID, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok && /^is_valid\s*:\s*true\s*$/m.test(await response.text());
}

/// PKCE S256: the verifier Supabase sends hashes to the challenge it sent first
export function pkceMatches(verifier: string, challenge: string): boolean {
  const hashed = createHash("sha256").update(verifier).digest("base64url");
  return verifier.length > 0 && hashed === challenge;
}

/// The client secret from HTTP Basic or the form body, or null when the
/// client isn't Supabase. Supabase tries Basic first and falls back to the form.
export function readClientSecret(
  request: Request,
  form: URLSearchParams
): string | null {
  let clientId = form.get("client_id");
  let secret = form.get("client_secret");

  const header = request.headers.get("authorization");
  if (header?.startsWith("Basic ")) {
    // shortcut: no form-decoding of the two halves. The secret is base64url,
    // which form-encoding leaves alone; decode them if that ever changes.
    const decoded = Buffer.from(header.slice(6), "base64").toString();
    const colon = decoded.indexOf(":");
    if (colon >= 0) {
      clientId = decoded.slice(0, colon);
      secret = decoded.slice(colon + 1);
    }
  }

  return clientId === CLIENT_ID && secret ? secret : null;
}

function sameSecret(given: string, expected: string): boolean {
  // Hashing first gives equal lengths, which timingSafeEqual needs
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

// MARK: - Steam profile

interface SteamPlayer {
  personaname?: string;
  avatarfull?: string;
  profileurl?: string;
}

/// Reads the name and avatar from a public profile's `?xml=1` page. Steam
/// always shows those two, even on private and friends-only profiles.
export function parseSteamProfileXml(xml: string): SteamPlayer | null {
  const field = (tag: string) => {
    const match = xml.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</${tag}>`));
    return (match?.[1] ?? match?.[2])?.trim();
  };
  const id = field("steamID64");
  if (!id) return null;
  return {
    personaname: field("steamID") || undefined,
    avatarfull: field("avatarFull") || undefined,
    profileurl: `https://steamcommunity.com/profiles/${id}`,
  };
}

async function loadPlayer(steamId: string): Promise<SteamPlayer | null> {
  const apiKey = process.env.STEAM_WEB_API_KEY;
  if (apiKey) {
    const url = new URL("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/");
    url.searchParams.set("key", apiKey);
    url.searchParams.set("steamids", steamId);
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Steam answered ${response.status}`);
    const body = (await response.json()) as { response?: { players?: SteamPlayer[] } };
    return body.response?.players?.[0] ?? null;
  }
  // No key: the public profile page has the same name and avatar
  const response = await fetch(`https://steamcommunity.com/profiles/${steamId}/?xml=1`, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Steam answered ${response.status}`);
  return parseSteamProfileXml(await response.text());
}

/// Name and avatar for Supabase's user metadata, from the Steam Web API when
/// STEAM_WEB_API_KEY is set, else from the public profile page. Empty when
/// Steam can't be reached: sign-in works either way.
async function steamProfile(steamId: string): Promise<Record<string, string>> {
  try {
    const player = await loadPlayer(steamId);
    if (!player) return {};

    const profile: Record<string, string> = {};
    if (player.personaname) {
      profile.name = player.personaname;
      profile.full_name = player.personaname;
      profile.preferred_username = player.personaname;
    }
    if (player.avatarfull) {
      profile.picture = player.avatarfull;
      profile.avatar_url = player.avatarfull;
    }
    if (player.profileurl) profile.profile = player.profileurl;
    return profile;
  } catch (error) {
    logger.warn({ error, steamId }, "Could not load Steam profile");
    return {};
  }
}

// MARK: - Helpers

function returnTo(config: Config, flowId: string): string {
  return `${config.apiUrl}/auth/steam/return?flow=${flowId}`;
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

/// Reads a key and deletes it in one step, so each flow, code and token
/// works once. MULTI rather than GETDEL, which needs Redis 6.2.
async function take(redis: Redis, key: string): Promise<string | null> {
  const results = await redis.multi().get(key).del(key).exec();
  const [error, value] = results?.[0] ?? [];
  if (error) throw error;
  return typeof value === "string" ? value : null;
}

// Response.redirect's headers are immutable, and Yoga adds CORS headers later
function redirect(location: URL): Response {
  return new Response(null, { status: 302, headers: { Location: location.toString() } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function oauthError(status: number, error: string): Response {
  return json({ error }, status);
}
