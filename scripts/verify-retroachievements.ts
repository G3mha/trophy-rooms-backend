/**
 * Check the RetroAchievements lists offline: the client through a fixture
 * transport (scripts/fixtures/retroachievements/), the finder's title
 * matching, the importer onto a small catalog written into trophy_test, and
 * settle-release-trophies.ts. Then the real data: every game the old scripts
 * covered has a row and a Platinum, and a dry run on a catalog with only
 * platforms finds every game missing without touching the network.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-retroachievements.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { readFileSync } from "node:fs";
import { AchievementSetType, AchievementSetVisibility, AchievementTier, GameRelationKind, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";

const { seedPlatforms } = await import("./seed-platforms.js");
const { runProgress } = await import("../src/lib/trophies.js");
const { parseArgs } = await import("./import-achievement-lists.js");
const ra = await import("./lib/retroachievements.js");
const { findIds } = await import("./find-retroachievements-ids.js");
const { importRetroAchievementsLists } = await import("./import-retroachievements-lists.js");
const { settleReleases } = await import("./settle-release-trophies.js");
const realGames = (await import("./data/retroachievements-games.js")).games;
const realLists = await import("./data/retroachievements-lists.js");
type RetroAchievementsGame = import("./lib/retroachievements.js").RetroAchievementsGame;
type PlatinumData = import("./lib/retroachievements.js").PlatinumData;

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;
const FIXTURES = new URL("./fixtures/retroachievements/", import.meta.url);
const TITLE = "RetroAchievements list";

// Answers from the fixtures by endpoint and id, and records what was asked
const asked: string[] = [];
ra.setRaTransport(async (endpoint, params) => {
  asked.push(`${endpoint} ${params.i}`);
  return JSON.parse(readFileSync(new URL(`${endpoint.replace(".php", "")}-${params.i}.json`, FIXTURES), "utf8"));
});
const fetchedGames = () => asked.filter((line) => line.startsWith("API_GetGameExtended")).map((line) => Number(line.split(" ")[1]));

const quiet = () => {};
const okUrls = async () => true;
const badge = (id: string) => `https://media.retroachievements.org/Badge/${id}.png`;

const platformId = async (slug: string) => (await prisma.platform.findUniqueOrThrow({ where: { slug } })).id;
async function game(slug: string, title: string, igdbId: number | null, platforms: string[]) {
  const created = await prisma.game.create({
    data: { slug, title, igdbId, editions: { create: { name: "Standard", slug: "standard", isDefault: true } } },
    include: { editions: true },
  });
  const releases = [];
  for (const platform of platforms) releases.push(await prisma.release.create({ data: { editionId: created.editions[0]!.id, platformId: await platformId(platform) } }));
  return { game: created, releases: releases.map((release) => release.id).sort() };
}
const raList = (gameId: string) =>
  prisma.achievementSet.findFirst({
    where: { gameId, title: TITLE, createdByUserId: null },
    include: { achievements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] }, releases: { select: { id: true }, orderBy: { id: "asc" } } },
  });
const shape = (achievements: Array<{ title: string; description: string | null; tier: AchievementTier; iconUrl: string | null }>) =>
  achievements.map(({ title, description, tier, iconUrl }) => ({ title, description, tier, iconUrl }));

// The rows the fixture catalog gets
const STAR: RetroAchievementsGame = { game: { slug: "star-quest", igdbId: 7001 }, title: "Star Quest", console: "Game Boy Advance", raId: 501, expected: 8 };
const WOODS: RetroAchievementsGame = { game: { slug: "lost-woods", igdbId: 7002 }, title: "Lost Woods", console: "Nintendo 64", raId: 502, expected: 2 };
const WOODS_3D: RetroAchievementsGame = { game: { slug: "lost-woods-3d" }, title: "Lost Woods 3D", console: "Nintendo 64", raId: 502, expected: 2, cloneOf: "lost-woods" };
const TWIN: RetroAchievementsGame = { game: { slug: "twin-lists", igdbId: 7004 }, title: "Twin Lists", console: "Nintendo DS", raId: 504, expected: 1 };
const DOUBLE: RetroAchievementsGame = {
  game: { slug: "double-trouble" },
  title: "Double Trouble",
  console: "Game Boy Advance",
  raId: null,
  expected: null,
  candidates: [
    { id: 510, title: "Double Trouble", achievements: 6 },
    { id: 511, title: "Double Trouble", achievements: 7 },
  ],
};
const GHOST: RetroAchievementsGame = { game: { slug: "ghost-game", igdbId: 7999 }, title: "Ghost Game", console: "Game Boy Advance", raId: 505, expected: 4 };
const ROWS = [STAR, WOODS, WOODS_3D, TWIN, DOUBLE, GHOST];

const plat = (name: string): PlatinumData => ({ title: name, description: `Fully complete ${name}.`, iconUrl: `https://media.retroachievements.org/Images/${name.length}.png` });
const PLATINUMS: Record<string, PlatinumData> = {
  "star-quest": plat("Star Master"),
  "lost-woods": plat("Woods Walker"),
  "lost-woods-3d": plat("Woods Walker 3D"),
  "twin-lists": plat("Twin Master"),
};
const HARD_MODE = { slug: "star-quest", title: "Hard Mode", from: "Beat Hard Mode - achievement will unlock at credits.", to: "Beat Hard Mode." };
const STALE = { slug: "lost-woods", title: "Into the Woods", from: "Words RetroAchievements no longer has.", to: "Enter the woods at last." };
const OVERRIDES = [HARD_MODE, STALE];
// The owner's library counted 3 for the remake; RetroAchievements has 2
const CACHED = { "star-quest": 8, "lost-woods-3d": 3 };
const options = { games: ROWS, platinums: PLATINUMS, overrides: OVERRIDES, cachedCounts: CACHED, urlCheck: okUrls, log: quiet };

try {
  await resetDatabase();
  await seedPlatforms(prisma, true);

  console.log("Client");
  {
    check(
      "tiers by points: 25+ Gold, 10+ Silver, else Bronze",
      [0, 9, 10, 24, 25, 100].map(ra.tierForPoints),
      [BRONZE, BRONZE, SILVER, SILVER, GOLD, GOLD]
    );
    const star = ra.achievementsOf(await ra.getGameExtended(501));
    check(
      "RetroAchievements' display order, then id; titles trimmed; untitled ones dropped",
      star.map((item) => item.title),
      ["First Steps", "Nine", "Ten", "Twenty-Four", "Gold Run", "Coin Run", "Coin Run (2)", "Hard Mode"]
    );
    check("a repeated title gets ' (2)', in id order", star.slice(5, 7).map((item) => item.description), ["The first coin run.", "The second coin run."]);
    check("each achievement's icon is its badge", star.map((item) => item.iconUrl), ["90001", "90002", "90003", "90004", "90005", "90006", "90007", "90008"].map(badge));

    // The real transport through a fake fetch and clock: retries, spacing, and the key only ever in the request
    const secret = "verify-secret-key-0123";
    const savedKey = process.env.RETROACHIEVEMENTS_API_KEY;
    const savedFetch = globalThis.fetch;
    process.env.RETROACHIEVEMENTS_API_KEY = secret;
    let now = 0;
    const slept: number[] = [];
    const fakeClock = { now: () => now, sleep: async (ms: number) => void (slept.push(ms), (now += ms)) };
    const requested: string[] = [];
    // Each call takes the next answer: a status, "down" for a network error quoting the URL, "hang" for a server that
    // says nothing until Node gives up (about 5 min), or "html" for a 200 that isn't JSON
    const answers: Array<number | "down" | "hang" | "html"> = [];
    const signals: Array<AbortSignal | null | undefined> = [];
    globalThis.fetch = (async (url: URL | string, init?: RequestInit) => {
      requested.push(String(url));
      signals.push(init?.signal);
      const answer = answers.shift() ?? 200;
      if (answer === "down") throw new Error(`connect failed for ${url}`);
      if (answer === "hang") {
        now += 300_000;
        throw new TypeError("fetch failed");
      }
      if (answer === "html") return new Response("<html>maintenance</html>", { status: 200 });
      return new Response(answer === 200 ? '{"ID":501}' : "busy", { status: answer });
    }) as typeof fetch;
    const call = async (...script: Array<number | "down" | "hang" | "html">) => {
      ra.setRaClock(fakeClock);
      answers.splice(0, answers.length, ...script);
      requested.length = 0;
      slept.length = 0;
      const result = await ra.httpTransport("API_GetGameExtended.php", { i: "501" }).then(
        (value) => value,
        (error: Error) => error.message
      );
      return { result, tries: requested.length, slept: [...slept] };
    };
    const busyThenOk = await call(429, 503, 200);
    const downThenOk = await call("down", 200);
    const busy = await call(503, 503, 503);
    const missing = await call(404);
    // R48: no answer at all is an outage that may pass, so it's retried for about five minutes
    const outage = await call(...Array<"down">(5).fill("down"), 200);
    // R49: a hung attempt leaves the outage window for retries; a body that isn't JSON fails at once; every call has a timeout
    const hung = await call("hang", 200);
    const html = await call("html");
    const timedOut = signals.length > 0 && signals.every((signal) => signal instanceof AbortSignal);
    const down = await call(...Array<"down">(100).fill("down"));
    ra.setRaClock(fakeClock);
    answers.length = 0;
    slept.length = 0;
    for (let i = 0; i < 4; i++) await ra.httpTransport("API_GetGameExtended.php", { i: "501" });
    const spacing = [...slept];
    const keySent = requested[0]?.includes(`y=${secret}`);
    // No key: nothing to retry
    const savedWebKey = process.env.RA_WEB_API_KEY;
    delete process.env.RETROACHIEVEMENTS_API_KEY;
    delete process.env.RA_WEB_API_KEY;
    const noKey = await call(200);
    if (savedWebKey !== undefined) process.env.RA_WEB_API_KEY = savedWebKey;
    ra.setRaClock(null);
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.RETROACHIEVEMENTS_API_KEY;
    else process.env.RETROACHIEVEMENTS_API_KEY = savedKey;
    check("the key is sent with the request", keySent, true);
    check("a 429 and a 5xx are retried, 1 s then 2 s apart", busyThenOk, { result: { ID: 501 }, tries: 3, slept: [1000, 2000] });
    check("a network error is retried", [downThenOk.result, downThenOk.tries], [{ ID: 501 }, 2]);
    check("three busy answers fail, naming the call and status", [busy.result, busy.tries], ["RetroAchievements API_GetGameExtended.php?i=501 answered 503 after 3 tries", 3]);
    check("a 404 isn't retried", [missing.result, missing.tries], ["RetroAchievements API_GetGameExtended.php?i=501 answered 404", 1]);
    check("a network outage is retried with backoff until it passes", [outage.result, outage.tries], [{ ID: 501 }, 6]);
    check("an attempt that hangs for five minutes before failing is retried, and the call succeeds", [hung.result, hung.tries], [{ ID: 501 }, 2]);
    check("a 200 whose body isn't JSON fails at once", [/isn't JSON/.test(String(html.result)), html.tries], [true, 1]);
    check("every call carries a timeout signal", timedOut, true);
    check("a missing key fails at once", [noKey.result, noKey.tries], ["RETROACHIEVEMENTS_API_KEY is required", 0]);
    const downFor = down.slept.reduce((sum, ms) => sum + ms, 0);
    check(
      "an outage longer than about five minutes fails, naming the call",
      [/^RetroAchievements API_GetGameExtended\.php\?i=501 failed to connect after \d+ tries$/.test(String(down.result)), downFor >= 300_000 && downFor < 360_000],
      [true, true]
    );
    check("calls are spaced 500 ms apart", spacing, [500, 500, 500]);
    check(
      "and no error carries the key, even when the network error quotes the URL",
      [busy, missing, down].map((attempt) => String(attempt.result).includes(secret)),
      [false, false, false]
    );
  }

  console.log("Finder");
  {
    const rows = await findIds([
      { slug: "star-quest", title: "Star Quest", console: 5 },
      { slug: "lost-woods-gba", title: "The Legend of Lost Woods: Deep Forest", console: 5 },
      { slug: "twin-peaks", title: "Twin Peaks: Mountain", console: 5 },
      { slug: "double-trouble", title: "Double Trouble", console: 5 },
      { slug: "nowhere-game", title: "Nowhere Game", console: 5 },
      { slug: "lost-woods", igdbId: 7002, title: "Lost Woods", console: 2, raId: 502 },
      { slug: "lost-woods-3d", title: "Lost Woods 3D", console: 2, cloneOf: "lost-woods" },
    ]);
    const bySlug = (slug: string) => rows.find((row) => row.game.slug === slug)!;
    check("an exact title resolves, past hacks and subsets", [bySlug("star-quest").raId, bySlug("star-quest").expected], [501, 8]);
    check("RetroAchievements' 'Title, The: ...' order matches", bySlug("lost-woods-gba").raId, 508);
    check("so does one of its ' | ' alternative titles", bySlug("twin-peaks").raId, 509);
    check(
      "several exact titles stay unresolved with every candidate",
      [bySlug("double-trouble").raId, bySlug("double-trouble").candidates],
      [null, DOUBLE.candidates]
    );
    check(
      "no exact title stays unresolved with the near ones",
      [bySlug("nowhere-game").raId, bySlug("nowhere-game").candidates],
      [null, [{ id: 512, title: "Nowhere Game: Somewhere Else", achievements: 3 }]]
    );
    check(
      "a known id is kept, with its count, console and icon",
      bySlug("lost-woods"),
      { game: { slug: "lost-woods", igdbId: 7002 }, title: "Lost Woods", console: "Nintendo 64", raId: 502, expected: 2, icon: "https://media.retroachievements.org/Images/000502.png" }
    );
    check("a clone takes its original's set", [bySlug("lost-woods-3d").raId, bySlug("lost-woods-3d").cloneOf, bySlug("lost-woods-3d").console], [502, "lost-woods", "Nintendo 64"]);
    check("each console's game list is fetched once", asked.filter((line) => line.startsWith("API_GetGameList")).sort(), ["API_GetGameList.php 2", "API_GetGameList.php 5"]);
  }

  // What the platform import, import-game-relations.ts and the curated data would have left
  const star = await game("star-quest", "Star Quest", 7001, ["gba", "nds"]);
  const woods = await game("lost-woods", "Lost Woods", 7002, ["n64", "wii"]);
  // The remake is its own Game, found by slug like Majora's Mask 3D
  const woods3d = await game("lost-woods-3d", "Lost Woods 3D", null, ["3ds"]);
  await prisma.gameRelation.create({ data: { fromGameId: woods3d.game.id, toGameId: woods.game.id, kind: GameRelationKind.REMAKE_OF } });
  const twin = await game("twin-lists", "Twin Lists", 7004, ["nds"]);
  await prisma.achievementSet.create({
    data: {
      gameId: twin.game.id,
      title: "Completionist list",
      type: AchievementSetType.COMPLETIONIST,
      visibility: AchievementSetVisibility.PUBLIC,
      releases: { connect: twin.releases.map((id) => ({ id })) },
      achievements: { create: [{ title: "Both lists", description: "Finish both lists.", tier: BRONZE }] },
    },
  });

  console.log("URL check");
  {
    const checked: string[] = [];
    const result = await importRetroAchievementsLists(prisma, { ...options, apply: true, urlCheck: async (url) => (checked.push(url), url !== PLATINUMS["star-quest"]!.iconUrl) });
    // R47: RetroAchievements' API gives the badge ids its URLs are built from; the Platinum icons are written by hand
    check(
      "the hand-written Platinum icons are checked, RetroAchievements' badges aren't",
      [checked.includes(PLATINUMS["star-quest"]!.iconUrl), checked.filter((url) => url.startsWith(ra.BADGES))],
      [true, []]
    );
    check("a dead one fails the run and writes nothing", [result.failed, await prisma.achievementSet.count({ where: { title: TITLE } })], [true, 0]);
  }

  console.log("Dry run");
  {
    asked.length = 0;
    const result = await importRetroAchievementsLists(prisma, options);
    check(
      "reports what --apply would do",
      result.entries.map((entry) => [entry.label, entry.status]),
      [
        [`star-quest: ${TITLE}`, "created"],
        [`lost-woods: ${TITLE}`, "created"],
        [`lost-woods-3d: ${TITLE}`, "created"],
        [`twin-lists: ${TITLE}`, "created"],
        [`ghost-game: ${TITLE}`, "missing game"],
      ]
    );
    check("writes nothing", await prisma.achievementSet.count({ where: { title: TITLE } }), 0);
    check("an unresolved id is skipped and reported", [result.unresolved, fetchedGames().includes(510) || fetchedGames().includes(511)], [["double-trouble"], false]);
    check("a missing game's set is never fetched", fetchedGames().includes(505), false);
    check("each set is fetched once, the clone's with its original's", fetchedGames().sort(), [501, 502, 504]);
  }

  console.log("Apply");
  {
    const result = await importRetroAchievementsLists(prisma, { ...options, apply: true });
    check("a missing game is reported and fails the run", [result.missing, result.failed], [["ghost-game"], true]);
    check("the other lists still apply", result.totals, { lists: 4, created: 8 + 1 + 2 + 1 + 2 + 1 + 1, updated: 0, deleted: 0, settled: 0 });

    const starList = (await raList(star.game.id))!;
    check(
      "OFFICIAL, public, no creator, gates the trophy",
      [starList.type, starList.visibility, starList.createdByUserId, starList.countsTowardTrophy],
      [AchievementSetType.OFFICIAL, AchievementSetVisibility.PUBLIC, null, true]
    );
    check("linked to every Release of its Game", starList.releases.map((release) => release.id), star.releases);
    check("tiers by points, then the Platinum", starList.achievements.map((item) => item.tier), [BRONZE, BRONZE, SILVER, SILVER, GOLD, BRONZE, BRONZE, GOLD, PLATINUM]);
    check("titles with the duplicate suffixed", starList.achievements.map((item) => item.title), ["First Steps", "Nine", "Ten", "Twenty-Four", "Gold Run", "Coin Run", "Coin Run (2)", "Hard Mode", "Star Master"]);
    check("the description override is applied", starList.achievements.find((item) => item.title === "Hard Mode")?.description, HARD_MODE.to);
    check("a stale override is reported, not applied", [result.overrides, (await raList(woods.game.id))!.achievements[0]?.description], [["lost-woods: \"Into the Woods\" no longer reads as the override expects"], "Enter the woods."]);
    check("the Platinum comes from the data", shape(starList.achievements.slice(-1)), [{ ...PLATINUMS["star-quest"]!, tier: PLATINUM }]);
    const run = await prisma.run.create({ data: { userId: (await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-ra" } } } })).id, releaseId: star.releases[0]!, status: RunStatus.PLAYING } });
    check("the Platinum is never ticked: the trophy asks for the other 8", await runProgress(prisma, run.id), { ticked: 0, total: 8 });

    const woodsList = (await raList(woods.game.id))!;
    const cloneList = (await raList(woods3d.game.id))!;
    check("the clone lands on the remake's Game with its original's set", shape(cloneList.achievements.slice(0, -1)), shape(woodsList.achievements.slice(0, -1)));
    check("linked to the remake's Releases only", [cloneList.releases.map((release) => release.id), woodsList.releases.map((release) => release.id)], [woods3d.releases, woods.releases]);
    check("with its own Platinum", cloneList.achievements.at(-1)?.title, "Woods Walker 3D");

    const twinList = (await raList(twin.game.id))!;
    check("no Platinum where the game has another gating list", [twinList.achievements.map((item) => item.tier), result.noPlatinum], [[BRONZE], ["twin-lists"]]);
    check(
      "count mismatches against the owner's library are reported, not fatal",
      result.counts,
      ["lost-woods-3d: RetroAchievements has 2, the owner's library had 3"]
    );

    const checkedAgain: string[] = [];
    const again = await importRetroAchievementsLists(prisma, { ...options, apply: true, urlCheck: async (url) => (checkedAgain.push(url), true) });
    check("a second apply changes nothing", again.totals, { lists: 0, created: 0, updated: 0, deleted: 0, settled: 0 });
    check("and checks no badge (R46)", checkedAgain, []);
    check("and reports every list unchanged", again.entries.slice(0, 4).map((entry) => entry.status), ["unchanged", "unchanged", "unchanged", "unchanged"]);
    // A user's published custom list gates the trophy too, but it isn't curated, so a rerun keeps the Platinum
    const fan = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-ra-custom" } } } });
    await prisma.achievementSet.create({
      data: {
        gameId: star.game.id,
        title: "My Star Quest list",
        type: AchievementSetType.CUSTOM,
        visibility: AchievementSetVisibility.PUBLIC,
        countsTowardTrophy: true,
        createdByUserId: fan.id,
        releases: { connect: star.releases.map((id) => ({ id })) },
        achievements: { create: [{ title: "My own goal", tier: BRONZE }] },
      },
    });
    const withCustom = await importRetroAchievementsLists(prisma, { ...options, apply: true });
    check(
      "a user's published custom list isn't another gating list, so a rerun keeps the Platinum",
      [withCustom.noPlatinum, withCustom.totals.deleted, (await raList(star.game.id))!.achievements.at(-1)?.tier],
      [["twin-lists"], 0, PLATINUM]
    );
    const resolvedOnly = await importRetroAchievementsLists(prisma, { ...options, games: [STAR, DOUBLE] });
    check("unresolved ids alone don't fail the run", [resolvedOnly.failed, resolvedOnly.unresolved], [false, ["double-trouble"]]);
  }

  console.log("Settle release trophies");
  {
    // A run whose ticks cover the list but was never settled (a script wrote them through Prisma)
    const user = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-ra-settle" } } } });
    const woodsList = (await raList(woods.game.id))!;
    const run = await prisma.run.create({ data: { userId: user.id, releaseId: woods.releases[0]!, status: RunStatus.PLAYING } });
    for (const item of woodsList.achievements.filter((achievement) => achievement.tier !== PLATINUM)) {
      await prisma.runAchievement.create({ data: { runId: run.id, achievementId: item.id } });
    }
    const dry = await settleReleases(prisma, ["lost-woods"], { log: quiet });
    check("a dry run reports the completed run and its trophy", [dry.releases, dry.changes], [2, [`+ user ${user.id}: run ${run.id} complete`, `+ user ${user.id}: trophy from run ${run.id}`]]);
    check("and writes nothing", [await prisma.trophy.count({ where: { userId: user.id } }), (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).completedAt], [0, null]);
    const applied = await settleReleases(prisma, ["lost-woods"], { apply: true, log: quiet });
    check("--apply settles it", [applied.changes.length, await prisma.trophy.count({ where: { userId: user.id, runId: run.id } })], [2, 1]);
    check("a second run changes nothing", (await settleReleases(prisma, ["lost-woods"], { apply: true, log: quiet })).changes, []);
    check("with no slugs it covers every release linked to a list", (await settleReleases(prisma, [], { log: quiet })).releases, star.releases.length + woods.releases.length + woods3d.releases.length + twin.releases.length);
    const unknown = await settleReleases(prisma, ["no-such-game"], { log: quiet }).then(
      () => "no error",
      (error: Error) => error.message
    );
    check("an unknown slug is refused", unknown, "No Game with slug: no-such-game");

    // A title RetroAchievements renames is a delete and a create, so a ticked one stops the run unless --allow-tick-loss.
    // A Platinum is never ticked by the app; this one is ticked by hand to stand in for any achievement
    const platinum = (await raList(woods.game.id))!.achievements.at(-1)!;
    await prisma.runAchievement.create({ data: { runId: run.id, achievementId: platinum.id } });
    const renamed = { ...PLATINUMS, "lost-woods": { ...PLATINUMS["lost-woods"]!, title: "Woods Wanderer" } };
    const refused = await importRetroAchievementsLists(prisma, { ...options, platinums: renamed, apply: true });
    check(
      "a renamed achievement with ticks is named and stops the run, with nothing written",
      [refused.ticksLost, await prisma.achievement.count({ where: { id: platinum.id } })],
      [['lost-woods: RetroAchievements list: "Woods Walker" (1 tick)'], 1]
    );
    const allowed = await importRetroAchievementsLists(prisma, { ...options, platinums: renamed, apply: true, allowTickLoss: true });
    check("with --allow-tick-loss it's deleted", [allowed.totals.deleted, await prisma.achievement.count({ where: { id: platinum.id } })], [1, 0]);
  }

  console.log("Real data");
  {
    // The games data/platinum-capstones.json named, plus New Super Mario Bros. and Double Dash
    const expectedSlugs = [
      "advance-wars",
      "advance-wars-2-black-hole-rising",
      "advance-wars-dual-strike",
      "advance-wars-days-of-ruin",
      "castlevania",
      "castlevania-ii-simon-s-quest",
      "castlevania-the-adventure",
      "castlevania-ii-belmont-s-revenge",
      "castlevania-legends",
      "castlevania-bloodlines",
      "castlevania-symphony-of-the-night",
      "castlevania-circle-of-the-moon",
      "castlevania-harmony-of-dissonance",
      "castlevania-aria-of-sorrow",
      "castlevania-dawn-of-sorrow",
      "castlevania-portrait-of-ruin",
      "castlevania-order-of-ecclesia",
      "castlevania-lament-of-innocence",
      "castlevania-curse-of-darkness",
      "castlevania-judgment",
      "mario-kart-ds",
      "resident-evil",
      "resident-evil-2-3",
      "resident-evil-3-nemesis",
      "silent-hill",
      "silent-hill-2",
      "silent-hill-3",
      "silent-hill-4-the-room",
      "the-legend-of-zelda-ocarina-of-time",
      "the-legend-of-zelda-ocarina-of-time-3d",
      "the-legend-of-zelda-majora-s-mask",
      "the-legend-of-zelda-majoras-mask-3d",
      "new-super-mario-bros",
      "mario-kart-double-dash",
    ].sort();
    const slugs = realGames.map((row) => row.game.slug);
    check("a row for every capstone game, New Super Mario Bros. and Double Dash", [...slugs].sort(), expectedSlugs);
    const row = (slug: string) => realGames.find((candidate) => candidate.game.slug === slug)!;
    check(
      "the known ids",
      [row("the-legend-of-zelda-ocarina-of-time").raId, row("the-legend-of-zelda-majora-s-mask").raId, row("mario-kart-double-dash").raId],
      [10113, 10679, 7693]
    );
    check(
      "the 3DS remakes clone their originals' sets",
      [row("the-legend-of-zelda-ocarina-of-time-3d"), row("the-legend-of-zelda-majoras-mask-3d")].map((clone) => [clone.cloneOf, clone.raId]),
      [
        ["the-legend-of-zelda-ocarina-of-time", 10113],
        ["the-legend-of-zelda-majora-s-mask", 10679],
      ]
    );
    check("unresolved rows carry no id", realGames.filter((candidate) => candidate.raId === null && candidate.expected !== null).length, 0);

    const { platinums, descriptionOverrides, cachedGatingCounts } = realLists;
    check("a Platinum for every game", Object.keys(platinums).sort(), expectedSlugs);
    check(
      "Double Dash's and New Super Mario Bros.' Platinums",
      [platinums["mario-kart-double-dash"]?.title, platinums["new-super-mario-bros"]?.title],
      ["Perfect Partners", "Plumber Supreme"]
    );
    check(
      "every Platinum description is 150 characters at most, without 'achievement', dashes or semicolons",
      Object.entries(platinums).filter(([, platinum]) => platinum.description.length > 150 || /achievement|—|;/i.test(platinum.description)).map(([slug]) => slug),
      []
    );
    check(
      "every Platinum icon is a RetroAchievements game icon, never a plain cup",
      Object.entries(platinums).filter(([, platinum]) => !/^https:\/\/media\.retroachievements\.org\/Images\/\d+\.png$/.test(platinum.iconUrl)).map(([slug]) => slug),
      []
    );
    check(
      "each Platinum icon is its set's game icon as the finder recorded it",
      realGames.filter((candidate) => candidate.icon && platinums[candidate.game.slug]?.iconUrl !== candidate.icon).map((candidate) => candidate.game.slug),
      []
    );
    check(
      "the overrides from fix-achievement-wording-in-descriptions.ts",
      descriptionOverrides.map((override) => [override.slug, override.title]),
      [
        ["castlevania-order-of-ecclesia", "Perfect Training Hall"],
        ["the-legend-of-zelda-majora-s-mask", "Flawless Curse-Breaker"],
        ["the-legend-of-zelda-majoras-mask-3d", "Flawless Curse-Breaker"],
      ]
    );
    check("no override uses a banned word", descriptionOverrides.filter((override) => /achievement|—|;/i.test(override.to)).length, 0);
    check(
      "the owner's cached gating counts",
      cachedGatingCounts,
      {
        "new-super-mario-bros": 112,
        "the-legend-of-zelda-ocarina-of-time-3d": 97,
        "the-legend-of-zelda-majoras-mask-3d": 96,
        "mario-kart-ds": 100,
        "advance-wars": 92,
        "advance-wars-2-black-hole-rising": 72,
        "castlevania-circle-of-the-moon": 109,
        "castlevania-aria-of-sorrow": 66,
        "castlevania-harmony-of-dissonance": 93,
      }
    );

    // The dry run with --skip-url-check on a catalog with only platforms: every game missing, nothing fetched
    await resetDatabase();
    await seedPlatforms(prisma, true);
    ra.setRaTransport(async () => {
      throw new Error("no network in checks");
    });
    const realFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched++;
      throw new Error("no network in checks");
    }) as typeof fetch;
    try {
      const result = await importRetroAchievementsLists(prisma, { urlCheck: parseArgs(["--skip-url-check"]).urlCheck, log: quiet });
      const resolved = realGames.filter((candidate) => candidate.raId !== null);
      check("offline dry run: every resolved row's game is missing", result.missing.length, resolved.length);
      check("unresolved rows are reported", result.unresolved.length, realGames.length - resolved.length);
      check("and the run fails without touching the network", [result.failed, fetched], [true, 0]);
    } finally {
      globalThis.fetch = realFetch;
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await finish();
}
