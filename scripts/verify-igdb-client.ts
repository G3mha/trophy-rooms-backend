/**
 * Check the IGDB client offline (fake transport, fake clock, no database):
 * retries, limiter, token cache and the typed fetchers' endpoints, fields and
 * filters.
 *
 *   npx tsx scripts/verify-igdb-client.ts
 */

import assert from "node:assert/strict";
import {
  fetchEditionsOf,
  fetchGameByCoverImageId,
  fetchGamesByIds,
  fetchPlatformGames,
  fetchPlatformVersions,
  fetchRelatedGames,
  getIGDBToken,
  fetchReleaseDates,
  fetchGameBySlug,
  igdb,
  igdbRequest,
  searchGameByTitle,
  setIgdbClock,
  setIgdbTransport,
} from "../src/lib/igdb.js";
import { fakeClock, fakeTransport } from "./lib/igdb-fake.js";

let failed = 0;
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error instanceof Error ? error.message : error}`);
  }
}

function setup(opts: { tokenExpiresIn?: number } = {}) {
  const fake = fakeTransport(opts);
  const clock = fakeClock();
  setIgdbTransport(fake.transport);
  setIgdbClock(clock);
  return { fake, clock };
}

await check("429 twice then 200 succeeds on the third try", async () => {
  const { fake } = setup();
  fake.failNext(429, 429);
  const rows = await igdb.request<unknown[]>("games", "fields id; where id = (1001);");
  assert.equal(rows.length, 1);
  assert.equal(fake.calls.length, 3);
});

await check("5xx and network errors are retried", async () => {
  const { fake } = setup();
  fake.failNext(503, "network");
  await igdb.request("games", "fields id;");
  assert.equal(fake.calls.length, 3);
});

await check("backoff doubles between tries", async () => {
  const { fake, clock } = setup();
  fake.failNext(429, 429);
  await igdb.request("games", "fields id;");
  // 1 s + 2 s of backoff on top of 3 request slots (2 x 250 ms)
  assert.ok(clock.elapsed() >= 3000, `elapsed ${clock.elapsed()}`);
});

await check("three 429s throw an error naming the endpoint", async () => {
  const { fake } = setup();
  fake.failNext(429, 429, 429);
  await assert.rejects(igdb.request("release_dates", "fields id;"), /release_dates.*failed after 3 tries/);
  assert.equal(fake.calls.length, 3);
});

// R48: no answer at all (DNS, a reset, a timeout) is an outage that may pass, so it's retried for about five minutes
await check("a network outage is retried with backoff until it passes", async () => {
  const { fake, clock } = setup();
  fake.failNext(...Array<"network">(8).fill("network"));
  await igdb.request("games", "fields id;");
  assert.equal(fake.calls.length, 9);
  assert.ok(clock.elapsed() < 300_000, `elapsed ${clock.elapsed()}`);
});

await check("an outage longer than about five minutes fails, naming the endpoint and the error", async () => {
  const { fake, clock } = setup();
  fake.failNext(...Array<"network">(100).fill("network"));
  await assert.rejects(igdb.request("games", "fields id;"), /games.*failed after \d+ tries: fetch failed/);
  assert.ok(clock.elapsed() >= 300_000 && clock.elapsed() < 360_000, `elapsed ${clock.elapsed()}`);
});

// R49: an attempt that hangs until Node gives up (about 5 min) still leaves the outage window for retries
await check("an attempt that hangs for five minutes before failing is retried, and the call succeeds", async () => {
  const { fake, clock } = setup();
  let posts = 0;
  setIgdbTransport({
    ...fake.transport,
    async post(endpoint, body, token) {
      if (++posts === 1) {
        await clock.sleep(300_000);
        throw new Error("fetch failed");
      }
      return fake.transport.post(endpoint, body, token);
    },
  });
  await igdb.request("games", "fields id;");
  assert.equal(posts, 2);
});

await check("a 200 whose body isn't JSON fails at once", async () => {
  const { fake, clock } = setup();
  let posts = 0;
  setIgdbTransport({ ...fake.transport, post: async () => (posts++, { status: 200, text: "<html>maintenance</html>" }) });
  await assert.rejects(igdb.request("games", "fields id;"), /isn't JSON/);
  assert.equal(posts, 1);
  assert.ok(clock.elapsed() < 1000, `elapsed ${clock.elapsed()}`);
});

// The real transport, through a fake fetch: credentials from the environment, a timeout on every request
await check("a missing TWITCH_CLIENT_ID fails at once", async () => {
  const saved = { id: process.env.TWITCH_CLIENT_ID, secret: process.env.TWITCH_CLIENT_SECRET };
  const savedFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => (fetches++, new Response("{}"))) as typeof fetch;
  delete process.env.TWITCH_CLIENT_ID;
  process.env.TWITCH_CLIENT_SECRET = "verify-secret";
  const clock = fakeClock();
  setIgdbTransport(null);
  setIgdbClock(clock);
  try {
    await assert.rejects(igdb.request("games", "fields id;"), (error: Error) => error.message === "TWITCH_CLIENT_ID is required");
    assert.equal(fetches, 0);
    assert.ok(clock.elapsed() < 1000, `elapsed ${clock.elapsed()}`);
  } finally {
    globalThis.fetch = savedFetch;
    if (saved.id === undefined) delete process.env.TWITCH_CLIENT_ID;
    else process.env.TWITCH_CLIENT_ID = saved.id;
    if (saved.secret === undefined) delete process.env.TWITCH_CLIENT_SECRET;
    else process.env.TWITCH_CLIENT_SECRET = saved.secret;
  }
});

await check("the token fetch and every query carry a timeout signal", async () => {
  const saved = { id: process.env.TWITCH_CLIENT_ID, secret: process.env.TWITCH_CLIENT_SECRET };
  const savedFetch = globalThis.fetch;
  const signals: Array<AbortSignal | null | undefined> = [];
  globalThis.fetch = (async (url: URL | string, init?: RequestInit) => {
    signals.push(init?.signal);
    return new Response(String(url).includes("oauth2") ? JSON.stringify({ access_token: "t", expires_in: 5_000_000 }) : "[]");
  }) as typeof fetch;
  process.env.TWITCH_CLIENT_ID = "verify-id";
  process.env.TWITCH_CLIENT_SECRET = "verify-secret";
  setIgdbTransport(null);
  setIgdbClock(fakeClock());
  try {
    await igdb.request("games", "fields id;");
    assert.deepEqual(
      signals.map((signal) => signal instanceof AbortSignal && !signal.aborted),
      [true, true]
    );
  } finally {
    globalThis.fetch = savedFetch;
    if (saved.id === undefined) delete process.env.TWITCH_CLIENT_ID;
    else process.env.TWITCH_CLIENT_ID = saved.id;
    if (saved.secret === undefined) delete process.env.TWITCH_CLIENT_SECRET;
    else process.env.TWITCH_CLIENT_SECRET = saved.secret;
  }
});

await check("a 400 is not retried", async () => {
  const { fake } = setup();
  fake.failNext(400);
  await assert.rejects(igdb.request("games", "bad"), /IGDB API error: 400/);
  assert.equal(fake.calls.length, 1);
});

await check("20 calls take at least 4.75 s through the limiter", async () => {
  const { clock } = setup();
  for (let i = 0; i < 20; i++) await igdb.request("games", "fields id;");
  assert.ok(clock.elapsed() >= 4750, `elapsed ${clock.elapsed()}`);
});

await check("20 concurrent calls are limited too", async () => {
  const { clock } = setup();
  await Promise.all(Array.from({ length: 20 }, () => igdb.request("games", "fields id;")));
  assert.ok(clock.elapsed() >= 4750 && clock.elapsed() <= 5000, `elapsed ${clock.elapsed()}`);
});

await check("the token is fetched once for many calls", async () => {
  const { fake } = setup();
  for (let i = 0; i < 10; i++) await igdb.request("games", "fields id;");
  assert.equal(fake.tokenFetches(), 1);
});

await check("concurrent first calls fetch the token once; a failed fetch is retried", async () => {
  const { fake } = setup();
  await Promise.all(Array.from({ length: 10 }, () => igdb.request("games", "fields id;")));
  assert.equal(fake.tokenFetches(), 1);

  const bad = fakeTransport();
  let first = true;
  setIgdbTransport({
    ...bad.transport,
    async fetchToken() {
      if (first) {
        first = false;
        throw new Error("twitch down");
      }
      return bad.transport.fetchToken();
    },
  });
  await assert.rejects(getIGDBToken(), /twitch down/);
  assert.equal(await getIGDBToken(), "fake-token");
});

await check("a 401 drops the token and the retry succeeds; repeated 401s fail", async () => {
  const { fake } = setup();
  fake.failNext(401);
  await igdb.request("games", "fields id;");
  assert.equal(fake.tokenFetches(), 2);
  assert.equal(fake.calls.length, 2);

  fake.failNext(401, 401, 401);
  await assert.rejects(igdb.request("games", "fields id;"), /games.*failed after 3 tries: 401/);
});

await check("an expired token is fetched again", async () => {
  const { fake } = setup({ tokenExpiresIn: 61 });
  await igdb.request("games", "fields id;");
  await igdb.request("games", "fields id;"); // 250 ms later, still valid
  assert.equal(fake.tokenFetches(), 1);
  for (let i = 0; i < 5; i++) await igdb.request("games", "fields id;"); // passes 1 s
  assert.ok(fake.tokenFetches() >= 2);
});

await check("igdbRequest (old name) is retried and throttled", async () => {
  const { fake, clock } = setup();
  fake.failNext(429);
  for (let i = 0; i < 10; i++) await igdbRequest("games", "fields id;");
  assert.equal(fake.calls.length, 11);
  assert.ok(clock.elapsed() >= 10 * 250, `elapsed ${clock.elapsed()}`);
  assert.equal(fake.tokenFetches(), 1);
});

await check("fetchPlatformGames: endpoint, fields, filter, paging", async () => {
  const { fake } = setup();
  const games = await fetchPlatformGames(130, { offset: 500 });
  assert.equal(games.length, 0);
  const first = await fetchPlatformGames(130);
  assert.equal(first[0]?.name, "Alpha Quest");
  assert.deepEqual(first[0]?.ports, [1002]);
  const call = fake.calls[1]!;
  assert.equal(call.endpoint, "games");
  assert.match(call.body, /fields id, name, slug, summary, cover\.image_id, first_release_date, game_type, rating_count, keywords\.name, websites\.url, ports, involved_companies\.company\.name, involved_companies\.developer, involved_companies\.publisher, genres\.name;/);
  assert.match(call.body, /where platforms = \(130\) & game_type = 0 & version_parent = null;/);
  assert.match(call.body, /limit 500;/);
  assert.match(fake.calls[0]!.body, /offset 500;/);
});

await check("fetchGamesByIds chunks ids by 500", async () => {
  const { fake } = setup();
  const ids = Array.from({ length: 1201 }, (_, i) => i + 1);
  const rows = await fetchGamesByIds(ids, "id, name, slug");
  assert.equal(fake.calls.length, 3);
  assert.equal(rows.length, 3);
  assert.match(fake.calls[0]!.body, /fields id, name, slug;\s*where id = \(1,2,/);
  assert.match(fake.calls[2]!.body, /limit 201;/);
  for (const c of fake.calls) assert.equal(c.endpoint, "games");
});

await check("fetchReleaseDates: endpoint, fields, filter", async () => {
  const { fake } = setup();
  const rows = await fetchReleaseDates([1001, 1003]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.status?.name, "Full Release");
  const call = fake.calls[0]!;
  assert.equal(call.endpoint, "release_dates");
  assert.match(call.body, /fields game, date, platform, release_region, status\.name;/);
  assert.match(call.body, /where game = \(1001,1003\);/);
});

await check("fetchEditionsOf: games with version_parent", async () => {
  const { fake } = setup();
  const rows = await fetchEditionsOf([1001]);
  assert.equal(rows[0]?.version_title, "Deluxe Edition");
  const call = fake.calls[0]!;
  assert.equal(call.endpoint, "games");
  assert.match(call.body, /fields id, name, slug, version_parent, version_title, cover\.image_id, first_release_date, platforms;/);
  assert.match(call.body, /where version_parent = \(1001\);/);
});

await check("fetchRelatedGames asks for remakes, remasters, ports, dlcs, expansions", async () => {
  const { fake } = setup();
  const rows = await fetchRelatedGames([1001]);
  assert.deepEqual(rows[0]?.remakes, [3001]);
  assert.deepEqual(rows[0]?.standalone_expansions, [4003]);
  const call = fake.calls[0]!;
  assert.equal(call.endpoint, "games");
  for (const f of ["remakes", "remasters", "ports", "dlcs", "expansions", "standalone_expansions"]) {
    assert.ok(call.body.includes(f), f);
  }
  assert.match(call.body, /where id = \(1001\);/);
});

await check("fetchGameByCoverImageId maps a cover to its game", async () => {
  const { fake } = setup();
  assert.equal(await fetchGameByCoverImageId("co1aaa"), 1001);
  const call = fake.calls[0]!;
  assert.equal(call.endpoint, "covers");
  assert.match(call.body, /fields image_id, game;/);
  assert.match(call.body, /where image_id = "co1aaa";/);
  await assert.rejects(fetchGameByCoverImageId('x"; drop'), /Invalid IGDB image id/);
});

await check("fetchPlatformVersions reads platform_version_release_dates", async () => {
  const { fake } = setup();
  const rows = await fetchPlatformVersions([130]);
  assert.equal(rows[0]?.versions?.[0]?.platform_version_release_dates?.[0]?.date, 1488499200);
  const call = fake.calls[0]!;
  assert.equal(call.endpoint, "platforms");
  assert.match(call.body, /versions\.platform_version_release_dates\.date/);
  assert.match(call.body, /where id = \(130\);/);
});

// IGDB deprecated `category` for game_type, and nothing reads it; a 400 on a field it drops would fail a whole step
await check("no request asks for the deprecated category field", async () => {
  const { fake } = setup();
  await fetchPlatformGames(130);
  await searchGameByTitle("Alpha Quest", [130]);
  await fetchGameBySlug("alpha-quest");
  assert.equal(fake.calls.length, 3);
  assert.deepEqual(fake.calls.filter((call) => /\bcategory\b/.test(call.body)).map((call) => call.body.trim().split("\n")[0]), []);
});

setIgdbTransport(null);
setIgdbClock(null);
if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall IGDB client checks passed");
