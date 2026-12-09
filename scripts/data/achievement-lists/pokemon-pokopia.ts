/**
 * Pokémon Pokopia: the Completionist list and the Expansion Pass list.
 *
 * Transcribed from import-pokopia-completionist.ts (titles, descriptions, tiers,
 * order, gating flags), fix-pokopia-achievement-icons.ts (icons) and
 * import-dlcs-for-trophy-lists.ts (the Expansion Pass list's DLC).
 */

import { AchievementSetType, AchievementTier, DLCType } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// Switch 2 only, with no official achievement list to copy.

// A full clear of the base game, following the game's own trackers: the
// story's Important Requests and the nine Team Initiation Challenge badges,
// Environment Level 10 in all five base regions, the 300-entry main Pokédex
// (which holds all 12 legendaries and Mew), the 209-entry main Habitat Dex and
// the Developer Room diploma, plus every CD, fossil piece and Human Record.
// Left out because they're timed or online: the separate Event Pokédex and its
// habitats, Cloud Islands (Nintendo Switch Online) and the weekly stamp cards.
const BASE_SET: SetSeed = {
  title: "Completionist list",
  countsTowardTrophy: true,
  achievements: [
    // Story
    {
      title: "Rainmaker",
      description: "Complete Yawn Up A Storm in the Withered Wastelands and bring Kyogre's rain.",
      tier: BRONZE,
    },
    { title: "Power Up", description: "Complete Brighten Things Up in Bleak Beach and wake Mosslax.", tier: BRONZE },
    { title: "Party Starter", description: "Complete Time To Party in Rocky Ridges and meet Volcanion.", tier: BRONZE },
    {
      title: "Skyscraper",
      description: "Complete Rebuild the Huge Building in the Sparkling Skylands and meet Mewtwo.",
      tier: SILVER,
    },
    {
      title: "Open for Business",
      description:
        "Restore the Pokémon Centers in the Withered Wastelands, Bleak Beach, Rocky Ridges and Sparkling Skylands.",
      tier: BRONZE,
    },
    { title: "Badge Case", description: "Earn all nine badges in the Team Initiation Challenge.", tier: SILVER },
    { title: "Blast Off", description: "Finish the story and watch the rocket launch.", tier: GOLD },
    {
      title: "Magnetic Personality",
      description: "Find the Magnemite under the launch site and learn Magnet Rise.",
      tier: BRONZE,
    },

    // Environment Level 10 in every base region
    { title: "Wasteland Bloom", description: "Raise the Withered Wastelands to Environment Level 10.", tier: SILVER },
    { title: "Bright Beach", description: "Raise Bleak Beach to Environment Level 10.", tier: SILVER },
    { title: "Ridge Revival", description: "Raise Rocky Ridges to Environment Level 10.", tier: SILVER },
    { title: "Sky High", description: "Raise the Sparkling Skylands to Environment Level 10.", tier: SILVER },
    { title: "Town Pride", description: "Raise Palette Town to Environment Level 10.", tier: SILVER },

    // Pokédex and habitats
    { title: "Making Friends", description: "Register 50 Pokémon in the main Pokédex.", tier: BRONZE },
    { title: "Halfway Home", description: "Register 150 Pokémon in the main Pokédex.", tier: SILVER },
    { title: "Full Pokédex", description: "Register all 300 Pokémon in the main Pokédex.", tier: GOLD },
    {
      title: "Diploma",
      description: "Open the Developer Room in the Sparkling Skylands and print your Pokédex diploma.",
      tier: SILVER,
    },
    { title: "Habitat Expert", description: "Discover all 209 habitats in the main Habitat Dex.", tier: GOLD },

    // Legendary and Mythical Pokémon
    {
      title: "Bird Watching",
      description:
        "Build the Freezing Chambers, Abandoned Power Plant and Altar of the Flame in Palette Town and befriend Articuno, Zapdos and Moltres.",
      tier: SILVER,
    },
    { title: "Legendary Beasts", description: "Befriend Raikou, Entei and Suicune.", tier: SILVER },
    { title: "Tidal Bell", description: "Ring the Tidal Bell to call down Lugia and befriend it.", tier: SILVER },
    { title: "Clear Bell", description: "Ring the Clear Bell to call down Ho-Oh and befriend it.", tier: SILVER },
    { title: "Encore", description: "Throw a second party in Rocky Ridges so Volcanion moves in.", tier: BRONZE },
    { title: "Dream Guest", description: "Find Mewtwo on a Dream Island and befriend it.", tier: SILVER },
    {
      title: "Picture Perfect",
      description: "Place all 27 Mysterious Slates at the ruins in the Withered Wastelands and befriend Mew.",
      tier: GOLD,
    },

    // Collecting
    { title: "Sweet Dreams", description: "Visit a Dream Island with Drifloon's help.", tier: BRONZE },
    { title: "Fossil Record", description: "Find all 22 fossil pieces and assemble all nine fossils.", tier: SILVER },
    { title: "Greatest Hits", description: "Collect all 43 Music CDs.", tier: GOLD },
    { title: "Paper Trail", description: "Find every Human Record in the base game.", tier: GOLD },

    // Capstone
    {
      title: "Pokémon Paradise",
      description:
        "Fully complete Pokémon Pokopia: every region at Environment Level 10, the full Pokédex and Habitat Dex, and every legendary, CD, fossil and Human Record.",
      tier: PLATINUM,
    },
  ],
};

// The paid Expansion Pass. Visible and tickable, but it doesn't gate the
// trophy, since the base game shouldn't need a purchase to finish. Bubbly
// Basin (pack 1) is the only pack with content so far; later packs go here.
const DLC_SET: SetSeed = {
  title: "Expansion Pass",
  countsTowardTrophy: false,
  achievements: [
    {
      title: "Ocean Temple",
      description: "Complete Build the Beautiful Building in Bubbly Basin and meet Manaphy.",
      tier: SILVER,
    },
    { title: "Basin Pokédex", description: "Register all 50 Pokémon in the Basin Pokédex.", tier: GOLD },
    { title: "Reef Builder", description: "Discover all 36 habitats in the Basin Habitat Dex.", tier: SILVER },
    {
      title: "X Marks the Spot",
      description: "Find the treasure from all six Treasure Maps and build Mermaid's Gym.",
      tier: SILVER,
    },
    { title: "Sea Dreamer", description: "Find Phione on a Dream Island and befriend it.", tier: SILVER },
    { title: "Basin in Bloom", description: "Raise Bubbly Basin to Environment Level 10.", tier: SILVER },
  ],
};

// Pokopia has no platform achievements. These icons were made with Gemini in
// the game's block-built style, using official Pokopia screenshots and the
// official Pokédex art as references, so each one shows what its achievement
// is about. They replaced the earlier crops of official art on 2026-12-04.
// Everything is 256px and hosted on the Cloudflare R2 bucket behind
// assets.trophyrooms.org. File names carry a content hash, so a replaced icon
// gets a new URL instead of a stale cache.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/pokemon-pokopia/";

const ICONS: Record<string, string> = {
  // Completionist list
  "Rainmaker": "rainmaker-6646d3cd.webp",
  "Power Up": "power-up-624fcab1.webp",
  "Party Starter": "party-starter-af3bb8fe.webp",
  "Skyscraper": "skyscraper-ac82423a.webp",
  "Open for Business": "open-for-business-265b54c4.webp",
  "Badge Case": "badge-case-cb05db96.webp",
  "Blast Off": "blast-off-ea2791bc.webp",
  "Magnetic Personality": "magnetic-personality-7c2dc76f.webp",
  "Wasteland Bloom": "wasteland-bloom-e37cdc83.webp",
  "Bright Beach": "bright-beach-3bed35c4.webp",
  "Ridge Revival": "ridge-revival-02031370.webp",
  "Sky High": "sky-high-7805e550.webp",
  "Town Pride": "town-pride-4ea02a55.webp",
  "Making Friends": "making-friends-1bc93524.webp",
  "Halfway Home": "halfway-home-62748ff1.webp",
  "Full Pokédex": "full-pokedex-0b84c0ac.webp",
  "Diploma": "diploma-ce591e3a.webp",
  "Habitat Expert": "habitat-expert-99f96e5c.webp",
  "Bird Watching": "bird-watching-cec6a781.webp",
  "Legendary Beasts": "legendary-beasts-4a1a91aa.webp",
  "Tidal Bell": "tidal-bell-afe6f21a.webp",
  "Clear Bell": "clear-bell-5c166b61.webp",
  "Encore": "encore-4ac3a5da.webp",
  "Dream Guest": "dream-guest-dd03be0a.webp",
  "Picture Perfect": "picture-perfect-6a5ce3a7.webp",
  "Sweet Dreams": "sweet-dreams-285c7c53.webp",
  "Fossil Record": "fossil-record-c11825d6.webp",
  "Greatest Hits": "greatest-hits-1e8aa69a.webp",
  "Paper Trail": "paper-trail-fedfeb11.webp",
  "Pokémon Paradise": "pokemon-paradise-47215243.webp",

  // Expansion Pass
  "Ocean Temple": "ocean-temple-45a182af.webp",
  "Basin Pokédex": "basin-pokedex-1db0c561.webp",
  "Reef Builder": "reef-builder-3f571f8d.webp",
  "X Marks the Spot": "x-marks-the-spot-40d75ab3.webp",
  "Sea Dreamer": "sea-dreamer-6d2b303c.webp",
  "Basin in Bloom": "basin-in-bloom-f4864148.webp",
};

// import-dlcs-for-trophy-lists.ts: IGDB 405436. The pass comes in three parts and the list covers Part 1,
// Bubbly Basin, so far. Its date (Part 1's, 2026-08-05) has no column now.
const EXPANSION_PASS = {
  name: "Expansion Pass",
  type: DLCType.DLC,
  description: "A three-part pass. Part 1, Bubbly Basin, adds an underwater area to explore with Dive.",
};

// No IGDB id for this game anywhere in the repo, so the slug finds it
const GAME = { slug: "pokemon-pokopia" };

export const lists: ListData[] = withIcons(
  [
    { game: GAME, type: AchievementSetType.COMPLETIONIST, ...BASE_SET },
    { game: GAME, type: AchievementSetType.COMPLETIONIST, ...DLC_SET, dlc: EXPANSION_PASS },
  ],
  ICONS,
  ICON_BASE
);
