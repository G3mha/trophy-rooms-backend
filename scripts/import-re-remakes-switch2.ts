/**
 * Adds the Resident Evil 2, 3 and 4 remakes on Nintendo Switch 2. Capcom
 * released all three there digitally on 2026-10-16 (physical follows in 2027),
 * each in one edition: RE2 Deluxe Edition, RE3 (base game, no Resistance) and
 * RE4 Gold Edition.
 * Sources:
 *   https://www.gematsu.com/2026/09/resident-evil-2-resident-evil-3-and-resident-evil-4-remakes-coming-to-switch-2-on-october-16
 *   https://www.nintendo.com/au/games/nintendo-switch-2/resident-evil-2-deluxe-edition/
 *
 * Covers are the IGDB art of the edition sold on Switch 2, which is the same
 * artwork Nintendo's eShop uses for these releases.
 *
 * Idempotent: an existing Switch 2 entry only gets its cover set, and an
 * existing version is reused by slug.
 *
 * Usage: npx tsx scripts/import-re-remakes-switch2.ts
 */

import { PrismaClient } from "@prisma/client";
import { getCoverUrl } from "../src/lib/igdb.js";

const prisma = new PrismaClient();

const RELEASE = new Date("2026-10-16T00:00:00.000Z");

const REMAKES = [
  {
    family: "Resident Evil 2 (2019)",
    igdbId: 19686, // same IGDB game as the family's other platforms
    cover: "cocvic", // IGDB "Resident Evil 2: Deluxe Edition"
    version: { name: "Deluxe Edition", slug: "deluxe-edition-resident-evil-2-2019" },
  },
  {
    family: "Resident Evil 3 (2020)",
    igdbId: 115115,
    cover: "cocw1u", // IGDB "Resident Evil 3"
    version: { name: "Standard", slug: "standard" },
  },
  {
    family: "Resident Evil 4 (2023)",
    igdbId: 132181,
    cover: "cocveq", // IGDB "Resident Evil 4: Gold Edition"
    version: { name: "Gold Edition", slug: "gold-edition-resident-evil-4-2023" },
  },
];

async function main() {
  const platform = await prisma.platform.findFirstOrThrow({ where: { slug: "switch-2" } });

  for (const remake of REMAKES) {
    const family = await prisma.gameFamily.findFirstOrThrow({ where: { title: remake.family } });

    const existing = await prisma.game.findFirst({
      where: { gameFamilyId: family.id, platformId: platform.id },
    });
    const coverUrl = getCoverUrl(remake.cover);
    if (existing) {
      if (existing.coverUrl === coverUrl) {
        console.log(`skip: ${remake.family} already on ${platform.name} (${existing.id})`);
      } else {
        await prisma.game.update({ where: { id: existing.id }, data: { coverUrl } });
        console.log(`cover set: ${remake.family} on ${platform.name} (${existing.id})`);
      }
      continue;
    }

    const version = await prisma.gameVersion.upsert({
      where: { slug: remake.version.slug },
      update: {},
      create: { name: remake.version.name, slug: remake.version.slug },
    });

    const game = await prisma.game.create({
      data: {
        gameFamilyId: family.id,
        platformId: platform.id,
        releaseDate: RELEASE,
        igdbId: remake.igdbId,
        coverUrl,
        versions: { connect: { id: version.id } },
      },
    });
    await prisma.gameVersionReleaseDate.create({
      data: { gameId: game.id, gameVersionId: version.id, releaseDate: RELEASE },
    });
    console.log(`created ${remake.family} (${version.name}) on ${platform.name}: ${game.id}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
