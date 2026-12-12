/**
 * Metroid Dread: the Completionist list.
 *
 * Transcribed from import-metroid-dread-completionist.ts (titles, descriptions,
 * tiers, order; gates the trophy) and fix-metroid-dread-achievement-icons.ts
 * (icons).
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// Switch only, so there is no official list to copy.

const REGIONS = ["Artaria", "Cataris", "Dairon", "Burenia", "Ghavoran", "Elun", "Ferenia", "Hanubia"];

// Completion follows what the game itself rewards: a Chozo Archive image for
// 100% of the items in each region (and a ninth for all of them), the Ending
// Reward images for Normal and Hard clears under 8 and 4 hours, plus Dread
// Mode, Boss Rush and Dread Rush. Survival Rush has no finish line, Rookie
// Mode adds nothing, and amiibo bonuses need a purchase, so they're left out.
// The first Normal clear is the Raven Beak achievement.
const ACHIEVEMENTS: AchievementSeed[] = [
  // Story bosses
  { title: "Out of Sight", description: "Defeat Corpius in Artaria and take the Phantom Cloak.", tier: BRONZE },
  { title: "Old Rival", description: "Defeat Kraid.", tier: BRONZE },
  { title: "Deep Water", description: "Defeat Drogyga.", tier: BRONZE },
  { title: "Storm Front", description: "Defeat Escue and take the Storm Missile.", tier: SILVER },
  { title: "Failed Experiment", description: "Defeat Experiment No. Z-57.", tier: SILVER },
  { title: "Crossed Out", description: "Defeat Golzuna and take the Cross Bomb.", tier: SILVER },
  { title: "See You Next Mission", description: "Defeat Raven Beak and escape ZDR.", tier: GOLD },

  // E.M.M.I.
  { title: "Turning the Tables", description: "Destroy your first E.M.M.I. with the Omega Cannon.", tier: BRONZE },
  { title: "Extermination", description: "Destroy every E.M.M.I. that hunts you across ZDR.", tier: SILVER },

  // Chozo Archives: 100% items per region, then the whole planet
  ...REGIONS.map((region) => ({
    title: `${region} Archive`,
    description: `Collect every item in ${region}.`,
    tier: SILVER,
  })),
  { title: "Full Archive", description: "Collect every item on ZDR and unlock the final Chozo Archive.", tier: GOLD },

  // Ending Rewards
  { title: "Quick Study", description: "Finish Normal Mode in under 8 hours.", tier: SILVER },
  { title: "Speedrunner", description: "Finish Normal Mode in under 4 hours.", tier: SILVER },
  { title: "Hard Target", description: "Finish Hard Mode.", tier: SILVER },
  { title: "Hard and Fast", description: "Finish Hard Mode in under 8 hours.", tier: SILVER },
  { title: "No Time to Spare", description: "Finish Hard Mode in under 4 hours.", tier: GOLD },

  // Dread Mode and the rush modes
  { title: "Fear Itself", description: "Finish Dread Mode, where a single hit ends the run.", tier: GOLD },
  { title: "Gauntlet", description: "Complete Boss Rush.", tier: SILVER },
  { title: "Untouchable", description: "Complete Dread Rush, all 12 bosses where a single hit ends the run.", tier: GOLD },

  // Capstone
  {
    title: "Last Metroid",
    description: "Fully complete Metroid Dread: every item, archive, Ending Reward, Dread Mode and Dread Rush.",
    tier: PLATINUM,
  },
];

// Switch has no native achievements, so the set was written by hand and had no
// icons. These are square crops of Nintendo's own art (the Metroid Dread
// Report series on metroid.nintendo.com, Nintendo UK's game page and IGDB),
// hosted on the Cloudflare R2 bucket behind assets.trophyrooms.org. File
// names carry a content hash, so a re-cropped icon gets a new URL instead of
// a stale cache.
//
// 14 icons show what their achievement is about. Experiment No. Z-57,
// Golzuna, Elun and Hanubia never appear in promotional art, so those use
// crops of the Chozo Memories paintings, and the clear-time, Hard Mode and
// rush achievements use Samus and key art.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/metroid-dread/";

const ICONS: Record<string, string> = {
  "Out of Sight": "out-of-sight-b5f4b133.webp",
  "Old Rival": "old-rival-ea4fb239.webp",
  "Deep Water": "deep-water-009ff2b2.webp",
  "Storm Front": "storm-front-50c3f061.webp",
  "Failed Experiment": "failed-experiment-6b3d3149.webp",
  "Crossed Out": "crossed-out-c81e828c.webp",
  "See You Next Mission": "see-you-next-mission-306212c6.webp",
  "Turning the Tables": "turning-the-tables-f0729b96.webp",
  "Extermination": "extermination-309e8a5f.webp",
  "Artaria Archive": "artaria-archive-fc2973c3.webp",
  "Cataris Archive": "cataris-archive-fb1d7fae.webp",
  "Dairon Archive": "dairon-archive-dbdca2f7.webp",
  "Burenia Archive": "burenia-archive-09d37b99.webp",
  "Ghavoran Archive": "ghavoran-archive-a2a68ca5.webp",
  "Elun Archive": "elun-archive-10873bab.webp",
  "Ferenia Archive": "ferenia-archive-2650c9ab.webp",
  "Hanubia Archive": "hanubia-archive-5da4e1b4.webp",
  "Full Archive": "full-archive-3485668e.webp",
  "Quick Study": "quick-study-09a8dfaf.webp",
  "Speedrunner": "speedrunner-a037098c.webp",
  "Hard Target": "hard-target-7f1a7148.webp",
  "Hard and Fast": "hard-and-fast-671ece6b.webp",
  "No Time to Spare": "no-time-to-spare-a8578829.webp",
  "Fear Itself": "fear-itself-ef126c0a.webp",
  "Gauntlet": "gauntlet-4667a60e.webp",
  "Untouchable": "untouchable-5d2c879b.webp",
  "Last Metroid": "last-metroid-8cf92520.webp",
};

export const lists: ListData[] = withIcons(
  [
    {
      // IGDB id: scripts/data/curated-catalog.ts (games, metroid-dread) and family-dates-review-2026-10-06.csv
      // at 8979e21 ("metroid-dread #15698")
      game: { slug: "metroid-dread", igdbId: 15698 },
      type: AchievementSetType.COMPLETIONIST,
      title: "Completionist list",
      countsTowardTrophy: true,
      achievements: ACHIEVEMENTS,
    },
  ],
  ICONS,
  ICON_BASE
);
