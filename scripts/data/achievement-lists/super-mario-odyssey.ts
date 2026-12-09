/**
 * Super Mario Odyssey: the Completionist list.
 *
 * Transcribed from import-mario-odyssey-completionist.ts (titles, descriptions,
 * tiers, order; gates the trophy) and fix-odyssey-achievement-icons.ts (icons).
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// Completion here means the game's own maxed-out state: the 880 Power Moons
// that exist in the kingdoms, the counter pushed to its 999 ceiling with
// Crazy Cap purchases, all 1,000 regional coins, all 52 captures and every
// outfit, souvenir and sticker. Luigi's Balloon World is deliberately absent -
// it needs other players' courses, and an online mode should never gate a
// single-player completion.
const ACHIEVEMENTS: AchievementSeed[] = [
  // Story
  { title: "Hat's Off", description: "Team up with Cappy and leave the Cap Kingdom.", tier: BRONZE },
  { title: "Odyssey Underway", description: "Restore the Odyssey in the Cascade Kingdom.", tier: BRONZE },
  { title: "Wedding Crashed", description: "Defeat Bowser on the Moon and finish the main story.", tier: GOLD },
  { title: "Royal Invitation", description: "Reach the Mushroom Kingdom.", tier: BRONZE },
  { title: "Arrival at Rabbit Ridge", description: "Clear the Dark Side.", tier: SILVER },
  { title: "Long Journey's End", description: "Clear the Darker Side.", tier: GOLD },

  // Power Moon milestones
  { title: "Moonstruck", description: "Collect 100 Power Moons.", tier: BRONZE },
  { title: "Dark Invitation", description: "Collect 250 Power Moons and open the way to the Dark Side.", tier: BRONZE },
  { title: "Half a Sky", description: "Collect 500 Power Moons and open the way to the Darker Side.", tier: SILVER },
  { title: "Lunar Hoard", description: "Collect 750 Power Moons.", tier: SILVER },
  { title: "Every Moon in the Sky", description: "Collect all 880 Power Moons hidden across the kingdoms.", tier: GOLD },
  { title: "Counter Maxed", description: "Reach 999 Power Moons by buying the rest at Crazy Cap.", tier: GOLD },

  // Per-kingdom Power Moon sweeps. The Darker Side holds a single Power Moon,
  // so clearing it (Long Journey's End) already is its sweep.
  { title: "Bonneton Swept", description: "Collect every Power Moon in the Cap Kingdom.", tier: BRONZE },
  { title: "Fossil Falls Swept", description: "Collect every Power Moon in the Cascade Kingdom.", tier: BRONZE },
  { title: "Tostarena Swept", description: "Collect every Power Moon in the Sand Kingdom.", tier: SILVER },
  { title: "Lake Lamode Swept", description: "Collect every Power Moon in the Lake Kingdom.", tier: BRONZE },
  { title: "Steam Gardens Swept", description: "Collect every Power Moon in the Wooded Kingdom.", tier: SILVER },
  { title: "Nimbus Arena Swept", description: "Collect every Power Moon in the Cloud Kingdom.", tier: BRONZE },
  { title: "Forgotten Isle Swept", description: "Collect every Power Moon in the Lost Kingdom.", tier: BRONZE },
  { title: "New Donk City Swept", description: "Collect every Power Moon in the Metro Kingdom.", tier: SILVER },
  { title: "Shiveria Swept", description: "Collect every Power Moon in the Snow Kingdom.", tier: SILVER },
  { title: "Bubblaine Swept", description: "Collect every Power Moon in the Seaside Kingdom.", tier: SILVER },
  { title: "Mount Volbono Swept", description: "Collect every Power Moon in the Luncheon Kingdom.", tier: SILVER },
  { title: "Crumbleden Swept", description: "Collect every Power Moon in the Ruined Kingdom.", tier: BRONZE },
  { title: "Bowser's Castle Swept", description: "Collect every Power Moon in Bowser's Kingdom.", tier: SILVER },
  { title: "Honeylune Ridge Swept", description: "Collect every Power Moon in the Moon Kingdom.", tier: BRONZE },
  { title: "Peach's Castle Swept", description: "Collect every Power Moon in the Mushroom Kingdom.", tier: GOLD },
  { title: "Rabbit Ridge Swept", description: "Collect every Power Moon on the Dark Side.", tier: GOLD },

  // Regional coins. Only thirteen kingdoms have them: the Cloud and Ruined
  // Kingdoms and both Sides have none.
  { title: "Purple Patch", description: "Collect every regional coin in one kingdom.", tier: BRONZE },
  { title: "Purple Pockets", description: "Collect every regional coin in five kingdoms.", tier: BRONZE },
  { title: "Purple Reign", description: "Collect every regional coin in ten kingdoms.", tier: SILVER },
  { title: "All One Thousand", description: "Collect all 1,000 regional coins across the thirteen kingdoms that have them.", tier: GOLD },

  // Capture List
  { title: "Cappy's First Catch", description: "Capture your first enemy with Cappy.", tier: BRONZE },
  { title: "Shape Shifter", description: "Fill half of the Capture List.", tier: BRONZE },
  { title: "Complete Control", description: "Fill the Capture List with all 52 captures.", tier: SILVER },

  // Wardrobe and the Odyssey itself
  { title: "New Threads", description: "Buy your first outfit at Crazy Cap.", tier: BRONZE },
  { title: "Fashion Icon", description: "Own all 58 outfits, including the special ones.", tier: GOLD },
  { title: "Souvenir Shopper", description: "Buy your first souvenir for the Odyssey.", tier: BRONZE },
  { title: "Fully Furnished", description: "Buy every souvenir and sticker for the Odyssey.", tier: SILVER },

  // Side challenges
  { title: "Jump-Rope Genius", description: "Reach 100 jumps in the New Donk City jump-rope challenge.", tier: SILVER },
  { title: "Volleyball Veteran", description: "Keep a 100-hit volleyball rally going in Bubblaine.", tier: SILVER },
  { title: "Koopa Freerunner", description: "Win the Regular Cup and the Master Cup in all thirteen Koopa Freerunning races.", tier: SILVER },
  { title: "Rock Breaker", description: "Smash the Moon Rock in every kingdom.", tier: SILVER },
  { title: "Peach Hunter", description: "Find Princess Peach in every kingdom after the main story.", tier: SILVER },
  { title: "Riding High", description: "Ride Yoshi in the Mushroom Kingdom.", tier: BRONZE },

  // Capstone
  { title: "Jump Up, Super Star!", description: "Fully complete Super Mario Odyssey with a maxed-out Power Moon counter.", tier: PLATINUM },
];

// Switch has no native achievements, so the set was written by hand and had no
// icons. These are square crops of Nintendo's own art (IGDB screenshots,
// artwork and trailer thumbnails, and Nintendo UK's game page), hosted on the
// Cloudflare R2 bucket behind assets.trophyrooms.org. File names carry a
// content hash, so a re-cropped icon gets a new URL instead of a stale cache.
//
// 35 icons show what their achievement is about. The other 11 have no
// matching official art, so each gets its own tile of the key art (art12 on
// IGDB), picked so no two repeat and none shows another achievement's subject.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/super-mario-odyssey/";

const ICONS: Record<string, string> = {
  "Bonneton Swept": "bonneton-swept-7ce090ea.webp",
  "Tostarena Swept": "tostarena-swept-610ba23e.webp",
  "Fossil Falls Swept": "fossil-falls-swept-bdcfee94.webp",
  "Steam Gardens Swept": "steam-gardens-swept-5b697950.webp",
  "New Donk City Swept": "new-donk-city-swept-61a24327.webp",
  "Bubblaine Swept": "bubblaine-swept-770eadbb.webp",
  "Mount Volbono Swept": "mount-volbono-swept-17f6a5f7.webp",
  "Honeylune Ridge Swept": "honeylune-ridge-swept-7446a7f0.webp",
  "Hat's Off": "hats-off-10f9b83b.webp",
  "Odyssey Underway": "odyssey-underway-a58a51d9.webp",
  "Wedding Crashed": "wedding-crashed-31f40fff.webp",
  "Jump Up, Super Star!": "jump-up-super-star-fcecd85d.webp",
  "Cappy's First Catch": "cappys-first-catch-803b68ff.webp",
  "Shape Shifter": "shape-shifter-fc4f42ab.webp",
  "Complete Control": "complete-control-58d14065.webp",
  "Moonstruck": "moonstruck-2d516f81.webp",
  "Lunar Hoard": "lunar-hoard-f48be253.webp",
  "Every Moon in the Sky": "every-moon-in-the-sky-84b975b3.webp",
  "Counter Maxed": "counter-maxed-356351f1.webp",
  "New Threads": "new-threads-a42736c3.webp",
  "Fashion Icon": "fashion-icon-2d2d6595.webp",
  "Peach Hunter": "peach-hunter-7eb9a841.webp",
  "Shiveria Swept": "shiveria-swept-85782480.webp",
  "Crumbleden Swept": "crumbleden-swept-f050ff55.webp",
  "Bowser's Castle Swept": "bowsers-castle-swept-f7ed055a.webp",
  "Volleyball Veteran": "volleyball-veteran-e40ea5a7.webp",
  "Jump-Rope Genius": "jump-rope-genius-89f16b3c.webp",
  "Koopa Freerunner": "koopa-freerunner-e5a83e7d.webp",
  "Rabbit Ridge Swept": "rabbit-ridge-swept-25a4124e.webp",
  "Arrival at Rabbit Ridge": "arrival-at-rabbit-ridge-91bcfcb2.webp",
  "Souvenir Shopper": "souvenir-shopper-4984e4d0.webp",
  "Fully Furnished": "fully-furnished-6cb4104f.webp",
  "Dark Invitation": "dark-invitation-09f8209c.webp",
  "Half a Sky": "half-a-sky-9f653ea1.webp",
  "Peach's Castle Swept": "peachs-castle-swept-f0beef0f.webp",
  // Key art tiles for achievements with no matching official art
  "Lake Lamode Swept": "lake-lamode-swept-ba74e415.webp",
  "Forgotten Isle Swept": "forgotten-isle-swept-0aac382c.webp",
  "Nimbus Arena Swept": "nimbus-arena-swept-d3c19248.webp",
  "Purple Patch": "purple-patch-9e945f62.webp",
  "Purple Pockets": "purple-pockets-3d0e30e4.webp",
  "Purple Reign": "purple-reign-77b0b314.webp",
  "All One Thousand": "all-one-thousand-68a526d6.webp",
  "Riding High": "riding-high-61f3b508.webp",
  "Rock Breaker": "rock-breaker-fb1810da.webp",
  "Royal Invitation": "royal-invitation-346df001.webp",
  "Long Journey's End": "long-journeys-end-be02df3f.webp",
};

export const lists: ListData[] = withIcons(
  [
    {
      // IGDB id: scripts/data/curated-catalog.ts (releaseFixes, super-mario-odyssey) and
      // patch-only-editions-2026-10-05.csv at 8979e21 ("super-mario-odyssey #26758")
      game: { slug: "super-mario-odyssey", igdbId: 26758 },
      type: AchievementSetType.COMPLETIONIST,
      title: "Completionist list",
      countsTowardTrophy: true,
      achievements: ACHIEVEMENTS,
    },
  ],
  ICONS,
  ICON_BASE
);
