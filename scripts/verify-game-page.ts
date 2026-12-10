/**
 * Check the fields the redesigned web game page and home page read (earned
 * dates, "Your copy", editions, family platforms, popularGames) end to end,
 * through the real GraphQL schema.
 *
 * It writes fixtures, so it only runs against a database on localhost, and
 * the popularGames checks expect exact lists, so that database must start
 * empty (see verify-trophy-progress.ts for a recipe):
 *
 *   npx tsx scripts/verify-game-page.ts
 *
 * Exits non-zero if any check fails. Every section deletes its own fixtures,
 * so the next one starts from an empty database and the script can be rerun.
 */

import assert from "node:assert/strict";
import {
  AchievementSetType,
  AchievementSetVisibility,
  AchievementTier,
  type User,
} from "@prisma/client";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !LOCAL_HOSTS.has(new URL(databaseUrl).hostname)) {
  console.error("Set DATABASE_URL to a disposable database on localhost. This script writes fixtures.");
  process.exit(1);
}

// context.ts resolves SUPABASE_URL and SUPABASE_SECRET_KEY at import. No
// token is verified here.
process.env.SUPABASE_URL ??= "http://127.0.0.1.invalid";
process.env.SUPABASE_SECRET_KEY ??= "unused";

const { graphql } = await import("graphql");
const { schema } = await import("../src/schema/index.js");
const { prisma } = await import("../src/lib/prisma.js");

const PREFIX = "verify-gp-";
const failures: string[] = [];
let passed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  try {
    assert.deepStrictEqual(actual, expected);
    passed++;
    console.log(`  PASS ${name}`);
  } catch {
    failures.push(name);
    console.log(`  FAIL ${name}`);
    console.log(`       expected ${JSON.stringify(expected)}`);
    console.log(`       actual   ${JSON.stringify(actual)}`);
  }
}

async function run<T>(user: User | null, source: string, variables?: Record<string, unknown>) {
  const result = await graphql({
    schema,
    source,
    variableValues: variables,
    contextValue: { prisma, user, authUserId: null },
  });
  if (result.errors?.length) {
    throw new Error(result.errors.map((error) => error.message).join("\n"));
  }
  // graphql-js builds null-prototype objects, which deepStrictEqual rejects
  return JSON.parse(JSON.stringify(result.data)) as T;
}

async function mark(user: User, achievementId: string) {
  const data = await run<{ markAchievementComplete: { success: boolean } }>(
    user,
    `mutation ($id: ID!) { markAchievementComplete(achievementId: $id) { success } }`,
    { id: achievementId }
  );
  assert.ok(data.markAchievementComplete.success, `mark ${achievementId} failed`);
}

const makeUser = (name: string) =>
  prisma.user.create({
    data: { supabaseId: `${PREFIX}${name}`, email: `${name}@verify-gp.invalid`, name },
  });

const makePlatform = (name: string) =>
  prisma.platform.create({ data: { name: `Verify GP ${name}`, slug: `${PREFIX}${name}` } });

async function cleanup() {
  await prisma.bundle.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.gameVersion.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.gameFamily.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.platform.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.user.deleteMany({ where: { supabaseId: { startsWith: PREFIX } } });
}

async function earnedAtSection() {
  console.log("earnedAt");

  const platform = await makePlatform("earned");
  const family = await prisma.gameFamily.create({ data: { title: "Verify GP Earned", slug: `${PREFIX}earned` } });
  const game = await prisma.game.create({ data: { gameFamilyId: family.id, platformId: platform.id } });
  const makeSet = (title: string, type: AchievementSetType, regular: string[]) =>
    prisma.achievementSet.create({
      data: {
        title,
        type,
        visibility: AchievementSetVisibility.PUBLIC,
        gameFamilyId: family.id,
        achievements: {
          create: [
            ...regular.map((name) => ({ title: name })),
            { title: `${title} Platinum`, tier: AchievementTier.PLATINUM },
          ],
        },
      },
      include: { achievements: { orderBy: { title: "asc" } } },
    });
  // Two lists that count, each with its own Platinum
  const official = await makeSet("Official", AchievementSetType.OFFICIAL, ["A", "B", "C"]);
  const second = await makeSet("Second", AchievementSetType.COMPLETIONIST, ["D"]);
  const byTitle = (title: string) => {
    const found = [...official.achievements, ...second.achievements].find((a) => a.title === title);
    assert.ok(found, title);
    return found;
  };
  const [a, b, c, d] = [byTitle("A"), byTitle("B"), byTitle("C"), byTitle("D")];
  const plat1 = byTitle("Official Platinum");
  const plat2 = byTitle("Second Platinum");

  const [ana, ben, gus] = (await Promise.all(["ana", "ben", "gus"].map(makeUser))) as [User, User, User];

  await mark(ana, a.id);
  const aTick = (
    await prisma.userAchievement.findUniqueOrThrow({
      where: { userId_achievementId: { userId: ana.id, achievementId: a.id } },
    })
  ).createdAt;
  // What an import writes: many completions at one instant
  const importedAt = new Date("2025-06-01T12:00:00Z");
  await prisma.userAchievement.createMany({
    data: [b, c].map((achievement) => ({ userId: ana.id, achievementId: achievement.id, createdAt: importedAt })),
  });
  await mark(ben, d.id);
  // Finishing both lists awards both Platinums in one createMany
  for (const achievement of [a, b, c, d]) await mark(gus, achievement.id);

  const earned = async (user: User | null, achievementId: string) => {
    const data = await run<{ game: { achievementSets: { achievements: { id: string; earnedAt: string | null }[] }[] } }>(
      user,
      `query ($id: ID!) { game(id: $id) { achievementSets { achievements { id earnedAt } } } }`,
      { id: game.id }
    );
    const found = data.game.achievementSets.flatMap((set) => set.achievements).find((x) => x.id === achievementId);
    assert.ok(found, achievementId);
    return found.earnedAt;
  };

  check("earnedAt is ana's own tick time", await earned(ana, a.id), aTick.toISOString());
  check("bulk-imported completions have no date", [await earned(ana, b.id), await earned(ana, c.id)], [null, null]);
  check("ben's tick does not show on ana's page", await earned(ana, d.id), null);
  check("ben's own tick has his date", typeof (await earned(ben, d.id)), "string");
  check("unearned has no date", await earned(ben, a.id), null);
  check("signed out has no date", await earned(null, a.id), null);
  // Without the rows, a null earnedAt below would only mean "not earned"
  check(
    "finishing both lists awarded both Platinums",
    await prisma.userAchievement.count({ where: { userId: gus.id, achievementId: { in: [plat1.id, plat2.id] } } }),
    2
  );
  check("two Platinums awarded together read as bulk", [await earned(gus, plat1.id), await earned(gus, plat2.id)], [null, null]);
  check("gus's own ticks keep their dates", typeof (await earned(gus, d.id)), "string");

  await cleanup();
}

type Copy = {
  platform: { id: string } | null;
  isDigital: boolean | null;
  firstPlayedOn: string | null;
  lastTrophyAt: string | null;
} | null;

async function myCopySection() {
  console.log("myCopy, editions and family platforms");

  const [p1, p2] = await Promise.all([makePlatform("copy-1"), makePlatform("copy-2")]);
  const family = await prisma.gameFamily.create({ data: { title: "Verify GP Copy", slug: `${PREFIX}copy` } });
  const g1 = await prisma.game.create({ data: { gameFamilyId: family.id, platformId: p1.id } });
  const g2 = await prisma.game.create({ data: { gameFamilyId: family.id, platformId: p2.id } });
  // A compilation released on both platforms that contains the family
  const bundle = await prisma.bundle.create({
    data: {
      name: "Verify GP Compilation",
      slug: `${PREFIX}compilation`,
      type: "COLLECTION",
      platforms: { connect: [{ id: p1.id }, { id: p2.id }] },
      gameFamilies: { connect: { id: family.id } },
    },
  });
  await prisma.gameVersion.create({
    data: { name: "Deluxe Edition", slug: `${PREFIX}deluxe`, games: { connect: { id: g1.id } } },
  });
  await prisma.gameVersion.create({
    data: { name: "Standard", slug: `${PREFIX}standard`, isDefault: true, games: { connect: { id: g1.id } } },
  });
  const set = await prisma.achievementSet.create({
    data: {
      title: "Official",
      type: AchievementSetType.OFFICIAL,
      visibility: AchievementSetVisibility.PUBLIC,
      gameFamilyId: family.id,
      achievements: { create: ["A", "B", "C", "D", "E"].map((title) => ({ title })) },
    },
    include: { achievements: { orderBy: { title: "asc" } } },
  });
  const [a, b, c, d, e] = set.achievements as [(typeof set.achievements)[number], ...(typeof set.achievements)[number][]];

  const [ana, ben, cal, dee, eve, fay, hal, ivy, jo, kit] = (await Promise.all(
    ["ana", "ben", "cal", "dee", "eve", "fay", "hal", "ivy", "jo", "kit"].map(makeUser)
  )) as [User, User, User, User, User, User, User, User, User, User];
  const inLibrary = (user: User, gameId: string, platformId?: string) =>
    prisma.userGame.create({ data: { userId: user.id, gameId, platformId, status: "PLAYING" } });
  await inLibrary(ana, g1.id, p2.id);
  await Promise.all([inLibrary(cal, g1.id), inLibrary(eve, g1.id), inLibrary(fay, g1.id), inLibrary(hal, g1.id), inLibrary(hal, g2.id)]);

  await prisma.collectionItem.createMany({
    data: [
      // No platform recorded on the item: the compilation's platforms decide
      { userId: ana.id, bundleId: bundle.id, hasDisc: true },
      { userId: ana.id, gameId: g1.id, platformId: p1.id, isDigital: true },
      { userId: cal.id, gameId: g1.id, platformId: p1.id, isDigital: true },
      // Collection only, no library entry. dee's item says she plays it on P2
      { userId: dee.id, gameId: g1.id, platformId: p2.id },
      { userId: jo.id, bundleId: bundle.id, hasDisc: true },
      { userId: kit.id, bundleId: bundle.id, platformId: p1.id, hasDisc: true },
      // hal's cart is the P1 release, so it isn't a copy of his P2 game
      { userId: hal.id, bundleId: bundle.id, platformId: p1.id, hasDisc: true },
    ],
  });
  await prisma.playSession.createMany({
    data: [
      { userId: ana.id, gameId: g1.id, playedOn: new Date("2026-03-05"), minutes: 30 },
      { userId: ana.id, gameId: g1.id, playedOn: new Date("2026-01-20"), minutes: 45 },
    ],
  });

  await mark(ana, a!.id);
  await mark(ana, b!.id);
  const latestTick = (
    await prisma.userAchievement.findUniqueOrThrow({
      where: { userId_achievementId: { userId: ana.id, achievementId: b!.id } },
    })
  ).createdAt;
  // An import newer than her last tick still isn't a trophy date
  const importedAt = new Date(Date.now() + 60_000);
  await prisma.userAchievement.createMany({
    data: [c!.id, d!.id].map((achievementId) => ({ userId: ana.id, achievementId, createdAt: importedAt })),
  });
  await mark(ben, e!.id);
  await prisma.userAchievement.createMany({
    data: [a!.id, b!.id].map((achievementId) => ({ userId: fay.id, achievementId, createdAt: importedAt })),
  });

  const copy = async (user: User | null, gameId: string) =>
    (
      await run<{ game: { myCopy: Copy } }>(
        user,
        `query ($id: ID!) { game(id: $id) { myCopy { platform { id } isDigital firstPlayedOn lastTrophyAt } } }`,
        { id: gameId }
      )
    ).game.myCopy;

  check("signed out has no copy", await copy(null, g1.id), null);
  check("no library entry and nothing owned, no copy", await copy(ivy, g1.id), null);
  check("owned without a library entry is a copy", (await copy(dee, g1.id))?.isDigital, false);
  check("a collection-only copy is on the item's platform", (await copy(dee, g1.id))?.platform?.id, p2.id);
  check("an item without a platform falls back to the game's", (await copy(jo, g1.id))?.platform?.id, p1.id);
  check("a collection-only cart for another platform is not a copy", await copy(kit, g2.id), null);
  check("platform is where ana plays it", (await copy(ana, g1.id))?.platform?.id, p2.id);
  check("no platform set", (await copy(eve, g1.id))?.platform, null);
  check("a physical compilation makes it physical", (await copy(ana, g1.id))?.isDigital, false);
  check("digital only", (await copy(cal, g1.id))?.isDigital, true);
  check("no collection item", (await copy(eve, g1.id))?.isDigital, null);
  check("a compilation cart for another platform is not a copy", (await copy(hal, g2.id))?.isDigital, null);
  check("a compilation cart for this platform is a copy", (await copy(hal, g1.id))?.isDigital, false);
  check("first played is the earliest session", (await copy(ana, g1.id))?.firstPlayedOn, "2026-01-20T00:00:00.000Z");
  check("never played", (await copy(cal, g1.id))?.firstPlayedOn, null);
  check("last trophy is ana's latest own tick", (await copy(ana, g1.id))?.lastTrophyAt, latestTick.toISOString());
  check("bulk rows don't count as last trophy", (await copy(fay, g1.id))?.lastTrophyAt, null);
  check("no trophies, no last trophy", (await copy(eve, g1.id))?.lastTrophyAt, null);

  const page = await run<{
    game: { versions: { name: string }[]; gameFamily: { platforms: { slug: string }[] } };
  }>(null, `query ($id: ID!) { game(id: $id) { versions { name } gameFamily { platforms { slug } } } }`, {
    id: g1.id,
  });
  check("editions reachable", page.game.versions.map((v) => v.name), ["Standard", "Deluxe Edition"]);
  check("family platforms reachable", page.game.gameFamily.platforms.map((p) => p.slug).sort(), [p1.slug, p2.slug].sort());

  await cleanup();
}

async function popularGamesSection() {
  console.log("popularGames");

  const popular = async (limit: number) =>
    (await run<{ popularGames: { id: string }[] }>(null, `query ($limit: Int) { popularGames(limit: $limit) { id } }`, { limit }))
      .popularGames.map((game) => game.id);

  check("an empty catalog returns nothing", await popular(6), []);

  const platform = await makePlatform("popular");
  const makeGame = async (name: string) => {
    const family = await prisma.gameFamily.create({ data: { title: `Verify GP ${name}`, slug: `${PREFIX}${name}` } });
    return prisma.game.create({ data: { gameFamilyId: family.id, platformId: platform.id } });
  };
  const [w1, w2, w3, w4, t1, t2, z] = await Promise.all(["w1", "w2", "w3", "w4", "t1", "t2", "z"].map(makeGame)) as [
    Awaited<ReturnType<typeof makeGame>>,
    ...Awaited<ReturnType<typeof makeGame>>[],
  ];
  const users = await Promise.all(["u1", "u2", "u3", "u4", "u5"].map(makeUser));
  const day = 24 * 60 * 60 * 1000;
  const adds = (gameId: string, count: number, daysAgo: number) =>
    users.slice(0, count).map((user) => ({
      userId: user.id,
      gameId,
      status: "BACKLOG" as const,
      createdAt: new Date(Date.now() - daysAgo * day),
    }));
  // Second editions of W2 and T1 (Switch 2 next to Switch): one game on a shelf
  const otherPlatform = await makePlatform("popular-2");
  const edition = (of: { gameFamilyId: string | null }) =>
    prisma.game.create({ data: { gameFamilyId: of.gameFamilyId, platformId: otherPlatform.id } });
  const w2b = await edition(w2!);
  const t1b = await edition(t1!);
  await prisma.trophy.createMany({
    data: [
      { userId: users[0]!.id, gameId: t1!.id },
      { userId: users[1]!.id, gameId: t1!.id },
      { userId: users[0]!.id, gameId: t2!.id },
      { userId: users[0]!.id, gameId: t1b.id },
      { userId: users[1]!.id, gameId: t1b.id },
    ],
  });
  // Production starts here: trophies but no adds this week
  check("no adds this week: the games with the most trophies", await popular(6), [t1!.id, t2!.id]);

  // Created after W3, so its id sorts after W3's; only the later add can put it first
  const w5 = await makeGame("w5");
  await prisma.userGame.createMany({
    data: [
      ...adds(w2!.id, 3, 1),
      ...adds(w1.id, 2, 1),
      ...adds(w2b.id, 2, 1),
      ...adds(w3!.id, 1, 1),
      ...adds(w5.id, 1, 1 / 12),
      ...adds(w4!.id, 5, 8),
    ],
  });

  check("this week's adds first, most first", await popular(3), [w2!.id, w1.id, w5.id]);
  check("equal adds: the latest add first", (await popular(4)).slice(2), [w5.id, w3!.id]);
  check("topped up by trophies", await popular(6), [w2!.id, w1.id, w5.id, w3!.id, t1!.id, t2!.id]);
  check("one edition per game from this week", (await popular(24)).includes(w2b.id), false);
  check("one edition per game among filler", (await popular(24)).includes(t1b.id), false);
  check("adds from 8 days ago are not this week", (await popular(6)).includes(w4!.id), false);
  check("games without trophies are not filler", (await popular(24)).includes(z!.id), false);
  check("limit 0 is clamped to 1", await popular(0), [w2!.id]);

  // Enough games that an unclamped limit would return more than 24
  const extra = await Promise.all(Array.from({ length: 25 }, (_, index) => makeGame(`extra-${index}`)));
  await prisma.trophy.createMany({ data: extra.map((game) => ({ userId: users[0]!.id, gameId: game.id })) });
  check("limit above 24 is clamped to 24", (await popular(1000)).length, 24);

  await cleanup();
}

async function main() {
  await cleanup();
  try {
    await earnedAtSection();
    await myCopySection();
    await popularGamesSection();
  } finally {
    await cleanup();
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
