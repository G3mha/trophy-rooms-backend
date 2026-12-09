/**
 * The Legend of Zelda: Breath of the Wild: the Completionist and Expansion Pass lists.
 *
 * Transcribed from import-breath-of-the-wild-completionist.ts (titles,
 * descriptions, tiers, order, gating flags), fix-breath-of-the-wild-achievement-icons.ts
 * (icons) and import-dlcs-for-trophy-lists.ts (the Expansion Pass list's DLC).
 */

import { AchievementSetType, AchievementTier, DLCType } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// Wii U, Switch and Switch 2 only, so there is no official list to copy. The
// Switch 2 Edition's Zelda Notes medals live in the phone app and only count
// stats, so they aren't transcribed here.

// The base game follows its own trackers: the Adventure Log (main quests, 76
// side quests, 42 shrine quests, memories), the map percentage (shrines,
// Korok seeds and named places) and the 385-entry Hyrule Compendium, which has
// no amiibo-only entries. Symin sells missing Compendium photos, so nothing is
// missable. Kilton's three Medals of Honor are the game's own tally of the big
// field bosses.
const BASE_SET: SetSeed = {
  title: "Completionist list",
  countsTowardTrophy: true,
  achievements: [
    // Story
    { title: "Off the Plateau", description: "Get the paraglider and leave the Great Plateau.", tier: BRONZE },
    { title: "Mipha's Grace", description: "Free Divine Beast Vah Ruta and defeat Waterblight Ganon.", tier: BRONZE },
    { title: "Daruk's Protection", description: "Free Divine Beast Vah Rudania and defeat Fireblight Ganon.", tier: BRONZE },
    { title: "Revali's Gale", description: "Free Divine Beast Vah Medoh and defeat Windblight Ganon.", tier: BRONZE },
    { title: "Urbosa's Fury", description: "Free Divine Beast Vah Naboris and defeat Thunderblight Ganon.", tier: BRONZE },
    { title: "Yiga Takedown", description: "Defeat Master Kohga in the Yiga Clan Hideout.", tier: BRONZE },
    { title: "Recovered Memories", description: "Find every memory in the Adventure Log.", tier: SILVER },
    { title: "The Sword Chooses You", description: "Draw the Master Sword in Korok Forest.", tier: SILVER },
    { title: "Calamity's End", description: "Defeat Calamity Ganon and Dark Beast Ganon.", tier: GOLD },

    // Exploration
    { title: "Tower Climber", description: "Activate all 15 Sheikah Towers.", tier: SILVER },
    { title: "Spirit Orbs", description: "Complete all 120 shrines.", tier: GOLD },
    { title: "Hestu's Gift", description: "Collect all 900 Korok seeds.", tier: GOLD },
    { title: "Fairy Godmothers", description: "Restore all four Great Fairy Fountains.", tier: BRONZE },
    { title: "Mapped Out", description: "Reach 100% map completion.", tier: GOLD },

    // Adventure Log
    { title: "Good Samaritan", description: "Complete all 76 side quests.", tier: GOLD },
    { title: "Trailblazer", description: "Complete all 42 shrine quests.", tier: SILVER },

    // Compendium and gear
    { title: "Classified", description: "Fill all 385 entries in the Hyrule Compendium.", tier: GOLD },
    { title: "Dressed to Impress", description: "Upgrade every piece of one armor set to four stars.", tier: BRONZE },

    // Optional fights
    { title: "Lynel Hunter", description: "Defeat a Silver Lynel.", tier: SILVER },
    { title: "Big Game", description: "Defeat all 40 Hinox and Stalnox and earn Kilton's Medal of Honor: Hinox.", tier: SILVER },
    { title: "Rock Solid", description: "Defeat all 40 Stone Talus and earn Kilton's Medal of Honor: Talus.", tier: SILVER },
    { title: "Sand Shark", description: "Defeat all 4 Molduga and earn Kilton's Medal of Honor: Molduga.", tier: SILVER },

    // Capstone
    {
      title: "Champion of Hyrule",
      description:
        "Fully complete Breath of the Wild: every quest, shrine, Korok seed and Compendium entry, and 100% of the map.",
      tier: PLATINUM,
    },
  ],
};

// The paid Expansion Pass. Visible and tickable, but it doesn't gate the
// trophy, since the base game shouldn't need a purchase to finish.
const DLC_SET: SetSeed = {
  title: "Expansion Pass",
  countsTowardTrophy: false,
  achievements: [
    { title: "Beginning Trials", description: "Clear the Beginning Trials of the Trial of the Sword.", tier: BRONZE },
    { title: "Middle Trials", description: "Clear the Middle Trials of the Trial of the Sword.", tier: SILVER },
    { title: "Blade Awakened", description: "Clear the Final Trials and fully power up the Master Sword.", tier: GOLD },
    { title: "Master Mode", description: "Defeat Calamity Ganon in Master Mode.", tier: GOLD },
    { title: "One-Hit Wonder", description: "Clear all 16 Champions' Ballad shrines.", tier: SILVER },
    { title: "Blight Rematch", description: "Defeat all four Blight Ganons again in the Champions' Ballad.", tier: SILVER },
    { title: "Master Cycle", description: "Defeat Monk Maz Koshia in the Final Trial and unlock the Master Cycle Zero.", tier: GOLD },
  ],
};

// Breath of the Wild has no native achievements, so both sets were written by
// hand and had no icons. These are square crops of Nintendo's own art from
// Nintendo UK's game pages, plus IGDB screenshots of the base game and of the
// two Expansion Pass packs, hosted on the Cloudflare R2 bucket behind
// assets.trophyrooms.org. File names carry a content hash, so a re-cropped
// icon gets a new URL instead of a stale cache.
//
// 17 icons show what their achievement is about. Koroks, Great Fairies,
// Lynels, Hinox, Molduga, Kohga and the Master Cycle never appear in
// promotional art, so those use other scenes from the game.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/the-legend-of-zelda-breath-of-the-wild/";

const ICONS: Record<string, string> = {
  "Off the Plateau": "off-the-plateau-2c81e7ea.webp",
  "Mipha's Grace": "miphas-grace-6c217e93.webp",
  "Daruk's Protection": "daruks-protection-c87b252e.webp",
  "Revali's Gale": "revalis-gale-d86fc548.webp",
  "Urbosa's Fury": "urbosas-fury-43f22962.webp",
  "Yiga Takedown": "yiga-takedown-17404af1.webp",
  "Recovered Memories": "recovered-memories-685c0cff.webp",
  "The Sword Chooses You": "the-sword-chooses-you-643d2f1d.webp",
  "Calamity's End": "calamitys-end-ce0add4a.webp",
  "Tower Climber": "tower-climber-9612da5c.webp",
  "Spirit Orbs": "spirit-orbs-3a474df4.webp",
  "Hestu's Gift": "hestus-gift-5fa06fd5.webp",
  "Fairy Godmothers": "fairy-godmothers-d8c69a61.webp",
  "Mapped Out": "mapped-out-ae8867e3.webp",
  "Good Samaritan": "good-samaritan-36d722c6.webp",
  "Trailblazer": "trailblazer-0284dfa9.webp",
  "Classified": "classified-db854552.webp",
  "Dressed to Impress": "dressed-to-impress-ccc918e5.webp",
  "Lynel Hunter": "lynel-hunter-882b413e.webp",
  "Big Game": "big-game-05313f47.webp",
  "Rock Solid": "rock-solid-73da2373.webp",
  "Sand Shark": "sand-shark-494373e2.webp",
  "Champion of Hyrule": "champion-of-hyrule-7240d426.webp",
  "Beginning Trials": "beginning-trials-0275f688.webp",
  "Middle Trials": "middle-trials-3634d746.webp",
  "Blade Awakened": "blade-awakened-052ffe80.webp",
  "Master Mode": "master-mode-babf5dd5.webp",
  "One-Hit Wonder": "one-hit-wonder-e720e49a.webp",
  "Blight Rematch": "blight-rematch-1376f8c0.webp",
  "Master Cycle": "master-cycle-37b247b9.webp",
};

// import-dlcs-for-trophy-lists.ts: one DLC row for the pass, which IGDB (41829) lists as a bundle of The
// Master Trials and The Champions' Ballad; the one list covers both. Its date (2017-03-03) has no column now.
const EXPANSION_PASS = {
  name: "Expansion Pass",
  type: DLCType.DLC,
  description: "Both DLC packs: The Master Trials, with Master Mode, and The Champions' Ballad.",
};

// No IGDB id for this game anywhere in the repo, so the slug finds it
const GAME = { slug: "the-legend-of-zelda-breath-of-the-wild" };

export const lists: ListData[] = withIcons(
  [
    { game: GAME, type: AchievementSetType.COMPLETIONIST, ...BASE_SET },
    { game: GAME, type: AchievementSetType.COMPLETIONIST, ...DLC_SET, dlc: EXPANSION_PASS },
  ],
  ICONS,
  ICON_BASE
);
