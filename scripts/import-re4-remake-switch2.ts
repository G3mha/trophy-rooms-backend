/**
 * Adds Resident Evil 4 (2023) on Nintendo Switch 2. Capcom released it there
 * digitally on 2026-10-16 as the Gold Edition only (physical follows in 2027).
 * Source: https://www.gematsu.com/2026/09/resident-evil-2-resident-evil-3-and-resident-evil-4-remakes-coming-to-switch-2-on-october-16
 *
 * Idempotent: skips the Game if the family already has a Switch 2 entry.
 *
 * Usage: npx tsx scripts/import-re4-remake-switch2.ts
 */

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const FAMILY_TITLE = "Resident Evil 4 (2023)";
const GOLD_SLUG = "gold-edition-resident-evil-4-2023";
const RELEASE = new Date("2026-10-16T00:00:00.000Z");
const IGDB_ID = 132181; // same IGDB game as the family's other platforms

async function main() {
  const family = await prisma.gameFamily.findFirstOrThrow({ where: { title: FAMILY_TITLE } });
  const platform = await prisma.platform.findFirstOrThrow({ where: { slug: "switch-2" } });
  const gold = await prisma.gameVersion.findUniqueOrThrow({ where: { slug: GOLD_SLUG } });

  const existing = await prisma.game.findFirst({
    where: { gameFamilyId: family.id, platformId: platform.id },
  });
  if (existing) {
    console.log(`skip: ${FAMILY_TITLE} already on ${platform.name} (${existing.id})`);
    return;
  }

  const game = await prisma.game.create({
    data: {
      gameFamilyId: family.id,
      platformId: platform.id,
      releaseDate: RELEASE,
      igdbId: IGDB_ID,
      versions: { connect: { id: gold.id } },
    },
  });
  await prisma.gameVersionReleaseDate.create({
    data: { gameId: game.id, gameVersionId: gold.id, releaseDate: RELEASE },
  });
  console.log(`created ${FAMILY_TITLE} on ${platform.name}: ${game.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
