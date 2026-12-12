/**
 * God of War: Chains of Olympus: the Completionist list.
 *
 * Transcribed from import-chains-of-olympus-completionist.ts (titles,
 * descriptions, tiers, order, RetroAchievements badge icons; gates the trophy).
 *
 * The catalog has the PSP release, which never had trophies. Completion here
 * follows what the game itself tracks: the story from Attica to Persephone,
 * every Gorgon Eye and Phoenix Feather, every weapon and magic at max level,
 * God difficulty (unlocked by a first clear) and the Challenge of Hades, plus
 * the two optional secrets and playing in an unlocked costume.
 *
 * Facts were checked against two lists made for the same game: the PS3 HD
 * release's PSN trophies (NPWR02070_00) and the PSP RetroAchievements set
 * (game 3537). Left out on purpose:
 * - RetroAchievements' own challenge runs (no-damage bosses, no-upgrade God
 *   run, under 2 hours). The game doesn't track or reward them.
 * - PSN's combat counters (50 parries, 50 Satyr kills, breaking out of stone
 *   five times) and joke trophies. Only the 1,000-hit combo is kept, since
 *   both lists ask for it.
 *
 * Titles and descriptions are our own. Icons are the RetroAchievements
 * badges for the same moments, linked from their server like the other lists
 * built from RetroAchievements. Those badges are 64px. The Platinum uses the
 * game's RetroAchievements icon, like the other Platinums on such lists.
 */

import { AchievementSetType, AchievementTier } from "@prisma/client";
import { type AchievementSeed, type ListData } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

const ACHIEVEMENTS: Array<AchievementSeed & { badge?: string }> = [
  // Story, in order
  { title: "Shores of Attica", description: "Defend the shores of Attica from the Persian fleet.", tier: BRONZE, badge: "274098" },
  { title: "Driven Back", description: "Fire the ballista and drive the Basilisk into retreat.", tier: BRONZE, badge: "274092" },
  { title: "King of Persia", description: "Defeat the Persian King and take the Efreet.", tier: BRONZE, badge: "274090" },
  { title: "Basilisk Slain", description: "Defeat the Basilisk.", tier: BRONZE, badge: "274093" },
  { title: "Temple of Helios", description: "Reach the Temple of Helios.", tier: BRONZE, badge: "274094" },
  { title: "Sun Shield", description: "Acquire the Sun Shield.", tier: BRONZE, badge: "274095" },
  { title: "Triton's Lance", description: "Acquire Triton's Lance.", tier: BRONZE, badge: "274096" },
  { title: "Light of Dawn", description: "Acquire the Primordial Fire and the Light of Dawn.", tier: BRONZE, badge: "274097" },
  { title: "Fire Steeds", description: "Awaken all three Fire Steeds.", tier: BRONZE, badge: "274089" },
  { title: "Gauntlet of Zeus", description: "Acquire the Gauntlet of Zeus.", tier: BRONZE, badge: "274100" },
  { title: "Out of Tartarus", description: "Fight through Tartarus and escape it.", tier: BRONZE, badge: "274102" },
  { title: "The Ferryman", description: "Defeat Charon and take Charon's Wrath.", tier: SILVER, badge: "274103" },
  { title: "Fields of Elysium", description: "Give up your powers in the Fields of Elysium.", tier: BRONZE, badge: "274104" },
  { title: "Ghost of Sparta", description: "Take your powers back.", tier: BRONZE, badge: "274105" },
  { title: "Atlas Bound", description: "Defeat Atlas and chain him to the world.", tier: SILVER, badge: "274106" },
  { title: "Queen of the Underworld", description: "Defeat Persephone and finish the game.", tier: GOLD, badge: "274107" },

  // Optional secrets
  { title: "Royal Company", description: "Fully entertain the Persian King's harem.", tier: BRONZE, badge: "274109" },
  { title: "Hidden in Attica", description: "Find the secret area in Attica.", tier: BRONZE, badge: "274087" },

  // Everything collected and upgraded
  { title: "Every Gorgon Eye", description: "Collect all of the Gorgon Eyes.", tier: SILVER, badge: "274078" },
  { title: "Every Phoenix Feather", description: "Collect all of the Phoenix Feathers.", tier: SILVER, badge: "274079" },
  { title: "Full Arsenal", description: "Upgrade every weapon and magic to its max level.", tier: GOLD, badge: "274077" },

  // Feats and modes
  { title: "Thousand Cuts", description: "Perform a 1,000-hit combo.", tier: SILVER, badge: "274072" },
  { title: "Dressed for War", description: "Play the game in an unlocked costume.", tier: BRONZE, badge: "274108" },
  { title: "Challenge of Hades", description: "Beat the Challenge of Hades.", tier: GOLD, badge: "274084" },
  { title: "God Among Men", description: "Beat the game on God difficulty.", tier: GOLD, badge: "274088" },

  // Capstone
  {
    title: "Champion of Olympus",
    description:
      "Fully complete God of War: Chains of Olympus: God difficulty, the Challenge of Hades, every Gorgon Eye, Phoenix Feather and upgrade.",
    tier: PLATINUM,
  },
];

const BADGE_BASE = "https://media.retroachievements.org/Badge/";
const GAME_ICON = "https://media.retroachievements.org/Images/120499.png";

export const lists: ListData[] = [
  {
    // No IGDB id for this game anywhere in the repo, so the slug finds it
    game: { slug: "god-of-war-chains-of-olympus" },
    type: AchievementSetType.COMPLETIONIST,
    title: "Completionist list",
    countsTowardTrophy: true,
    achievements: ACHIEVEMENTS.map(({ badge, ...achievement }) => ({
      ...achievement,
      iconUrl: badge ? `${BADGE_BASE}${badge}.png` : GAME_ICON,
    })),
  },
];
