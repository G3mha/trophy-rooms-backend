/**
 * Elden Ring: the PSN Trophy List.
 *
 * Transcribed from import-elden-ring-trophies.ts (titles, descriptions, tiers,
 * order; gates the trophy) and fix-elden-ring-achievement-icons.ts (icons).
 *
 * PS4 (NPWR25264_00) and PS5 (NPWR25067_00) ship the same list of 42
 * trophies: 1 Platinum, 3 Gold, 14 Silver and 24 Bronze, all in one group.
 * Shadow of the Erdtree added no trophies. Titles and descriptions are PSN's
 * own, including the Platinum's "Obtained all trophies".
 *
 * Nothing on the list needs online play, so it all goes in one list that
 * gates the Platinum.
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// PSN list order.
const BASE_SET: SetSeed = {
  title: "PSN Trophy List",
  countsTowardTrophy: true,
  achievements: [
    { title: "Elden Ring", description: "Obtained all trophies", tier: PLATINUM },
    { title: "Elden Lord", description: "Achieved the \"Elden Lord\" ending", tier: GOLD },
    { title: "Age of the Stars", description: "Achieved the \"Age of the Stars\" ending", tier: GOLD },
    { title: "Lord of Frenzied Flame", description: "Achieved the \"Lord of Frenzied Flame\" ending", tier: GOLD },
    { title: "Shardbearer Godrick", description: "Defeated Shardbearer Godrick", tier: SILVER },
    { title: "Shardbearer Radahn", description: "Defeated Shardbearer Radahn", tier: SILVER },
    { title: "Shardbearer Morgott", description: "Defeated Shardbearer Morgott", tier: SILVER },
    { title: "Shardbearer Rykard", description: "Defeated Shardbearer Rykard", tier: SILVER },
    { title: "Shardbearer Malenia", description: "Defeated Shardbearer Malenia", tier: SILVER },
    { title: "Shardbearer Mohg", description: "Defeated Shardbearer Mohg", tier: SILVER },
    { title: "Maliketh the Black Blade", description: "Defeated Maliketh the Black Blade", tier: SILVER },
    { title: "Hoarah Loux, Warrior", description: "Defeated Hoarah Loux, Warrior", tier: SILVER },
    { title: "Dragonlord Placidusax", description: "Defeated Dragonlord Placidusax", tier: SILVER },
    { title: "God-Slaying Armament", description: "Upgraded any armament to its highest stage", tier: SILVER },
    { title: "Legendary Armaments", description: "Acquired all legendary armaments", tier: SILVER },
    { title: "Legendary Ashen Remains", description: "Acquired all legendary ashen remains", tier: SILVER },
    { title: "Legendary Sorceries and Incantations", description: "Acquired all legendary sorceries and incantations", tier: SILVER },
    { title: "Legendary Talismans", description: "Acquired all legendary talismans", tier: SILVER },
    { title: "Rennala, Queen of the Full Moon", description: "Defeated Rennala, Queen of the Full Moon", tier: BRONZE },
    { title: "Lichdragon Fortissax", description: "Defeated Lichdragon Fortissax", tier: BRONZE },
    { title: "Godskin Duo", description: "Defeated Godskin Duo", tier: BRONZE },
    { title: "Fire Giant", description: "Defeated Fire Giant", tier: BRONZE },
    { title: "Dragonkin Soldier of Nokstella", description: "Defeated Dragonkin Soldier of Nokstella", tier: BRONZE },
    { title: "Regal Ancestor Spirit", description: "Defeated Regal Ancestor Spirit", tier: BRONZE },
    { title: "Valiant Gargoyles", description: "Defeated Valiant Gargoyles", tier: BRONZE },
    { title: "Margit, the Fell Omen", description: "Defeated Margit, the Fell Omen", tier: BRONZE },
    { title: "Red Wolf of Radagon", description: "Defeated the Red Wolf of Radagon", tier: BRONZE },
    { title: "Godskin Noble", description: "Defeated Godskin Noble", tier: BRONZE },
    { title: "Magma Wyrm Makar", description: "Defeated Magma Wyrm Makar", tier: BRONZE },
    { title: "Godfrey, First Elden Lord", description: "Defeated Godfrey, First Elden Lord", tier: BRONZE },
    { title: "Mohg, the Omen", description: "Defeated Mohg, the Omen", tier: BRONZE },
    { title: "Mimic Tear", description: "Defeated Mimic Tear", tier: BRONZE },
    { title: "Loretta, Knight of the Haligtree", description: "Defeated Loretta, Knight of the Haligtree", tier: BRONZE },
    { title: "Astel, Naturalborn of the Void", description: "Defeated Astel, Naturalborn of the Void", tier: BRONZE },
    { title: "Leonine Misbegotten", description: "Defeated the Leonine Misbegotten", tier: BRONZE },
    { title: "Royal Knight Loretta", description: "Defeated Royal Knight Loretta", tier: BRONZE },
    { title: "Elemer of the Briar", description: "Defeated Elemer of the Briar", tier: BRONZE },
    { title: "Ancestor Spirit", description: "Defeated Ancestor Spirit", tier: BRONZE },
    { title: "Commander Niall", description: "Defeated Commander Niall", tier: BRONZE },
    { title: "Roundtable Hold", description: "Arrived at Roundtable Hold", tier: BRONZE },
    { title: "Great Rune", description: "Restored the power of a Great Rune", tier: BRONZE },
    { title: "Erdtree Aflame", description: "Used kindling to set the Erdtree aflame", tier: BRONZE },
  ],
};

// These are the game's own trophy icons from Sony's trophy image server (the
// PS5 list's 512px versions, NPWR25067_00). Each one is a figure on a plinth
// over black with no ring of its own, so nothing is cropped: they are only
// scaled to 256px and hosted on the Cloudflare R2 bucket behind
// assets.trophyrooms.org. File names carry a content hash, so a replaced icon
// gets a new URL instead of a stale cache.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/elden-ring/";

const ICONS: Record<string, string> = {
  "Elden Ring": "elden-ring-29835fea.webp",
  "Elden Lord": "elden-lord-2b39839d.webp",
  "Age of the Stars": "age-of-the-stars-0e0c608e.webp",
  "Lord of Frenzied Flame": "lord-of-frenzied-flame-c39321ce.webp",
  "Shardbearer Godrick": "shardbearer-godrick-3871f1db.webp",
  "Shardbearer Radahn": "shardbearer-radahn-8ecfe288.webp",
  "Shardbearer Morgott": "shardbearer-morgott-1a25b2a4.webp",
  "Shardbearer Rykard": "shardbearer-rykard-4d2e7884.webp",
  "Shardbearer Malenia": "shardbearer-malenia-8f98971c.webp",
  "Shardbearer Mohg": "shardbearer-mohg-59f2ef79.webp",
  "Maliketh the Black Blade": "maliketh-the-black-blade-62c24af5.webp",
  "Hoarah Loux, Warrior": "hoarah-loux-warrior-0db7ccae.webp",
  "Dragonlord Placidusax": "dragonlord-placidusax-40f961b1.webp",
  "God-Slaying Armament": "god-slaying-armament-0319460d.webp",
  "Legendary Armaments": "legendary-armaments-51158586.webp",
  "Legendary Ashen Remains": "legendary-ashen-remains-edc77576.webp",
  "Legendary Sorceries and Incantations": "legendary-sorceries-and-incantations-8b344db6.webp",
  "Legendary Talismans": "legendary-talismans-107bb896.webp",
  "Rennala, Queen of the Full Moon": "rennala-queen-of-the-full-moon-cc1d1fc9.webp",
  "Lichdragon Fortissax": "lichdragon-fortissax-2746c5c1.webp",
  "Godskin Duo": "godskin-duo-f69a9102.webp",
  "Fire Giant": "fire-giant-e457f2cb.webp",
  "Dragonkin Soldier of Nokstella": "dragonkin-soldier-of-nokstella-be0044fa.webp",
  "Regal Ancestor Spirit": "regal-ancestor-spirit-8d159a02.webp",
  "Valiant Gargoyles": "valiant-gargoyles-457f04b4.webp",
  "Margit, the Fell Omen": "margit-the-fell-omen-eb1ff78c.webp",
  "Red Wolf of Radagon": "red-wolf-of-radagon-46ab898d.webp",
  "Godskin Noble": "godskin-noble-8ec9f2f4.webp",
  "Magma Wyrm Makar": "magma-wyrm-makar-a9d71dbf.webp",
  "Godfrey, First Elden Lord": "godfrey-first-elden-lord-1b6945a9.webp",
  "Mohg, the Omen": "mohg-the-omen-c7d877b0.webp",
  "Mimic Tear": "mimic-tear-75eba2b7.webp",
  "Loretta, Knight of the Haligtree": "loretta-knight-of-the-haligtree-fb9ff4d4.webp",
  "Astel, Naturalborn of the Void": "astel-naturalborn-of-the-void-ec2c8822.webp",
  "Leonine Misbegotten": "leonine-misbegotten-186c9da4.webp",
  "Royal Knight Loretta": "royal-knight-loretta-56ae1e0e.webp",
  "Elemer of the Briar": "elemer-of-the-briar-466835f5.webp",
  "Ancestor Spirit": "ancestor-spirit-1bd2ecf7.webp",
  "Commander Niall": "commander-niall-bc4826c2.webp",
  "Roundtable Hold": "roundtable-hold-890f4bda.webp",
  "Great Rune": "great-rune-bba56a7a.webp",
  "Erdtree Aflame": "erdtree-aflame-10a6a256.webp",
};

export const lists: ListData[] = withIcons(
  // No IGDB id for this game anywhere in the repo, so the slug finds it
  [{ game: { slug: "elden-ring" }, type: AchievementSetType.OFFICIAL, ...BASE_SET }],
  ICONS,
  ICON_BASE
);
