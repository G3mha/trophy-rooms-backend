/**
 * Check import-achievement-lists.ts offline: a small catalog written into
 * trophy_test, fixture lists, and a fake URL check. Then the real lists in
 * scripts/data/achievement-lists/: their shapes against the old scripts'
 * counts, a dry run on a catalog with only platforms (every game missing, no
 * network), and an apply onto stand-in Games with their slugs and IGDB ids.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-achievement-lists.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, AchievementTier, DLCType, RunStatus, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";
import { fakeClock } from "./lib/igdb-fake.js";

const { seedPlatforms } = await import("./seed-platforms.js");
const { runProgress } = await import("../src/lib/trophies.js");
const { findOrCreateDlc } = await import("./lib/dlc.js");
const { headCheck, importAchievementLists, loadLists, parseArgs, validateLists } = await import("./import-achievement-lists.js");
type ListData = import("./lib/achievement-lists.js").ListData;
type AchievementData = import("./lib/achievement-lists.js").AchievementData;

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;
const { OFFICIAL, COMPLETIONIST } = AchievementSetType;

const quiet = () => {};
const okUrls = async () => true;
const a = (title: string, tier: AchievementTier = BRONZE): AchievementData => ({
  title,
  description: `${title}.`,
  tier,
  iconUrl: `https://icons.test/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.webp`,
});

// The lists the fixture catalog gets
const PSN: ListData = {
  game: { slug: "hero-quest", igdbId: 9001 },
  title: "PSN Trophy List",
  type: OFFICIAL,
  countsTowardTrophy: true,
  achievements: [a("Hero", PLATINUM), a("First Step"), a("Second Step", SILVER), a("Last Step", GOLD)],
};
const ONLINE: ListData = {
  game: { slug: "hero-quest" },
  title: "Online trophies",
  type: OFFICIAL,
  countsTowardTrophy: false,
  achievements: [a("Netplay"), a("Lobby")],
};
// Named with the game's title in front; Task 5 made the row without it
const DRAGON: ListData = {
  game: { slug: "hero-quest" },
  title: "Dragon Pack",
  type: OFFICIAL,
  countsTowardTrophy: true,
  dlc: { name: "Hero Quest: Dragon Pack", type: DLCType.DLC },
  achievements: [a("Dragon Slain"), a("Hoard")],
};
// Found by its IGDB id: the catalog's slug isn't the data's
const STAR: ListData = {
  game: { slug: "star-drift", igdbId: 9300 },
  title: "Completionist list",
  type: COMPLETIONIST,
  countsTowardTrophy: true,
  achievements: [a("Launch"), a("Orbit", SILVER)],
};
const GHOST: ListData = {
  game: { slug: "ghost-game", igdbId: 9999 },
  title: "Completionist list",
  type: COMPLETIONIST,
  countsTowardTrophy: true,
  achievements: [a("Boo")],
};
const FIXTURES = [PSN, ONLINE, DRAGON, STAR, GHOST];

const platformId = async (slug: string) => (await prisma.platform.findUniqueOrThrow({ where: { slug } })).id;
async function game(slug: string, title: string, igdbId: number | null, platforms: string[]) {
  const created = await prisma.game.create({
    data: { slug, title, igdbId, editions: { create: { name: "Standard", slug: "standard", isDefault: true } } },
    include: { editions: true },
  });
  const releases = [];
  for (const platform of platforms) {
    releases.push(await prisma.release.create({ data: { editionId: created.editions[0]!.id, platformId: await platformId(platform), igdbId } }));
  }
  return { game: created, edition: created.editions[0]!, releases };
}

const listOf = (gameId: string, title: string) =>
  prisma.achievementSet.findFirstOrThrow({
    where: { gameId, title, createdByUserId: null },
    include: {
      achievements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      releases: { select: { id: true }, orderBy: { id: "asc" } },
      dlc: true,
    },
  });
const shape = (achievements: Array<{ title: string; description: string | null; tier: AchievementTier; iconUrl: string | null }>) =>
  achievements.map(({ title, description, tier, iconUrl }) => ({ title, description, tier, iconUrl }));
const completedAt = async (runId: string) => (await prisma.run.findUniqueOrThrow({ where: { id: runId } })).completedAt;
const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort();

const SET_TICK = `mutation($runId: ID!, $achievementId: ID!, $earned: Boolean!) {
  setRunAchievement(runId: $runId, achievementId: $achievementId, earned: $earned) { success error { code } }
}`;
const setTick = async (user: User, runId: string, achievementId: string, earned: boolean) =>
  (await gql<{ setRunAchievement: { success: boolean } }>(user, SET_TICK, { runId, achievementId, earned })).setRunAchievement.success;

// The old scripts' counts per game: list title, achievements, gates the trophy, DLC name
const REAL: Record<string, Array<[string, number, boolean, string | null]>> = {
  "super-mario-odyssey": [["Completionist list", 46, true, null]],
  "the-legend-of-zelda-breath-of-the-wild": [
    ["Completionist list", 23, true, null],
    ["Expansion Pass", 7, false, "Expansion Pass"],
  ],
  "the-legend-of-zelda-tears-of-the-kingdom": [["Completionist list", 25, true, null]],
  "metroid-dread": [["Completionist list", 27, true, null]],
  "super-mario-rpg-2023": [["Completionist list", 34, true, null]],
  "pokemon-pokopia": [
    ["Completionist list", 30, true, null],
    ["Expansion Pass", 6, false, "Expansion Pass"],
  ],
  "god-of-war-chains-of-olympus": [["Completionist list", 26, true, null]],
  "elden-ring": [["PSN Trophy List", 42, true, null]],
  "watch-dogs": [
    ["PSN Trophy List", 35, true, null],
    ["Online trophies", 5, false, null],
    ["Bad Blood", 10, false, "Bad Blood"],
  ],
  "watch-dogs-2": [
    ["PSN Trophy List", 45, true, null],
    ["Online trophies", 6, false, null],
    ["Human Conditions", 3, false, "Human Conditions"],
    ["No Compromise", 2, false, "No Compromise"],
  ],
  "watch-dogs-legion": [
    ["PSN Trophy List", 40, true, null],
    ["Bloodline", 9, false, "Bloodline"],
    ["Resistance Mode", 1, false, "Resistance Mode"],
  ],
  "resident-evil-requiem": [["PSN Trophy List", 51, true, null]],
};
// Platinum/Gold/Silver/Bronze over a game's lists, where the old script asserted it
const REAL_TIERS: Record<string, string> = {
  "god-of-war-chains-of-olympus": "1/4/5/16",
  "elden-ring": "1/3/14/24",
  "watch-dogs": "1/2/19/28",
  "watch-dogs-2": "1/1/20/34",
  "watch-dogs-legion": "1/2/22/25",
  // the PSN list's 1/3/6/40 plus The Final Puzzle (Silver)
  "resident-evil-requiem": "1/3/7/40",
};
// Stand-in Games' titles where a DLC name starts with one
const TITLES: Record<string, string> = { "watch-dogs": "Watch Dogs", "watch-dogs-2": "Watch Dogs 2", "watch-dogs-legion": "Watch Dogs: Legion" };
const REAL_DLC_TYPES: Record<string, DLCType> = {
  "Bad Blood": DLCType.DLC,
  Bloodline: DLCType.DLC,
  "Resistance Mode": DLCType.FREE_UPDATE,
  "Expansion Pass": DLCType.DLC,
  "Human Conditions": DLCType.DLC,
  "No Compromise": DLCType.DLC,
};
// fix-cup-platinum-icons.ts: the PSN cups and what replaced them
const ASSETS = "https://assets.trophyrooms.org/achievements/";
const CUPS = ["watch-dogs/100-clear-bcc39bdf.webp", "watch-dogs-2/graduation-day-19845696.webp", "resident-evil-requiem/requiem-649dc44c.webp"];
const REDRAWN: Record<string, string> = {
  "watch-dogs": "watch-dogs/100-clear-ae406fa6.webp",
  "watch-dogs-2": "watch-dogs-2/graduation-day-0ed66eb0.webp",
  "resident-evil-requiem": "resident-evil-requiem/requiem-9931d450.webp",
};
const tierShape = (achievements: Array<{ tier: AchievementTier }>) =>
  [PLATINUM, GOLD, SILVER, BRONZE].map((tier) => achievements.filter((achievement) => achievement.tier === tier).length).join("/");

try {
  await resetDatabase();
  await seedPlatforms(prisma, true);
  const user = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-lists" } } } });
  const other = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-lists-other" } } } });

  // What the platform import, import-game-relations.ts and the curated data would have left
  const hero = await game("hero-quest", "Hero Quest", 9001, ["switch", "ps4"]);
  const [heroSwitch, heroPs4] = hero.releases as [(typeof hero.releases)[number], (typeof hero.releases)[number]];
  const goty = await prisma.edition.create({ data: { gameId: hero.game.id, name: "GOTY", slug: "goty" } });
  const heroPs5 = await prisma.release.create({ data: { editionId: goty.id, platformId: await platformId("ps5"), igdbId: 9002 } });
  const dragon = await prisma.dLC.create({ data: { gameId: hero.game.id, name: "Dragon Pack", slug: "dragon-pack", type: DLCType.DLC } });
  await prisma.edition.update({ where: { id: goty.id }, data: { includedDlcs: { connect: { id: dragon.id } } } });
  const star = await game("star-drift-1", "Star Drift", 9300, ["switch"]);
  const heroReleases = [heroSwitch.id, heroPs4.id, heroPs5.id].sort();

  console.log("URL check");
  {
    const asked: string[] = [];
    const bad = PSN.achievements[1]!.iconUrl!;
    const result = await importAchievementLists(prisma, FIXTURES, {
      apply: true,
      urlCheck: async (url) => (asked.push(url), url !== bad),
      log: quiet,
    });
    // R46: only the icons about to be written; a missing game's list writes nothing
    const urls = new Set(FIXTURES.filter((list) => list !== GHOST).flatMap((list) => list.achievements.map((achievement) => achievement.iconUrl)));
    check("every distinct icon URL about to be written is checked once", asked.sort(), [...urls].sort());
    check("a dead icon URL fails the run", [result.failed, result.badUrls], [true, [bad]]);
    check("and nothing is written", await prisma.achievementSet.count(), 0);
    check("--skip-url-check turns the check off", parseArgs(["--skip-url-check"]).urlCheck, null);
    check("the check is on by default", typeof parseArgs([]).urlCheck, "function");
    check("--apply writes", [parseArgs([]).apply, parseArgs(["--apply"]).apply], [false, true]);

    // The real check through a fake fetch: a HEAD that answers an image in time
    const savedFetch = globalThis.fetch;
    const methods: Array<string | undefined> = [];
    const answer = (status: number, type: string | null, afterMs = 0) =>
      (async (_url: URL | string, init?: RequestInit) => {
        methods.push(init?.method);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, afterMs);
          init?.signal?.addEventListener("abort", () => (clearTimeout(timer), reject(init.signal!.reason)));
        });
        return new Response(null, { status, headers: type ? { "content-type": type } : {} });
      }) as typeof fetch;
    const icon = "https://icons.test/hero.webp";
    globalThis.fetch = answer(200, "image/webp");
    const image = await headCheck(icon);
    globalThis.fetch = answer(200, "text/html; charset=utf-8");
    const page = await headCheck(icon);
    globalThis.fetch = answer(200, null);
    const untyped = await headCheck(icon);
    globalThis.fetch = answer(404, "image/webp");
    const gone = await headCheck(icon);
    globalThis.fetch = savedFetch;
    check("an image answer passes", image, true);
    check("a 200 that isn't an image fails (a CDN's error page)", [page, untyped], [false, false]);
    check("a 404 fails", gone, false);
    check("every check is a HEAD, and a 404 or a page that isn't an image is tried once", methods, ["HEAD", "HEAD", "HEAD", "HEAD"]);

    // R48 for icons: no answer at all (an error, or the timeout) is an outage that may pass. It's retried, backing off up
    // to 30 s, for about five minutes from the first failure before the icon counts as dead
    let calls = 0;
    const flaky = (failures: number) =>
      (async () => {
        calls++;
        if (calls <= failures) throw new TypeError("fetch failed");
        return new Response(null, { status: 200, headers: { "content-type": "image/webp" } });
      }) as typeof fetch;
    const blip = async (failures: number) => {
      calls = 0;
      const clock = fakeClock();
      globalThis.fetch = flaky(failures);
      const passed = await headCheck(icon, 50, undefined, clock);
      return { passed, calls, elapsed: clock.elapsed() };
    };
    const once = await blip(1);
    const minutes = await blip(8);
    const down = await blip(Infinity);
    globalThis.fetch = answer(200, "image/webp", 300);
    const slowClock = fakeClock();
    const slow = await headCheck(icon, 50, undefined, slowClock);
    globalThis.fetch = savedFetch;
    check("a HEAD that fails once and then answers an image passes", [once.passed, once.calls], [true, 2]);
    check("so does one that fails for a few minutes", [minutes.passed, minutes.calls, minutes.elapsed < 300_000], [true, 9, true]);
    check("five minutes without an answer from the first failure is a dead icon", [down.passed, down.elapsed >= 300_000 && down.elapsed < 330_000], [false, true]);
    check("an answer slower than the timeout is a failure, retried the same way", [slow, slowClock.elapsed() >= 300_000], [false, true]);

    // R46: a throttle backs off for seconds, a 429 as long as its Retry-After says, so it never stops a run
    const scripted = (...script: Array<[number, Record<string, string>?]>) =>
      (async () => {
        const [status, headers] = script.shift() ?? [200, { "content-type": "image/png" }];
        return new Response(null, { status, headers: headers ?? {} });
      }) as typeof fetch;
    const waits: number[] = [];
    const recording = { now: () => 0, sleep: async (ms: number) => void waits.push(ms) };
    globalThis.fetch = scripted([429, { "retry-after": "7" }]);
    const throttled = [await headCheck(icon, 50, undefined, recording), [...waits]];
    waits.length = 0;
    globalThis.fetch = scripted([503], [503], [503]);
    const busy = [await headCheck(icon, 50, undefined, recording), [...waits]];
    globalThis.fetch = savedFetch;
    check("a 429 waits its Retry-After, then passes", throttled, [true, [7000]]);
    check("a busy server is backed off seconds apart, 2 s then 4 s, before the icon counts as dead", busy, [false, [2000, 4000]]);
  }

  console.log("Dry run");
  {
    const result = await importAchievementLists(prisma, FIXTURES, { urlCheck: okUrls, log: quiet });
    check(
      "reports what --apply would do",
      result.entries.map((entry) => [entry.label, entry.status]),
      [
        ["hero-quest: PSN Trophy List", "created"],
        ["hero-quest: Online trophies", "created"],
        ["hero-quest: Dragon Pack", "created"],
        ["star-drift: Completionist list", "created"],
        ["ghost-game: Completionist list", "missing game"],
      ]
    );
    check("a missing game fails the run", result.failed, true);
    check("writes nothing", [await prisma.achievementSet.count(), await prisma.dLC.count()], [0, 1]);
  }

  console.log("Apply");
  {
    const result = await importAchievementLists(prisma, FIXTURES, { apply: true, urlCheck: okUrls, log: quiet });
    check("a missing game is reported and fails the run", [result.entries.at(-1)?.status, result.failed], ["missing game", true]);
    check("the other lists still apply", result.totals, { lists: 4, created: 10, updated: 0, deleted: 0, settled: 0 });

    for (const [list, gameId, releases] of [
      [PSN, hero.game.id, heroReleases],
      [ONLINE, hero.game.id, heroReleases],
      [DRAGON, hero.game.id, heroReleases],
      [STAR, star.game.id, ids(star.releases)],
    ] as const) {
      const set = await listOf(gameId, list.title);
      check(`${list.title}: achievements in order with their tiers and icons`, shape(set.achievements), list.achievements);
      check(
        `${list.title}: gating flag, type, public and no creator`,
        [set.countsTowardTrophy, set.type, set.visibility, set.createdByUserId],
        [list.countsTowardTrophy, list.type, AchievementSetVisibility.PUBLIC, null]
      );
      check(`${list.title}: linked to every Release of its Game`, ids(set.releases), releases);
    }
    const dlcList = await listOf(hero.game.id, DRAGON.title);
    check("a DLC list links the DLC Task 5 made, named without the game's title", [dlcList.dlcId, await prisma.dLC.count()], [dragon.id, 1]);
    check("lists without DLC have none", [(await listOf(hero.game.id, PSN.title)).dlcId, (await listOf(hero.game.id, ONLINE.title)).dlcId], [null, null]);

    // Gating: the Standard edition lacks the DLC, GOTY includes it; online never gates
    const standardRun = await prisma.run.create({ data: { userId: user.id, releaseId: heroSwitch.id, status: RunStatus.PLAYING } });
    const gotyRun = await prisma.run.create({ data: { userId: user.id, releaseId: heroPs5.id, status: RunStatus.PLAYING } });
    check("a Standard edition's trophy asks for the base list only", await runProgress(prisma, standardRun.id), { ticked: 0, total: 3 });
    check("an edition that includes the DLC asks for its list too", await runProgress(prisma, gotyRun.id), { ticked: 0, total: 5 });

    const askedAgain: string[] = [];
    const again = await importAchievementLists(prisma, FIXTURES, { apply: true, urlCheck: async (url) => (askedAgain.push(url), true), log: quiet });
    check("a second apply changes nothing", again.totals, { lists: 0, created: 0, updated: 0, deleted: 0, settled: 0 });
    check("and checks no icon URL (R46)", askedAgain, []);
    const newIcon = "https://icons.test/hero-new.webp";
    const askedChanged: string[] = [];
    const changedIcon: ListData = { ...PSN, achievements: PSN.achievements.map((item) => (item.title === "Hero" ? { ...item, iconUrl: newIcon } : item)) };
    await importAchievementLists(prisma, [changedIcon], { urlCheck: async (url) => (askedChanged.push(url), true), log: quiet });
    check("a changed icon is the only one checked", askedChanged, [newIcon]);
    check("and reports every list unchanged", again.entries.slice(0, 4).map((entry) => entry.status), ["unchanged", "unchanged", "unchanged", "unchanged"]);
  }

  console.log("Settling");
  {
    const psn = await listOf(hero.game.id, PSN.title);
    const byTitle = async (gameId: string, list: string, title: string) =>
      (await listOf(gameId, list)).achievements.find((achievement) => achievement.title === title)!.id;

    // Unticking a gating item clears completedAt; unticking an online one doesn't
    const gotyRun = await prisma.run.findFirstOrThrow({ where: { userId: user.id, releaseId: heroPs5.id } });
    for (const title of ["First Step", "Second Step", "Last Step"]) await setTick(user, gotyRun.id, await byTitle(hero.game.id, PSN.title, title), true);
    for (const title of ["Dragon Slain", "Hoard"]) await setTick(user, gotyRun.id, await byTitle(hero.game.id, DRAGON.title, title), true);
    await setTick(user, gotyRun.id, await byTitle(hero.game.id, ONLINE.title, "Netplay"), true);
    check("ticking every gating item completes the run", (await completedAt(gotyRun.id)) !== null, true);
    await setTick(user, gotyRun.id, await byTitle(hero.game.id, ONLINE.title, "Netplay"), false);
    check("unticking an online item keeps it complete", (await completedAt(gotyRun.id)) !== null, true);
    await setTick(user, gotyRun.id, await byTitle(hero.game.id, DRAGON.title, "Hoard"), false);
    check("unticking a gating item in the included DLC's list clears completedAt", await completedAt(gotyRun.id), null);

    // An edited achievement settles: Last Step becomes the Platinum, so the run's ticks now cover the list
    const standardRun = await prisma.run.findFirstOrThrow({ where: { userId: user.id, releaseId: heroSwitch.id } });
    for (const title of ["First Step", "Second Step"]) await prisma.runAchievement.create({ data: { runId: standardRun.id, achievementId: await byTitle(hero.game.id, PSN.title, title) } });
    check("before the edit the run isn't complete", await completedAt(standardRun.id), null);
    const edited: ListData = { ...PSN, achievements: PSN.achievements.map((item) => (item.title === "Last Step" ? { ...item, tier: PLATINUM } : item)) };
    const editResult = await importAchievementLists(prisma, [edited], { apply: true, urlCheck: okUrls, log: quiet });
    check("an edited achievement is updated in place", [editResult.entries[0]?.status, editResult.totals.updated, (await listOf(hero.game.id, PSN.title)).achievements.length], ["updated", 1, 4]);
    check("and every linked release is settled", editResult.totals.settled, 3);
    check("so the run completes", (await completedAt(standardRun.id)) !== null, true);
    check("and earns the trophy", await prisma.trophy.count({ where: { userId: user.id, releaseId: heroSwitch.id } }), 1);

    // A removed achievement settles too, and its ticks go with it
    const ps4Run = await prisma.run.create({ data: { userId: user.id, releaseId: heroPs4.id, status: RunStatus.PLAYING } });
    const otherRun = await prisma.run.create({ data: { userId: other.id, releaseId: heroPs4.id, status: RunStatus.PLAYING } });
    const firstStep = await byTitle(hero.game.id, PSN.title, "First Step");
    await prisma.runAchievement.create({ data: { runId: ps4Run.id, achievementId: await byTitle(hero.game.id, PSN.title, "Second Step") } });
    await prisma.runAchievement.create({ data: { runId: otherRun.id, achievementId: firstStep } });
    const removed: ListData = { ...edited, achievements: edited.achievements.filter((item) => item.title !== "First Step") };
    // Dropping or renaming a ticked achievement deletes its ticks, so it's refused unless --allow-tick-loss
    const renamed: ListData = { ...removed, achievements: removed.achievements.map((item) => (item.title === "Second Step" ? { ...item, title: "Second Stride" } : item)) };
    const logged: string[] = [];
    const refused = await importAchievementLists(prisma, [renamed], { apply: true, urlCheck: okUrls, log: (line) => logged.push(line) });
    const lost = ['hero-quest: PSN Trophy List: "First Step" (3 ticks)', 'hero-quest: PSN Trophy List: "Second Step" (3 ticks)'];
    check(
      "a dropped or renamed achievement with ticks is named with its tick count, and fails the run",
      [refused.failed, refused.ticksLost, logged.filter((line) => line.startsWith("TICK LOSS"))],
      [true, lost, lost.map((line) => `TICK LOSS ${line}`)]
    );
    check(
      "and nothing is written",
      [(await listOf(hero.game.id, PSN.title)).achievements.map((item) => item.title), await prisma.runAchievement.count({ where: { runId: otherRun.id } })],
      [["Hero", "First Step", "Second Step", "Last Step"], 1]
    );
    check("--allow-tick-loss is off by default", [parseArgs([]).allowTickLoss, parseArgs(["--allow-tick-loss"]).allowTickLoss], [false, true]);
    const removeResult = await importAchievementLists(prisma, [removed], { apply: true, urlCheck: okUrls, log: quiet, allowTickLoss: true });
    check("with --allow-tick-loss the dropped achievement is deleted", [removeResult.failed, removeResult.totals.deleted, await prisma.achievement.count({ where: { id: firstStep } })], [false, 1, 0]);
    check("its ticks go with it", await prisma.runAchievement.count({ where: { runId: otherRun.id } }), 0);
    check("the run whose ticks now cover the list completes", (await completedAt(ps4Run.id)) !== null, true);
    check("order stays as the data has it", (await listOf(hero.game.id, PSN.title)).achievements.map((item) => item.title), ["Hero", "Second Step", "Last Step"]);
    check("a list's earlier id is kept", (await listOf(hero.game.id, PSN.title)).id, psn.id);
  }

  console.log("IGDB id over slug");
  {
    // The old slug now names another game; IGDB's id is what the list is about
    const oldNamesake = await game("comet", "Comet (1990)", 9500, ["nes"]);
    const comet = await game("comet-1", "Comet", 9501, ["switch"]);
    const moved: ListData = { ...STAR, game: { slug: "comet", igdbId: 9501 } };
    const unknown: ListData = { ...STAR, title: "Other list", game: { slug: "comet", igdbId: 9599 } };
    const result = await importAchievementLists(prisma, [moved, unknown], { apply: true, urlCheck: okUrls, log: quiet });
    const where = async (gameId: string) => prisma.achievementSet.count({ where: { gameId } });
    check("a list whose slug names a different Game than its igdbId lands on the igdbId's Game", [await where(comet.game.id), await where(oldNamesake.game.id)], [1, 0]);
    check("an id no Game has never falls back to a slug whose Game has another id", result.entries.map((entry) => entry.status), ["created", "missing game"]);
  }

  console.log("Real data");
  const real = await loadLists();
  {
    validateLists(real);
    check("validates", true, true);
    const refused = (() => {
      try {
        validateLists([{ ...STAR, achievements: [a("Twice"), a("Twice")] }, STAR, STAR]);
        return [];
      } catch (error) {
        return (error as Error).message.split("\n").slice(1);
      }
    })();
    check("an achievement or a list given twice is refused", refused, [
      "list given twice: star-drift: Completionist list (COMPLETIONIST)",
      'star-drift: Completionist list (COMPLETIONIST): "Twice" given twice',
    ]);
    const games = [...new Set(real.map((list) => list.game.slug))].sort();
    check("one data file per game, twelve games", games, Object.keys(REAL).sort());
    for (const [slug, expected] of Object.entries(REAL)) {
      const lists = real.filter((list) => list.game.slug === slug);
      check(
        `${slug}: lists, counts, gating flags and DLC as the old scripts had them`,
        lists.map((list) => [list.title, list.achievements.length, list.countsTowardTrophy, list.dlc?.name ?? null]),
        expected
      );
      if (REAL_TIERS[slug]) check(`${slug}: tiers`, tierShape(lists.flatMap((list) => list.achievements)), REAL_TIERS[slug]);
    }
    check(
      "DLC types",
      Object.fromEntries(real.flatMap((list) => (list.dlc ? [[list.dlc.name, list.dlc.type]] : []))),
      REAL_DLC_TYPES
    );
    const online = real.filter((list) => list.title === "Online trophies");
    check("online lists never gate", online.map((list) => list.countsTowardTrophy), [false, false]);
    const platinums = real.flatMap((list) => list.achievements.filter((item) => item.tier === PLATINUM).map((item) => [list.game.slug, item.iconUrl] as const));
    check("one Platinum per game", platinums.length, 12);
    check("no Platinum icon is a PSN cup", platinums.filter(([, url]) => CUPS.some((cup) => url === ASSETS + cup)), []);
    check(
      "the redrawn Platinums from fix-cup-platinum-icons.ts",
      Object.fromEntries(platinums.filter(([slug]) => REDRAWN[slug])),
      Object.fromEntries(Object.entries(REDRAWN).map(([slug, file]) => [slug, ASSETS + file]))
    );
    const requiem = real.find((list) => list.game.slug === "resident-evil-requiem")!;
    check(
      "Requiem's The Final Puzzle comes last with its icon",
      shape(requiem.achievements.slice(-1)),
      [{ title: "The Final Puzzle", description: "Let the sweet pair hear the voice.", tier: SILVER, iconUrl: `${ASSETS}resident-evil-requiem/the-final-puzzle-c7033c4b.webp` }]
    );
    check(
      "Requiem's other trophies carry Steam's icons",
      requiem.achievements.filter((item) => item.tier !== PLATINUM && item.title !== "The Final Puzzle" && item.iconUrl?.startsWith("https://shared.fastly.steamstatic.com/community_assets/images/apps/3764200/")).length,
      49
    );
  }

  // The dry run with --skip-url-check on a catalog with only platforms: every game missing, nothing crashes, no network
  {
    await resetDatabase();
    await seedPlatforms(prisma, true);
    const realFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched++;
      throw new Error("no network in checks");
    }) as typeof fetch;
    try {
      const result = await importAchievementLists(prisma, real, { urlCheck: parseArgs(["--skip-url-check"]).urlCheck, log: quiet });
      check("offline dry run: every list's game is missing", result.entries.filter((entry) => entry.status === "missing game").length, real.length);
      check("and the run fails without touching the network", [result.failed, fetched], [true, 0]);
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  // Applied onto stand-in Games with the data's slugs and IGDB ids
  {
    const releases = new Map<string, string[]>();
    for (const slug of Object.keys(REAL)) {
      const igdbId = real.find((list) => list.game.slug === slug)!.game.igdbId ?? null;
      const made = await game(slug, TITLES[slug] ?? slug, igdbId, ["switch", "ps5"]);
      releases.set(made.game.id, ids(made.releases));
    }
    // Task 5 names IGDB's "Watch Dogs: Bad Blood" without the game's title
    const watchDogs = await prisma.game.findUniqueOrThrow({ where: { slug: "watch-dogs" } });
    await findOrCreateDlc(prisma, { gameId: watchDogs.id, name: "Watch Dogs: Bad Blood", type: DLCType.DLC });

    const result = await importAchievementLists(prisma, real, { apply: true, urlCheck: okUrls, log: quiet });
    check("every real list applies", [result.failed, result.entries.filter((entry) => entry.status === "created").length], [false, real.length]);
    let mismatched = 0;
    for (const list of real) {
      const gameRow = await prisma.game.findUniqueOrThrow({ where: { slug: list.game.slug } });
      const set = await listOf(gameRow.id, list.title);
      const same =
        JSON.stringify(shape(set.achievements)) === JSON.stringify(list.achievements) &&
        set.countsTowardTrophy === list.countsTowardTrophy &&
        set.type === list.type &&
        set.dlc?.name === list.dlc?.name &&
        JSON.stringify(ids(set.releases)) === JSON.stringify(releases.get(gameRow.id));
      if (!same) {
        mismatched++;
        console.log(`       ${list.game.slug}: ${list.title} differs from its data`);
      }
    }
    check("each list in the database matches its data, linked to every Release", mismatched, 0);
    check("Bad Blood reuses Task 5's row", await prisma.dLC.count({ where: { gameId: watchDogs.id } }), 1);
    const again = await importAchievementLists(prisma, real, { apply: true, urlCheck: okUrls, log: quiet });
    check("a second real apply changes nothing", again.totals, { lists: 0, created: 0, updated: 0, deleted: 0, settled: 0 });
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await finish();
}
