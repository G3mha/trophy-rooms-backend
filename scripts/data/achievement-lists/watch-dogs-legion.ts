/**
 * Watch Dogs: Legion: the PSN Trophy List, Bloodline and Resistance Mode.
 *
 * Transcribed from import-watch-dogs-legion-trophies.ts (titles, descriptions,
 * tiers, order, gating flags), fix-watch-dogs-legion-achievement-icons.ts
 * (icons) and import-dlcs-for-trophy-lists.ts (the Bloodline and Resistance
 * Mode DLC rows).
 *
 * PS4 (NPWR16685_00) and PS5 (NPWR21033_00) ship identical lists of 50
 * trophies: the base game's 40 (1 Platinum / 2 Gold / 19 Silver / 18 Bronze)
 * and two groups outside the Platinum, Bloodline (7 Bronze / 2 Silver,
 * including the four Resistance Mission questlines) and Resistance Mode (1
 * Silver, clearing every campaign mission on the hardest difficulty). Steam
 * ships the same 49 without the Platinum (GetGlobalAchievementPercentagesForApp
 * reports 49 for app 2239550), so the PSN list is the superset. Titles are
 * PSN's own.
 *
 * Nothing on the list needs online play: Locked And Loaded accepts either the
 * campaign or the online weapon upgrades. Bloodline and Resistance Mode get
 * their own lists that don't gate the trophy, matching PSN.
 */

import { AchievementSetType, AchievementTier, DLCType } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// PSN list order.
const BASE_SET: SetSeed = {
  title: "PSN Trophy List",
  countsTowardTrophy: true,
  achievements: [
    { title: "Completionist", description: "Get all other Trophies.", tier: PLATINUM },
    { title: "Brave New World", description: "Complete \"Operation Westminster\".", tier: BRONZE },
    { title: "The Future Is Bright", description: "Complete the 404 Storyline.", tier: BRONZE },
    { title: "Long Live The Queen", description: "Complete the Kelley Storyline.", tier: BRONZE },
    { title: "Hacker, Tailor, Soldier, Spy", description: "Complete the SIRS Storyline.", tier: BRONZE },
    { title: "When Good Men Do Nothing", description: "Complete the Albion Storyline.", tier: BRONZE },
    { title: "Divided We Fall", description: "Complete the DedSec Storyline.", tier: GOLD },
    { title: "The One That Got Away", description: "Complete \"Finding Bagley\".", tier: BRONZE },
    { title: "In The Nick of Time", description: "Complete \"Change of Heart\".", tier: BRONZE },
    { title: "A Roof Over Your Head", description: "Complete \"Royal Treatment\".", tier: BRONZE },
    { title: "England For Everyone", description: "Complete \"Parks and Reclamation\".", tier: BRONZE },
    { title: "A Dish Best Served Cold", description: "Complete a Revenge Mission.", tier: BRONZE },
    {
      title: "Making Friends",
      description: "Recruit an Operative in Campaign Mode after completing 'Reporting For Duty'.",
      tier: BRONZE,
    },
    { title: "Rise Up", description: "Turn one borough into Defiant state.", tier: SILVER },
    { title: "Take Back London", description: "Turn all the boroughs into Defiant state.", tier: GOLD },
    { title: "And Stay Down", description: "Defeat a DedSec Adversary.", tier: BRONZE },
    {
      title: "Every Walk of Life",
      description: "Have a team of 20 Operatives with different occupations.",
      tier: SILVER,
    },
    { title: "Meta-Gaming", description: "Recruit a Video Game Designer.", tier: BRONZE },
    { title: "Down To The Wire", description: "Perform 5 stealth takedowns with a Professional Hitman.", tier: SILVER },
    { title: "Death From Above", description: "Kill 5 Albion guards using Dive Bomb.", tier: SILVER },
    { title: "NO NOT THE BEES", description: "Neutralize 10 Albion guards using Bee Swarms.", tier: SILVER },
    { title: "Hack The Planet", description: "Propagate a hack across 8 targets at once.", tier: SILVER },
    {
      title: "Shaken Not Stirred",
      description: "Disable weapons of 5 Albion guards at once using the Spy Watch Gadget.",
      tier: SILVER,
    },
    {
      title: "Power To The People",
      description: "Have your followers neutralize a total of 3 Albion guards.",
      tier: SILVER,
    },
    {
      title: "Paint Me Like One of Your...",
      description: "Stun Clan Kelley members 5 times with paintball gun headshots.",
      tier: SILVER,
    },
    { title: "Throw The Book At Them", description: "Perform 5 arrest takedowns.", tier: SILVER },
    {
      title: "The Royal Tour",
      description: "Enter Buckingham Palace's restricted area disguised as a Royal Guard.",
      tier: SILVER,
    },
    { title: "You Don't See Me!", description: "Escape a Pursuit Level 5 doing a Statue Emote.", tier: SILVER },
    { title: "Could've Made National", description: "Complete Kick up challenge intermediate 1.", tier: BRONZE },
    { title: "Bullseye", description: "Complete a Darts game in every Darts location.", tier: BRONZE },
    { title: "Piece de Resistance", description: "Complete a Paste Up in every Paste Up location.", tier: BRONZE },
    { title: "Bottom's Up", description: "Drink at least once in every Drink location.", tier: BRONZE },
    { title: "DedSec Delivery", description: "Complete 20 Parcel Fox Delivery Missions.", tier: BRONZE },
    { title: "All About Aesthetic", description: "Buy a Weapon Skin.", tier: SILVER },
    { title: "Re-Wrap My Whip", description: "Buy a Vehicle Paint.", tier: SILVER },
    { title: "Fresh Threads", description: "Spend 100 000 ETO on Clothes in Campaign Mode.", tier: SILVER },
    { title: "Fully Kitted", description: "Unlock all Upgrades in Campaign Mode.", tier: SILVER },
    {
      title: "Locked And Loaded",
      description: "Purchase all Campaign Weapon Upgrades or all Online Weapon Upgrades.",
      tier: SILVER,
    },
    { title: "Oral History", description: "Collect 50 Audio Logs.", tier: SILVER },
    { title: "Magpie", description: "Collect 15 Relics.", tier: SILVER },
  ],
};

// The story DLC, then its four Resistance Mission questlines.
const BLOODLINE_SET: SetSeed = {
  title: "Bloodline",
  countsTowardTrophy: false,
  achievements: [
    { title: "Breaking The Ice", description: "Complete \"Acquisition Target\".", tier: BRONZE },
    { title: "Switcheroo", description: "Complete \"Fox Hunt\".", tier: BRONZE },
    { title: "One Big Happy Family", description: "Complete \"Face 2 Face\".", tier: SILVER },
    { title: "Fully Kitted 2.0", description: "Unlock all Upgrades in the Bloodline expansion.", tier: SILVER },
    { title: "Packrat", description: "Collect 50% of Data Drive files in the Bloodline expansion.", tier: BRONZE },
    { title: "Vive la Résistance", description: "Complete all Connie Resistance Missions.", tier: BRONZE },
    { title: "Community Service", description: "Complete all Angel Resistance Missions.", tier: BRONZE },
    { title: "Off The Record", description: "Complete all Claire Resistance Missions.", tier: BRONZE },
    { title: "Supply And Demand", description: "Complete all Freddie Resistance Missions.", tier: BRONZE },
  ],
};

// The free update's hardest difficulty.
const RESISTANCE_MODE_SET: SetSeed = {
  title: "Resistance Mode",
  countsTowardTrophy: false,
  achievements: [
    { title: "Long Live DedSec", description: "Complete all Campaign Missions on Resistance mode.", tier: SILVER },
  ],
};

// These are the game's own trophy icons, taken from Sony's trophy image
// server. The PS4 and PS5 lists share the same art, so these are the PS5
// list's 512px versions (NPWR21033_00) rather than PS4's 240px ones. Each
// icon is a medallion with a beveled rim that doubled up with the card's tier
// ring, so all 50 are cropped to the 432px square inside it. Everything is
// scaled to 256px and hosted on the Cloudflare R2 bucket behind
// assets.trophyrooms.org. File names carry a content hash, so a replaced icon
// gets a new URL instead of a stale cache.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/watch-dogs-legion/";

const ICONS: Record<string, string> = {
  "Completionist": "completionist-8ec79e75.webp",
  "Brave New World": "brave-new-world-0a09601c.webp",
  "The Future Is Bright": "the-future-is-bright-3757a48f.webp",
  "Long Live The Queen": "long-live-the-queen-1193a591.webp",
  "Hacker, Tailor, Soldier, Spy": "hacker-tailor-soldier-spy-d02264fc.webp",
  "When Good Men Do Nothing": "when-good-men-do-nothing-fc84f4fb.webp",
  "Divided We Fall": "divided-we-fall-60ef9895.webp",
  "The One That Got Away": "the-one-that-got-away-c1599c6a.webp",
  "In The Nick of Time": "in-the-nick-of-time-a20ae42d.webp",
  "A Roof Over Your Head": "a-roof-over-your-head-463cecb4.webp",
  "England For Everyone": "england-for-everyone-22fd07e1.webp",
  "A Dish Best Served Cold": "a-dish-best-served-cold-f9fddfd0.webp",
  "Making Friends": "making-friends-0bfd54e7.webp",
  "Rise Up": "rise-up-2ae3f63c.webp",
  "Take Back London": "take-back-london-4ca98d43.webp",
  "And Stay Down": "and-stay-down-79e2dcd0.webp",
  "Every Walk of Life": "every-walk-of-life-cd593196.webp",
  "Meta-Gaming": "meta-gaming-170f7a67.webp",
  "Down To The Wire": "down-to-the-wire-24ac8d82.webp",
  "Death From Above": "death-from-above-d5166a17.webp",
  "NO NOT THE BEES": "no-not-the-bees-6200adcb.webp",
  "Hack The Planet": "hack-the-planet-92525a01.webp",
  "Shaken Not Stirred": "shaken-not-stirred-3d2685b8.webp",
  "Power To The People": "power-to-the-people-896b6401.webp",
  "Paint Me Like One of Your...": "paint-me-like-one-of-your-ebd7abc6.webp",
  "Throw The Book At Them": "throw-the-book-at-them-c7081af3.webp",
  "The Royal Tour": "the-royal-tour-08809f19.webp",
  "You Don't See Me!": "you-dont-see-me-ea7b26e2.webp",
  "Could've Made National": "couldve-made-national-9879d05f.webp",
  "Bullseye": "bullseye-5c3963df.webp",
  "Piece de Resistance": "piece-de-resistance-f7cbac5f.webp",
  "Bottom's Up": "bottoms-up-c28eee07.webp",
  "DedSec Delivery": "dedsec-delivery-5c7148b2.webp",
  "All About Aesthetic": "all-about-aesthetic-f4f6fa14.webp",
  "Re-Wrap My Whip": "re-wrap-my-whip-600d9494.webp",
  "Fresh Threads": "fresh-threads-a9e94727.webp",
  "Fully Kitted": "fully-kitted-7ef73cbe.webp",
  "Locked And Loaded": "locked-and-loaded-c67eab55.webp",
  "Oral History": "oral-history-99a4117e.webp",
  "Magpie": "magpie-7faae63a.webp",
  "Breaking The Ice": "breaking-the-ice-98ddc7a1.webp",
  "Switcheroo": "switcheroo-b427ae73.webp",
  "One Big Happy Family": "one-big-happy-family-ca26e557.webp",
  "Fully Kitted 2.0": "fully-kitted-2-0-7365a882.webp",
  "Packrat": "packrat-719a0420.webp",
  "Vive la Résistance": "vive-la-resistance-d0bd0d16.webp",
  "Community Service": "community-service-817c874f.webp",
  "Off The Record": "off-the-record-af6bb6d4.webp",
  "Supply And Demand": "supply-and-demand-57efa4bc.webp",
  "Long Live DedSec": "long-live-dedsec-aef540b4.webp",
};

// import-dlcs-for-trophy-lists.ts: Bloodline is IGDB 139395 (2021-07-06; a DLC has no date column now).
// IGDB has no entry for Resistance Mode, a free update.
const BLOODLINE = {
  name: "Bloodline",
  type: DLCType.DLC,
  description: "Aiden Pearce and Wrench team up in a new story set before the main game.",
};
const RESISTANCE_MODE = {
  name: "Resistance Mode",
  type: DLCType.FREE_UPDATE,
  description: "A free update that adds Resistance Mode, the game's hardest difficulty.",
};

// IGDB id: release-dates-2026-10-06.json at 8979e21 ("watch-dogs-legion #100413")
const GAME = { slug: "watch-dogs-legion", igdbId: 100413 };

export const lists: ListData[] = withIcons(
  [
    { game: GAME, type: AchievementSetType.OFFICIAL, ...BASE_SET },
    { game: GAME, type: AchievementSetType.OFFICIAL, ...BLOODLINE_SET, dlc: BLOODLINE },
    { game: GAME, type: AchievementSetType.OFFICIAL, ...RESISTANCE_MODE_SET, dlc: RESISTANCE_MODE },
  ],
  ICONS,
  ICON_BASE
);
