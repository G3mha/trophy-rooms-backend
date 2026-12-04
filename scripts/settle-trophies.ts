/**
 * Settle trophies for game families whose lists a script changed.
 *
 * The GraphQL mutations settle a family's trophies whenever a list or
 * achievement that counts is removed (src/lib/trophies.ts). Import and fix
 * scripts write through Prisma, so they skip that step. This runs the same
 * settleFamilyTrophies the scripts call, for the families given, or for every
 * family with a list when none are.
 *
 * A dry run settles each family inside a transaction, prints what changed and
 * rolls it back, so the report comes from the same code as --apply.
 *
 * Usage:
 *   npx tsx scripts/settle-trophies.ts                    # dry run, every family
 *   npx tsx scripts/settle-trophies.ts <slug> [<slug>...] # dry run, these families
 *   npx tsx scripts/settle-trophies.ts [<slug>...] --apply
 */

import { AchievementTier, PrismaClient, type Prisma } from "@prisma/client";
import { settleFamilyTrophies } from "../src/lib/trophies.js";

try {
  process.loadEnvFile?.();
} catch {
  // Ignore missing env file in deployed environments.
}

const prisma = new PrismaClient();

class RollBack extends Error {}

// Trophy and Platinum rows a settle can add or remove, as readable lines
async function snapshot(tx: Prisma.TransactionClient, gameFamilyId: string): Promise<Set<string>> {
  const [trophies, platinums] = await Promise.all([
    tx.trophy.findMany({
      where: { game: { gameFamilyId } },
      select: { userId: true, game: { select: { id: true, platform: { select: { name: true } } } } },
    }),
    tx.userAchievement.findMany({
      where: { achievement: { tier: AchievementTier.PLATINUM, achievementSet: { gameFamilyId } } },
      select: { userId: true, achievement: { select: { title: true, achievementSet: { select: { title: true } } } } },
    }),
  ]);
  return new Set([
    ...trophies.map((row) => `user ${row.userId}: trophy on ${row.game.platform?.name ?? "no platform"} (game ${row.game.id})`),
    ...platinums.map(
      (row) =>
        `user ${row.userId}: Platinum "${row.achievement.title}" in "${row.achievement.achievementSet.title}"`
    ),
  ]);
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const slugs = args.filter((arg) => arg !== "--apply");

  console.log("=== Settle Trophies ===\n");
  console.log(`Mode: ${apply ? "apply" : "dry run"}`);
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) console.log(`Database host: ${new URL(databaseUrl).host}`);
  console.log("");

  const families = await prisma.gameFamily.findMany({
    where: slugs.length > 0 ? { slug: { in: slugs } } : { achievementSets: { some: {} } },
    select: { id: true, slug: true, title: true },
    orderBy: { title: "asc" },
  });
  const missing = slugs.filter((slug) => !families.some((family) => family.slug === slug));
  if (missing.length > 0) throw new Error(`No game family with slug: ${missing.join(", ")}`);

  let changes = 0;
  for (const family of families) {
    const lines: string[] = [];
    try {
      await prisma.$transaction(
        async (tx) => {
          const before = await snapshot(tx, family.id);
          await settleFamilyTrophies(tx, family.id);
          const after = await snapshot(tx, family.id);
          for (const line of after) if (!before.has(line)) lines.push(`  + ${line}`);
          for (const line of before) if (!after.has(line)) lines.push(`  - ${line}`);
          if (!apply) throw new RollBack();
        },
        { timeout: 60_000 }
      );
    } catch (error) {
      if (!(error instanceof RollBack)) throw error;
    }

    if (lines.length > 0) {
      console.log(`${family.title} (${family.slug})`);
      for (const line of lines.sort()) console.log(line);
      changes += lines.length;
    }
  }

  console.log(`\nFamilies checked: ${families.length}`);
  console.log(`Changes: ${changes}`);
  if (!apply) console.log("\n[DRY RUN] Nothing was written. Run with --apply to settle.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
