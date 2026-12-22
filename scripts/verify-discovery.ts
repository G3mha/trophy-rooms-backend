/**
 * Check global search, autocomplete, leaderboards, the activity feeds and
 * profile showcases: that they find and rank what they should, and leak
 * nothing private (another user's private custom list, run notes, copies).
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-discovery.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, AchievementTier, ProductFormat, Region, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

await resetDatabase();

const game = await prisma.game.create({ data: { title: "Zelda Wind", slug: "zelda-wind", searchTitle: "zeldawind", firstReleaseDate: new Date("2003-03-24T00:00:00Z") } });
const other = await prisma.game.create({ data: { title: "Mario Sunshine", slug: "mario-sunshine", searchTitle: "mariosunshine" } });
const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true } });
const special = await prisma.edition.create({ data: { gameId: game.id, name: "Wanderer Edition", slug: "wanderer" } });
const otherEdition = await prisma.edition.create({ data: { gameId: other.id, name: "Standard", slug: "standard", isDefault: true } });
const gc = await prisma.platform.create({ data: { name: "GameCube", slug: "gamecube" } });
const release = await prisma.release.create({ data: { editionId: edition.id, platformId: gc.id } });
const specialRelease = await prisma.release.create({ data: { editionId: special.id, platformId: gc.id } });
const otherRelease = await prisma.release.create({ data: { editionId: otherEdition.id, platformId: gc.id } });
await prisma.dLC.create({ data: { gameId: game.id, name: "Tower of Gales", slug: "tower" } });
const product = await prisma.product.create({
  data: { name: "Zelda Wind Waker disc", platformId: gc.id, format: ProductFormat.DISC, region: Region.NORTH_AMERICA, serial: "DL-DOL-GZLE-USA", releases: { connect: { id: release.id } } },
});

const alice = await prisma.user.create({ data: { profile: { create: { supabaseId: "d-alice", name: "Alice" } } } });
const bob = await prisma.user.create({ data: { profile: { create: { supabaseId: "d-bob", name: "Bob" } } } });

const makeSet = (title: string, visibility: AchievementSetVisibility, createdByUserId: string | null, achievement: string, type = AchievementSetType.CUSTOM) =>
  prisma.achievementSet.create({
    data: { title, type, visibility, gameId: game.id, createdByUserId, achievements: { create: { title: achievement } } },
    include: { achievements: true },
  });
await makeSet("Official", AchievementSetVisibility.PUBLIC, null, "Zephyr official", AchievementSetType.OFFICIAL);
const privateSet = await makeSet("Alice private", AchievementSetVisibility.PRIVATE, alice.id, "Zephyr secret");
const publicSet = await makeSet("Alice public", AchievementSetVisibility.PUBLIC, alice.id, "Zephyr shared");

// Alice: two trophies and a run with notes. Bob: one trophy.
const runs = {
  aliceZelda: await prisma.run.create({ data: { userId: alice.id, releaseId: release.id, status: RunStatus.COMPLETED, notes: "SECRET NOTE", finishedAt: new Date(), achievements: { create: [{ achievementId: privateSet.achievements[0].id }, { achievementId: publicSet.achievements[0].id }] } } }),
  aliceMario: await prisma.run.create({ data: { userId: alice.id, releaseId: otherRelease.id, status: RunStatus.COMPLETED } }),
  bobZelda: await prisma.run.create({ data: { userId: bob.id, releaseId: release.id, status: RunStatus.PLAYING, notes: "BOB NOTE" } }),
  bobBacklog: await prisma.run.create({ data: { userId: bob.id, releaseId: otherRelease.id, status: RunStatus.BACKLOG } }),
};
const aliceTrophy = await prisma.trophy.create({ data: { userId: alice.id, releaseId: release.id, runId: runs.aliceZelda.id } });
await prisma.trophy.create({ data: { userId: alice.id, releaseId: otherRelease.id, runId: runs.aliceMario.id } });
await prisma.trophy.create({ data: { userId: bob.id, releaseId: release.id, runId: runs.bobZelda.id } });

console.log("globalSearch");
const SEARCH = `query($q: String!) { globalSearch(query: $q) { totalCount items { type id title subtitle } } }`;
type Search = { globalSearch: { totalCount: number; items: { type: string; id: string; title: string }[] } };
const search = async (q: string) => (await run<Search>(null, SEARCH, { q })).globalSearch.items.map((i) => `${i.type}:${i.id}`);
check("finds a product by serial", await search("GZLE"), [`PRODUCT:${product.id}`]);
check("finds a game by title", (await search("mario sunshine")).includes(`GAME:${other.id}`), true);
check("finds a release by its edition name", (await search("wanderer")).includes(`RELEASE:${specialRelease.id}`), true);
check("finds a DLC by name", (await search("tower of gales")).some((i) => i.startsWith("DLC:")), true);
check("a one-letter query finds nothing", await search("z"), []);
check("an exact serial in any case finds the product", await search("dl-dol-gzle-usa"), [`PRODUCT:${product.id}`]);
const slugs = async (q: string) =>
  (await run<{ globalSearch: { items: { type: string; gameSlug: string | null }[] } }>(null, `query($q: String!) { globalSearch(query: $q) { items { type gameSlug } } }`, { q }))
    .globalSearch.items.map((i) => `${i.type}:${i.gameSlug}`);
check("game, release and DLC hits carry their game's slug", [...(await slugs("mario sunshine")), ...(await slugs("wanderer")), ...(await slugs("tower of gales"))].filter((i) => !i.startsWith("PRODUCT")).sort(), ["DLC:zelda-wind", "GAME:mario-sunshine", "RELEASE:zelda-wind"]);
const facets = async (q: string) =>
  (await run<{ globalSearch: { items: { type: string; releaseYear: number | null; platformSlugs: string[] }[] } }>(null, `query($q: String!) { globalSearch(query: $q) { items { type releaseYear platformSlugs } } }`, { q }))
    .globalSearch.items.map((i) => [i.type, i.releaseYear, i.platformSlugs]);
check("a game hit carries its year and platforms", (await facets("zelda wind")).filter((i) => i[0] === "GAME"), [["GAME", 2003, ["gamecube"]]]);
check("a release hit carries the game's year and its platform", await facets("wanderer"), [["RELEASE", 2003, ["gamecube"]]]);
check("a DLC hit has no year and no platforms", await facets("tower of gales"), [["DLC", null, []]]);
check("a product hit names no game", await slugs("GZLE"), ["PRODUCT:null"]);

// More fuzzy game matches than the limit must not push out the other types
await prisma.game.createMany({
  data: Array.from({ length: 12 }, (_, i) => ({ title: `Windfall Ruins ${i}`, slug: `windfall-${i}`, searchTitle: `windfallruins${i}` })),
});
const windEdition = await prisma.edition.create({ data: { gameId: other.id, name: "Windfall Edition", slug: "windfall" } });
const windRelease = await prisma.release.create({ data: { editionId: windEdition.id, platformId: gc.id } });
const windDlc = await prisma.dLC.create({ data: { gameId: other.id, name: "Windfall Pack", slug: "windfall-pack" } });
const windProduct = await prisma.product.create({
  data: { name: "Windfall disc", platformId: gc.id, format: ProductFormat.DISC, region: Region.NORTH_AMERICA, releases: { connect: { id: windRelease.id } } },
});
const crowded = (await run<Search>(null, `query($q: String!) { globalSearch(query: $q, limit: 8) { totalCount items { type id title } } }`, { q: "windfall" })).globalSearch;
const kinds = crowded.items.map((i) => i.type);
check("a crowded search keeps a release, a DLC and a product", [`RELEASE:${windRelease.id}`, `DLC:${windDlc.id}`, `PRODUCT:${windProduct.id}`].every((id) => crowded.items.some((i) => `${i.type}:${i.id}` === id)), true);
check("a crowded search still lists games, within the limit", [kinds.includes("GAME"), crowded.items.length <= 8], [true, true]);
check("totalCount is what came back", crowded.totalCount, crowded.items.length);
// Three or more of every type: four rounded-up quotas of 3 would make 12
for (let i = 2; i <= 3; i++) {
  const extraEdition = await prisma.edition.create({ data: { gameId: other.id, name: `Windfall Edition ${i}`, slug: `windfall-${i}` } });
  const extraRelease = await prisma.release.create({ data: { editionId: extraEdition.id, platformId: gc.id } });
  await prisma.dLC.create({ data: { gameId: other.id, name: `Windfall Pack ${i}`, slug: `windfall-pack-${i}` } });
  await prisma.product.create({
    data: { name: `Windfall disc ${i}`, platformId: gc.id, format: ProductFormat.DISC, region: Region.NORTH_AMERICA, releases: { connect: { id: extraRelease.id } } },
  });
}
const ten = (await run<Search>(null, `query($q: String!) { globalSearch(query: $q, limit: 10) { totalCount items { type id } } }`, { q: "windfall" })).globalSearch;
check("limit 10 with four full types returns 10, all four types", [ten.items.length, ten.totalCount, [...new Set(ten.items.map((i) => i.type))].sort()], [10, 10, ["DLC", "GAME", "PRODUCT", "RELEASE"]]);

console.log("autocomplete");
const AUTO = `query($q: String!) { autocompleteAchievements(query: $q) { id title } }`;
type Auto = { autocompleteAchievements: { id: string; title: string }[] };
const titles = async (viewer: typeof alice | null) => (await run<Auto>(viewer, AUTO, { q: "zephyr" })).autocompleteAchievements.map((a) => a.title).sort();
check("a stranger sees official and public, not private", await titles(bob), ["Zephyr official", "Zephyr shared"]);
check("signed out sees the same", await titles(null), ["Zephyr official", "Zephyr shared"]);
const mixed = await run<{ autocomplete: { type: string; title: string; gameSlug: string }[] }>(bob, `query { autocomplete(query: "zephyr") { type title gameSlug } }`);
check("universal autocomplete hides it too", mixed.autocomplete.some((i) => i.title === "Zephyr secret"), false);
check("achievement hits carry their game's slug", [...new Set(mixed.autocomplete.map((i) => i.gameSlug))], ["zelda-wind"]);
const games = await run<{ autocompleteGames: { slug: string }[]; autocomplete: { type: string; gameSlug: string }[] }>(
  null,
  `query { autocompleteGames(query: "mario sunshine") { slug } autocomplete(query: "mario sunshine") { type gameSlug } }`
);
check("game autocomplete hits carry their slug", [games.autocompleteGames[0]?.slug, games.autocomplete.find((i) => i.type === "GAME")?.gameSlug], ["mario-sunshine", "mario-sunshine"]);

console.log("leaderboards");
const BOARD = `query { leaderboardByTrophies { rank userId userName value secondaryValue } leaderboardByGamesPlayed { userId value } leaderboardByAchievements { userId value } }`;
const board = await run<Record<string, { rank: number; userId: string; userName: string; value: number; secondaryValue: number }[]>>(null, BOARD);
check("trophies are counted per user", board.leaderboardByTrophies.map((e) => [e.userName, e.value, e.rank]), [["Alice", 2, 1], ["Bob", 1, 2]]);
check("games played counts runs, not backlog entries", board.leaderboardByGamesPlayed.map((e) => [e.userId, e.value]), [[alice.id, 2], [bob.id, 1]]);
check("achievements count only public lists", board.leaderboardByAchievements.map((e) => [e.userId, e.value]), [[alice.id, 1]]);
// A Platinum ticked by a script is derived, never earned by a tick
const platinum = await prisma.achievement.create({ data: { title: "Platinum", tier: AchievementTier.PLATINUM, achievementSetId: publicSet.id } });
await prisma.runAchievement.create({ data: { runId: runs.aliceZelda.id, achievementId: platinum.id } });
const withPlatinum = await run<{ leaderboardByAchievements: { userId: string; value: number }[]; user: { achievementCount: number } }>(
  null,
  `query($id: ID!) { leaderboardByAchievements { userId value } user(id: $id) { achievementCount } }`,
  { id: alice.id }
);
check(
  "achievements leave out a ticked Platinum, like User.achievementCount",
  [withPlatinum.leaderboardByAchievements.map((e) => [e.userId, e.value]), withPlatinum.user.achievementCount],
  [[[alice.id, 1]], 1]
);
await prisma.runAchievement.delete({ where: { runId_achievementId: { runId: runs.aliceZelda.id, achievementId: platinum.id } } });

console.log("fastestCompletions");
// Alice's Zelda run was ticked 5 hours before her trophy, Bob's 90 minutes
// before. Alice's Mario trophy has a run with no ticks and is skipped.
const at = (iso: string) => new Date(iso);
await prisma.runAchievement.updateMany({ where: { runId: runs.aliceZelda.id }, data: { earnedAt: at("2026-01-01T10:00:00Z") } });
await prisma.trophy.update({ where: { id: aliceTrophy.id }, data: { earnedAt: at("2026-01-01T15:00:00Z") } });
await prisma.runAchievement.create({ data: { runId: runs.bobZelda.id, achievementId: publicSet.achievements[0].id, earnedAt: at("2026-02-01T10:00:00Z") } });
await prisma.trophy.updateMany({ where: { userId: bob.id, releaseId: release.id }, data: { earnedAt: at("2026-02-01T11:30:00Z") } });
const fastest = await run<{ fastestCompletions: { rank: number; userName: string; gameSlug: string; gameTitle: string; platformSlug: string; completionTimeHours: number }[] }>(
  null,
  `query($limit: Int) { fastestCompletions(limit: $limit) { rank userName gameSlug gameTitle platformSlug completionTimeHours } }`,
  { limit: 10 }
);
check(
  "fastest first, in hours, skipping runs with no ticks",
  fastest.fastestCompletions.map((e) => [e.rank, e.userName, e.gameSlug, e.gameTitle, e.platformSlug, e.completionTimeHours]),
  [[1, "Bob", "zelda-wind", "Zelda Wind", "gamecube", 1.5], [2, "Alice", "zelda-wind", "Zelda Wind", "gamecube", 5]]
);

console.log("activity");
const FEED = `query { activityFeed { id type userName gameSlug gameTitle platformSlug runStatus } recentTrophyActivity { userName gameTitle } recentRunActivity { userName gameTitle runStatus } }`;
type Feed = { activityFeed: { id: string; type: string; userName: string; gameSlug: string; runStatus: string | null }[]; recentTrophyActivity: unknown[]; recentRunActivity: { runStatus: string }[] };
const feedResult = await run<Feed>(bob, FEED);
const trophies = feedResult.activityFeed.filter((e) => e.type === "TROPHY");
const runEntries = feedResult.activityFeed.filter((e) => e.type === "RUN");
check("the feed lists the trophies", trophies.length, 3);
check("the feed lists a started event per run and a completed event for the dated finish, not the backlog", runEntries.map((e) => e.runStatus).sort(), ["COMPLETED", "PLAYING", "PLAYING", "PLAYING"]);
check("trophy activity has the same trophies", feedResult.recentTrophyActivity.length, 3);
check("feed entries carry their game's slug", [...new Set(feedResult.activityFeed.map((e) => e.gameSlug))].sort(), ["mario-sunshine", "zelda-wind"]);
check("run activity leaves the backlog out", feedResult.recentRunActivity.length, 4);
const raw = JSON.stringify(feedResult);
check("no run notes in the feed", raw.includes("SECRET NOTE") || raw.includes("BOB NOTE"), false);
const feedFields = (await run<{ __type: { fields: { name: string }[] } }>(null, `{ __type(name: "ActivityEntry") { fields { name } } }`)).__type.fields.map((f) => f.name);
check("the feed entry has no notes or copy field", feedFields.filter((n) => /notes|copy/i.test(n)), []);

// Feed events are dated by when they happened, never by the run's last edit
const oldRun = await prisma.run.create({ data: { userId: bob.id, releaseId: release.id, status: RunStatus.PAUSED, createdAt: at("2025-01-01T00:00:00Z"), notes: "old" } });
const doneRun = await prisma.run.create({ data: { userId: bob.id, releaseId: otherRelease.id, status: RunStatus.COMPLETED, createdAt: at("2025-02-01T00:00:00Z"), completedAt: at("2025-02-10T00:00:00Z"), finishedAt: at("2025-02-09T00:00:00Z") } });
const finishedRun = await prisma.run.create({ data: { userId: bob.id, releaseId: otherRelease.id, status: RunStatus.COMPLETED, createdAt: at("2025-03-01T00:00:00Z"), finishedAt: at("2025-03-05T00:00:00Z") } });
await prisma.run.update({ where: { id: oldRun.id }, data: { notes: "edited privately just now" } });
const ACT = `query { activityFeed(limit: 100) { id happenedAt runStatus } recentRunActivity(limit: 50) { id } }`;
const act = await run<{ activityFeed: { id: string; happenedAt: string; runStatus: string | null }[]; recentRunActivity: { id: string }[] }>(bob, ACT);
const byId = (id: string) => act.activityFeed.find((e) => e.id === id);
check("editing a private note leaves the run's started event at its createdAt", byId(`run-${oldRun.id}-started`)?.happenedAt, "2025-01-01T00:00:00.000Z");
check("and does not move it to the top of the feed", act.activityFeed[0].id === `run-${oldRun.id}-started`, false);
check("a paused run has no completed event", byId(`run-${oldRun.id}-completed`), undefined);
check("a completed run gets a started event at createdAt", byId(`run-${doneRun.id}-started`)?.happenedAt, "2025-02-01T00:00:00.000Z");
check("and a completed event at completedAt, not finishedAt", [byId(`run-${doneRun.id}-completed`)?.happenedAt, byId(`run-${doneRun.id}-completed`)?.runStatus], ["2025-02-10T00:00:00.000Z", "COMPLETED"]);
check("a completed event falls back to finishedAt", byId(`run-${finishedRun.id}-completed`)?.happenedAt, "2025-03-05T00:00:00.000Z");
check("a completed run with no dates has no completed event", byId(`run-${runs.aliceMario.id}-completed`), undefined);
check("a backlog run has no events", act.activityFeed.filter((e) => e.id.startsWith(`run-${runs.bobBacklog.id}-`)).length, 0);
const times = act.activityFeed.map((e) => new Date(e.happenedAt).getTime());
check("the feed is newest first", times, [...times].sort((a, b) => b - a));
check("event ids are unique", new Set(act.activityFeed.map((e) => e.id)).size, act.activityFeed.length);
check("recentRunActivity uses the same events", act.recentRunActivity.every((e) => /^run-.+-(started|completed)$/.test(e.id)), true);
await prisma.run.deleteMany({ where: { id: { in: [oldRun.id, doneRun.id, finishedRun.id] } } });

console.log("showcase");
const SHOW = `query($id: ID!, $list: ShowcaseList!) { user(id: $id) { showcase(list: $list) { id } } }`;
const SET = `mutation($list: ShowcaseList!, $ids: [ID!]!) { setProfileShowcase(list: $list, gameIds: $ids) { success } }`;
const showcase = async (list: string) => (await run<{ user: { showcase: { id: string }[] } }>(null, SHOW, { id: alice.id, list })).user.showcase.map((g) => g.id);
await run(alice, SET, { list: "PLATINUMS", ids: [other.id, game.id] });
check("PLATINUMS keeps the chosen order", await showcase("PLATINUMS"), [other.id, game.id]);
await prisma.trophy.delete({ where: { id: aliceTrophy.id } });
check("PLATINUMS drops a game whose only trophy is gone", await showcase("PLATINUMS"), [other.id]);
check("COLLECTION is empty without a copy", await showcase("COLLECTION"), []);
await prisma.copy.create({ data: { userId: alice.id, productId: product.id } });
await run(alice, SET, { list: "COLLECTION", ids: [game.id] });
check("COLLECTION lists a game with a copy of its product", await showcase("COLLECTION"), [game.id]);

await finish();
