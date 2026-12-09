/**
 * Super Mario RPG (the 2023 remake): the Completionist list.
 *
 * Transcribed from import-super-mario-rpg-completionist.ts (titles,
 * descriptions, tiers, order; gates the trophy) and
 * fix-super-mario-rpg-achievement-icons.ts (icons).
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// The 2023 Switch remake. The SNES original is its own family,
// "Super Mario RPG: Legend of the Seven Stars".

// Completion follows what guides count as a 100% clear and the game's own Play
// Report: every post-game rematch, all 39 hidden treasures, all nine gold
// medals (casino included), the full Monster List, Scrapbook and Sound Player,
// 100 Super Jumps for the Super Suit, and the whole party at the level cap.
// Gold medal descriptions carry no thresholds because guides disagree on them;
// the game shows the medal itself.
const ACHIEVEMENTS: AchievementSeed[] = [
  // Story: the seven Star Pieces
  { title: "Castle Cleanup", description: "Recover the Star Piece in Mushroom Castle.", tier: BRONZE },
  { title: "Out of the Woods", description: "Recover the Star Piece from Bowyer in the Forest Maze.", tier: BRONZE },
  { title: "Mine Blast", description: "Recover the Star Piece from Punchinello in the Moleville mines.", tier: BRONZE },
  { title: "Wishing Star", description: "Recover the Star Piece on Star Hill.", tier: BRONZE },
  { title: "High Tide", description: "Recover the Star Piece from Speardovich in Seaside Town.", tier: SILVER },
  { title: "Rangers Down", description: "Defeat the Axem Rangers aboard the Blade and recover the Star Piece.", tier: SILVER },
  { title: "Star Road Restored", description: "Defeat Smithy and restore the Star Road.", tier: GOLD },

  // Secret bosses
  { title: "New Sensei", description: "Defeat Jinx all three times at the Monstro Town dojo.", tier: SILVER },
  { title: "Crystal Clear", description: "Defeat Culex behind the sealed door in Monstro Town.", tier: GOLD },

  // Post-game rematches. Culex 3D only opens once the others are beaten.
  { title: "Sore Throat", description: "Defeat Scratchy-Throat Belome at Belome Temple.", tier: SILVER },
  { title: "Bigger Bang", description: "Defeat Leveled-Up Punchinello in Moleville.", tier: SILVER },
  { title: "Engine Trouble", description: "Defeat Engine 023 Booster at the top of Booster Tower.", tier: SILVER },
  { title: "Cake Walk", description: "Defeat Extra-Fancy Bundt and Extra-Fancy Raspberry in Marrymore.", tier: SILVER },
  { title: "Walk the Plank", description: "Defeat Duel-Ready Johnny in the Sunken Ship.", tier: SILVER },
  { title: "Master Class", description: "Defeat Mario-Style Jinx at the Monstro Town dojo.", tier: SILVER },
  { title: "Third Dimension", description: "Defeat Culex 3D, the final rematch.", tier: GOLD },

  // Collecting and the Journal
  { title: "Finders Keepers", description: "Find your first hidden treasure.", tier: BRONZE },
  { title: "Every Last Chest", description: "Find all 39 hidden treasures.", tier: GOLD },
  { title: "Know Your Enemy", description: "Complete all 235 Monster List entries and receive the Monster Trophy.", tier: GOLD },
  { title: "Memory Lane", description: "Fill every entry in the Scrapbook.", tier: SILVER },
  { title: "Encore", description: "Fill every track in the Sound Player.", tier: SILVER },

  // Super Jumps and levels
  { title: "Spring Loaded", description: "Land 30 Super Jumps in a row and earn the Attack Scarf.", tier: SILVER },
  { title: "Super Suited", description: "Land 100 Super Jumps in a row and earn the Super Suit.", tier: GOLD },
  { title: "Full Party", description: "Raise Mario, Mallow, Geno, Bowser and Peach to level 30.", tier: GOLD },

  // The nine gold medals the Play Report tracks
  { title: "Midas Touch", description: "Earn the gold medal in Midas River.", tier: SILVER },
  { title: "Thump Champ", description: "Earn the gold medal in Goomba Thump.", tier: SILVER },
  { title: "Off the Rails", description: "Earn the gold medal in the Mine-Car Race.", tier: SILVER },
  { title: "Beetle Racer", description: "Earn the gold medal in the Beetle Race at Booster Hill.", tier: SILVER },
  { title: "Sky High", description: "Earn the gold medal in the Paratroopa minigame.", tier: SILVER },
  { title: "Bug Out", description: "Earn the gold medal in Beetle Mania.", tier: SILVER },
  { title: "Juggling Act", description: "Earn the gold medal in Grate Guy's Casino juggling game.", tier: SILVER },
  { title: "Total Recall", description: "Earn the gold medal in the casino Memory Game.", tier: SILVER },
  { title: "Look Away", description: "Earn the gold medal in Look the Other Way.", tier: SILVER },

  // Capstone
  {
    title: "Legend of the Seven Stars",
    description: "Fully complete Super Mario RPG: every rematch, treasure, gold medal and Journal entry.",
    tier: PLATINUM,
  },
];

// Switch has no native achievements, so the set was written by hand and had no
// icons. These are square crops of Nintendo's own art (IGDB screenshots and
// artwork, and Nintendo UK's game page), hosted on the Cloudflare R2 bucket
// behind assets.trophyrooms.org. File names carry a content hash, so a
// re-cropped icon gets a new URL instead of a stale cache.
//
// 22 icons show what their achievement is about. The other 12 have no
// matching official art, so each gets its own tile of the promotional art,
// picked so no two repeat.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/super-mario-rpg-2023/";

const ICONS: Record<string, string> = {
  "Castle Cleanup": "castle-cleanup-79742a3b.webp",
  "Out of the Woods": "out-of-the-woods-cef5bc9b.webp",
  "Mine Blast": "mine-blast-0bd2613d.webp",
  "Wishing Star": "wishing-star-10bbe462.webp",
  "High Tide": "high-tide-73fcf503.webp",
  "Rangers Down": "rangers-down-ed23bf05.webp",
  "Star Road Restored": "star-road-restored-a8cab3a8.webp",
  "New Sensei": "new-sensei-a42f58f3.webp",
  "Crystal Clear": "crystal-clear-97e77e01.webp",
  "Sore Throat": "sore-throat-f340423b.webp",
  "Bigger Bang": "bigger-bang-eac14ca6.webp",
  "Engine Trouble": "engine-trouble-d896b491.webp",
  "Cake Walk": "cake-walk-e226b569.webp",
  "Walk the Plank": "walk-the-plank-d1ccfaea.webp",
  "Master Class": "master-class-9d894f44.webp",
  "Third Dimension": "third-dimension-f0c51904.webp",
  "Finders Keepers": "finders-keepers-3b0efe2c.webp",
  "Every Last Chest": "every-last-chest-cc0754cd.webp",
  "Know Your Enemy": "know-your-enemy-7b528434.webp",
  "Memory Lane": "memory-lane-178bfee5.webp",
  "Encore": "encore-e68039da.webp",
  "Spring Loaded": "spring-loaded-cc96e4a0.webp",
  "Super Suited": "super-suited-2a078717.webp",
  "Full Party": "full-party-85ee8bd0.webp",
  "Midas Touch": "midas-touch-d3b82ca3.webp",
  "Thump Champ": "thump-champ-3bfae066.webp",
  "Off the Rails": "off-the-rails-94cd6db3.webp",
  "Beetle Racer": "beetle-racer-dc290bef.webp",
  "Sky High": "sky-high-7d1abf8b.webp",
  "Bug Out": "bug-out-0e48deb6.webp",
  "Juggling Act": "juggling-act-988ffe88.webp",
  "Total Recall": "total-recall-6b1caddc.webp",
  "Look Away": "look-away-4836c758.webp",
  "Legend of the Seven Stars": "legend-of-the-seven-stars-4461bcd9.webp",
};

export const lists: ListData[] = withIcons(
  [
    {
      // IGDB id: the 2023 Switch remake, super-mario-rpg #254327 (IGDB, fetched 2026-12-09). The import names it
      // super-mario-rpg, so the old slug only stays as the fallback
      game: { slug: "super-mario-rpg-2023", igdbId: 254327 },
      type: AchievementSetType.COMPLETIONIST,
      title: "Completionist list",
      countsTowardTrophy: true,
      achievements: ACHIEVEMENTS,
    },
  ],
  ICONS,
  ICON_BASE
);
