/**
 * Resident Evil Requiem: the PSN Trophy List, with The Final Puzzle.
 *
 * Transcribed from import-resident-evil-requiem-trophies.ts (titles,
 * descriptions, tiers, order; gates the trophy), fix-requiem-merge-lists.ts
 * and fix-requiem-final-puzzle-icon.ts (The Final Puzzle and its icon),
 * fix-cup-platinum-icons.ts (the Platinum's redrawn icon) and Steam (the
 * other icons, below).
 *
 * This is the real PSN list, not a hand-authored completionist set: 50
 * trophies, 1 Platinum / 3 Gold / 6 Silver / 40 Bronze. Steam and Xbox ship
 * the same 49 without the Platinum, so the PSN list is the superset and is
 * what goes in. Cross-checked three ways before import: Steam's
 * GetGlobalAchievementPercentagesForApp reports 49 achievements for app
 * 3764200, trophy guides report the 1/3/6/40 split, and the list below sums
 * to exactly that.
 *
 * Not to be confused with the in-game Challenges, which are a separate
 * system paying out CP for the Bonuses shop. They overlap with the trophies
 * but are neither the same list nor the same count.
 *
 * Icons: Steam's for the 49 trophies it ships (below), the redrawn Platinum
 * and The Final Puzzle's own.
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { withIcons, type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// PSN list order: Platinum first, then the nine story trophies, then the rest.
const ACHIEVEMENTS: AchievementSeed[] = [
  { title: "Requiem", description: "Obtain all trophies.", tier: PLATINUM },

  // Story
  { title: "Déjà vu", description: "Encounter an outbreak in Wrenwood.", tier: BRONZE },
  { title: "Descent Into Darkness", description: "Reach the basement of the care center.", tier: BRONZE },
  { title: "It's Been a Long Night", description: "Reach the courtyard of the care center.", tier: BRONZE },
  { title: "A Harsh Reality", description: "Escape the care center.", tier: BRONZE },
  { title: "Going Down?", description: "Reach the ground using the suspended platform.", tier: BRONZE },
  { title: "The Hero Returns", description: "Arrive at R.P.D.", tier: BRONZE },
  { title: "I Remember That, Too", description: "Defeat the Super Tyrant.", tier: BRONZE },
  { title: "Umbrella's Legacy", description: "Find ARK.", tier: BRONZE },
  { title: "The Final Mission", description: "Start exploring the lower levels of ARK.", tier: BRONZE },

  // Completion and difficulty
  { title: "Hope and Requiem", description: "Complete the main story by releasing Elpis.", tier: BRONZE },
  { title: "Rookie Agent", description: "Complete the main story on at least Casual difficulty.", tier: BRONZE },
  { title: "Rising Agent", description: "Complete the main story on at least Standard (Modern) difficulty.", tier: BRONZE },
  { title: "Resolute Agent", description: "Complete the main story on at least Standard (Classic) difficulty.", tier: SILVER },
  { title: "Remarkable Agent", description: "Complete the main story on Insanity difficulty.", tier: GOLD },

  // Systems and mechanics
  { title: "Out of Sight, Out of Mind", description: "Store an item in the item box as Grace.", tier: BRONZE },
  { title: "The Ol' Fashioned Way", description: "Use an ink ribbon to save at a typewriter.", tier: BRONZE },
  { title: "Like Mother, Like Daughter", description: "Unlock a drawer with a lockpick.", tier: BRONZE },
  { title: "Fatal Dose", description: "Defeat a zombie using the hemolytic injector.", tier: BRONZE },
  { title: "Science!", description: "Unlock a crafting recipe using analysis.", tier: BRONZE },
  { title: "The Power of Blood", description: "Craft an item using the blood collector.", tier: BRONZE },
  { title: "Blood! More Blood!", description: "Use 300 microsamples of infected blood.", tier: BRONZE },
  { title: "Bring Out the Big Guns", description: "Stun the Girl with Requiem.", tier: BRONZE },
  { title: "The Hunt Begins", description: "Destroy one Mr. Raccoon memoriam.", tier: BRONZE },
  { title: "Untouchable", description: "Parry an enemy attack.", tier: BRONZE },
  { title: "Can I Borrow This?", description: "Throw a weapon dropped by an enemy.", tier: BRONZE },
  { title: "Chop Chop", description: "Defeat three zombies with a hatchet finishing attack.", tier: BRONZE },
  { title: "Retail Therapy", description: "Purchase an item from the supply box.", tier: BRONZE },
  { title: "Tailor Made", description: "Upgrade a weapon.", tier: BRONZE },
  { title: "Road Rage", description: "Stop one of Victor's attacks on the highway.", tier: BRONZE },
  { title: "Master Craftsman", description: "Craft every possible item with Leon.", tier: BRONZE },

  // Combat feats
  { title: "Bang For Your Buck", description: "Defeat at least three enemies with a single Requiem shot.", tier: BRONZE },
  { title: "Cat Got Your Tongue?", description: "Cut the tongue off a Licker β2 using the hatchet.", tier: BRONZE },
  { title: "Order Up!", description: "Defeat the chef in the care center in the main story.", tier: BRONZE },
  { title: "Deadly Duet", description: "Defeat the two singers in the main story.", tier: BRONZE },
  { title: "Grace and Goliath", description: "Defeat a Chunk as Grace.", tier: BRONZE },
  { title: "Internal Dispute", description: "Make a zombie attack another zombie in the hospital wards.", tier: BRONZE },
  { title: "Seasoned Pro", description: "Defeat 300 enemies.", tier: BRONZE },
  { title: "Not Today, Buds!", description: "Defeat all the Plant 43 seedlings.", tier: BRONZE },

  // Collectibles
  { title: "No Safe is Safe", description: "Open every safe in the main story.", tier: BRONZE },
  { title: "Crate Expectations", description: "Open all BSAA containers.", tier: BRONZE },
  { title: "Case Closed", description: "Read all the files in the main story.", tier: BRONZE },
  { title: "You Little Rascal!", description: "Destroy every Mr. Raccoon memoriam.", tier: BRONZE },

  // Challenge-tracked and gallery
  { title: "Speed Demon", description: "Complete the main story by releasing Elpis within four hours.", tier: SILVER },
  { title: "Credit Where Credit Is Due", description: "Earn 200,000 credits.", tier: SILVER },
  { title: "Bloodlust", description: "Collect 5000 microsamples of infected blood with the blood collector.", tier: SILVER },
  { title: "Model Mania", description: "View all models.", tier: SILVER },
  { title: "Curator", description: "View all concept art.", tier: SILVER },
  { title: "Never Touch the Stuff", description: "Complete the main story without using herbs or med injectors.", tier: GOLD },
  { title: "Minimalist", description: "Complete the main story without Grace using the blood collector.", tier: GOLD },
];

// fix-requiem-merge-lists.ts moved The Final Puzzle, the one in-game challenge that isn't a trophy, into this
// list, so the trophy asks for it too. Title, description and tier are import-resident-evil-requiem-challenges.ts's
// (deleted in eab5af3): Silver, since its 20,000 CP reward matches Speed Demon's.
const FINAL_PUZZLE: AchievementSeed = { title: "The Final Puzzle", description: "Let the sweet pair hear the voice.", tier: SILVER };

// Steam ships the same 49 trophies without the Platinum (app 3764200). Their icons (icon_achieved) were read
// from https://steamcommunity.com/stats/3764200/achievements on 2026-12-09, matched to the titles above (all
// 49 match exactly), with the CDN base that page renders its icons from.
const STEAM_ICON_BASE = "https://shared.fastly.steamstatic.com/community_assets/images/apps/3764200/";
const STEAM_ICONS: Record<string, string> = {
  "Déjà vu": "b348dd6703d7634fad4cba22f3728ea6db8d0dd8.jpg",
  "Descent Into Darkness": "50a45d1969baeea1a594fc6f80a515ce71ebc1fa.jpg",
  "It's Been a Long Night": "81cca1fee65a414a3078358e381ba39935a12aa2.jpg",
  "A Harsh Reality": "4b9821bd83adbdba47b9871bec11fed86a24d99b.jpg",
  "Going Down?": "4742edabc6da9c22dcfbe3b8eba2593d14253f88.jpg",
  "The Hero Returns": "862bf225eb5d2be8f630f6bab58a38636f7f087d.jpg",
  "I Remember That, Too": "36d6947818c8fe910f797227ce4d78a9c7f66a99.jpg",
  "Umbrella's Legacy": "fb7097c54af91995a06b2e945adc28a73426de19.jpg",
  "The Final Mission": "b70b17addb883238a4c8655a1ef934505cefe6d2.jpg",
  "Hope and Requiem": "38320c1c46265dc355e51c551801aefdc385ee1a.jpg",
  "Rookie Agent": "2dc631b63009d72482689559286968149f5d380b.jpg",
  "Rising Agent": "fac79242784e8bfd0babf1ea4f2d7cc98e99254b.jpg",
  "Resolute Agent": "05f3955798103f857a3542f3532203fe0cfd9b9b.jpg",
  "Remarkable Agent": "98a05e8213f531206d40d750c7e540bafcf1093f.jpg",
  "Out of Sight, Out of Mind": "854da90cd2c365292ca4ff149d0286a2947298aa.jpg",
  "The Ol' Fashioned Way": "27307dd9a196b2f0d8dafb64c41e7eabcdcd647b.jpg",
  "Like Mother, Like Daughter": "33e5b1162ae1100813c81bac7c84cc34709c3e47.jpg",
  "Fatal Dose": "d72306eded4d515b32b5936fa65d0db8a4155952.jpg",
  "Science!": "f8df6ee1d158003c332ddff760c334403f387c09.jpg",
  "The Power of Blood": "54cc1fa6a31bb18c50c6fb14019d8c89e2933e9c.jpg",
  "Blood! More Blood!": "fa97b91cdd4a1eefe433bc5dc2203216c8220fdf.jpg",
  "Bring Out the Big Guns": "6eea5415e29f45458ff344ef7d563c9d78acb120.jpg",
  "The Hunt Begins": "658a7d2170695ecdf413f6cdede27c5f65c72d19.jpg",
  "Untouchable": "5d46f64d5953ab56817417093ab36d541f216cf3.jpg",
  "Can I Borrow This?": "babc692cd22cf2278cab9f63d223f7b2c0fa30dd.jpg",
  "Chop Chop": "a1b16439b5c1739be5383962608cf9892fa77f33.jpg",
  "Retail Therapy": "35e694d735ad359498d4f0e9359498d195430132.jpg",
  "Tailor Made": "189f83269c132a98dc3a617f8c0a3fb2265fa016.jpg",
  "Road Rage": "6b3b99cb50f69c947f7a35c3a74b566c96f76b9d.jpg",
  "Master Craftsman": "ca8c3b37f4dedcbdb3faa99835f5bea293021d1d.jpg",
  "Bang For Your Buck": "239539ae9b8445b5d27ec5e4b25585d722fc51f1.jpg",
  "Cat Got Your Tongue?": "68efd6343fdb61e9b1080749b2bf887ac6cf96d4.jpg",
  "Order Up!": "f93e65d72fff91fddf9bf47ada3ac3487b5a80b1.jpg",
  "Deadly Duet": "6c06d18c86540a59f7e9729c8afced0db907055c.jpg",
  "Grace and Goliath": "cf9f18110e2f68622706cc299e6aba88a2f54c26.jpg",
  "Internal Dispute": "afbece2f3c4f35b3b28101238edfdc82b970541b.jpg",
  "Seasoned Pro": "696e1108cfb58507fa56df7628635c9e08c48639.jpg",
  "Not Today, Buds!": "8f8e23c0c65a73cf980475c2cdc89f0ccca136a3.jpg",
  "No Safe is Safe": "af19071d0aa2c4dda8e31504591567b8bfcb9057.jpg",
  "Crate Expectations": "8fd1243ae7653ad2e7a27d40a6c19fc6e360583a.jpg",
  "Case Closed": "e65d64e6012028d778e3ff427ee766b90b4c5d8d.jpg",
  "You Little Rascal!": "9f5687a1b465f697c36406d45dd9cbf3d8b4d3f1.jpg",
  "Speed Demon": "9056da5c40a6872536a76682d8dd0a4bc6e7928d.jpg",
  "Credit Where Credit Is Due": "74cd077e010267a280593ef3b7b47561ddbd28a1.jpg",
  "Bloodlust": "8daf8e8ea90499a4731d66a2fabd2a0e93753491.jpg",
  "Model Mania": "cb135525843cf9a3e9e327f777fd5d9147765b56.jpg",
  "Curator": "6c1a41cb5c3805f8c0d0a0da866a4ab524f40e6e.jpg",
  "Never Touch the Stuff": "3c75d323d8b191729eeeaed2a1bb23e4e3b1db8f.jpg",
  "Minimalist": "2041d7995ef15d5011887712ebfec8929646c3fc.jpg",
};
const ASSETS = "https://assets.trophyrooms.org/achievements/resident-evil-requiem/";

export const lists: ListData[] = withIcons(
  [
    {
      // IGDB id: scripts/data/curated-catalog.ts (games, resident-evil-requiem) and family-dates-2026-10-06.json
      // at 8979e21 ("resident-evil-requiem #347668")
      game: { slug: "resident-evil-requiem", igdbId: 347668 },
      type: AchievementSetType.OFFICIAL,
      title: "PSN Trophy List",
      countsTowardTrophy: true,
      achievements: [...ACHIEVEMENTS, FINAL_PUZZLE],
    },
  ],
  {
    ...Object.fromEntries(Object.entries(STEAM_ICONS).map(([title, file]) => [title, STEAM_ICON_BASE + file])),
    // fix-cup-platinum-icons.ts: the square key art (IGDB ar5xpo) in silver inside the Platinum's own
    // engraved rim, in place of PSN's cherubs and cup
    Requiem: `${ASSETS}requiem-9931d450.webp`,
    // fix-requiem-final-puzzle-icon.ts: an official screenshot (IGDB sc10tnw) in gray inside the ring and
    // flourish of the game's own silver trophy icons, since no official icon exists for it
    "The Final Puzzle": `${ASSETS}the-final-puzzle-c7033c4b.webp`,
  }
);
