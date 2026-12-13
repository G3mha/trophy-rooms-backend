/**
 * Xbox sign-in, as Microsoft documents it for websites: a Microsoft sign-in
 * with the XboxLive.signin scope, traded for an Xbox user token, then an XSTS
 * token for xboxlive.com. The XSTS token is what Xbox's APIs take, and it
 * names the XUID and gamertag. Checks swap the HTTP calls with
 * setXboxAuthTransport.
 */

import type { Redis } from "ioredis";

export interface XboxToken {
  xuid: string;
  gamertag: string;
  /** The user hash Xbox's Authorization header needs. */
  uhs: string;
  xsts: string;
  expiresAt: string;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const realTransport: FetchLike = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
let transport: FetchLike = realTransport;

/** Swaps the HTTP calls (checks). Null restores fetch. */
export function setXboxAuthTransport(next: FetchLike | null): void {
  transport = next ?? realTransport;
}

const AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPE = "XboxLive.signin";

/** Microsoft's sign-in page for personal accounts, asking for Xbox access only. */
export function microsoftAuthorizeUrl(opts: { clientId: string; redirectUri: string; state: string; selectAccount: boolean }): URL {
  const url = new URL(`${AUTHORITY}/authorize`);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    response_type: "code",
    redirect_uri: opts.redirectUri,
    response_mode: "query",
    scope: SCOPE,
    state: opts.state,
    ...(opts.selectAccount ? { prompt: "select_account" } : {}),
  }).toString();
  return url;
}

/** Microsoft signed in someone Xbox won't give a token for. */
export class XboxAccountError extends Error {
  constructor(readonly reason: "NO_XBOX_PROFILE" | "CHILD_ACCOUNT") {
    super(`Xbox refused the account: ${reason}`);
  }
}

// XSTS's XErr codes for the two refusals a person can do something about
const ACCOUNT_ERRORS = new Map<number, XboxAccountError["reason"]>([
  [2148916233, "NO_XBOX_PROFILE"],
  [2148916238, "CHILD_ACCOUNT"],
]);

/** The XSTS answer's claims, or throws when it has no XUID, gamertag or user hash. */
export function parseXsts(body: unknown): Omit<XboxToken, "expiresAt"> & { notAfter: Date } {
  const answer = body as { Token?: unknown; NotAfter?: unknown; DisplayClaims?: { xui?: Array<Record<string, unknown>> } };
  const claims = answer.DisplayClaims?.xui?.[0] ?? {};
  const { xid, gtg, uhs } = claims;
  const notAfter = new Date(String(answer.NotAfter));
  if (typeof xid !== "string" || typeof gtg !== "string" || typeof uhs !== "string" || typeof answer.Token !== "string" || Number.isNaN(notAfter.getTime())) {
    throw new Error("Xbox XSTS answer is missing its claims");
  }
  return { xuid: xid, gamertag: gtg, uhs, xsts: answer.Token, notAfter };
}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await transport(url, init);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // Not JSON: the status says enough
  }
  return { status: response.status, body };
}

const xboxJson = { "Content-Type": "application/json", Accept: "application/json", "x-xbl-contract-version": "1" };

/** Trades the code Microsoft sent back for an Xbox token. Throws XboxAccountError for accounts Xbox refuses. */
export async function xboxTokenFromMicrosoftCode(code: string, redirectUri: string): Promise<XboxToken> {
  const clientId = process.env.XBOX_CLIENT_ID;
  const clientSecret = process.env.XBOX_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("XBOX_CLIENT_ID and XBOX_CLIENT_SECRET must be set");

  const microsoft = await call(`${AUTHORITY}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, grant_type: "authorization_code", scope: SCOPE }).toString(),
  });
  if (microsoft.status !== 200 || typeof microsoft.body.access_token !== "string") throw new Error(`Microsoft token answered ${microsoft.status}`);

  const user = await call("https://user.auth.xboxlive.com/user/authenticate", {
    method: "POST",
    headers: xboxJson,
    body: JSON.stringify({
      Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: `d=${microsoft.body.access_token}` },
      RelyingParty: "http://auth.xboxlive.com",
      TokenType: "JWT",
    }),
  });
  if (user.status !== 200 || typeof user.body.Token !== "string") throw new Error(`Xbox user token answered ${user.status}`);

  const xsts = await call("https://xsts.auth.xboxlive.com/xsts/authorize", {
    method: "POST",
    headers: xboxJson,
    body: JSON.stringify({ Properties: { SandboxId: "RETAIL", UserTokens: [user.body.Token] }, RelyingParty: "http://xboxlive.com", TokenType: "JWT" }),
  });
  const refusal = ACCOUNT_ERRORS.get(Number(xsts.body.XErr));
  if (refusal) throw new XboxAccountError(refusal);
  if (xsts.status !== 200) throw new Error(`Xbox XSTS answered ${xsts.status} ${String(xsts.body.XErr ?? "")}`);
  const { notAfter, ...token } = parseXsts(xsts.body);
  return { ...token, expiresAt: notAfter.toISOString() };
}

const TOKEN_SECONDS = 60 * 60;
const tokenKey = (xuid: string) => `xbox-token:${xuid}`;

type TokenRedis = Pick<Redis, "get"> & { set(key: string, value: string, mode: "EX", seconds: number): Promise<unknown> };

/**
 * Keeps the token under its XUID for an hour at most, and never past Xbox's
 * own expiry. Only Microsoft decides the XUID, so a sign-in can only ever
 * store someone's own token.
 */
export async function saveXboxToken(redis: TokenRedis, token: XboxToken, now = Date.now()): Promise<void> {
  const seconds = Math.min(TOKEN_SECONDS, Math.floor((Date.parse(token.expiresAt) - now) / 1000));
  if (seconds <= 0) return;
  await redis.set(tokenKey(token.xuid), JSON.stringify(token), "EX", seconds);
}

export async function loadXboxToken(redis: Pick<Redis, "get">, xuid: string): Promise<XboxToken | null> {
  const raw = await redis.get(tokenKey(xuid));
  return raw ? (JSON.parse(raw) as XboxToken) : null;
}
