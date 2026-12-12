/**
 * The RetroAchievements set behind each RetroAchievements list. Written by
 * scripts/find-retroachievements-ids.ts on 2026-12-09; import-retroachievements-lists.ts
 * reads it.
 *
 * `expected` is the set's size and `icon` its game icon as RetroAchievements
 * reported them then. A row with `raId: null` is skipped and reported until
 * someone picks one of its candidates (see the finder's header).
 */

import type { RetroAchievementsGame } from "../lib/retroachievements.js";

export const games: RetroAchievementsGame[] = [
  // IGDB id from release-dates-2026-10-06.json and family-dates-2026-10-06.json at 8979e21
  { game: { slug: "advance-wars", igdbId: 1691 }, title: "Advance Wars", console: "Game Boy Advance", raId: 506, expected: 92, icon: "https://media.retroachievements.org/Images/052963.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "advance-wars-2-black-hole-rising" }, title: "Advance Wars 2: Black Hole Rising", console: "Game Boy Advance", raId: 2593, expected: 72, icon: "https://media.retroachievements.org/Images/110820.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "advance-wars-dual-strike" }, title: "Advance Wars: Dual Strike", console: "Nintendo DS", raId: 5626, expected: 126, icon: "https://media.retroachievements.org/Images/033351.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "advance-wars-days-of-ruin" }, title: "Advance Wars: Days of Ruin", console: "Nintendo DS", raId: 9105, expected: 119, icon: "https://media.retroachievements.org/Images/043961.png" },
  // IGDB id from curated-catalog.ts (Castlevania Anniversary Collection) and release-dates-2026-10-06.json at 8979e21
  { game: { slug: "castlevania", igdbId: 1114 }, title: "Castlevania", console: "NES/Famicom", raId: 1462, expected: 74, icon: "https://media.retroachievements.org/Images/070132.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-ii-simon-s-quest" }, title: "Castlevania II: Simon's Quest", console: "NES/Famicom", raId: 1461, expected: 44, icon: "https://media.retroachievements.org/Images/079970.png" },
  // IGDB id from curated-catalog.ts (Castlevania Anniversary Collection) and release-dates-2026-10-06.json at 8979e21
  { game: { slug: "castlevania-the-adventure", igdbId: 1118 }, title: "Castlevania: The Adventure", console: "Game Boy", raId: 689, expected: 28, icon: "https://media.retroachievements.org/Images/130024.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-ii-belmont-s-revenge" }, title: "Castlevania II: Belmont's Revenge", console: "Game Boy", raId: 5013, expected: 45, icon: "https://media.retroachievements.org/Images/130025.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-legends" }, title: "Castlevania Legends", console: "Game Boy", raId: 5137, expected: 49, icon: "https://media.retroachievements.org/Images/131021.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-bloodlines" }, title: "Castlevania: Bloodlines", console: "Genesis/Mega Drive", raId: 69, expected: 54, icon: "https://media.retroachievements.org/Images/060798.png" },
  // IGDB id from curated-catalog.ts (games) and family-dates-2026-10-06.json at 8979e21
  { game: { slug: "castlevania-symphony-of-the-night", igdbId: 1128 }, title: "Castlevania: Symphony of the Night", console: "PlayStation", raId: 11240, expected: 105, icon: "https://media.retroachievements.org/Images/085764.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-circle-of-the-moon" }, title: "Castlevania: Circle of the Moon", console: "Game Boy Advance", raId: 745, expected: 109, icon: "https://media.retroachievements.org/Images/105343.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-harmony-of-dissonance" }, title: "Castlevania: Harmony of Dissonance", console: "Game Boy Advance", raId: 2353, expected: 93, icon: "https://media.retroachievements.org/Images/105376.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-aria-of-sorrow" }, title: "Castlevania: Aria of Sorrow", console: "Game Boy Advance", raId: 510, expected: 66, icon: "https://media.retroachievements.org/Images/085857.png" },
  // IGDB id from curated-catalog.ts (Castlevania Dominus Collection) and release-dates-leftovers-2026-10-07.json at 8979e21
  { game: { slug: "castlevania-dawn-of-sorrow", igdbId: 1136 }, title: "Castlevania: Dawn of Sorrow", console: "Nintendo DS", raId: 5522, expected: 68, icon: "https://media.retroachievements.org/Images/106339.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-portrait-of-ruin" }, title: "Castlevania: Portrait of Ruin", console: "Nintendo DS", raId: 9407, expected: 88, icon: "https://media.retroachievements.org/Images/105113.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-order-of-ecclesia" }, title: "Castlevania: Order of Ecclesia", console: "Nintendo DS", raId: 7010, expected: 94, icon: "https://media.retroachievements.org/Images/130908.png" },
  // IGDB id from release-dates-2026-10-06.json at 8979e21
  { game: { slug: "castlevania-lament-of-innocence", igdbId: 1135 }, title: "Castlevania: Lament of Innocence", console: "PlayStation 2", raId: 2679, expected: 112, icon: "https://media.retroachievements.org/Images/105341.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-curse-of-darkness" }, title: "Castlevania: Curse of Darkness", console: "PlayStation 2", raId: 2805, expected: 135, icon: "https://media.retroachievements.org/Images/106467.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "castlevania-judgment" }, title: "Castlevania Judgment", console: "Wii", raId: 34606, expected: 87, icon: "https://media.retroachievements.org/Images/130105.png" },
  // IGDB id from release-dates-2026-10-06.json at 8979e21
  { game: { slug: "mario-kart-ds", igdbId: 2345 }, title: "Mario Kart DS", console: "Nintendo DS", raId: 12711, expected: 132, icon: "https://media.retroachievements.org/Images/072928.png" },
  // IGDB id from curated-catalog.ts (the 2002 remake's REMAKE_OF) and ambiguous-families-2026-10-06.csv at 8979e21
  { game: { slug: "resident-evil", igdbId: 424 }, title: "Resident Evil", console: "PlayStation", raId: 29328, expected: 64, icon: "https://media.retroachievements.org/Images/103090.png" },
  // IGDB id from curated-catalog.ts (games)
  // UNRESOLVED: pick one of the candidates
  {
    game: { slug: "resident-evil-2-3", igdbId: 880 },
    title: "Resident Evil 2",
    console: "PlayStation",
    raId: null,
    expected: null,
    candidates: [
      { id: 29328, title: "Resident Evil", achievements: 64 },
      { id: 11245, title: "Resident Evil 2: DualShock Ver.", achievements: 131 },
    ],
  },
  // IGDB id from curated-catalog.ts (games)
  { game: { slug: "resident-evil-3-nemesis", igdbId: 966 }, title: "Resident Evil 3: Nemesis", console: "PlayStation", raId: 11265, expected: 119, icon: "https://media.retroachievements.org/Images/107651.png" },
  // IGDB id from release-dates-2026-10-06.json at 8979e21
  { game: { slug: "silent-hill", igdbId: 480 }, title: "Silent Hill", console: "PlayStation", raId: 11252, expected: 66, icon: "https://media.retroachievements.org/Images/099257.png" },
  // IGDB id from curated-catalog.ts (the 2024 remake's REMAKE_OF) and ambiguous-families-2026-10-06.csv at 8979e21
  { game: { slug: "silent-hill-2", igdbId: 481 }, title: "Silent Hill 2", console: "PlayStation 2", raId: 1324, expected: 66, icon: "https://media.retroachievements.org/Images/107334.png" },
  // IGDB id from curated-catalog.ts (games)
  { game: { slug: "silent-hill-3", igdbId: 482 }, title: "Silent Hill 3", console: "PlayStation 2", raId: 1335, expected: 66, icon: "https://media.retroachievements.org/Images/071275.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "silent-hill-4-the-room" }, title: "Silent Hill 4: The Room", console: "PlayStation 2", raId: 1336, expected: 66, icon: "https://media.retroachievements.org/Images/107573.png" },
  // IGDB id from release-dates-2026-10-06.json at 8979e21
  { game: { slug: "the-legend-of-zelda-ocarina-of-time", igdbId: 1029 }, title: "The Legend of Zelda: Ocarina of Time", console: "Nintendo 64", raId: 10113, expected: 97, icon: "https://media.retroachievements.org/Images/022051.png" },
  // IGDB id from family-dates-2026-10-06.json and release-dates-2026-10-06.json at 8979e21
  { game: { slug: "the-legend-of-zelda-ocarina-of-time-3d", igdbId: 1039 }, title: "The Legend of Zelda: Ocarina of Time 3D", console: "Nintendo 64", raId: 10113, expected: 97, icon: "https://media.retroachievements.org/Images/022051.png", cloneOf: "the-legend-of-zelda-ocarina-of-time" },
  // IGDB id from release-dates-2026-10-06.json at 8979e21
  { game: { slug: "the-legend-of-zelda-majora-s-mask", igdbId: 1030 }, title: "The Legend of Zelda: Majora's Mask", console: "Nintendo 64", raId: 10679, expected: 96, icon: "https://media.retroachievements.org/Images/045842.png" },
  // no IGDB id in the repo's data: found by slug
  { game: { slug: "the-legend-of-zelda-majoras-mask-3d" }, title: "The Legend of Zelda: Majora's Mask 3D", console: "Nintendo 64", raId: 10679, expected: 96, icon: "https://media.retroachievements.org/Images/045842.png", cloneOf: "the-legend-of-zelda-majora-s-mask" },
  // IGDB id from family-dates-2026-10-06.json and release-dates-2026-10-06.json at 8979e21
  { game: { slug: "new-super-mario-bros", igdbId: 1076 }, title: "New Super Mario Bros.", console: "Nintendo DS", raId: 11729, expected: 112, icon: "https://media.retroachievements.org/Images/046594.png" },
  // IGDB id from family-dates-2026-10-06.json and release-dates-2026-10-06.json at 8979e21
  { game: { slug: "mario-kart-double-dash", igdbId: 2344 }, title: "Mario Kart: Double Dash!!", console: "GameCube", raId: 7693, expected: 65, icon: "https://media.retroachievements.org/Images/091536.png" },
];
