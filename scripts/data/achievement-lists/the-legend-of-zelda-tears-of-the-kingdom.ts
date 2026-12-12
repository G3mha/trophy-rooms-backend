/**
 * The Legend of Zelda: Tears of the Kingdom: the Completionist list.
 *
 * Transcribed from import-tears-of-the-kingdom-completionist.ts (titles,
 * descriptions, tiers, order; gates the trophy) and
 * fix-tears-of-the-kingdom-achievement-icons.ts (icons).
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// Switch and Switch 2 only, so there is no official list to copy. The Switch 2
// Edition's Zelda Notes medals live in the phone app and only count stats, so
// they aren't transcribed here.

// Completion follows the game's own trackers: the Adventure Log (main quests,
// 60 side adventures, 31 shrine quests, 139 side quests, memories), the map
// percentage (shrines, Lightroots, Korok seeds, wells, caves and named places)
// and the 509-entry Hyrule Compendium, which has no amiibo-only entries.
// Robbie sells missing Compendium photos, so nothing is missable. King Gleeok
// and a Silver Lynel are the only optional fights on the list.
const ACHIEVEMENTS: AchievementSeed[] = [
  // Story
  { title: "Wind Rider", description: "Defeat Colgera and clear the Wind Temple with Tulin.", tier: BRONZE },
  { title: "Trial by Fire", description: "Defeat Marbled Gohma and clear the Fire Temple with Yunobo.", tier: BRONZE },
  { title: "Clean Water", description: "Defeat Mucktorok and clear the Water Temple with Sidon.", tier: BRONZE },
  { title: "Sand Queen", description: "Defeat Queen Gibdo and clear the Lightning Temple with Riju.", tier: BRONZE },
  { title: "Spirit Guide", description: "Clear the Spirit Temple with Mineru.", tier: SILVER },
  { title: "Tears of the Dragon", description: "Find every geoglyph and watch every memory in the Adventure Log.", tier: SILVER },
  { title: "Sword in the Sky", description: "Recover the Master Sword from the Light Dragon.", tier: SILVER },
  { title: "Yiga Dismissed", description: "Defeat Master Kohga in every one of his battles in the Depths.", tier: SILVER },
  { title: "Demon King's End", description: "Defeat Ganondorf and the Demon Dragon.", tier: GOLD },

  // Exploration
  { title: "Head in the Clouds", description: "Activate all 15 Skyview Towers.", tier: SILVER },
  { title: "Light of Blessing", description: "Complete all 152 shrines.", tier: GOLD },
  { title: "Root and Branch", description: "Activate all 120 Lightroots in the Depths.", tier: GOLD },
  { title: "Yahaha!", description: "Collect all 1,000 Korok seeds.", tier: GOLD },
  { title: "Well Traveled", description: "Explore all 58 wells.", tier: SILVER },
  { title: "Frog Prince", description: "Collect all 147 Bubbul Gems.", tier: SILVER },
  { title: "Fountain of Youth", description: "Restore all four Great Fairy Fountains.", tier: BRONZE },
  { title: "Every Corner", description: "Reach 100% map completion.", tier: GOLD },

  // Adventure Log
  { title: "Side Tracked", description: "Complete all 60 side adventures.", tier: GOLD },
  { title: "Odd Jobs", description: "Complete all 139 side quests.", tier: GOLD },
  { title: "Shrine Seeker", description: "Complete all 31 shrine quests.", tier: SILVER },

  // Compendium and gear
  { title: "Picture Perfect", description: "Fill all 509 entries in the Hyrule Compendium.", tier: GOLD },
  { title: "Dressed to Impress", description: "Upgrade every piece of one armor set to four stars.", tier: BRONZE },

  // Optional bosses
  { title: "Long Live the King", description: "Defeat King Gleeok.", tier: GOLD },
  { title: "Silver Lining", description: "Defeat a Silver Lynel.", tier: SILVER },

  // Capstone
  {
    title: "Hero of Hyrule",
    description:
      "Fully complete Tears of the Kingdom: every quest, shrine, Lightroot, Korok seed and Compendium entry, and 100% of the map.",
    tier: PLATINUM,
  },
];

// Switch has no native achievements, so the set was written by hand and had no
// icons. These are square crops of Nintendo's own art from Nintendo UK's game
// pages (the original and the Switch 2 Edition), hosted on the Cloudflare R2
// bucket behind assets.trophyrooms.org. Character art is a cutout, so it sits
// on the game's sky artwork. File names carry a content hash, so a re-cropped
// icon gets a new URL instead of a stale cache.
//
// 10 icons show what their achievement is about. Koroks, Great Fairies,
// Gleeoks, Lynels, Master Kohga and Mineru never appear in promotional art,
// so those and the more abstract goals use other scenes from the game.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/the-legend-of-zelda-tears-of-the-kingdom/";

const ICONS: Record<string, string> = {
  "Wind Rider": "wind-rider-b1425ead.webp",
  "Trial by Fire": "trial-by-fire-6e402ce8.webp",
  "Clean Water": "clean-water-f3b57cc7.webp",
  "Sand Queen": "sand-queen-1ffbe5cd.webp",
  "Spirit Guide": "spirit-guide-0aca6fbb.webp",
  "Tears of the Dragon": "tears-of-the-dragon-49f26071.webp",
  "Sword in the Sky": "sword-in-the-sky-44e1ecf7.webp",
  "Yiga Dismissed": "yiga-dismissed-a7f93493.webp",
  "Demon King's End": "demon-kings-end-9ad7e354.webp",
  "Head in the Clouds": "head-in-the-clouds-3f878c89.webp",
  "Light of Blessing": "light-of-blessing-212208e8.webp",
  "Root and Branch": "root-and-branch-8025e191.webp",
  "Yahaha!": "yahaha-9c03c069.webp",
  "Well Traveled": "well-traveled-e4b7ea81.webp",
  "Frog Prince": "frog-prince-768037e3.webp",
  "Fountain of Youth": "fountain-of-youth-57bbab79.webp",
  "Every Corner": "every-corner-b2215124.webp",
  "Side Tracked": "side-tracked-bb76f470.webp",
  "Odd Jobs": "odd-jobs-531faf55.webp",
  "Shrine Seeker": "shrine-seeker-03ac1182.webp",
  "Picture Perfect": "picture-perfect-9ee068f4.webp",
  "Dressed to Impress": "dressed-to-impress-9a5e85c5.webp",
  "Long Live the King": "long-live-the-king-fb79ebae.webp",
  "Silver Lining": "silver-lining-a6a8f311.webp",
  "Hero of Hyrule": "hero-of-hyrule-3c37bbf0.webp",
};

export const lists: ListData[] = withIcons(
  [
    {
      // No IGDB id for this game anywhere in the repo, so the slug finds it
      game: { slug: "the-legend-of-zelda-tears-of-the-kingdom" },
      type: AchievementSetType.COMPLETIONIST,
      title: "Completionist list",
      countsTowardTrophy: true,
      achievements: ACHIEVEMENTS,
    },
  ],
  ICONS,
  ICON_BASE
);
