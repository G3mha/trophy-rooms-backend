/**
 * The catalog curation a fresh IGDB import (import-platform-games.ts, then
 * import-game-relations.ts) doesn't produce, applied by
 * scripts/apply-curated-catalog.ts. It replaces the old-model fix and import
 * scripts; each block names the script or data file its values come from,
 * copied as that source has them.
 *
 * Games are named by slug: the old GameFamily slug, which is the new Game
 * slug, or IGDB's slug for a game an entry creates. `igdbId` and `title` are
 * fallbacks when the slug isn't found (see GameRef). Platforms are
 * seed-platforms.ts slugs; steam, epic and gog are storefronts and mean pc.
 * Dates are YYYY-MM-DD.
 */

import type { DLCType, Region } from "@prisma/client";

/** Which Game an entry is about: the Game with this slug, else with this IGDB id (its own, else one of its Releases'), else with exactly this title. */
export interface GameRef {
  game: string;
  igdbId?: number;
  // The old scripts found families by title
  title?: string;
}

/** A cover URL, or the cover of the first of these IGDB games that has one. */
export type Cover = { url: string } | { igdbSlugs: string[] };

export interface CuratedRelease {
  platform: string;
  // The IGDB entry this Release is: an existing Release of the Game with this
  // id on the platform, under another Edition, is moved to this one
  igdbId?: number;
  // The Release's date. When none of its ReleaseDates is on this day, they're
  // replaced by this one, in `region` (WORLDWIDE when the source names none:
  // the old catalog kept one date per release)
  date?: string;
  region?: Region;
  cover?: Cover;
  // The Edition whose Release on this platform becomes this one's (the old
  // scripts' "relink from Standard")
  moveFrom?: string;
}

/**
 * A Game to make sure of. A Game the catalog lacks is created from `title`
 * and `releases` (at least one), with its Standard Edition; an entry without
 * them is reported and fails the run. On a Game that exists, the fields given
 * are set and the releases are made sure of under its Standard Edition.
 */
export interface CuratedGame extends GameRef {
  // IGDB's id, summary and cover for a Game created here
  igdbSlug?: string;
  description?: string;
  cover?: Cover;
  firstReleaseDate?: string;
  releases?: CuratedRelease[];
  note?: string;
}

/**
 * An Edition of a Game, found by its slug, else by an alias (IGDB's version
 * title), else as the Edition holding a Release with one of `releases`'
 * igdbIds on that platform; found under another name, it's renamed. "Standard"
 * is the Game's default Edition. Without `releases` the Edition must exist and
 * only its fields and its Releases' covers are set.
 */
export interface CuratedEdition extends GameRef {
  name: string;
  aliases?: string[];
  description?: string;
  // For each of `releases` without its own, or every Release of the Edition when none are listed
  cover?: Cover;
  releases?: CuratedRelease[];
  // DLC names (with or without the game's title in front), made with findOrCreateDlc when missing
  includedDlcs?: string[];
  note?: string;
}

export interface CuratedDlc extends GameRef {
  name: string;
  type: DLCType;
  description?: string;
}

export type ReleaseFix =
  // The Game's Release on `from` is really on `to` (store evidence in `note`)
  | (GameRef & { kind: "move"; from: string; to: string; date?: string; note: string })
  // The Game's Releases on `platform` aren't releases (backward compatibility,
  // a patch, a next-gen listing the stores don't sell). Deleted when nothing
  // uses them; reported "absent" when there are none.
  | (GameRef & { kind: "remove"; platform: string; note: string });

/**
 * A reviewed row of the Switch 2 games the platform import lists as
 * needs-edition-name: "added" puts a Switch 2 Release under the Edition
 * `name` (Nintendo's eShop name; "Standard" when it's sold under the game's
 * own name); "skip" adds nothing.
 */
export interface Switch2Edition extends GameRef {
  decision: "added" | "skip";
  name?: string;
  date?: string;
  cover?: string;
  note: string;
}

export interface CuratedCatalog {
  games: CuratedGame[];
  dlcs: CuratedDlc[];
  editions: CuratedEdition[];
  releaseFixes: ReleaseFix[];
  switch2Editions: Switch2Edition[];
}

export const games: CuratedGame[] = [
  // import-switch1-special-editions.ts: families it created
  { game: "pokken-tournament", title: "Pokkén Tournament", igdbSlug: "pokken-tournament", releases: [{ platform: "wii-u", date: "2016-03-18" }] },
  { game: "xenoblade-chronicles-x", title: "Xenoblade Chronicles X", igdbSlug: "xenoblade-chronicles-x", releases: [{ platform: "wii-u", date: "2015-12-04" }] },
  { game: "dark-souls", title: "Dark Souls", igdbSlug: "dark-souls", releases: [{ platform: "ps3", date: "2011-10-04" }, { platform: "xbox-360", date: "2011-10-04" }] },
  { game: "divinity-original-sin-2", title: "Divinity: Original Sin 2", igdbSlug: "divinity-original-sin-2", releases: [{ platform: "steam", date: "2017-09-14" }] },
  // Its slug was gta-the-trilogy-definitive-edition; a Game created here takes IGDB's
  {
    game: "grand-theft-auto-the-trilogy-the-definitive-edition",
    title: "Grand Theft Auto: The Trilogy - The Definitive Edition",
    igdbSlug: "grand-theft-auto-the-trilogy-the-definitive-edition",
    releases: ["switch", "ps4", "ps5", "xbox-one", "xbox-series"].map((platform) => ({ platform, date: "2021-11-11" })),
  },

  // import-switch2-special-editions.ts: a family it created, Switch Releases it added, dates it set
  {
    game: "hitman-world-of-assassination",
    title: "Hitman: World of Assassination",
    igdbSlug: "hitman-world-of-assassination",
    releases: [{ platform: "ps5", date: "2023-01-26" }, { platform: "xbox-series", date: "2023-01-26" }, { platform: "steam", date: "2023-01-26" }],
  },
  { game: "metroid-prime-4-beyond", releases: [{ platform: "switch", date: "2025-12-04" }], note: "cross-gen Switch release" },
  {
    game: "hades-ii",
    releases: [{ platform: "switch", date: "2025-09-25" }, { platform: "switch-2", date: "2025-09-25" }, { platform: "ps5", date: "2026-04-14" }],
    note: "v1.0 on Switch and Switch 2; PS5 later",
  },

  // import-all-platform-editions.ts: families it created, and the Releases it added to Batman: Arkham City
  { game: "metal-gear-solid-3-snake-eater", title: "Metal Gear Solid 3: Snake Eater", igdbSlug: "metal-gear-solid-3-snake-eater", releases: [{ platform: "ps2", date: "2004-11-17" }] },
  {
    game: "resident-evil-4",
    title: "Resident Evil 4",
    igdbSlug: "resident-evil-4",
    releases: [{ platform: "gamecube", date: "2005-01-11" }, { platform: "ps2", date: "2005-10-25" }],
  },
  {
    game: "the-elder-scrolls-v-skyrim",
    title: "The Elder Scrolls V: Skyrim",
    igdbSlug: "the-elder-scrolls-v-skyrim",
    releases: [{ platform: "ps3", date: "2011-11-11" }, { platform: "xbox-360", date: "2011-11-11" }, { platform: "switch", date: "2017-11-17" }],
  },
  { game: "the-last-of-us", title: "The Last of Us", igdbSlug: "the-last-of-us", releases: [{ platform: "ps3", date: "2013-06-14" }] },
  { game: "batman-arkham-city", releases: [{ platform: "ps3", date: "2011-10-18" }, { platform: "xbox-360", date: "2011-10-18" }] },

  // scripts/data/nextgen-editions-review-2026-10-07.csv, rows marked keep: the store sells a native version IGDB has no date for, so the import leaves it out. No date: the old one was the family's, not this platform's
  { game: "3d-minigolf-1", igdbId: 143059, releases: [{ platform: "ps5", igdbId: 143059 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP1643-CUSA09279_00-3DMINIGOLF000000, UP1643-PPSA03647_00-3DMINIGOLFPS50US platforms ['PS4™', 'PS5'])" },
  { game: "amber-alert", igdbId: 306398, releases: [{ platform: "ps5", igdbId: 306398 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Amber Alert Director's cut\" platforms ['PS4', 'PS5'])" },
  { game: "astro-bouncer", igdbId: 103472, releases: [{ platform: "ps5", igdbId: 103472 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Cazzarion: Astro Bouncer\" platforms ['PS4', 'PS5'])" },
  { game: "cast-n", igdbId: 299489, releases: [{ platform: "ps5", igdbId: 299489 }], note: "store has a native version (second check, 2026-10-08) (PS Store EP5645-PPSA29436_00-0003071209201979, UP5464-CUSA37262_00-7958152268145002 platforms ['PS4™', 'PS5'])" },
  { game: "cat-pipes", igdbId: 244275, releases: [{ platform: "ps5", igdbId: 244275 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP8511-PPSA17986_00-0119008763128775 platforms ['PS5'])" },
  { game: "cities-skylines-ii", igdbId: 240902, releases: [{ platform: "ps5", igdbId: 240902 }], note: "console release is TBD on IGDB; kept as upcoming with its date cleared (PS Store platforms - products -)" },
  { game: "d-laser", igdbId: 272186, releases: [{ platform: "ps5", igdbId: 272186 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP5464-CUSA35859_00-2258915926935858, UP5464-PPSA29536_00-0000000000DLASER platforms ['PS4™', 'PS5'])" },
  { game: "delirium-2", igdbId: 234755, releases: [{ platform: "ps5", igdbId: 234755 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Delirium PS4 & PS5\" platforms ['PS5'])" },
  { game: "dice-assassin", igdbId: 267806, releases: [{ platform: "ps5", igdbId: 267806 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP8511-CUSA50486_00-0767956673313146, UP8511-PPSA25238_00-0087613539028625 platforms ['PS4™', 'PS5'])" },
  { game: "nom-nom-apocalypse", igdbId: 104901, releases: [{ platform: "ps5", igdbId: 104901 }], note: "store has a native version (second check, 2026-10-08) (PS Store UB0837-CUSA55193_00-0858079139623763, UB0837-PPSA30965_00-0566231130514924 platforms ['PS4™', 'PS5'])" },
  { game: "rabisco", igdbId: 121867, releases: [{ platform: "ps5", igdbId: 121867 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Rabisco+ PS4 & PS5\" platforms ['PS5'])" },
  { game: "tappump", igdbId: 265085, releases: [{ platform: "ps5", igdbId: 265085 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP5464-CUSA35927_00-8718572545418166, UP5464-PPSA29872_00-0184080560309048 platforms ['PS4™', 'PS5'])" },
  { game: "speed-dates", igdbId: 240701, releases: [{ platform: "xbox-series", igdbId: 240701 }], note: "store has a native version (second check, 2026-10-08) (Microsoft Store 9PHHZTX48T11 Speed dates - Winter edition gen9=yes console=yes; Microsoft Store 9P1QZ84FR33Q Speed Dates Summer Edition gen9=yes console=yes)" },
  { game: "adam-wolfe", igdbId: 26860, releases: [{ platform: "ps5", igdbId: 26860 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "case-2-animatronics-survival", igdbId: 99300, releases: [{ platform: "ps5", igdbId: 99300 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "charlie-the-roach", igdbId: 156883, releases: [{ platform: "ps5", igdbId: 156883 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "corbid-a-colorful-adventure", igdbId: 223157, releases: [{ platform: "ps5", igdbId: 223157 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "cybertrash-statyx", igdbId: 258390, releases: [{ platform: "ps5", igdbId: 258390 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "days-of-doom", igdbId: 251728, releases: [{ platform: "ps5", igdbId: 251728 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "dead-age-2", igdbId: 127098, releases: [{ platform: "ps5", igdbId: 127098 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "dead-mans-diary", igdbId: 194871, releases: [{ platform: "ps5", igdbId: 194871 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "deathwish-enforcers", igdbId: 203766, releases: [{ platform: "ps5", igdbId: 203766 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "drive-me-crazy", igdbId: 327086, releases: [{ platform: "ps5", igdbId: 327086 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "dungeons-of-the-deep", igdbId: 151396, releases: [{ platform: "ps5", igdbId: 151396 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "erra-exordium", igdbId: 123101, releases: [{ platform: "ps5", igdbId: 123101 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "hatup", igdbId: 204093, releases: [{ platform: "ps5", igdbId: 204093 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "juicy-realm", igdbId: 75263, releases: [{ platform: "ps5", igdbId: 75263 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "jump-challenge", igdbId: 185284, releases: [{ platform: "ps5", igdbId: 185284 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "little-nightmares-ii", igdbId: 121760, releases: [{ platform: "ps5", igdbId: 121760 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "mech-armada", igdbId: 145929, releases: [{ platform: "ps5", igdbId: 145929 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "mineral", igdbId: 302438, releases: [{ platform: "ps5", igdbId: 302438 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "mystic-gate-1", igdbId: 212005, releases: [{ platform: "ps5", igdbId: 212005 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "neon-chrome", igdbId: 18954, releases: [{ platform: "ps5", igdbId: 18954 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "notice-me-leena-senpai", igdbId: 204057, releases: [{ platform: "ps5", igdbId: 204057 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "pocket-bravery", igdbId: 145354, releases: [{ platform: "ps5", igdbId: 145354 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "pocket-puzzle", igdbId: 249935, releases: [{ platform: "ps5", igdbId: 249935 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "popcorn-rocket", igdbId: 226021, releases: [{ platform: "ps5", igdbId: 226021 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "richman-11", igdbId: 220664, releases: [{ platform: "ps5", igdbId: 220664 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "rin-the-last-child", igdbId: 199253, releases: [{ platform: "ps5", igdbId: 199253 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "sakura-bunny-girls", igdbId: 255464, releases: [{ platform: "ps5", igdbId: 255464 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "shredders", igdbId: 136084, releases: [{ platform: "ps5", igdbId: 136084 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "swoon-earth-escape", igdbId: 225894, releases: [{ platform: "ps5", igdbId: 225894 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "the-sisters-2-road-to-fame", igdbId: 249972, releases: [{ platform: "ps5", igdbId: 249972 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "train-life-a-railway-simulator", igdbId: 163012, releases: [{ platform: "ps5", igdbId: 163012 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "tribe-primitive-builder", igdbId: 118137, releases: [{ platform: "ps5", igdbId: 118137 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "trigger-dungeon", igdbId: 187256, releases: [{ platform: "ps5", igdbId: 187256 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "ufouria-the-saga-2", igdbId: 274086, releases: [{ platform: "ps5", igdbId: 274086 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "winter-sports-games", igdbId: 125029, releases: [{ platform: "ps5", igdbId: 125029 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "would-you-like-to-run-an-idol-cafe-3", igdbId: 192650, releases: [{ platform: "ps5", igdbId: 192650 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "american-truck-simulator", igdbId: 9667, releases: [{ platform: "xbox-series", igdbId: 9667 }], note: "store has a native version; IGDB is missing the date (9NBLGGH5KL3J American Truck Simulator 2016 gen9=no console=yes; 9NWWKCK9KD5F American Truck Simulator gen9=yes console=no)" },
  { game: "apolune-2", igdbId: 149511, releases: [{ platform: "xbox-series", igdbId: 149511 }], note: "store has a native version; IGDB is missing the date (search: 9PPDL14VGG0G Apolune 2 gen9=yes console=yes)" },
  { game: "behind-closed-doors-a-developers-tale", igdbId: 173211, releases: [{ platform: "xbox-series", igdbId: 173211 }], note: "store has a native version; IGDB is missing the date (9P4W5FW4NMBN Behind Closed Doors: A Developer's Tale (Xbox Series X|S) gen9=yes console=yes; 9MZ1X3Z47DML Behind Closed Doors: A Developer's Tale gen9=no console=yes)" },
  { game: "curse-of-the-crimson-stag", igdbId: 400795, releases: [{ platform: "xbox-series", igdbId: 400795 }], note: "store has a native version; IGDB is missing the date (search: 9NJ95PDLR0GK Curse of the Crimson Stag gen9=yes console=no)" },
  { game: "dayz", igdbId: 2117, releases: [{ platform: "xbox-series", igdbId: 2117 }], note: "store has a native version; IGDB is missing the date (BSR9NLHVF1KL DayZ gen9=yes console=yes)" },
  { game: "disco-simulator", igdbId: 129269, releases: [{ platform: "xbox-series", igdbId: 129269 }], note: "store has a native version; IGDB is missing the date (search: 9NSZ56HL2GKZ Disco Simulator gen9=yes console=yes)" },
  { game: "euro-truck-simulator-2", igdbId: 3070, releases: [{ platform: "xbox-series", igdbId: 3070 }], note: "store has a native version; IGDB is missing the date (9NLVC6STPS52 Euro Truck Simulator 2 gen9=yes console=no)" },
  { game: "hard-west-2", igdbId: 116014, releases: [{ platform: "xbox-series", igdbId: 116014 }], note: "store has a native version; IGDB is missing the date (9MXQXWV8CLV6 Hard West 2 gen9=yes console=no)" },
  { game: "little-nightmares-ii", igdbId: 121760, releases: [{ platform: "xbox-series", igdbId: 121760 }], note: "store has a native version; IGDB is missing the date (C1H74N0TR8KT Little Nightmares II Enhanced Edition gen9=yes console=yes)" },
  { game: "rin-the-last-child", igdbId: 199253, releases: [{ platform: "xbox-series", igdbId: 199253 }], note: "store has a native version; IGDB is missing the date (9N5WTLZRHLK0 RIN: The Last Child gen9=yes console=yes)" },
  { game: "the-sekimeiya-spun-glass", igdbId: 141500, releases: [{ platform: "xbox-series", igdbId: 141500 }], note: "store has a native version; IGDB is missing the date (search: 9P1F1B4S2GK8 The Sekimeiya: Spun Glass gen9=yes console=yes)" },
  { game: "vigor", igdbId: 103328, releases: [{ platform: "xbox-series", igdbId: 103328 }], note: "store has a native version; IGDB is missing the date (BQL8L17RV09Z Vigor gen9=yes console=yes)" },

  // scripts/data/family-dates-review-2026-10-06.csv, rows marked keep: the family date kept against IGDB's first Western release (igdb_first_western in the note)
  { game: "12-orbits", igdbId: 90578, title: "12 Orbits", firstReleaseDate: "2016-10-24", note: "IGDB 2016-07-09 (later-western)" },
  { game: "aeterna-noctis", igdbId: 144380, title: "Aeterna Noctis", firstReleaseDate: "2021-12-15", note: "IGDB 2021-12-14 (later-western)" },
  { game: "amazing-frog", igdbId: 36143, title: "Amazing Frog?", firstReleaseDate: "2014-11-21", note: "IGDB 2013-04-05 (later-western)" },
  { game: "atlantic-quest", igdbId: 85504, title: "Atlantic Quest", firstReleaseDate: "2011-04-27", note: "IGDB 2011-02-24 (later-western)" },
  { game: "atrapa-la-bandera", igdbId: 204455, title: "Atrapa la Bandera", firstReleaseDate: "2016-01-19", note: "IGDB 2015-12-18 (later-western)" },
  { game: "beach-buggy-racing", igdbId: 11287, title: "Beach Buggy Racing", firstReleaseDate: "2014-12-31", note: "IGDB 2014-09-16 (later-western)" },
  { game: "big-adventure-trip-to-europe", igdbId: 237359, title: "Big Adventure: Trip to Europe", firstReleaseDate: "2023-02-10", note: "IGDB 2021-06-05 (later-western)" },
  { game: "bloody-roar-2", igdbId: 4140, title: "Bloody Roar 2", firstReleaseDate: "1999-05-26", note: "IGDB 1998-12-31 (later-western)" },
  { game: "chronicles-of-albian-the-magic-convention", igdbId: 232567, title: "Chronicles of Albian: The Magic Convention", firstReleaseDate: "2023-01-19", note: "IGDB 2010-12-02 (later-western)" },
  { game: "conflict-denied-ops", igdbId: 5634, title: "Conflict: Denied Ops", firstReleaseDate: "2008-02-08", note: "IGDB 2008-02-07 (later-western)" },
  { game: "cooking-festival", igdbId: 147632, title: "Cooking Festival", firstReleaseDate: "2021-01-28", note: "IGDB 2020-06-02 (later-western)" },
  { game: "cool-ball", igdbId: 92263, title: "Cool Ball", firstReleaseDate: "1992-12-31", note: "IGDB 1990-12-31 (later-western)" },
  { game: "crazy-climber", igdbId: 4611, title: "Crazy Climber", firstReleaseDate: "1982-12-31", note: "IGDB 1980-12-31 (later-western)" },
  { game: "ducati-challenge", igdbId: 118892, title: "Ducati Challenge", firstReleaseDate: "2012-02-28", note: "IGDB 2011-05-24 (later-western)" },
  { game: "duck-hunting-challenge", igdbId: 115333, title: "Duck Hunting Challenge", firstReleaseDate: "2019-02-22", note: "IGDB 2018-12-17 (later-western)" },
  { game: "eastville-chronicles-the-drama-queen-murder", igdbId: 122438, title: "Eastville Chronicles: The Drama Queen Murder", firstReleaseDate: "2019-07-18", note: "IGDB 2012-06-17 (later-western)" },
  { game: "full-house-poker", igdbId: 17472, title: "Full House Poker", firstReleaseDate: "2011-03-16", note: "IGDB 2011-02-15 (later-western)" },
  { game: "galaga", igdbId: 2751, title: "Galaga", firstReleaseDate: "2006-07-26", note: "IGDB 1981-12-01 (later-western)" },
  { game: "geometric-feel-the-beats", igdbId: 224206, title: "Geometric Feel the Beats", firstReleaseDate: "2020-08-19", note: "IGDB 2020-06-22 (later-western)" },
  { game: "hammerhelm", igdbId: 47136, title: "HammerHelm", firstReleaseDate: "2021-04-29", note: "IGDB 2017-07-27 (later-western)" },
  { game: "hatsune-miku-vr-future-live", igdbId: 99752, title: "Hatsune Miku: VR Future Live", firstReleaseDate: "2017-01-23", note: "IGDB 2016-10-13 (later-western)" },
  { game: "hole-io", igdbId: 263553, title: "Hole io", firstReleaseDate: "2023-09-01", note: "IGDB 2018-06-21 (later-western)" },
  { game: "hopes-farm", igdbId: 127000, title: "Hope's Farm", firstReleaseDate: "2021-07-03", note: "IGDB 2019-12-13 (later-western)" },
  { game: "hotel-mogul", igdbId: 54081, title: "Hotel Mogul", firstReleaseDate: "2009-12-01", note: "IGDB 2009-06-25 (later-western)" },
  { game: "ill-be-your-ideal-lover-my-dream-lover", igdbId: 231026, title: "I'll be your ideal lover! My Dream Lover", firstReleaseDate: "2023-01-05", note: "IGDB 2022-12-21 (later-western)" },
  { game: "infinite-arrow", igdbId: 187766, title: "Infinite Arrow", firstReleaseDate: "2020-12-17", note: "IGDB 2019-08-27 (later-western)" },
  { game: "knives-out", igdbId: 77776, title: "Knives Out", firstReleaseDate: "2017-11-14", note: "IGDB 2017-05-23 (later-western)" },
  { game: "mind-loop", igdbId: 322063, title: "Mind Loop", firstReleaseDate: "2024-11-04", note: "IGDB 2024-10-26 (later-western)" },
  { game: "occultism-interrogation-the-ritual-of-little-nightmares", igdbId: 164922, title: "Occultism Interrogation: The Ritual of Little Nightmares", firstReleaseDate: "2021-11-01", note: "IGDB 2021-03-11 (later-western)" },
  { game: "psycho-soldier", igdbId: 41086, title: "Psycho Soldier", firstReleaseDate: "1988-12-31", note: "IGDB 1987-12-31 (later-western)" },
  { game: "saturday-night-speedway", igdbId: 43648, title: "Saturday Night Speedway", firstReleaseDate: "2004-04-11", note: "IGDB 2004-03-09 (later-western)" },
  { game: "self-gunsbase", igdbId: 149386, title: "Self Gunsbase", firstReleaseDate: "2023-02-27", note: "IGDB 2022-11-17 (later-western)" },
  { game: "skyscraper", igdbId: 9422, title: "Skyscraper", firstReleaseDate: "2008-11-24", note: "IGDB 2008-10-31 (later-western)" },
  { game: "tempus", igdbId: 192223, title: "Tempus", firstReleaseDate: "2022-07-11", note: "IGDB 2022-03-02 (later-western)" },
  { game: "the-hive-2", igdbId: 95385, title: "The Hive", firstReleaseDate: "1995-12-31", note: "IGDB 1995-11-06 (later-western)" },
  { game: "theme-park", igdbId: 283, title: "Theme Park", firstReleaseDate: "1994-12-31", note: "IGDB 1994-01-02 (later-western)" },
  { game: "unimime-unicycle-madness", igdbId: 251594, title: "Unimime: Unicycle Madness", firstReleaseDate: "2023-06-22", note: "IGDB 2021-08-06 (later-western)" },
  { game: "zoo-orbs", igdbId: 396870, title: "Zoo Orbs", firstReleaseDate: "2026-04-01", note: "IGDB 2026-03-31 (later-western)" },
  { game: "auditorium", igdbId: 15282, title: "Auditorium", firstReleaseDate: "2008-04-01", note: "IGDB 2009-02-04 (unmatched)" },
  { game: "beyblade-x-evobattle", igdbId: 369115, title: "Beyblade X Evobattle", firstReleaseDate: "2025-11-12", note: "IGDB 2025-11-13 (unmatched)" },
  { game: "castle-of-shikigami", igdbId: 28519, title: "Castle of Shikigami", firstReleaseDate: "2003-03-26", note: "IGDB 2014-10-02 (unmatched)" },
  { game: "cyberball-2072", igdbId: 23070, title: "Cyberball 2072", firstReleaseDate: "1989-12-31", note: "IGDB 1989-08-01 (unmatched)" },
  { game: "descent", igdbId: 1872, title: "Descent", firstReleaseDate: "1994-12-31", note: "IGDB 1995-03-03 (unmatched)" },
  { game: "destinia", igdbId: 349093, title: "Destinia", firstReleaseDate: "2010-10-04", note: "IGDB 2011-09-15 (unmatched)" },
  { game: "doc-clock-the-toasted-sandwich-of-time", igdbId: 27900, title: "Doc Clock: The Toasted Sandwich of Time", firstReleaseDate: "2010-10-15", note: "IGDB 2010-10-16 (unmatched)" },
  { game: "equinox-1", igdbId: 100180, title: "Equinox", firstReleaseDate: "1993-03-01", note: "IGDB 1993-11-12 (unmatched)" },
  { game: "eyes-the-horror-game", igdbId: 63565, title: "Eyes: The Horror Game", firstReleaseDate: "2013-04-11", note: "IGDB 2013-02-11 (unmatched)" },
  { game: "fighting-vipers-2", igdbId: 39447, title: "Fighting Vipers 2", firstReleaseDate: "1998-04-01", note: "IGDB 1998-08-01 (unmatched)" },
  { game: "frankenstein-through-the-eyes-of-the-monster", igdbId: 46055, title: "Frankenstein: Through the Eyes of the Monster", firstReleaseDate: "1995-02-01", note: "IGDB 1995-10-03 (unmatched)" },
  { game: "fraymakers", igdbId: 141090, title: "Fraymakers", firstReleaseDate: "2023-01-19", note: "IGDB 2023-01-18 (unmatched)" },
  { game: "latte-stand-tycoon-plus", igdbId: 130214, title: "Latte Stand Tycoon +", firstReleaseDate: "2019-11-30", note: "IGDB 2023-07-21 (unmatched)" },
  { game: "lethal-league", igdbId: 8262, title: "Lethal League", firstReleaseDate: "2013-04-30", note: "IGDB 2014-08-27 (unmatched)" },
  { game: "mobil-1-rally-championship", igdbId: 793, title: "Mobil 1 Rally Championship", firstReleaseDate: "2000-01-31", note: "IGDB 1999-11-19 (unmatched)" },
  { game: "nhl-powerplay-96", igdbId: 45122, title: "NHL Powerplay '96", firstReleaseDate: "1996-02-01", note: "IGDB 1996-07-01 (unmatched)" },
  { game: "parkasaurus", igdbId: 76422, title: "Parkasaurus", firstReleaseDate: "2020-08-12", note: "IGDB 2020-08-13 (unmatched)" },
  { game: "pepsi-max-extreme-sports", igdbId: 110806, title: "Pepsi Max Extreme Sports", firstReleaseDate: "2000-10-27", note: "IGDB 2001-12-07 (unmatched)" },
  { game: "rec-room", igdbId: 32617, title: "Rec Room", firstReleaseDate: "2016-06-01", note: "IGDB 2016-06-28 (unmatched)" },
  { game: "strike-force-heroes", igdbId: 277203, title: "Strike Force Heroes", firstReleaseDate: "2012-07-09", note: "IGDB 2023-11-10 (unmatched)" },
  { game: "time-crisis-2nd-strike", igdbId: 21751, title: "Time Crisis: 2nd Strike", firstReleaseDate: "2001-09-02", note: "IGDB 2010-09-14 (unmatched)" },
  { game: "total-football-management", igdbId: 94320, title: "Total Football Management", firstReleaseDate: "1996-12-31", note: "IGDB 1996-10-31 (unmatched)" },
  { game: "ultratron", igdbId: 14327, title: "Ultratron", firstReleaseDate: "2013-03-18", note: "IGDB 2005-06-15 (unmatched)" },
  { game: "voidtrain", igdbId: 123925, title: "Voidtrain", firstReleaseDate: "2021-08-12", note: "IGDB 2023-05-09 (unmatched)" },
  { game: "warcraft-ii-tides-of-darkness", igdbId: 130, title: "Warcraft II: Tides of Darkness", firstReleaseDate: "1995-12-09", note: "IGDB 1995-12-05 (unmatched)" },
  { game: "zeldas-adventure", igdbId: 8534, title: "Zelda's Adventure", firstReleaseDate: "1994-06-05", note: "IGDB 1996-05-10 (unmatched)" },
  // scripts/data/family-dates-after-import-2026-10-07.json and family-dates-from-editions-2026-10-07.json (applied by fix-release-dates.ts; later than the review sheet, so they win): the family date is its earliest edition's
  { game: "arcade-essentials", firstReleaseDate: "2010-12-07", note: "earliest edition (psp)" },
  { game: "breakquest-extra-evolution", firstReleaseDate: "2012-10-16", note: "earliest edition (psp)" },
  { game: "dora-the-explorer-doras-big-birthday-adventure", firstReleaseDate: "2010-11-02", note: "earliest edition (ps2)" },
  { game: "fightbox", firstReleaseDate: "2004-02-06", note: "earliest edition (gba)" },
  { game: "fish-tank", firstReleaseDate: "2010-08-18", note: "earliest edition (psp)" },
  { game: "wsc-real-08-world-snooker-championship", firstReleaseDate: "2008-07-04", note: "earliest edition (ps2)" },
  { game: "mote-workshop", firstReleaseDate: "2026-02-05", note: "earliest edition (ps4)" },
  { game: "space-harrier-ii", firstReleaseDate: "1989-08-14", note: "earliest edition (genesis)" },
  { game: "tennis-masters-series-2003", firstReleaseDate: "2002-09-25", note: "earliest edition (gba)" },
  { game: "the-chessmaster", firstReleaseDate: "1989-11-01", note: "earliest edition (nes)" },
  { game: "resident-evil", firstReleaseDate: "1996-03-30", note: "no IGDB first Western release; earliest edition is PlayStation" },
];

export const dlcs: CuratedDlc[] = [
  // import-switch2-special-editions.ts: the Elden Ring Tarnished Edition's description says it includes this expansion
  { game: "elden-ring", title: "Elden Ring", name: "Shadow of the Erdtree", type: "EXPANSION" },
];

export const editions: CuratedEdition[] = [
  // import-switch1-special-editions.ts, with covers from fix-split-shared-edition-versions.ts (Deluxe)
  {
    game: "new-super-mario-bros-u",
    title: "New Super Mario Bros. U",
    name: "Deluxe",
    cover: { igdbSlugs: ["new-super-mario-bros-u-deluxe"] },
    releases: [{ platform: "switch" }],
    note: "was its own family, New Super Mario Bros. U Deluxe",
  },
  { game: "hyrule-warriors", title: "Hyrule Warriors", name: "Definitive Edition", releases: [{ platform: "switch", date: "2018-05-18" }], note: "was its own family, Hyrule Warriors: Definitive Edition" },
  { game: "mario-kart-8", title: "Mario Kart 8", name: "Deluxe", cover: { igdbSlugs: ["mario-kart-8-deluxe"] }, releases: [{ platform: "switch", date: "2017-04-28" }] },
  { game: "pikmin-3", title: "Pikmin 3", name: "Deluxe", cover: { igdbSlugs: ["pikmin-3-deluxe"] }, releases: [{ platform: "switch", date: "2020-10-30" }] },
  {
    game: "kirbys-return-to-dream-land",
    title: "Kirby's Return to Dream Land",
    name: "Deluxe",
    cover: { igdbSlugs: ["kirby-s-return-to-dream-land-deluxe", "kirbys-return-to-dream-land-deluxe"] },
    releases: [{ platform: "switch", date: "2023-02-24" }],
  },
  { game: "pokken-tournament", title: "Pokkén Tournament", name: "DX", cover: { igdbSlugs: ["pokken-tournament-dx"] }, releases: [{ platform: "switch", date: "2017-09-22" }] },
  {
    game: "xenoblade-chronicles",
    title: "Xenoblade Chronicles",
    name: "Definitive Edition",
    cover: { igdbSlugs: ["xenoblade-chronicles-definitive-edition"] },
    releases: [{ platform: "switch", date: "2020-05-29" }],
  },
  {
    game: "xenoblade-chronicles-x",
    title: "Xenoblade Chronicles X",
    name: "Definitive Edition",
    cover: { igdbSlugs: ["xenoblade-chronicles-x-definitive-edition"] },
    releases: [{ platform: "switch", date: "2025-03-20" }],
  },
  // The Switch Release moved off Standard; PS5 and Xbox Series dates from import-all-platform-editions.ts
  {
    game: "the-witcher-3-wild-hunt",
    title: "The Witcher 3: Wild Hunt",
    name: "Complete Edition",
    releases: [
      { platform: "switch", moveFrom: "Standard", date: "2019-10-15" },
      { platform: "ps5", date: "2022-12-14" },
      { platform: "xbox-series", date: "2022-12-14" },
    ],
  },
  {
    game: "persona-5",
    title: "Persona 5",
    name: "Royal",
    cover: { igdbSlugs: ["persona-5-royal"] },
    releases: [{ platform: "switch", date: "2022-10-21" }, { platform: "ps4", date: "2020-03-31" }],
  },
  {
    game: "dragon-quest-xi-echoes-of-an-elusive-age",
    title: "Dragon Quest XI: Echoes of an Elusive Age",
    name: "S: Definitive Edition",
    cover: { igdbSlugs: ["dragon-quest-xi-s-echoes-of-an-elusive-age-definitive-edition"] },
    releases: [{ platform: "switch", date: "2019-09-27" }],
  },
  {
    game: "dragon-quest-xi-echoes-of-an-elusive-age",
    title: "Dragon Quest XI: Echoes of an Elusive Age",
    name: "Nintendo Switch 2 Edition",
    cover: { igdbSlugs: ["dragon-quest-xi-s-echoes-of-an-elusive-age-definitive-edition"] },
    releases: [{ platform: "switch-2", date: "2026-09-24" }],
  },
  { game: "catherine", title: "Catherine", name: "Full Body", cover: { igdbSlugs: ["catherine-full-body"] }, releases: [{ platform: "switch", date: "2020-07-07" }] },
  {
    game: "dark-souls",
    title: "Dark Souls",
    name: "Remastered",
    cover: { igdbSlugs: ["dark-souls-remastered"] },
    releases: [{ platform: "ps4", date: "2018-05-25" }, { platform: "switch", date: "2018-10-19" }],
  },
  {
    game: "divinity-original-sin-2",
    title: "Divinity: Original Sin 2",
    name: "Definitive Edition",
    cover: { igdbSlugs: ["divinity-original-sin-2-definitive-edition"] },
    releases: [{ platform: "ps4", date: "2018-08-31" }, { platform: "xbox-one", date: "2018-08-31" }, { platform: "switch", date: "2019-09-04" }],
  },

  // add-switch2-editions.ts (names, covers, the launch date it created them with), with the dates
  // import-switch2-special-editions.ts set
  {
    game: "the-legend-of-zelda-breath-of-the-wild",
    title: "The Legend of Zelda: Breath of the Wild",
    name: "Nintendo Switch 2 Edition",
    cover: { igdbSlugs: ["the-legend-of-zelda-breath-of-the-wild-nintendo-switch-2-edition"] },
    releases: [{ platform: "switch-2", date: "2025-06-05" }],
  },
  {
    game: "the-legend-of-zelda-tears-of-the-kingdom",
    title: "The Legend of Zelda: Tears of the Kingdom",
    name: "Nintendo Switch 2 Edition",
    cover: { igdbSlugs: ["the-legend-of-zelda-tears-of-the-kingdom-nintendo-switch-2-edition"] },
    releases: [{ platform: "switch-2", date: "2025-06-05" }],
  },
  {
    game: "animal-crossing-new-horizons",
    title: "Animal Crossing: New Horizons",
    name: "Nintendo Switch 2 Edition",
    cover: { igdbSlugs: ["animal-crossing-new-horizons-nintendo-switch-2-edition"] },
    releases: [{ platform: "switch-2", date: "2026-01-15" }],
  },
  {
    game: "super-mario-bros-wonder",
    title: "Super Mario Bros. Wonder",
    name: "Nintendo Switch 2 Edition + Meetup in Bellabel Park",
    cover: { igdbSlugs: ["super-mario-bros-wonder-nintendo-switch-2-edition-plus-meetup-in-bellabel-park"] },
    releases: [{ platform: "switch-2", date: "2026-03-26" }],
  },
  // import-switch2-special-editions.ts set the date; update-mario-party-cover.ts searched IGDB for the
  // cover of the Switch 2 entry, whose slug import-mario-party-jamboree.ts names (as it does the Edition)
  {
    game: "super-mario-party-jamboree",
    title: "Super Mario Party Jamboree",
    name: "Nintendo Switch 2 Edition + Jamboree TV",
    cover: { igdbSlugs: ["super-mario-party-jamboree-nintendo-switch-2-edition-plus-jamboree-tv"] },
    releases: [{ platform: "switch-2", date: "2025-07-24" }],
  },
  // import-switch2-special-editions.ts: Switch 2 Releases moved off Standard, dates, covers
  {
    game: "pokemon-legends-z-a",
    title: "Pokémon Legends: Z-A",
    name: "Nintendo Switch 2 Edition",
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2025-10-16" }],
  },
  {
    game: "street-fighter-6",
    title: "Street Fighter 6",
    name: "Years 1-2 Fighters Edition",
    cover: { igdbSlugs: ["street-fighter-6-years-1-2-fighters-edition"] },
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2025-06-05" }],
  },
  // PS5 and Xbox Series from import-all-platform-editions.ts
  {
    game: "cyberpunk-2077",
    title: "Cyberpunk 2077",
    name: "Ultimate Edition",
    cover: { igdbSlugs: ["cyberpunk-2077-ultimate-edition"] },
    releases: [
      { platform: "switch-2", moveFrom: "Standard", date: "2025-06-05" },
      { platform: "ps5", date: "2023-12-05" },
      { platform: "xbox-series", date: "2023-12-05" },
    ],
  },
  // includedDlcs from its description; Shadow of the Erdtree is in dlcs
  {
    game: "elden-ring",
    title: "Elden Ring",
    name: "Tarnished Edition",
    description: "Includes the base game and the Shadow of the Erdtree expansion, plus new armor and features.",
    cover: { igdbSlugs: ["elden-ring-tarnished-edition"] },
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2026-08-28" }],
    includedDlcs: ["Shadow of the Erdtree"],
  },
  // Cover also in fix-split-shared-edition-versions.ts (Director's Cut)
  { game: "yakuza-0", title: "Yakuza 0", name: "Director's Cut", cover: { igdbSlugs: ["yakuza-0-directors-cut"] }, releases: [{ platform: "switch-2", date: "2025-06-05" }] },
  { game: "hitman-world-of-assassination", title: "Hitman: World of Assassination", name: "Signature Edition", releases: [{ platform: "switch-2", date: "2025-06-05" }] },

  // fix-kirby-switch2.ts (name, date; it replaced add-kirby-switch2.ts's "Deluxe Edition") and
  // update-kirby-cover.ts. includedDlcs: fix-kirby-switch2.ts calls Star-Crossed World the DLC this Edition includes
  {
    game: "kirby-and-the-forgotten-land",
    title: "Kirby and the Forgotten Land",
    name: "Nintendo Switch 2 Edition + Star-Crossed World",
    cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/co9m76.jpg" },
    releases: [{ platform: "switch-2", date: "2025-08-28" }],
    includedDlcs: ["Star-Crossed World"],
  },

  // import-all-platform-editions.ts, with covers from fix-version-covers.ts (Restless Dreams, FES) and
  // fix-split-shared-edition-versions.ts (Director's Cut), and IGDB ids from
  // scripts/data/igdb-ids-nextgen-2026-10-08.json
  {
    game: "silent-hill-2",
    title: "Silent Hill 2",
    name: "Restless Dreams",
    cover: { igdbSlugs: ["silent-hill-2-restless-dreams"] },
    releases: [{ platform: "xbox", date: "2001-12-20" }],
  },
  {
    game: "metal-gear-solid-2-sons-of-liberty",
    title: "Metal Gear Solid 2: Sons of Liberty",
    name: "Substance",
    cover: { igdbSlugs: ["metal-gear-solid-2-substance"] },
    releases: [{ platform: "xbox", date: "2002-11-04" }, { platform: "ps2", date: "2003-03-04" }],
  },
  {
    game: "metal-gear-solid-3-snake-eater",
    title: "Metal Gear Solid 3: Snake Eater",
    name: "Subsistence",
    cover: { igdbSlugs: ["metal-gear-solid-3-subsistence"] },
    releases: [{ platform: "ps2", date: "2006-03-14" }],
  },
  { game: "devil-may-cry-3-dantes-awakening", title: "Devil May Cry 3: Dante's Awakening", name: "Special Edition", releases: [{ platform: "ps2", date: "2006-01-24" }] },
  { game: "persona-3", title: "Persona 3", name: "FES", cover: { igdbSlugs: ["shin-megami-tensei-persona-3-fes", "persona-3-fes"] }, releases: [{ platform: "ps2", date: "2008-04-22" }] },
  { game: "persona-3", title: "Persona 3", name: "Portable", cover: { igdbSlugs: ["persona-3-portable"] }, releases: [{ platform: "psp", date: "2010-07-06" }] },
  // The family's IGDB id from scripts/data/year-title-duplicates-2026-10-08.json
  {
    game: "ninja-gaiden-2004",
    igdbId: 5972,
    title: "Ninja Gaiden (2004)",
    name: "Black",
    cover: { igdbSlugs: ["ninja-gaiden-black"] },
    releases: [{ platform: "xbox", date: "2005-09-20" }],
  },
  { game: "resident-evil-4", title: "Resident Evil 4", name: "Wii Edition", cover: { igdbSlugs: ["resident-evil-4-wii-edition"] }, releases: [{ platform: "wii", date: "2007-06-19" }] },
  {
    game: "the-elder-scrolls-iv-oblivion",
    title: "The Elder Scrolls IV: Oblivion",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2007-09-11" }, { platform: "xbox-360", date: "2007-09-11" }],
  },
  {
    game: "the-elder-scrolls-iv-oblivion",
    title: "The Elder Scrolls IV: Oblivion",
    name: "Remastered",
    cover: { igdbSlugs: ["the-elder-scrolls-iv-oblivion-remastered"] },
    releases: [
      { platform: "ps5", igdbId: 267306, date: "2025-04-22" },
      { platform: "xbox-series", igdbId: 267306, date: "2025-04-22" },
      { platform: "steam", date: "2025-04-22" },
    ],
  },
  { game: "fallout-3", title: "Fallout 3", name: "Game of the Year Edition", releases: [{ platform: "ps3", date: "2009-10-13" }, { platform: "xbox-360", date: "2009-10-13" }] },
  { game: "borderlands", title: "Borderlands", name: "Game of the Year Edition", releases: [{ platform: "ps3", date: "2010-10-12" }, { platform: "xbox-360", date: "2010-10-12" }] },
  {
    game: "red-dead-redemption",
    title: "Red Dead Redemption",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2011-10-11" }, { platform: "xbox-360", date: "2011-10-11" }],
  },
  {
    game: "batman-arkham-asylum",
    title: "Batman: Arkham Asylum",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2010-05-11" }, { platform: "xbox-360", date: "2010-05-11" }],
  },
  {
    game: "batman-arkham-city",
    title: "Batman: Arkham City",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2012-05-29" }, { platform: "xbox-360", date: "2012-05-29" }],
  },
  {
    game: "the-elder-scrolls-v-skyrim",
    title: "The Elder Scrolls V: Skyrim",
    name: "Legendary Edition",
    releases: [{ platform: "ps3", date: "2013-06-04" }, { platform: "xbox-360", date: "2013-06-04" }],
  },
  {
    game: "the-elder-scrolls-v-skyrim",
    title: "The Elder Scrolls V: Skyrim",
    name: "Special Edition",
    cover: { igdbSlugs: ["the-elder-scrolls-v-skyrim-special-edition"] },
    releases: [{ platform: "ps4", date: "2016-10-28" }, { platform: "xbox-one", date: "2016-10-28" }],
  },
  { game: "persona-4", title: "Persona 4", name: "Golden", cover: { igdbSlugs: ["persona-4-golden"] }, releases: [{ platform: "vita", date: "2012-11-20" }] },
  // Its PSP date fix (1998 to 2007-10-09) was on this Release
  {
    game: "final-fantasy-tactics",
    title: "Final Fantasy Tactics",
    name: "The War of the Lions",
    cover: { igdbSlugs: ["final-fantasy-tactics-the-war-of-the-lions"] },
    releases: [{ platform: "psp", date: "2007-10-09" }],
  },
  { game: "the-last-of-us", title: "The Last of Us", name: "Remastered", cover: { igdbSlugs: ["the-last-of-us-remastered"] }, releases: [{ platform: "ps4", date: "2014-07-29" }] },
  { game: "god-of-war-iii", title: "God of War III", name: "Remastered", cover: { igdbSlugs: ["god-of-war-iii-remastered"] }, releases: [{ platform: "ps4", date: "2015-07-14" }] },
  { game: "horizon-zero-dawn", title: "Horizon Zero Dawn", name: "Complete Edition", releases: [{ platform: "ps4", date: "2017-12-05" }] },
  {
    game: "horizon-zero-dawn",
    title: "Horizon Zero Dawn",
    name: "Remastered",
    cover: { igdbSlugs: ["horizon-zero-dawn-remastered"] },
    releases: [{ platform: "ps5", date: "2024-10-31" }],
  },
  {
    game: "marvels-spider-man",
    title: "Marvel's Spider-Man",
    name: "Remastered",
    cover: { igdbSlugs: ["marvels-spider-man-remastered"] },
    releases: [{ platform: "ps5", date: "2020-11-12" }],
  },
  // Its PS5 date fix (2020 to 2021-08-20) was on the PS5 Release
  {
    game: "ghost-of-tsushima",
    title: "Ghost of Tsushima",
    name: "Director's Cut",
    cover: { igdbSlugs: ["ghost-of-tsushima-directors-cut"] },
    releases: [{ platform: "ps5", date: "2021-08-20" }, { platform: "ps4", date: "2021-08-20" }],
  },
  {
    game: "death-stranding",
    title: "Death Stranding",
    name: "Director's Cut",
    cover: { igdbSlugs: ["death-stranding-directors-cut"] },
    releases: [{ platform: "ps5", igdbId: 152063, date: "2021-09-24" }],
  },
  // Its PS5 date fix (2020 to 2024-01-19) was on the PS5 Release
  {
    game: "the-last-of-us-part-ii",
    title: "The Last of Us Part II",
    name: "Remastered",
    releases: [{ platform: "ps5", igdbId: 277143, date: "2024-01-19" }],
  },

  // scripts/data/igdb-ids-cloud-versions-2026-10-08.json (the Switch Releases' IGDB ids) with covers from
  // fix-split-shared-edition-versions.ts (Cloud Version); the remakes' IGDB ids from
  // scripts/data/igdb-ids-nextgen-2026-10-08.json. The Editions come from import-resident-evil-pass.ts.
  {
    game: "resident-evil-7-biohazard",
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-7-biohazard-cloud"] },
    releases: [{ platform: "switch", igdbId: 102075 }],
  },
  {
    game: "resident-evil-village",
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-village-cloud", "resident-evil-village-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217560 }],
  },
  {
    game: "resident-evil-2-2019",
    igdbId: 19686,
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-2-cloud", "resident-evil-2-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217561 }],
  },
  {
    game: "resident-evil-3-2020",
    igdbId: 115115,
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-3-cloud", "resident-evil-3-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217562 }],
  },

  // Covers only, for Editions other scripts make (Task 6b and 6c fold these into their entries):
  // fix-split-shared-edition-versions.ts (Gold Edition, Director's Cut, Inferno) and fix-version-covers.ts (DX,
  // Anniversary Edition). Game IGDB ids from scripts/data/igdb-ids-nextgen-2026-10-08.json and
  // year-title-duplicates-2026-10-08.json.
  { game: "resident-evil-7-biohazard", name: "Gold Edition", cover: { igdbSlugs: ["resident-evil-7-biohazard-gold-edition"] } },
  { game: "resident-evil-village", name: "Gold Edition", cover: { igdbSlugs: ["resident-evil-village-gold-edition"] } },
  { game: "resident-evil-5", name: "Gold Edition", cover: { igdbSlugs: ["resident-evil-5-gold-edition"] } },
  { game: "resident-evil-4-2023", igdbId: 132181, name: "Gold Edition", cover: { igdbSlugs: ["resident-evil-4-gold-edition", "resident-evil-4-remake-gold-edition"] } },
  { game: "resident-evil", name: "Director's Cut", cover: { igdbSlugs: ["resident-evil-directors-cut"] } },
  { game: "alone-in-the-dark-2008", igdbId: 1958, name: "Inferno", cover: { igdbSlugs: ["alone-in-the-dark-inferno"] } },
  {
    game: "the-legend-of-zelda-links-awakening",
    title: "The Legend of Zelda: Link's Awakening",
    name: "DX",
    cover: { igdbSlugs: ["the-legend-of-zelda-links-awakening-dx"] },
  },
  {
    game: "teenage-mutant-ninja-turtles-shredders-revenge",
    title: "Teenage Mutant Ninja Turtles: Shredder's Revenge",
    name: "Anniversary Edition",
    cover: { igdbSlugs: ["teenage-mutant-ninja-turtles-shredders-revenge-anniversary-edition", "tmnt-shredders-revenge-anniversary-edition"] },
  },
];

export const releaseFixes: ReleaseFix[] = [
  // scripts/data/edition-platform-fixes-2026-10-07.json (applied by fix-edition-platforms.ts)
  { kind: "move", game: "astebros", igdbId: 250797, from: "ps5", to: "ps4", date: "2024-03-14", note: "PlayStation Store https://store.playstation.com/en-us/concept/10009343 sells CUSA45479 (PS4 only), released 2024-03-14" },
  { kind: "move", game: "kukoos-lost-pets", igdbId: 165463, from: "ps5", to: "ps4", date: "2022-12-06", note: "PlayStation Store https://store.playstation.com/en-us/concept/10006108 sells CUSA36592 (PS4 only), released 2022-12-06" },
  { kind: "move", game: "ruff-ghanor", igdbId: 271605, from: "ps5", to: "ps4", date: "2024-02-25", note: "PlayStation Store https://store.playstation.com/en-us/concept/10005992 sells CUSA36207 (PS4 only), released 2024-02-25" },
  { kind: "move", game: "teravit", igdbId: 167863, from: "ps5", to: "ps4", date: "2024-06-06", note: "PlayStation Store https://store.playstation.com/en-us/concept/10003938 sells CUSA37429 (PS4 only), released 2024-06-06" },
  { kind: "move", game: "jump-challenge", igdbId: 185284, from: "xbox-series", to: "xbox-one", date: "2022-09-14", note: "Microsoft Store 9PHWTTLDLC75 has no Optimized for Xbox Series X|S flag, released 2022-09-14" },
  { kind: "move", game: "zaxoid", igdbId: 392247, from: "xbox-series", to: "xbox-one", date: "2026-07-03", note: "Microsoft Store 9N16MXZ75D9P has no Optimized for Xbox Series X|S flag, released 2026-07-03" },
  // scripts/data/edition-platform-fixes-2026-10-08.json (applied by fix-edition-platforms.ts)
  { kind: "move", game: "dros", igdbId: 172216, from: "ps5", to: "ps4", date: "2025-04-30", note: "PS Store UP8203-CUSA50832_00-0183941669016891 platforms ['PS4™'] (PS4 only)" },

  // scripts/data/backward-compat-editions-2026-10-07.json (applied by fix-unreleased-editions.ts)
  { kind: "remove", game: "tom-clancy-s-splinter-cell", igdbId: 90689, platform: "xbox-one", note: "tom-clancys-splinter-cell #90689, Xbox One backward-compatibility listing of the 2002 Xbox game" },
  // scripts/data/xbox-one-backward-compat-editions-2026-10-08.json (applied by fix-unreleased-editions.ts)
  { kind: "remove", game: "assault-heroes-2", igdbId: 22592, platform: "xbox-one", note: "#22592: no Microsoft Store product left; IGDB only has a Digital Compatibility Release on Xbox One" },
  { kind: "remove", game: "defense-grid-the-awakening", igdbId: 8190, platform: "xbox-one", note: "#8190: Microsoft Store BRGZNMD482L8 is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "geometry-wars-retro-evolved-2", igdbId: 4887, platform: "xbox-one", note: "#4887: Microsoft Store BSZ1688NWC4P is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "golden-axe", igdbId: 5565, platform: "xbox-one", note: "#5565: no Microsoft Store product left; IGDB only has a Digital Compatibility Release on Xbox One" },
  { kind: "remove", game: "max-payne", igdbId: 18, platform: "xbox-one", note: "#18: Microsoft Store 9NTGH3ZZ3PX3 is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "metal-slug-3", igdbId: 1408, platform: "xbox-one", note: "#1408: Microsoft Store BZHS2XCVV5T3 is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "nier", igdbId: 7120, platform: "xbox-one", note: "#7120: Microsoft Store 9NQ62V5X2RG8 is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "otogi-myth-of-demons", igdbId: 5975, platform: "xbox-one", note: "#5975: Microsoft Store 9MZ93MFG08SR is an Xbox 360 backward-compatibility package" },
  { kind: "remove", game: "virtua-fighter-2", igdbId: 1547, platform: "xbox-one", note: "#1547: Microsoft Store BX8J7Z4CWRKQ is an Xbox 360 backward-compatibility package" },
  // scripts/data/nextgen-editions-without-ids-2026-10-08.json (applied by fix-unreleased-editions.ts)
  { kind: "remove", game: "scp-5k", igdbId: 132594, platform: "ps5", note: "#132594: PC only on IGDB (early access 2022-02-22, full release TBD); no console version" },
  { kind: "remove", game: "baldur-s-gate-dark-alliance", igdbId: 83, platform: "xbox-series", note: "#83: Microsoft Store 9NZ7NRN0D1FB is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "blaster-master-zero-iii", igdbId: 145058, platform: "xbox-series", note: "#145058: Microsoft Store 9N866WL46C4F is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "boss-101", igdbId: 34959, platform: "xbox-series", note: "#34959: Microsoft Store 9NPZFZX1ZF66 is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "car-mechanic-simulator-2018", igdbId: 40470, platform: "xbox-series", note: "#40470: Microsoft Store 9MX4DXKMSCZW is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "jumanji-the-video-game", igdbId: 119226, platform: "xbox-series", note: "#119226: Microsoft Store BVG8N7M5NZHD is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "lamentum", igdbId: 115588, platform: "xbox-series", note: "#115588: Microsoft Store 9P48NK83KSMF is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "lord-of-the-click-ii", igdbId: 172857, platform: "xbox-series", note: "#172857: Microsoft Store 9NHTWGXGXFBC is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "masked-shooters", igdbId: 36519, platform: "xbox-series", note: "#36519: IGDB lists Xbox One only (2017-10-16); backward compatibility" },
  { kind: "remove", game: "nier", igdbId: 7120, platform: "xbox-series", note: "#7120: Microsoft Store 9NQ62V5X2RG8 is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "otogi-myth-of-demons", igdbId: 5975, platform: "xbox-series", note: "#5975: Microsoft Store 9MZ93MFG08SR is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "scp-5k", igdbId: 132594, platform: "xbox-series", note: "#132594: PC only on IGDB (early access 2022-02-22, full release TBD); no console version" },
  { kind: "remove", game: "signalis", igdbId: 103244, platform: "xbox-series", note: "#103244: Microsoft Store 9PLF2RS7JRZL is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  { kind: "remove", game: "solo-leveling-arise", igdbId: 188574, platform: "xbox-series", note: "#188574: Android, iOS and PC only; the Xbox game is Solo Leveling: Arise Overdrive (#349302)" },
  { kind: "remove", game: "the-addams-family-mansion-mayhem", igdbId: 150006, platform: "xbox-series", note: "#150006: Microsoft Store 9NK9LWX511GX is an Xbox One game with no Optimized for Xbox Series X|S flag; backward compatibility" },
  // scripts/data/patch-only-editions-2026-10-05.csv, rows marked deleted (applied by fix-unreleased-editions.ts): IGDB records the release as a patch to the last-gen game
  { kind: "remove", game: "arms", igdbId: 26759, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "big-brain-academy-brain-vs-brain", igdbId: 166489, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "game-builder-garage", igdbId: 146762, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "pokemon-champions", igdbId: 333568, platform: "switch-2", note: "IGDB patch Apr 08, 2026; Only edition in this family: deleting it also removes the family" },
  { kind: "remove", game: "pokemon-scarlet", igdbId: 191931, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "pokemon-violet", igdbId: 191930, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "splatoon-3", igdbId: 143613, platform: "switch-2", note: "IGDB patch Jun 12, 2025" },
  { kind: "remove", game: "storm-lancers", igdbId: 362635, platform: "switch-2", note: "IGDB patch Dec 09, 2025; Only edition in this family: deleting it also removes the family" },
  { kind: "remove", game: "super-mario-odyssey", igdbId: 26758, platform: "switch-2", note: "IGDB patch Jun 05, 2025" },
  { kind: "remove", game: "a-hat-in-time", igdbId: 6705, platform: "ps5", note: "IGDB patch Mar 31, 2021" },
  { kind: "remove", game: "amnesia-rebirth", igdbId: 131785, platform: "ps5", note: "IGDB patch Apr 29, 2021" },
  { kind: "remove", game: "assassins-creed-odyssey", igdbId: 103054, platform: "ps5", note: "IGDB patch Aug 24, 2021" },
  { kind: "remove", game: "assassins-creed-origins", igdbId: 28540, platform: "ps5", note: "IGDB patch Jun 02, 2022" },
  { kind: "remove", game: "assassins-creed-syndicate", igdbId: 8263, platform: "ps5", note: "IGDB patch Nov 18, 2024" },
  { kind: "remove", game: "call-of-duty-modern-warfare", igdbId: 119177, platform: "ps5", note: "IGDB patch Jun 17, 2021" },
  { kind: "remove", game: "days-gone", igdbId: 19561, platform: "ps5", note: "IGDB patch Nov 12, 2020" },
  { kind: "remove", game: "dreams", igdbId: 11155, platform: "ps5", note: "IGDB patch Jul 08, 2021" },
  { kind: "remove", game: "far-cry-5", igdbId: 28552, platform: "ps5", note: "IGDB patch Mar 16, 2023" },
  { kind: "remove", game: "far-cry-new-dawn", igdbId: 113111, platform: "ps5", note: "IGDB patch Feb 03, 2025" },
  { kind: "remove", game: "far-cry-primal", igdbId: 13182, platform: "ps5", note: "IGDB patch Jan 21, 2026" },
  { kind: "remove", game: "for-honor", igdbId: 11162, platform: "ps5", note: "IGDB patch Nov 12, 2020" },
  { kind: "remove", game: "generation-zero", igdbId: 65445, platform: "ps5", note: "IGDB patch Feb 13, 2024" },
  { kind: "remove", game: "kingdom-come-deliverance", igdbId: 4843, platform: "ps5", note: "IGDB patch Feb 13, 2026" },
  { kind: "remove", game: "psychonauts-2", igdbId: 14741, platform: "ps5", note: "IGDB patch Nov 03, 2021" },
  { kind: "remove", game: "remnant-from-the-ashes", igdbId: 105049, platform: "ps5", note: "IGDB patch May 13, 2021" },
  { kind: "remove", game: "rocket-league", igdbId: 11198, platform: "ps5", note: "IGDB patch Aug 24, 2021" },
  { kind: "remove", game: "shadow-of-the-tomb-raider", igdbId: 37777, platform: "ps5", note: "IGDB patch Jul 23, 2021" },
  { kind: "remove", game: "sniper-elite-4", igdbId: 18366, platform: "ps5", note: "IGDB patch Jul 23, 2021" },
  { kind: "remove", game: "star-wars-squadrons", igdbId: 134706, platform: "ps5", note: "IGDB patch Nov 25, 2020" },
  { kind: "remove", game: "tom-clancys-ghost-recon-breakpoint", igdbId: 118218, platform: "ps5", note: "IGDB patch Nov 16, 2020" },
  { kind: "remove", game: "war-thunder", igdbId: 2165, platform: "ps5", note: "IGDB patch Nov 12, 2020; Unverified: I recall native current-gen versions; IGDB may be wrong here" },
  { kind: "remove", game: "a-hat-in-time", igdbId: 6705, platform: "xbox-series", note: "IGDB patch Mar 31, 2021" },
  { kind: "remove", game: "access-denied-escape", igdbId: 240807, platform: "xbox-series", note: "IGDB patch Nov 15, 2024" },
  { kind: "remove", game: "assassins-creed-odyssey", igdbId: 103054, platform: "xbox-series", note: "IGDB patch Aug 24, 2021" },
  { kind: "remove", game: "assassins-creed-origins", igdbId: 28540, platform: "xbox-series", note: "IGDB patch Jun 02, 2022" },
  { kind: "remove", game: "assassins-creed-syndicate", igdbId: 8263, platform: "xbox-series", note: "IGDB patch Nov 18, 2024" },
  { kind: "remove", game: "call-of-duty-modern-warfare", igdbId: 119177, platform: "xbox-series", note: "IGDB patch Nov 14, 2020" },
  { kind: "remove", game: "color-pals", igdbId: 223301, platform: "xbox-series", note: "IGDB patch May 03, 2023" },
  { kind: "remove", game: "far-cry-5", igdbId: 28552, platform: "xbox-series", note: "IGDB patch Mar 16, 2023" },
  { kind: "remove", game: "far-cry-new-dawn", igdbId: 113111, platform: "xbox-series", note: "IGDB patch Feb 03, 2025" },
  { kind: "remove", game: "far-cry-primal", igdbId: 13182, platform: "xbox-series", note: "IGDB patch Jan 21, 2026" },
  { kind: "remove", game: "for-honor", igdbId: 11162, platform: "xbox-series", note: "IGDB patch Nov 10, 2020" },
  { kind: "remove", game: "kingdom-come-deliverance", igdbId: 4843, platform: "xbox-series", note: "IGDB patch Feb 13, 2026" },
  { kind: "remove", game: "pity-pit", igdbId: 132769, platform: "xbox-series", note: "IGDB patch Jun 10, 2020" },
  { kind: "remove", game: "rabio", igdbId: 219169, platform: "xbox-series", note: "IGDB patch Sep 30, 2022; Only edition in this family: deleting it also removes the family" },
  { kind: "remove", game: "remnant-from-the-ashes", igdbId: 105049, platform: "xbox-series", note: "IGDB patch May 13, 2021" },
  { kind: "remove", game: "rocket-league", igdbId: 11198, platform: "xbox-series", note: "IGDB patch Dec 08, 2020" },
  { kind: "remove", game: "shadow-of-the-tomb-raider", igdbId: 37777, platform: "xbox-series", note: "IGDB patch Jul 23, 2021" },
  { kind: "remove", game: "sniper-elite-5", igdbId: 116238, platform: "xbox-series", note: "IGDB patch May 26, 2022; Unverified: I recall it launching on Xbox Series; IGDB may be wrong here" },
  { kind: "remove", game: "squad-killer", igdbId: 145190, platform: "xbox-series", note: "IGDB patch Mar 31, 2021" },
  { kind: "remove", game: "star-wars-squadrons", igdbId: 134706, platform: "xbox-series", note: "IGDB patch Nov 25, 2020" },
  { kind: "remove", game: "the-outer-worlds", igdbId: 113114, platform: "xbox-series", note: "IGDB patch Mar 15, 2021" },
  { kind: "remove", game: "tom-clancys-ghost-recon-breakpoint", igdbId: 118218, platform: "xbox-series", note: "IGDB patch Nov 16, 2020" },
  { kind: "remove", game: "war-thunder", igdbId: 2165, platform: "xbox-series", note: "IGDB patch Nov 10, 2020; Unverified: I recall native current-gen versions; IGDB may be wrong here" },
  // scripts/data/nextgen-editions-review-2026-10-07.csv, rows marked deleted (applied by fix-unreleased-editions.ts)
  { kind: "remove", game: "dayz", igdbId: 2117, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "dogs-donuts", igdbId: 164155, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "easy-red-2", igdbId: 166920, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "fluffy-cubed", igdbId: 152762, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "formula-retro-racing-world-tour", igdbId: 219322, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "i-am-an-air-traffic-controller-airport-hero-haneda", igdbId: 99968, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "king-of-seas", igdbId: 136091, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "laid-back-camp-virtual-lake-motosu", igdbId: 143719, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "minute-of-islands", igdbId: 121524, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "nerd-survivors", igdbId: 272740, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "opus-castle", igdbId: 181076, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "rogue-lords", igdbId: 131573, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "vigor", igdbId: 103328, platform: "ps5", note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
  { kind: "remove", game: "ai-the-somnium-files", igdbId: 104971, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P3RMG6MSCFB AI: THE SOMNIUM FILES gen9=no console=yes)" },
  { kind: "remove", game: "atrio-the-dark-wild", igdbId: 121637, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NF7DPQK6PQB Atrio: The Dark Wild gen9=no console=yes)" },
  { kind: "remove", game: "beholgar", igdbId: 142421, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NQ63JVXP11K Beholgar gen9=no console=yes)" },
  { kind: "remove", game: "brick-breaker-premium", igdbId: 104081, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9WZDNCRDPGVR Brick Breaker Premium gen9=no console=yes)" },
  { kind: "remove", game: "brick-breaker-premium-2", igdbId: 100705, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9WZDNCRDPGVP Brick Breaker Premium 2 gen9=no console=yes)" },
  { kind: "remove", game: "brick-breaker-premium-3", igdbId: 100031, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9WZDNCRDPGVD Brick Breaker Premium 3 gen9=no console=yes)" },
  { kind: "remove", game: "bricky-to-me", igdbId: 181011, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NBV28LVZGW9 Bricky To Me gen9=no console=yes)" },
  { kind: "remove", game: "casey-powell-lacrosse-18", igdbId: 96477, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (C0L2WKWPP5RS Casey Powell Lacrosse 18 gen9=no console=yes)" },
  { kind: "remove", game: "chants-of-sennaar", igdbId: 198499, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NR8V6M3QH57 Chants of Sennaar gen9=no console=yes)" },
  { kind: "remove", game: "cheeky-chickens", igdbId: 180029, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGGXXCKQ Cheeky Chickens gen9=no console=yes)" },
  { kind: "remove", game: "cheeky-chickens-2", igdbId: 104603, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH52DP8 Cheeky Chickens 2 gen9=no console=yes)" },
  { kind: "remove", game: "coronavirus", igdbId: 215444, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9PBG3284NB22 Coronavirus gen9=no console=yes)" },
  { kind: "remove", game: "cozy-grove", igdbId: 144800, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PJCC91CZ3WN Cozy Grove gen9=no console=yes)" },
  { kind: "remove", game: "devil-inside-us-roots-of-evil", igdbId: 150782, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PP5PN1XX57B Devil Inside Us: Roots of Evil gen9=no console=yes)" },
  { kind: "remove", game: "dogs-donuts", igdbId: 164155, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NWPM5F3BWTR Dog’s Donuts gen9=no console=yes)" },
  { kind: "remove", game: "flatwarriors", igdbId: 144915, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9PHD9M3537HP FlatWarriors gen9=no console=yes)" },
  { kind: "remove", game: "fluffy-cubed", igdbId: 152762, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9N860XKRW00H Fluffy Cubed gen9=no console=yes)" },
  { kind: "remove", game: "hangman-adventure", igdbId: 141330, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NLW8TV5VSXL Hangman Adventure gen9=no console=yes)" },
  { kind: "remove", game: "hatsune-miku-the-planet-of-wonder-and-fragments-of-wishes", igdbId: 252504, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NZ4HJML97RS Hatsune Miku - The Planet Of Wonder And Fragments Of Wishes gen9=no console=yes)" },
  { kind: "remove", game: "hidden-cats-in-rome", igdbId: 264699, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NZRX4XPQ6GB Hidden Cats in Rome gen9=no console=yes)" },
  { kind: "remove", game: "hidden-cats-in-santas-realm", igdbId: 279125, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NKGVFCLW0S7 Hidden Cats in Santa's Realm gen9=no console=yes)" },
  { kind: "remove", game: "hidden-cats-in-spooky-town", igdbId: 266771, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NDMX07QQRWP Hidden Cats in Spooky Town gen9=no console=yes)" },
  { kind: "remove", game: "idle-wizard", igdbId: 101773, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9MV0ZPWQD9GN Idle Wizard (Xbox One) gen9=no console=yes)" },
  { kind: "remove", game: "indoor-kickball", igdbId: 218192, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NZMNCX5RM20 Indoor Kickball gen9=no console=yes)" },
  { kind: "remove", game: "insectipede", igdbId: 119764, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NJ4NCL24HR4 Insectipede gen9=no console=yes)" },
  { kind: "remove", game: "just-die-already", igdbId: 134784, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9N9B1JC4DD2Q Just Die Already gen9=no console=yes)" },
  { kind: "remove", game: "kartrider-drift", igdbId: 125626, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (BR8K0RVDQJS5 KartRider: Drift gen9=no console=yes)" },
  { kind: "remove", game: "kids-and-family-movie-trivia", igdbId: 303202, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NZSMR2BVLJX Kids and Family Movie Trivia gen9=no console=yes)" },
  { kind: "remove", game: "lets-sing-2021-mit-deutschen-hits", igdbId: 146150, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PM43BMPX3VB Let's Sing 2021 mit deutschen Hits gen9=no console=yes)" },
  { kind: "remove", game: "martian-invaders", igdbId: 223235, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NRWC79FCB31 Martian Invaders gen9=no console=yes)" },
  { kind: "remove", game: "masked-shooters-assault", igdbId: 240490, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P0XT7VL3S9K Masked Shooters Assault gen9=no console=yes)" },
  { kind: "remove", game: "megs-monster", igdbId: 203595, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PDP57CCGPC2 Meg's Monster gen9=no console=yes)" },
  { kind: "remove", game: "merchant-of-the-skies", igdbId: 116056, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9N08Q9PG1VSQ Merchant of the Skies gen9=no console=yes)" },
  { kind: "remove", game: "micro-tanks", igdbId: 303199, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9PCXX87D1618 Micro Tanks gen9=no console=yes)" },
  { kind: "remove", game: "minute-of-islands", igdbId: 121524, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9MW6LBK0V0N0 Minute of Islands gen9=no console=yes)" },
  { kind: "remove", game: "movie-actor-trivia", igdbId: 250864, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NGC89562X97 Movie Actor Trivia gen9=no console=yes)" },
  { kind: "remove", game: "murder-miners", igdbId: 17035, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P2DRJQHH707 Murder Miners gen9=no console=yes)" },
  { kind: "remove", game: "mushroom-savior", igdbId: 138384, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9MTNXS592X47 Mushroom Savior gen9=no console=yes; 9N67ZWGZ8HWW Mushroom Savior (For Windows 10) gen9=no console=no)" },
  { kind: "remove", game: "not-for-broadcast", igdbId: 122133, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PFM9XD606HT Not For Broadcast gen9=no console=yes)" },
  { kind: "remove", game: "omen-of-sorrow", igdbId: 27070, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PPM6VDD4G82 Omen of Sorrow gen9=no console=yes)" },
  { kind: "remove", game: "purrfect-rescue", igdbId: 279259, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PKJ8R9JRXX9 Purrfect Rescue gen9=no console=yes)" },
  { kind: "remove", game: "railway-islands-1", igdbId: 195424, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NGSW16BCL4X Railway Islands - Puzzle gen9=no console=yes)" },
  { kind: "remove", game: "rec-room", igdbId: 32617, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PGPQK0XTHRZ Rec Room gen9=no console=yes)" },
  { kind: "remove", game: "retro-racers", igdbId: 180039, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH43JM8 Retro Racers gen9=no console=yes)" },
  { kind: "remove", game: "retro-racers-2", igdbId: 104960, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH43J4H Retro Racers 2 gen9=no console=yes)" },
  { kind: "remove", game: "rogue-lords", igdbId: 131573, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P9STFSPH997 Rogue Lords gen9=no console=yes)" },
  { kind: "remove", game: "roots-of-pacha", igdbId: 133208, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9NBZZ380PD19 Roots of Pacha gen9=no console=yes)" },
  { kind: "remove", game: "spaceman-defender", igdbId: 120371, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NN1L5DPZ0XD Spaceman Defender gen9=no console=yes)" },
  { kind: "remove", game: "sphere-game-extreme", igdbId: 187909, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9MTK5LQKZLQ2 Sphere Game Extreme gen9=no console=yes)" },
  { kind: "remove", game: "super-arcade-boy-in-defender-of-planet-earth", igdbId: 74123, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH4Q95F Super Arcade Boy in Defender of Planet Earth gen9=no console=yes)" },
  { kind: "remove", game: "super-arcade-boy-in-goodbye-greenies", igdbId: 252599, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9MZVFX19JF4F Super Arcade Boy in Goodbye Greenies gen9=no console=yes)" },
  { kind: "remove", game: "television-trivia", igdbId: 302743, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NMHVJZRB2N9 Television Trivia gen9=no console=yes)" },
  { kind: "remove", game: "the-british-trivia-challenge", igdbId: 303200, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9P0NJ8T68XQN The British Trivia Challenge gen9=no console=yes)" },
  { kind: "remove", game: "the-movie-trivia-challenge", igdbId: 102100, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NFQQB0SNNJX The Movie Trivia Challenge gen9=no console=yes)" },
  { kind: "remove", game: "the-music-trivia-challenge", igdbId: 106894, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NKZF09VQZC3 The Music Trivia Challenge gen9=no console=yes)" },
  { kind: "remove", game: "the-sports-trivia-challenge", igdbId: 106051, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9MX2PLGWJJM3 The Sports Trivia Challenge gen9=no console=yes)" },
  { kind: "remove", game: "the-ultimate-trivia-challenge", igdbId: 74205, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9N32D595TQSZ The Ultimate Trivia Challenge gen9=no console=yes)" },
  { kind: "remove", game: "them-bombs", igdbId: 103056, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P98HDM2PNXF Them Bombs gen9=no console=yes)" },
  { kind: "remove", game: "trivia-king", igdbId: 89040, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH4NJWN Trivia King gen9=no console=yes)" },
  { kind: "remove", game: "ufo-no", igdbId: 180046, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NBLGGH4ZJM8 UFO No! gen9=no console=yes)" },
  { kind: "remove", game: "underdungeon", igdbId: 219525, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9MV1091GW10F UnderDungeon gen9=no console=yes)" },
  { kind: "remove", game: "unusual-findings", igdbId: 153890, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9N0K7DD17CGB Unusual Findings gen9=no console=yes)" },
  { kind: "remove", game: "vanaris-tactics", igdbId: 186371, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9P7RRHLHGKX0 Vanaris Tactics gen9=no console=yes)" },
  { kind: "remove", game: "vectoroids", igdbId: 252611, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9PGH499LD7VZ Vectoroids gen9=no console=yes)" },
  { kind: "remove", game: "video-game-trivia", igdbId: 252597, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9NDVWHLZ1LZS Video Game Triviaㅤ gen9=no console=yes)" },
  { kind: "remove", game: "winkeltje-the-little-shop", igdbId: 114493, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (9PB4PG8QJCX3 Winkeltje: The Little Shop gen9=no console=yes)" },
  { kind: "remove", game: "wrestling-trivia", igdbId: 303201, platform: "xbox-series", note: "store sells the last-gen version only, which the family already has (search: 9PKTF5MJ7KF3 Wrestling Trivia gen9=no console=yes)" },
  { kind: "remove", game: "cities-skylines-ii", igdbId: 240902, platform: "xbox-series", note: "linked store product is PC only; IGDB's console release has no date (9PGZ346PSLN0 Cities: Skylines II - PC Edition gen9=no console=no)" },
  { kind: "remove", game: "beta-bloc", igdbId: 44504, platform: "ps5", note: "the store sells it on PSP and Vita only (PS Store \"Beta Bloc\" platforms ['PS Vita', 'PSP'])" },
  { kind: "remove", game: "sundered", igdbId: 24428, platform: "xbox-series", note: "the store sells the Xbox One version only, which the family already has (Microsoft Store 9P6QQG59N2P3 Sundered®: Eldritch Edition gen9=no console=yes)" },
  { kind: "remove", game: "super-bowl-trivia-challenge", igdbId: 88832, platform: "xbox-series", note: "the store sells the Xbox One version only, which the family already has (Microsoft Store 9P12ZJJQSWS0 The Super Bowl Trivia Challenge gen9=no console=yes)" },
];

export const switch2Editions: Switch2Edition[] = [
  // scripts/data/switch-2-editions-to-add-2026-10-07.csv (applied by add-switch-2-editions.ts)
  { game: "1000xresist", igdbId: 218282, title: "1000xResist", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/1000xresist-nintendo-switch-2-edition-switch-2/" },
  { game: "akiba-lost", igdbId: 369701, title: "Akiba Lost", decision: "added", name: "Standard", date: "2026-09-16", note: "Nintendo US 2026-09-16, IGDB 2026-09-17; https://www.nintendo.com/us/store/products/akiba-lost-switch-2/" },
  { game: "amanda-the-adventurer-3", igdbId: 341815, title: "Amanda the Adventurer 3", decision: "added", name: "Standard", date: "2026-05-28", note: "https://www.nintendo.com/us/store/products/amanda-the-adventurer-3-switch-2/" },
  { game: "and-roger", igdbId: 324784, title: "And Roger", decision: "added", name: "Standard", date: "2026-06-17", note: "https://www.nintendo.com/us/store/products/and-roger-switch-2/" },
  { game: "another-crabs-treasure", igdbId: 200903, title: "Another Crab's Treasure", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/another-crabs-treasure-nintendo-switch-2-edition-switch-2/" },
  { game: "another-eden-begins", igdbId: 388448, title: "Another Eden Begins", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-09-16", note: "Nintendo US 2026-09-16, IGDB 2026-09-17; https://www.nintendo.com/us/store/products/another-eden-begins-nintendo-switch-2-edition-switch-2/" },
  { game: "asdivine-knot", igdbId: 414796, title: "Asdivine Knot", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-09-03", note: "https://www.nintendo.com/us/store/products/asdivine-knot-nintendo-switch-2-edition-switch-2/" },
  { game: "blood-dungeon", igdbId: 404724, title: "Blood Dungeon", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-25", note: "https://www.nintendo.com/us/store/products/blood-dungeon-nintendo-switch-2-edition-switch-2/" },
  { game: "blue-reflection-ray", igdbId: 396234, title: "Blue Reflection Ray", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "blueys-happy-snaps", igdbId: 396024, title: "Bluey's Happy Snaps", decision: "added", name: "Standard", date: "2026-10-15", note: "https://www.nintendo.com/us/store/products/blueys-happy-snaps-switch-2/" },
  { game: "bokura", igdbId: 195883, title: "Bokura", decision: "added", name: "Standard", date: "2026-07-29", note: "https://www.nintendo.com/us/store/products/bokura-switch-2/" },
  { game: "bubsy-4d", igdbId: 361820, title: "Bubsy 4D", decision: "added", name: "Standard", date: "2026-05-22", note: "https://www.nintendo.com/us/store/products/bubsy-4d-switch-2/" },
  { game: "calame", igdbId: 399999, title: "Calame", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "call-of-the-elder-gods", igdbId: 347882, title: "Call of the Elder Gods", decision: "added", name: "Standard", date: "2026-05-12", note: "https://www.nintendo.com/us/store/products/call-of-the-elder-gods-switch-2/" },
  { game: "citizen-sleeper", igdbId: 152271, title: "Citizen Sleeper", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-06-25", note: "https://www.nintendo.com/us/store/products/citizen-sleeper-nintendo-switch-2-edition-switch-2/" },
  { game: "citizen-sleeper-2-starward-vector", igdbId: 252853, title: "Citizen Sleeper 2: Starward Vector", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-06-25", note: "https://www.nintendo.com/us/store/products/citizen-sleeper-2-starward-vector-nintendo-switch-2-edition-switch-2/" },
  { game: "cloverpit", igdbId: 338902, title: "Cloverpit", decision: "added", name: "Standard", date: "2026-08-13", note: "https://www.nintendo.com/us/store/products/cloverpit-switch-2/" },
  { game: "coffee-talk-tokyo", igdbId: 314928, title: "Coffee Talk: Tokyo", decision: "added", name: "Standard", date: "2026-05-21", note: "https://www.nintendo.com/us/store/products/coffee-talk-tokyo-switch-2/" },
  { game: "colorbound", igdbId: 347850, title: "Colorbound", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "cozy-grove-camp-spirit", igdbId: 305032, title: "Cozy Grove: Camp Spirit", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-15", note: "https://www.nintendo.com/us/store/products/cozy-grove-camp-spirit-nintendo-switch-2-edition-switch-2/" },
  { game: "culdcept-begins", igdbId: 388451, title: "Culdcept Begins", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-16", note: "https://www.nintendo.com/us/store/products/culdcept-begins-nintendo-switch-2-edition-switch-2/" },
  { game: "d-topia", igdbId: 369840, title: "D-topia", decision: "added", name: "Standard", date: "2026-07-14", note: "https://www.nintendo.com/us/store/products/d-topia-switch-2/" },
  { game: "deck-of-haunts", igdbId: 320726, title: "Deck of Haunts", decision: "added", name: "Standard", date: "2026-10-08", note: "https://www.nintendo.com/us/store/products/deck-of-haunts-switch-2/" },
  { game: "deep-rock-galactic-survivor", igdbId: 240556, title: "Deep Rock Galactic: Survivor", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "demi-and-the-fractured-dream", igdbId: 369843, title: "Demi and the Fractured Dream", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "demon-slayer-kimetsu-no-yaiba-the-hinokami-chronicles-2", igdbId: 337907, title: "Demon Slayer: Kimetsu no Yaiba - The Hinokami Chronicles 2", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "depth-loop", igdbId: 317854, title: "Depth Loop", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "dicevaders", igdbId: 386448, title: "Dicevaders", decision: "added", name: "Standard", date: "2026-09-29", note: "https://www.nintendo.com/us/store/products/dicevaders-switch-2/" },
  { game: "disgaea-mayhem-1", igdbId: 335576, title: "Disgaea Mayhem", decision: "added", name: "Standard", date: "2026-07-23", note: "https://www.nintendo.com/us/store/products/disgaea-mayhem-switch-2/" },
  { game: "dogpile-1", igdbId: 373491, title: "Dogpile", decision: "added", name: "Standard", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/dogpile-switch-2/" },
  { game: "dosa-divas", igdbId: 305023, title: "Dosa Divas", decision: "added", name: "Standard", date: "2026-04-14", note: "https://www.nintendo.com/us/store/products/dosa-divas-switch-2/" },
  { game: "dragon-quest-monsters-the-withered-world", igdbId: 403174, title: "Dragon Quest Monsters: The Withered World", decision: "added", name: "Standard", date: "2026-12-03", note: "https://www.nintendo.com/us/store/products/dragon-quest-monsters-the-withered-world-switch-2/" },
  { game: "dumb-ways-to-party", igdbId: 375096, title: "Dumb Ways to Party", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "dunecrawl", igdbId: 318505, title: "DuneCrawl", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "ea-sports-fc-27", igdbId: 408819, title: "EA Sports FC 27", decision: "added", name: "Standard", date: "2026-09-25", note: "https://www.nintendo.com/us/store/products/ea-sports-fc-27-switch-2/" },
  { game: "five-more-minutes", igdbId: 375218, title: "Five More Minutes", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "foxy-dumplings", igdbId: 386440, title: "Foxy Dumplings", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "game-dev-story", igdbId: 19815, title: "Game Dev Story", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-06-25", note: "https://www.nintendo.com/us/store/products/game-dev-story-nintendo-switch-2-edition-switch-2/" },
  { game: "go-go-town", igdbId: 244178, title: "Go-Go Town!", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-16", note: "https://www.nintendo.com/us/store/products/go-go-town-nintendo-switch-2-edition-switch-2/" },
  { game: "graveyard-keeper-ii", igdbId: 397817, title: "Graveyard Keeper II", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "grim-trials", igdbId: 347439, title: "Grim Trials", decision: "added", name: "Standard", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/grim-trials-switch-2/" },
  { game: "harvest-moon-echoes-of-teradea", igdbId: 400976, title: "Harvest Moon: Echoes of Teradea", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-10-15", note: "https://www.nintendo.com/us/store/products/harvest-moon-echoes-of-teradea-nintendo-switch-2-edition-switch-2/" },
  { game: "hasbro-games-junior-collection", igdbId: 412107, title: "Hasbro Games Junior Collection", decision: "added", name: "Standard", date: "2026-11-06", note: "https://www.nintendo.com/us/store/products/hasbro-games-junior-collection-switch-2/" },
  { game: "heave-ho-2", igdbId: 393563, title: "Heave Ho 2", decision: "added", name: "Standard", date: "2026-07-16", note: "https://www.nintendo.com/us/store/products/heave-ho-2-switch-2/" },
  { game: "hello-kitty-party-land", igdbId: 405453, title: "Hello Kitty: Party Land", decision: "added", name: "Standard", date: "2026-10-29", note: "https://www.nintendo.com/us/store/products/hello-kitty-party-land-switch-2/" },
  { game: "infinite-alliance", igdbId: 345923, title: "Infinite Alliance", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "inkonbini-one-store-many-stories", igdbId: 294592, title: "Inkonbini: One Store. Many Stories", decision: "added", name: "Standard", date: "2026-04-30", note: "https://www.nintendo.com/us/store/products/inkonbini-one-store-many-stories-switch-2/" },
  { game: "it-takes-two", igdbId: 135243, title: "It Takes Two", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "jenny-leclue-detectivu", igdbId: 21344, title: "Jenny LeClue: Detectivu", decision: "added", name: "Standard", date: "2026-09-07", note: "https://www.nintendo.com/us/store/products/jenny-leclue-detectivu-switch-2/" },
  { game: "kingdom-hearts-0-dot-2-birth-by-sleep-a-fragmentary-passage", igdbId: 26676, title: "Kingdom Hearts 0.2: Birth by Sleep - A Fragmentary Passage", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "kingdoms-return-time-eating-fruit-and-the-ancient-monster", igdbId: 381111, title: "Kingdom's Return: Time-Eating Fruit and the Ancient Monster", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-04-23", note: "https://www.nintendo.com/us/store/products/kingdoms-return-time-eating-fruit-and-the-ancient-monster-nintendo-switch-2-edition-switch-2/" },
  { game: "lego-party", igdbId: 347661, title: "LEGO Party!", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-30", note: "https://www.nintendo.com/us/store/products/lego-party-nintendo-switch-2-edition-switch-2/" },
  { game: "lets-sing-presents-abba", igdbId: 412641, title: "Let's Sing Presents: Abba", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "lets-sing-2027", igdbId: 412639, title: "Let’s Sing 2027", decision: "added", name: "Standard", date: "2026-11-03", note: "https://www.nintendo.com/us/store/products/lets-sing-2027-switch-2/" },
  { game: "lous-lagoon", igdbId: 214706, title: "Lou's Lagoon", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-27", note: "https://www.nintendo.com/us/store/products/lous-lagoon-nintendo-switch-2-edition-switch-2/" },
  { game: "maestro-1", igdbId: 306924, title: "Maestro", decision: "added", name: "Standard", date: "2026-09-17", note: "https://www.nintendo.com/us/store/products/maestro-switch-2/" },
  { game: "marupoyo-the-round-chicks-adventure", igdbId: 412114, title: "Marupoyo: The Round Chick's Adventure", decision: "added", name: "Standard", date: "2026-11-26", note: "https://www.nintendo.com/us/store/products/marupoyo-the-round-chicks-adventure-switch-2/" },
  { game: "mechborn", igdbId: 384809, title: "Mechborn", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "mega-man-dual-override", igdbId: 381249, title: "Mega Man: Dual Override", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "memory-of-memorie-a-chill-story", igdbId: 409654, title: "Memory of Memorie: A Chill Story", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-23", note: "https://www.nintendo.com/us/store/products/memory-of-memorie-a-chill-story-nintendo-switch-2-edition-switch-2/" },
  { game: "mina-the-hollower", igdbId: 189781, title: "Mina the Hollower", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-05-29", note: "https://www.nintendo.com/us/store/products/mina-the-hollower-nintendo-switch-2-edition-switch-2/" },
  { game: "minecraft-dungeons-ii", igdbId: 395525, title: "Minecraft Dungeons II", decision: "added", name: "Standard", date: "2026-09-29", note: "https://www.nintendo.com/us/store/products/minecraft-dungeons-ii-switch-2/" },
  { game: "model-debut-4", igdbId: 378505, title: "Model Debut 4", decision: "added", name: "Standard", date: "2026-08-26", note: "https://www.nintendo.com/us/store/products/model-debut4-switch-2/" },
  { game: "momento", igdbId: 279123, title: "Momento", decision: "added", name: "Standard", date: "2026-06-30", note: "https://www.nintendo.com/us/store/products/momento-switch-2/" },
  { game: "monopoly-star-wars-heroes-vs-villains", igdbId: 395183, title: "Monopoly: Star Wars Heroes vs. Villains", decision: "added", name: "Standard", date: "2026-06-30", note: "https://www.nintendo.com/us/store/products/monopoly-star-wars-heroes-vs-villains-switch-2/" },
  { game: "moomin-midsummer-madness", igdbId: 404859, title: "Moomin Midsummer Madness", decision: "added", name: "Standard", date: "2026-11-12", note: "Nintendo US 2026-11-12, IGDB 2026-12-31; https://www.nintendo.com/us/store/products/moomin-midsummer-madness-switch-2/" },
  { game: "moonlight-peaks", igdbId: 237123, title: "Moonlight Peaks", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-07", note: "https://www.nintendo.com/us/store/products/moonlight-peaks-nintendo-switch-2-edition-switch-2/" },
  { game: "motogp-26", igdbId: 394406, title: "MotoGP 26", decision: "added", name: "Standard", date: "2026-04-29", note: "https://www.nintendo.com/us/store/products/motogp-26-switch-2/" },
  { game: "namco-legendary-mountains", igdbId: 405904, title: "Namco Legendary Mountains", decision: "added", name: "Standard", date: "2026-06-25", note: "https://www.nintendo.com/us/store/products/namco-legendary-mountains-switch-2/" },
  { game: "nobunagas-ambition-awakening", igdbId: 245997, title: "Nobunaga's Ambition: Awakening", decision: "added", name: "Complete Edition", date: "2025-06-05", cover: "https://images.igdb.com/igdb/image/upload/t_cover_big/cocr9y.jpg", note: "sold on Switch 2 as \"NOBUNAGA'S AMBITION: Awakening Complete Edition\"" },
  { game: "obakeidoro-2-chase-and-seek", igdbId: 338107, title: "Obakeidoro 2: Chase & Seek", decision: "added", name: "Standard", date: "2026-08-06", note: "https://www.nintendo.com/us/store/products/obakeidoro-2-chase-and-seek-switch-2/" },
  { game: "octopath-traveler", igdbId: 26765, title: "Octopath Traveler", decision: "added", name: "Standard", date: "2026-10-01", note: "https://www.nintendo.com/us/store/products/octopath-traveler-switch-2/" },
  { game: "octopath-traveler-ii", igdbId: 217554, title: "Octopath Traveler II", decision: "added", name: "Standard", date: "2026-10-01", note: "https://www.nintendo.com/us/store/products/octopath-traveler-ii-switch-2/" },
  { game: "once-upon-a-katamari-1", igdbId: 358526, title: "Once Upon a Katamari", decision: "added", name: "Standard", date: "2026-10-08", note: "https://www.nintendo.com/us/store/products/once-upon-a-katamari-switch-2/" },
  { game: "one-move-away", igdbId: 325581, title: "One Move Away", decision: "added", name: "Standard", date: "2026-05-28", note: "https://www.nintendo.com/us/store/products/one-move-away-switch-2/" },
  { game: "one-piece-grand-gourmet", igdbId: 405435, title: "One Piece: Grand Gourmet", decision: "added", name: "Standard", date: "2026-10-23", note: "https://www.nintendo.com/us/store/products/one-piece-grand-gourmet-switch-2/" },
  { game: "ova-magica", igdbId: 138211, title: "Ova Magica", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "palia", igdbId: 151467, title: "Palia", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "pardon-my-french-toast", igdbId: 206041, title: "Pardon My French Toast", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "paw-patrol-dino-world", igdbId: 398427, title: "Paw Patrol: Dino World", decision: "added", name: "Standard", date: "2026-10-02", note: "https://www.nintendo.com/us/store/products/paw-patrol-dino-world-switch-2/" },
  { game: "pipistrello-and-the-cursed-yoyo", igdbId: 292157, title: "Pipistrello and the Cursed Yoyo", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/pipistrello-and-the-cursed-yoyo-nintendo-switch-2-edition-switch-2/" },
  { game: "pit-panic", igdbId: 401839, title: "Pit Panic", decision: "added", name: "Standard", date: "2026-07-21", note: "https://www.nintendo.com/us/store/products/pit-panic-switch-2/" },
  { game: "prinny-party-going-overboard", igdbId: 394548, title: "Prinny Party: Going Overboard!", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "professor-layton-and-the-new-world-of-steam", igdbId: 236665, title: "Professor Layton and the New World of Steam", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "psyvariar-3", igdbId: 379262, title: "Psyvariar 3", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-05-21", note: "https://www.nintendo.com/us/store/products/psyvariar-3-nintendo-switch-2-edition-switch-2/" },
  { game: "r-type-dimensions-iii", igdbId: 381109, title: "R-Type Dimensions III", decision: "added", name: "Standard", date: "2026-05-19", note: "https://www.nintendo.com/us/store/products/r-type-dimensions-iii-switch-2/" },
  { game: "r-type-tactics-i-and-ii-cosmos", igdbId: 225776, title: "R-Type Tactics I & II Cosmos", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "ravenswatch", igdbId: 208417, title: "Ravenswatch", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "rogue-reigns", igdbId: 361052, title: "Rogue Reigns", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "rollercoaster-tycoon-classic", igdbId: 26589, title: "RollerCoaster Tycoon Classic", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-05-28", note: "https://www.nintendo.com/us/store/products/rollercoaster-tycoon-classic-nintendo-switch-2-edition-switch-2/" },
  { game: "sea-of-stars", igdbId: 131890, title: "Sea of Stars", decision: "added", name: "Standard", date: "2026-06-08", note: "https://www.nintendo.com/us/store/products/sea-of-stars-switch-2/" },
  { game: "shinobi-art-of-vengeance", igdbId: 279630, title: "Shinobi: Art of Vengeance", decision: "added", name: "Standard", date: "2026-09-24", note: "https://www.nintendo.com/us/store/products/shinobi-art-of-vengeance-switch-2/" },
  { game: "skyship-quest-story", igdbId: 400170, title: "Skyship Quest Story", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-04-30", note: "https://www.nintendo.com/us/store/products/skyship-quest-story-nintendo-switch-2-edition-switch-2/" },
  { game: "snowrunner", igdbId: 107215, title: "SnowRunner", decision: "added", name: "Standard", date: "2026-06-09", note: "https://www.nintendo.com/us/store/products/snowrunner-switch-2/" },
  { game: "sonic-frontiers", igdbId: 150010, title: "Sonic Frontiers", decision: "added", name: "Definitive Edition", date: "2026-06-23", cover: "https://images.igdb.com/igdb/image/upload/t_cover_big/cocd4w.jpg", note: "sold on Switch 2 as \"Sonic Frontiers - Definitive Edition\"" },
  { game: "sonic-pico-park", igdbId: 404714, title: "Sonic Pico Park", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "space-warlord-baby-trading-simulator", igdbId: 380432, title: "Space Warlord Baby Trading Simulator", decision: "added", name: "Standard", date: "2026-07-09", note: "https://www.nintendo.com/us/store/products/space-warlord-baby-trading-simulator-switch-2/" },
  { game: "spirit-valor", igdbId: 319702, title: "Spirit Valor", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-09-17", note: "https://www.nintendo.com/us/store/products/spirit-valor-nintendo-switch-2-edition-switch-2/" },
  { game: "stage-fright-1", igdbId: 325604, title: "Stage Fright", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "starbites", igdbId: 235475, title: "Starbites", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-07-14", note: "https://www.nintendo.com/us/store/products/starbites-nintendo-switch-2-edition-switch-2/" },
  { game: "starseeker-astroneer-expeditions", igdbId: 338089, title: "Starseeker: Astroneer Expeditions", decision: "added", name: "Standard", date: "2026-06-11", note: "https://www.nintendo.com/us/store/products/starseeker-astroneer-expeditions-switch-2/" },
  { game: "step-theater", igdbId: 395007, title: "Step Theater", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "stray", igdbId: 110248, title: "Stray", decision: "added", name: "Standard", date: "2026-05-28", note: "https://www.nintendo.com/us/store/products/stray-switch-2/" },
  { game: "super-adventure-hand", igdbId: 216520, title: "Super Adventure Hand", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "teenage-mutant-ninja-turtles-splintered-fate", igdbId: 248582, title: "Teenage Mutant Ninja Turtles: Splintered Fate", decision: "added", name: "Nintendo Switch 2 Edition", date: "2025-12-16", note: "https://www.nintendo.com/us/store/products/teenage-mutant-ninja-turtles-splintered-fate-nintendo-switch-2-edition-switch-2/" },
  { game: "teeto", igdbId: 285987, title: "Teeto", decision: "added", name: "Standard", date: "2026-07-15", note: "https://www.nintendo.com/us/store/products/teeto-switch-2/" },
  { game: "tenebris-somnia", igdbId: 216692, title: "Tenebris Somnia", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "the-apothecary-diaries-the-false-imperial-brother", igdbId: 417180, title: "The Apothecary Diaries: The False Imperial Brother", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "the-grimm-reapress-and-the-drearytale-monster", igdbId: 335578, title: "The Grimm Reapress and the Drearytale Monster", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "the-mermaid-mask-1", igdbId: 279369, title: "The Mermaid Mask", decision: "added", name: "Standard", date: "2026-07-16", note: "https://www.nintendo.com/us/store/products/the-mermaid-mask-switch-2/" },
  { game: "the-road-of-dust-and-sorrow", igdbId: 361053, title: "The Road of Dust and Sorrow", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "the-walking-dead-streets-of-survival-1", igdbId: 409384, title: "The Walking Dead: Streets of Survival", decision: "added", name: "Standard", date: "2026-09-18", note: "https://www.nintendo.com/us/store/products/the-walking-dead-streets-of-survival-switch-2/" },
  { game: "the-witchs-bakery", igdbId: 278824, title: "The Witch's Bakery", decision: "added", name: "Standard", date: "2026-10-14", note: "Nintendo US 2026-10-14, IGDB 2026-10-16; https://www.nintendo.com/us/store/products/the-witchs-bakery-switch-2/" },
  { game: "the-witcher-3-wild-hunt", igdbId: 1942, title: "The Witcher 3: Wild Hunt", decision: "added", name: "Remastered", date: "2026-09-29", note: "sold on Switch 2 as \"The Witcher 3: Wild Hunt — Remastered\"" },
  { game: "the-wolf-among-us-2", igdbId: 51523, title: "The Wolf Among Us 2", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "tianji-shadow-of-the-ancients", igdbId: 416886, title: "Tianji: Shadow of the Ancients", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "toem-2", igdbId: 325182, title: "Toem 2", decision: "added", name: "Standard", date: "2026-09-29", note: "https://www.nintendo.com/us/store/products/toem-2-switch-2/" },
  { game: "trine-6-together-in-time", igdbId: 404741, title: "Trine 6: Together in Time", decision: "added", name: "Standard", date: "2027-03-04", note: "https://www.nintendo.com/us/store/products/trine-6-together-in-time-switch-2/" },
  { game: "two-point-hospital", igdbId: 82117, title: "Two Point Hospital", decision: "added", name: "Full Health Collection", date: "2026-09-16", note: "sold on Switch 2 as \"Two Point Hospital: Full Health Collection\"" },
  { game: "vampire-crawlers-the-turbo-wildcard-from-vampire-survivors", igdbId: 378229, title: "Vampire Crawlers: The Turbo Wildcard from Vampire Survivors", decision: "added", name: "Standard", date: "2026-04-21", note: "https://www.nintendo.com/us/store/products/vampire-crawlers-the-turbo-wildcard-from-vampire-survivors-switch-2/" },
  { game: "village-in-the-shade", igdbId: 358537, title: "Village in the Shade", decision: "added", name: "Standard", date: "2026-10-27", note: "https://www.nintendo.com/us/store/products/village-in-the-shade-switch-2/" },
  { game: "villion-code", igdbId: 387425, title: "Villion:Code", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "wanderstop", igdbId: 305019, title: "Wanderstop", decision: "added", name: "Standard", date: "2026-06-23", note: "https://www.nintendo.com/us/store/products/wanderstop-switch-2/" },
  { game: "warhammer-survivors", igdbId: 376145, title: "Warhammer Survivors", decision: "added", name: "Standard", date: "2026-11-10", note: "https://www.nintendo.com/us/store/products/warhammer-survivors-switch-2/" },
  { game: "warrior-cats-clans-of-the-forest", igdbId: 412520, title: "Warrior Cats: Clans of the Forest", decision: "added", name: "Standard", date: "2026-10-23", note: "https://www.nintendo.com/us/store/products/warrior-cats-clans-of-the-forest-switch-2/" },
  { game: "well-dweller", igdbId: 360075, title: "Well Dweller", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "witchbrook", igdbId: 67195, title: "Witchbrook", decision: "skip", note: "no Switch 2 product in Nintendo's US eShop yet" },
  { game: "wobbly-life", igdbId: 133344, title: "Wobbly Life", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-08-20", note: "https://www.nintendo.com/us/store/products/wobbly-life-nintendo-switch-2-edition-switch-2/" },
  { game: "woodo", igdbId: 145078, title: "Woodo", decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-09-16", note: "https://www.nintendo.com/us/store/products/woodo-nintendo-switch-2-edition-switch-2/" },
  { game: "yu-gi-oh-tag-force-gx", igdbId: 417178, title: "Yu-Gi-Oh! Tag Force GX", decision: "added", name: "Standard", date: "2027-02-16", note: "https://www.nintendo.com/us/store/products/yu-gi-oh-tag-force-gx-switch-2/" },
];
