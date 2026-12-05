/**
 * Set icons on Pokémon Pokopia's two hand-authored lists: the Completionist
 * list and the Expansion Pass.
 *
 * Pokopia has no platform achievements. These icons were made with Gemini in
 * the game's block-built style, using official Pokopia screenshots and the
 * official Pokédex art as references, so each one shows what its achievement
 * is about. They replaced the earlier crops of official art on 2026-12-04.
 * Everything is 256px and hosted on the Cloudflare R2 bucket behind
 * assets.trophyrooms.org. File names carry a content hash, so a replaced icon
 * gets a new URL instead of a stale cache.
 *
 * Dry run by default. Pass --apply to write. Every URL is checked before
 * anything is written, so a missing upload can't leave a broken icon.
 */

import { PrismaClient } from "@prisma/client";

try {
  process.loadEnvFile?.();
} catch {
  // Ignore missing env file in deployed environments.
}

const prisma = new PrismaClient();

const FAMILY_TITLE = "Pokémon Pokopia";
const SET_TITLES = ["Completionist list", "Expansion Pass"];
const ICON_BASE = "https://assets.trophyrooms.org/achievements/pokemon-pokopia/";

const ICONS: Record<string, string> = {
  // Completionist list
  "Rainmaker": "rainmaker-6646d3cd.webp",
  "Power Up": "power-up-624fcab1.webp",
  "Party Starter": "party-starter-af3bb8fe.webp",
  "Skyscraper": "skyscraper-ac82423a.webp",
  "Open for Business": "open-for-business-265b54c4.webp",
  "Badge Case": "badge-case-cb05db96.webp",
  "Blast Off": "blast-off-ea2791bc.webp",
  "Magnetic Personality": "magnetic-personality-7c2dc76f.webp",
  "Wasteland Bloom": "wasteland-bloom-e37cdc83.webp",
  "Bright Beach": "bright-beach-3bed35c4.webp",
  "Ridge Revival": "ridge-revival-02031370.webp",
  "Sky High": "sky-high-7805e550.webp",
  "Town Pride": "town-pride-4ea02a55.webp",
  "Making Friends": "making-friends-1bc93524.webp",
  "Halfway Home": "halfway-home-62748ff1.webp",
  "Full Pokédex": "full-pokedex-0b84c0ac.webp",
  "Diploma": "diploma-ce591e3a.webp",
  "Habitat Expert": "habitat-expert-99f96e5c.webp",
  "Bird Watching": "bird-watching-cec6a781.webp",
  "Legendary Beasts": "legendary-beasts-4a1a91aa.webp",
  "Tidal Bell": "tidal-bell-afe6f21a.webp",
  "Clear Bell": "clear-bell-5c166b61.webp",
  "Encore": "encore-4ac3a5da.webp",
  "Dream Guest": "dream-guest-dd03be0a.webp",
  "Picture Perfect": "picture-perfect-6a5ce3a7.webp",
  "Sweet Dreams": "sweet-dreams-285c7c53.webp",
  "Fossil Record": "fossil-record-c11825d6.webp",
  "Greatest Hits": "greatest-hits-1e8aa69a.webp",
  "Paper Trail": "paper-trail-fedfeb11.webp",
  "Pokémon Paradise": "pokemon-paradise-47215243.webp",

  // Expansion Pass
  "Ocean Temple": "ocean-temple-45a182af.webp",
  "Basin Pokédex": "basin-pokedex-1db0c561.webp",
  "Reef Builder": "reef-builder-3f571f8d.webp",
  "X Marks the Spot": "x-marks-the-spot-40d75ab3.webp",
  "Sea Dreamer": "sea-dreamer-6d2b303c.webp",
  "Basin in Bloom": "basin-in-bloom-f4864148.webp",
};

async function main() {
  const apply = process.argv.includes("--apply");

  const achievements = await prisma.achievement.findMany({
    where: {
      title: { in: Object.keys(ICONS) },
      achievementSet: { type: "COMPLETIONIST", title: { in: SET_TITLES }, gameFamily: { title: FAMILY_TITLE } },
    },
    select: { id: true, title: true, iconUrl: true },
  });

  const found = new Set(achievements.map((a) => a.title));
  const missing = Object.keys(ICONS).filter((title) => !found.has(title));
  if (missing.length > 0) {
    throw new Error(`Achievements not found in the ${FAMILY_TITLE} lists: ${missing.join(", ")}`);
  }
  if (achievements.length !== Object.keys(ICONS).length) {
    throw new Error(`Expected ${Object.keys(ICONS).length} achievements, found ${achievements.length}`);
  }

  for (const file of Object.values(ICONS)) {
    const response = await fetch(ICON_BASE + file, { method: "HEAD" });
    if (!response.ok) {
      throw new Error(`Icon not reachable (${response.status}): ${ICON_BASE + file}`);
    }
  }

  const changes = achievements.filter((a) => a.iconUrl !== ICON_BASE + ICONS[a.title]);
  console.log(`${changes.length} of ${achievements.length} achievements need an icon update`);

  if (!apply) {
    for (const a of changes) console.log(`  would set ${a.title} -> ${ICONS[a.title]}`);
    console.log("Dry run. Pass --apply to write.");
    return;
  }

  for (const a of changes) {
    await prisma.achievement.update({
      where: { id: a.id },
      data: { iconUrl: ICON_BASE + ICONS[a.title] },
    });
  }
  console.log(`Updated ${changes.length} achievements`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
