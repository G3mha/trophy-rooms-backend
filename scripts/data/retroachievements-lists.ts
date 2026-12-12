/**
 * What the RetroAchievements lists get beyond RetroAchievements' own sets,
 * folded in from the old scripts so a list comes out in its final shape:
 *
 * - platinums: each game's Platinum, added to its RetroAchievements list
 *   when that's the game's only gating list. Names from
 *   import-platinum-capstones.ts (data/platinum-capstones.json),
 *   descriptions from fix-platinum-descriptions.ts
 *   (data/platinum-descriptions.json), icons from fix-platinum-icons.ts
 *   (data/platinum-icons.json): the game's RetroAchievements icon, never a
 *   plain cup. Double Dash's name is fix-double-dash-platinum-name.ts', and
 *   its icon the game icon populate-achievement-icons.ts gave it. New Super
 *   Mario Bros.' is the one fix-nsmb-single-list.ts moved onto the
 *   RetroAchievements list from the house list it then deleted.
 * - descriptionOverrides: fix-achievement-wording-in-descriptions.ts.
 * - cachedGatingCounts: how many gating achievements each list had in the
 *   owner's cached library (plan 2, Task 9). A list that comes out with
 *   another count is reported, not refused.
 */

import type { DescriptionOverride, PlatinumData } from "../lib/retroachievements.js";

export const platinums: Record<string, PlatinumData> = {
  "advance-wars": {
    title: "Master CO",
    description: "Fully complete Advance Wars: S-Ranks on both campaigns and every War Room mission, 999 coins, everything from Hachi and the #1 rank of Gold Dragon.",
    iconUrl: "https://media.retroachievements.org/Images/052963.png",
  },
  "advance-wars-2-black-hole-rising": {
    title: "Black Hole Falling",
    description: "Fully complete Black Hole Rising: the normal and HARD campaigns, every War Room map, every CO Power and Super Power, and everything from Hachi.",
    iconUrl: "https://media.retroachievements.org/Images/110820.png",
  },
  "advance-wars-dual-strike": {
    title: "Savior of Omega Land",
    description: "Fully complete Dual Strike: an S Rank on every Normal and Hard mission and Survival course, Brutal Combat, rank 10 with all characters and 300 medals.",
    iconUrl: "https://media.retroachievements.org/Images/033351.png",
  },
  "advance-wars-days-of-ruin": {
    title: "Where There's Life, There's Hope",
    description: "Fully complete Days of Ruin: all 26 campaign missions and all 38 Trial Maps, with an S-rank on missions 6 to 26 and on every Trial Map.",
    iconUrl: "https://media.retroachievements.org/Images/043961.png",
  },
  "castlevania": {
    title: "Simon Belmont, Vampire Hunter",
    description: "Fully complete Castlevania: every boss without damage, no-death and whip-only stage runs, all 11 hidden treasures, no continues and the second quest.",
    iconUrl: "https://media.retroachievements.org/Images/070132.png",
  },
  "castlevania-ii-simon-s-quest": {
    title: "What a Horrible Night to Have a Curse",
    description: "Fully complete Simon's Quest: all three endings, every whip and Dracula part, all 13 hidden clues, no-damage bosses and a run without continuing.",
    iconUrl: "https://media.retroachievements.org/Images/079970.png",
  },
  "castlevania-the-adventure": {
    title: "Battle of the Holy",
    description: "Fully complete The Adventure: secret rooms and candle 1-ups, every boss with the leather whip, and each stage finished at full health.",
    iconUrl: "https://media.retroachievements.org/Images/130024.png",
  },
  "castlevania-ii-belmont-s-revenge": {
    title: "Christopher's Vengeance",
    description: "Fully complete Belmont's Revenge: every boss without damage, all secret rooms and hidden 1-Ups, hard mode, and runs without dying or whip upgrades.",
    iconUrl: "https://media.retroachievements.org/Images/130025.png",
  },
  "castlevania-legends": {
    title: "Sonia's Legend",
    description: "Fully complete Castlevania Legends: every boss damage-free with the leather whip, no-damage stages, stage time limits and the Hidden Dungeon.",
    iconUrl: "https://media.retroachievements.org/Images/131021.png",
  },
  "castlevania-bloodlines": {
    title: "Reincarnated Soul",
    description: "Fully complete Bloodlines: the game as John Morris and Eric Lecarde, Expert without continues, the stage boss challenges and all 1ups in one session.",
    iconUrl: "https://media.retroachievements.org/Images/060798.png",
  },
  "castlevania-symphony-of-the-night": {
    title: "You Don't Belong in This World",
    description: "Fully complete Symphony of the Night: all three endings, every room of each castle, damageless bosses, the full bestiary and a Richter run.",
    iconUrl: "https://media.retroachievements.org/Images/085764.png",
  },
  "castlevania-circle-of-the-moon": {
    title: "Awake",
    description: "Fully complete Circle of the Moon: every card, 100% of the map, Magician, Fighter, Shooter and Thief Mode, and no-hit Magician Mode bosses.",
    iconUrl: "https://media.retroachievements.org/Images/105343.png",
  },
  "castlevania-harmony-of-dissonance": {
    title: "Successor of Fate",
    description: "Fully complete Harmony of Dissonance: all three endings, 100% of both castle maps, every boss without getting hit, all 31 collectibles and Hard Mode.",
    iconUrl: "https://media.retroachievements.org/Images/105376.png",
  },
  "castlevania-aria-of-sorrow": {
    title: "Power of Dominance",
    description: "Fully complete Aria of Sorrow: Hard, NOSOUL and NOUSE mode endings, no-damage boss Paths, the full bestiary, Julius Mode and a 4-minute Boss Rush.",
    iconUrl: "https://media.retroachievements.org/Images/085857.png",
  },
  "castlevania-dawn-of-sorrow": {
    title: "Pitch Black Intrusion",
    description: "Fully complete Dawn of Sorrow: bosses without damage as Soma, every soul, both endings, Julius Mode and the Boss Rush rewards.",
    iconUrl: "https://media.retroachievements.org/Images/106339.png",
  },
  "castlevania-portrait-of-ruin": {
    title: "Partners in Ruin",
    description: "Fully complete Portrait of Ruin: no-damage bosses, Hard LV1 CAP, 1000% map completion, Nest of Evil in one go and the three extra modes.",
    iconUrl: "https://media.retroachievements.org/Images/105113.png",
  },
  "castlevania-order-of-ecclesia": {
    title: "An Empty Tome",
    description: "Fully complete Order of Ecclesia: every no-damage boss Medal, Hard Lv1 Cap, all villager quests, 100% of all maps and Albus's run.",
    iconUrl: "https://media.retroachievements.org/Images/130908.png",
  },
  "castlevania-lament-of-innocence": {
    title: "The Whip of Alchemy",
    description: "Fully complete Lament of Innocence: bosses as Leon, Joachim and Pumpkin, Crazy mode, no-damage and no-armor fights, and the Bestiary.",
    iconUrl: "https://media.retroachievements.org/Images/105341.png",
  },
  "castlevania-curse-of-darkness": {
    title: "Devil Forgemaster",
    description: "Fully complete Curse of Darkness: every boss as Hector without damage, on Crazy Mode and as Trevor, 30 item steals and the full bestiary.",
    iconUrl: "https://media.retroachievements.org/Images/106467.png",
  },
  "castlevania-judgment": {
    title: "Final Judgment",
    description: "Fully complete Castlevania Judgment: True Story on Brutal, Arcade and Castle mode with every character, 100 Survival wins and every accessory.",
    iconUrl: "https://media.retroachievements.org/Images/130105.png",
  },
  "mario-kart-ds": {
    title: "Triple-Star Racer",
    description: "Fully complete Mario Kart DS: 3 star rank on every cup at 50cc, 100cc, 150cc and Mirror and on every Level 1 to 7 Mission, plus 32 Time Trial targets.",
    iconUrl: "https://media.retroachievements.org/Images/072928.png",
  },
  "resident-evil": {
    title: "Master of Unlocking",
    description: "Fully complete Resident Evil: Jill and Chris, every Mansion escape, under 3 hours, no saves or Item Box, and no weapon pickups.",
    iconUrl: "https://media.retroachievements.org/Images/103090.png",
  },
  "resident-evil-2-3": {
    title: "Raccoon City Survivor",
    description: "Fully complete Resident Evil 2: all four scenarios with an A Rank, no-save runs, knife-only G fights, 4th Survivor and Extreme Battle Mode.",
    iconUrl: "https://media.retroachievements.org/Images/027365.png",
  },
  "resident-evil-3-nemesis": {
    title: "Last Escape",
    description: "Fully complete Resident Evil 3: Hard with an A Rank, no-save and knife-only runs, all files, every Epilogue and The Mercenaries.",
    iconUrl: "https://media.retroachievements.org/Images/107651.png",
  },
  "silent-hill": {
    title: "The Fear of Blood",
    description: "Fully complete Silent Hill: all five endings, every boss on Hard, a 10-Star Rank and a clear in under 1hr 30mins.",
    iconUrl: "https://media.retroachievements.org/Images/099257.png",
  },
  "silent-hill-2": {
    title: "In My Restless Dreams",
    description: "Fully complete Silent Hill 2: all six endings, action level Hard, riddle level Extra, a 10 star ranking and the Born From A Wish sub scenario.",
    iconUrl: "https://media.retroachievements.org/Images/107334.png",
  },
  "silent-hill-3": {
    title: "You're Not Here",
    description: "Fully complete Silent Hill 3: Hard difficulty, Hard riddle difficulty, all three endings, no-damage boss fights and a 1 hour 30 minute no-save run.",
    iconUrl: "https://media.retroachievements.org/Images/071275.png",
  },
  "silent-hill-4-the-room": {
    title: "Room 302",
    description: "Fully complete Silent Hill 4: Hard, all four endings, all 52 memos, a 10-Star rank in One-Weapon Mode and a no-save run.",
    iconUrl: "https://media.retroachievements.org/Images/107573.png",
  },
  "the-legend-of-zelda-ocarina-of-time": {
    title: "Courage, Wisdom and Power",
    description: "Fully complete Ocarina of Time: all 100 Gold Skulltulas, 20 hearts and 12 songs, every boss challenge, and a 3 hearts only run with no Map or Compass.",
    iconUrl: "https://media.retroachievements.org/Images/022051.png",
  },
  "the-legend-of-zelda-ocarina-of-time-3d": {
    title: "Courage, Wisdom and Power",
    description: "Fully complete Ocarina of Time: all 100 Gold Skulltulas, 20 hearts and 12 songs, every boss challenge, and a 3 hearts only run with no Map or Compass.",
    iconUrl: "https://media.retroachievements.org/Images/022051.png",
  },
  "the-legend-of-zelda-majora-s-mask": {
    title: "Dawn of a New Day",
    description: "Fully complete Majora's Mask: every mask, all 20 Heart Containers, the full Bombers' Notebook, flawless boss fights and a no Heart Container run.",
    iconUrl: "https://media.retroachievements.org/Images/045842.png",
  },
  "the-legend-of-zelda-majoras-mask-3d": {
    title: "Dawn of a New Day",
    description: "Fully complete Majora's Mask: every mask, all 20 Heart Containers, the full Bombers' Notebook, flawless boss fights and a no Heart Container run.",
    iconUrl: "https://media.retroachievements.org/Images/045842.png",
  },
  "new-super-mario-bros": {
    title: "Plumber Supreme",
    // Not in the repo: the house list it came from was deleted without it. Written here; reword when the original turns up
    description: "Fully complete New Super Mario Bros.: every other trophy on this list.",
    iconUrl: "https://media.retroachievements.org/Images/046594.png",
  },
  "mario-kart-double-dash": {
    title: "Perfect Partners",
    description: "Fully complete Double Dash: a gold trophy and a perfect score on every Cup at 50cc, 100cc, 150cc and Mirror, and every Staff Ghost beaten.",
    // RetroAchievements' icon for game 7693, as find-retroachievements-ids.ts recorded it on 2026-12-09
    iconUrl: "https://media.retroachievements.org/Images/091536.png",
  },
};

const MAJORA_FROM = "Defeat Majora without taking damage or using any masks - achievement will unlock at credits.";
const MAJORA_TO = "Defeat Majora without taking damage or using any masks.";

export const descriptionOverrides: DescriptionOverride[] = [
  {
    slug: "castlevania-order-of-ecclesia",
    title: "Perfect Training Hall",
    from: "Pass trough Training Hall without taking damage as Shanoa [You must leave Training Hall and come back to reset this achievement]",
    to: "Pass through the Training Hall without taking damage as Shanoa. To try again, leave the Training Hall and come back.",
  },
  { slug: "the-legend-of-zelda-majora-s-mask", title: "Flawless Curse-Breaker", from: MAJORA_FROM, to: MAJORA_TO },
  { slug: "the-legend-of-zelda-majoras-mask-3d", title: "Flawless Curse-Breaker", from: MAJORA_FROM, to: MAJORA_TO },
];

export const cachedGatingCounts: Record<string, number> = {
  "new-super-mario-bros": 112,
  "the-legend-of-zelda-ocarina-of-time-3d": 97,
  "the-legend-of-zelda-majoras-mask-3d": 96,
  "mario-kart-ds": 100,
  "advance-wars": 92,
  "advance-wars-2-black-hole-rising": 72,
  "castlevania-circle-of-the-moon": 109,
  "castlevania-aria-of-sorrow": 66,
  "castlevania-harmony-of-dissonance": 93,
};
