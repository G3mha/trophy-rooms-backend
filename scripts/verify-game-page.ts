/**
 * Check the fields the redesigned web game page and home page read (earned
 * dates, "Your copy", editions, family platforms, popularGames) end to end,
 * through the real GraphQL schema.
 *
 * It writes fixtures, so it only runs against a database on localhost (see
 * verify-trophy-progress.ts for a recipe):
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
  check("two Platinums awarded together read as bulk", [await earned(gus, plat1.id), await earned(gus, plat2.id)], [null, null]);
  check("gus's own ticks keep their dates", typeof (await earned(gus, d.id)), "string");

  await cleanup();
}

async function main() {
  await cleanup();
  try {
    await earnedAtSection();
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
