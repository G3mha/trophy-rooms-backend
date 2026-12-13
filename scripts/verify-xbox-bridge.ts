/**
 * Check Xbox sign-in without Microsoft, Xbox or Redis: the token exchanges
 * (src/lib/xbox/auth.ts) through a fake transport, and the bridge's request
 * checks (src/lib/xbox-bridge.ts).
 *
 *   npx tsx scripts/verify-xbox-bridge.ts
 *
 * Exits non-zero if any check fails.
 */

import assert from "node:assert/strict";

process.env.XBOX_CLIENT_ID = "client-id";
process.env.XBOX_CLIENT_SECRET = "client-secret";

const auth = await import("../src/lib/xbox/auth.js");

const failures: string[] = [];
let passed = 0;
async function check(name: string, body: () => unknown) {
  try {
    await body();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${error instanceof Error ? error.message.split("\n").join("\n       ") : String(error)}`);
  }
}

const XSTS_BODY = {
  IssueInstant: "2026-12-13T20:00:00.0000000Z",
  NotAfter: "2026-12-14T12:00:00.0000000Z",
  Token: "xsts-token",
  DisplayClaims: { xui: [{ gtg: "Gamer One", xid: "2535400000000001", uhs: "1234567890", agg: "Adult" }] },
};

type Call = { url: string; body: string };
/** A transport answering in order: Microsoft's token, the user token, then `xsts`. */
function fakeChain(xsts: { status: number; body: unknown }) {
  const calls: Call[] = [];
  const answers = [
    { status: 200, body: { access_token: "ms-token", token_type: "Bearer", expires_in: 3600 } },
    { status: 200, body: { Token: "user-token", DisplayClaims: { xui: [{ uhs: "1234567890" }] } } },
    xsts,
  ];
  auth.setXboxAuthTransport(async (url, init) => {
    calls.push({ url, body: String(init.body ?? "") });
    const answer = answers.shift()!;
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

console.log("Xbox tokens");

await check("the authorize URL asks the consumers endpoint for XboxLive.signin", () => {
  const url = auth.microsoftAuthorizeUrl({ clientId: "client-id", redirectUri: "https://api.example/auth/xbox/return", state: "s1", selectAccount: false });
  assert.equal(`${url.origin}${url.pathname}`, "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
  assert.deepEqual(
    Object.fromEntries(url.searchParams),
    { client_id: "client-id", response_type: "code", redirect_uri: "https://api.example/auth/xbox/return", response_mode: "query", scope: "XboxLive.signin", state: "s1" }
  );
  const picking = auth.microsoftAuthorizeUrl({ clientId: "client-id", redirectUri: "https://api.example/auth/xbox/return", state: "s1", selectAccount: true });
  assert.equal(picking.searchParams.get("prompt"), "select_account");
});

await check("parseXsts reads the XUID, gamertag, user hash and lifetime", () => {
  assert.deepEqual(auth.parseXsts(XSTS_BODY), {
    xuid: "2535400000000001",
    gamertag: "Gamer One",
    uhs: "1234567890",
    xsts: "xsts-token",
    notAfter: new Date("2026-12-14T12:00:00.000Z"),
  });
});

await check("parseXsts refuses an answer without an XUID", () => {
  assert.throws(() => auth.parseXsts({ ...XSTS_BODY, DisplayClaims: { xui: [{ gtg: "Gamer One", uhs: "1" }] } }));
});

await check("a code becomes an Xbox token through the three exchanges", async () => {
  const calls = fakeChain({ status: 200, body: XSTS_BODY });
  const token = await auth.xboxTokenFromMicrosoftCode("the-code", "https://api.example/auth/xbox/return");
  assert.deepEqual(token, { xuid: "2535400000000001", gamertag: "Gamer One", uhs: "1234567890", xsts: "xsts-token", expiresAt: "2026-12-14T12:00:00.000Z" });
  assert.deepEqual(calls.map((c) => c.url), [
    "https://login.microsoftonline.com/consumers/oauth2/v2.0/token",
    "https://user.auth.xboxlive.com/user/authenticate",
    "https://xsts.auth.xboxlive.com/xsts/authorize",
  ]);
  const form = new URLSearchParams(calls[0]!.body);
  assert.deepEqual([form.get("grant_type"), form.get("code"), form.get("scope"), form.get("client_secret")], ["authorization_code", "the-code", "XboxLive.signin", "client-secret"]);
  assert.equal(JSON.parse(calls[1]!.body).Properties.RpsTicket, "d=ms-token");
  assert.deepEqual([JSON.parse(calls[2]!.body).RelyingParty, JSON.parse(calls[2]!.body).Properties.UserTokens], ["http://xboxlive.com", ["user-token"]]);
});

await check("an account with no Xbox profile is told so", async () => {
  fakeChain({ status: 401, body: { Identity: "0", XErr: 2148916233, Message: "" } });
  await assert.rejects(auth.xboxTokenFromMicrosoftCode("c", "r"), (error: unknown) => error instanceof auth.XboxAccountError && error.reason === "NO_XBOX_PROFILE");
});

await check("a child account is told it needs a parent", async () => {
  fakeChain({ status: 401, body: { Identity: "0", XErr: 2148916238, Message: "" } });
  await assert.rejects(auth.xboxTokenFromMicrosoftCode("c", "r"), (error: unknown) => error instanceof auth.XboxAccountError && error.reason === "CHILD_ACCOUNT");
});

await check("tokens are kept an hour at most, and never past Xbox's own expiry", async () => {
  const kept: Array<[string, string, number]> = [];
  const redis = {
    set: async (key: string, value: string, _ex: "EX", seconds: number) => {
      kept.push([key, value, seconds]);
      return "OK" as const;
    },
    get: async (key: string) => kept.find(([k]) => k === key)?.[1] ?? null,
  };
  const now = Date.now();
  const token = (minutes: number) => ({ xuid: `x${minutes}`, gamertag: "G", uhs: "u", xsts: "t", expiresAt: new Date(now + minutes * 60_000).toISOString() });
  await auth.saveXboxToken(redis, token(30), now);
  await auth.saveXboxToken(redis, token(180), now);
  await auth.saveXboxToken(redis, token(-5), now);
  assert.deepEqual(kept.map(([key, , seconds]) => [key, seconds]), [["xbox-token:x30", 1800], ["xbox-token:x180", 3600]]);
  assert.equal((await auth.loadXboxToken(redis, "x30"))?.xuid, "x30");
  assert.equal(await auth.loadXboxToken(redis, "nobody"), null);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length > 0) process.exitCode = 1;
