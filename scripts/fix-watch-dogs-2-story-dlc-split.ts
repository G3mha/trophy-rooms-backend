/**
 * Split Watch Dogs 2's "Story DLC" trophy list into one list per DLC
 * (2026-12-04).
 *
 * The list holds the trophies of two DLCs, and a list links to one DLC, so
 * scripts/import-dlcs-for-trophy-lists.ts left it unlinked and neither DLC had
 * a page with trophies. Each trophy names the operation it's for:
 *   - Human Conditions (IGDB 27349, "3 new World Stories"): Bad Medicine,
 *     Automata, Caustic Progress
 *   - No Compromise (IGDB 28377): Off the Hook, Moscow Gambit
 *
 * This creates a DLC row per pack, a list per pack linked to it, and moves
 * each trophy into its pack's list. Moving keeps the achievement rows, so
 * icons and any user ticks come along. The old list is deleted once it's
 * empty. The new lists copy the old one's visibility and countsTowardTrophy,
 * so trophy gating doesn't change.
 *
 * Dates are IGDB's first release dates.
 *
 * Idempotent. Dry run by default:
 *   npx tsx scripts/fix-watch-dogs-2-story-dlc-split.ts --apply
 */

import { PrismaClient, DLCType, AchievementSetType } from "@prisma/client";
import { settleFamilyTrophies } from "../src/lib/trophies.js";

const prisma = new PrismaClient();

const FAMILY = "Watch Dogs 2";
const OLD_LIST = "Story DLC";

const PACKS = [
  {
    name: "Human Conditions",
    slug: "watch-dogs-2-human-conditions",
    releaseDate: "2017-02-21",
    description: "Three World Stories about biotech, medicine and the scandals behind them in San Francisco.",
    trophies: ["Not the Pizza Guy", "The Score of Your Life", "Nanotriumph"],
  },
  {
    name: "No Compromise",
    slug: "watch-dogs-2-no-compromise",
    releaseDate: "2017-05-18",
    description: "A new operation where a DedSec job goes wrong and the Russian mafia gets involved.",
    trophies: ["Prize Catch", "That Escalated Quickly"],
  },
];

async function main() {
  const apply = process.argv.includes("--apply");
  const tag = (word: string) => (apply ? word : "PLAN").padEnd(7);

  const family = await prisma.gameFamily.findFirstOrThrow({
    where: { title: FAMILY },
    select: { id: true },
  });
  const oldSet = await prisma.achievementSet.findFirst({
    where: { gameFamilyId: family.id, title: OLD_LIST, type: AchievementSetType.OFFICIAL, createdByUserId: null },
    include: { achievements: { select: { id: true, title: true } } },
  });
  console.log(oldSet ? `FOUND   "${OLD_LIST}" (${oldSet.achievements.length} trophies)` : `GONE    "${OLD_LIST}"`);

  for (const pack of PACKS) {
    let dlc = await prisma.dLC.findFirst({
      where: { gameFamilyId: family.id, slug: pack.slug },
      select: { id: true },
    });
    if (dlc) {
      console.log(`EXISTS  DLC ${pack.name}`);
    } else {
      console.log(`${tag("CREATE")} DLC ${pack.name} (${pack.releaseDate})`);
      if (apply) {
        dlc = await prisma.dLC.create({
          data: {
            name: pack.name,
            slug: pack.slug,
            type: DLCType.DLC,
            description: pack.description,
            releaseDate: new Date(pack.releaseDate),
            gameFamilyId: family.id,
          },
          select: { id: true },
        });
      }
    }

    let set = await prisma.achievementSet.findFirst({
      where: { gameFamilyId: family.id, title: pack.name, type: AchievementSetType.OFFICIAL, createdByUserId: null },
      select: { id: true, dlcId: true },
    });
    if (set) {
      console.log(`EXISTS  list "${pack.name}"`);
      if (dlc && set.dlcId !== dlc.id) throw new Error(`"${pack.name}" list links to ${set.dlcId}, expected ${dlc.id}`);
    } else {
      if (!oldSet) throw new Error(`No "${pack.name}" list and no "${OLD_LIST}" list to copy settings from`);
      console.log(`${tag("CREATE")} list "${pack.name}", linked to its DLC`);
      if (apply && dlc) {
        set = await prisma.achievementSet.create({
          data: {
            title: pack.name,
            type: AchievementSetType.OFFICIAL,
            visibility: oldSet.visibility,
            countsTowardTrophy: oldSet.countsTowardTrophy,
            gameFamilyId: family.id,
            dlcId: dlc.id,
          },
          select: { id: true, dlcId: true },
        });
      }
    }

    for (const title of pack.trophies) {
      const achievement = oldSet?.achievements.find((a) => a.title === title);
      if (!achievement) {
        console.log(`MOVED   ${title}`);
        continue;
      }
      console.log(`${tag("MOVE")} ${title} -> "${pack.name}"`);
      if (apply && set) {
        await prisma.achievement.update({ where: { id: achievement.id }, data: { achievementSetId: set.id } });
      }
    }
  }

  if (oldSet) {
    const planned = new Set(PACKS.flatMap((p) => p.trophies));
    const leftover = oldSet.achievements.filter((a) => !planned.has(a.title));
    if (leftover.length > 0) {
      // Never delete a list that still holds trophies (and maybe user ticks)
      console.log(`KEEP    "${OLD_LIST}": unplanned trophies ${leftover.map((a) => a.title).join(", ")}`);
    } else {
      console.log(`${tag("DELETE")} list "${OLD_LIST}", empty after the move`);
      if (apply) {
        const remaining = await prisma.achievement.count({ where: { achievementSetId: oldSet.id } });
        if (remaining > 0) throw new Error(`"${OLD_LIST}" still has ${remaining} trophies`);
        await prisma.achievementSet.delete({ where: { id: oldSet.id } });
      }
    }
  }

  if (apply) await settleFamilyTrophies(prisma, family.id);
  else console.log("\nDry run. Pass --apply to write.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
