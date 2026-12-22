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

import type { DLCType, ProductFormat, Region } from "@prisma/client";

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
  // id on the platform, under another Edition, is moved to this one, and the
  // Release found without an IGDB id takes it
  igdbId?: number;
  // The Release's date. Without `region` it's the old catalog's one date per
  // release: when none of its ReleaseDates is on this day, they're replaced by
  // this one, WORLDWIDE. With `region` it's that region's date only.
  date?: string;
  region?: Region;
  // Dates per region; each sets its own region's row and leaves the others
  dates?: Partial<Record<Region, string>>;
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
  // On a Game that exists, take `title` (and its search title) and `game` as the slug when no other Game has it (R36)
  retitle?: boolean;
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
  // The Game's Release on `from` is really on `to` (store evidence in `note`).
  // On neither platform (the import drops a release IGDB has undated), the
  // `to` Release is made under Standard; a missing Game is made as a games
  // entry from `title`, slugged by `igdbSlug`.
  | (GameRef & { kind: "move"; from: string; to: string; date?: string; igdbSlug?: string; note: string })
  // The Game's Releases on `platform` aren't releases (backward compatibility,
  // a patch, a next-gen listing the stores don't sell). Deleted when nothing
  // uses them; reported "absent" when there are none. With `editions`, only
  // those Editions' Releases ("Standard" is the default Edition), for when
  // another Edition has a real release there (R33a). No import makes a Release
  // the entry covers (R33).
  | (GameRef & { kind: "remove"; platform: string; editions?: string[]; note: string });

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

/**
 * Games the old catalog kept as one family though IGDB lists them as several:
 * the Games of `sources` (IGDB ids) fold into the Game of `target` (the
 * family's earliest IGDB game) the way import-game-relations.ts folds a port.
 * A source already folded or never made a Game is absent; a missing target is
 * unmatched.
 */
export interface CuratedMerge {
  // The old family's slug and title, for the report
  game: string;
  title: string;
  target: number;
  sources: number[];
  // Platforms where IGDB lists the target's own Release under a source too (the same release, two entries): the source's
  // copy is deleted before the fold, unless something uses it
  sameReleases?: string[];
  note: string;
}

/**
 * A link between two Games that import-game-relations.ts may not make from IGDB:
 * the entry's Game (the remake, fan game or mod) is `kind` of `of`. Made once;
 * either Game missing, or both found as one Game, is unmatched.
 */
export interface CuratedRelation extends GameRef {
  kind: "REMAKE_OF" | "BASED_ON";
  of: GameRef;
  note: string;
}

/**
 * A Game a compilation holds. Each Product holds the member's Release on the Product's platform, under `edition`
 * (Standard when not given); a member with none there gets one inside the compilation, with the compilation's cover
 * and the Product's date (R24). An emulated original names its own `platform` instead: the Product on newer hardware
 * holds that Release, which must exist (R24a).
 */
export interface CompilationMember extends GameRef {
  edition?: string;
  platform?: string;
  // IGDB games that are this member as the compilation holds it (#221285 is Phoenix Wright: Ace Attorney in the
  // Trilogy), which the import may keep as Games of their own: folded into the member Game under `edition`, the way
  // a merge folds, before the editions entries apply (R27)
  pieces?: number[];
  // Platforms where the member's Release exists only inside this compilation (the old scripts' carriers): it takes
  // the compilation's cover and each Product's date even when it exists
  only?: string[];
  // The member's DLC each Product includes (DLC names as editions take them), made when missing
  dlcs?: string[];
}

/** One Product of a compilation, per platform and region (R26: DISC or CARTRIDGE by platform, Steam and eShop DIGITAL). */
export interface CompilationProduct {
  platform: string;
  format: ProductFormat;
  // WORLDWIDE when the source names none
  region?: Region;
  storefront?: string;
  variant?: string;
  // The compilation's date when not given
  date?: string;
  // The platform of the Releases it holds, when not its own (Xbox One games sold for Xbox Series)
  releasesOn?: string;
}

/**
 * A compilation: a Product per platform and region (no creator and no image, R23) holding its members' Releases.
 * Products are matched by name, platform, region, format and variant; their Releases change only by linking missing
 * ones and unlinking ones the entry no longer names, and their members' DLC only by linking missing ones.
 */
export interface CuratedCompilation {
  // As printed
  name: string;
  // The compilation's own IGDB entry, the first IGDB has: its cover goes on Releases that exist only inside it, its
  // first release date stands in for `date`, and a Game the import made of it is removed once the Products are built
  // (R25)
  igdbSlugs?: string[];
  date?: string;
  members: CompilationMember[];
  products: CompilationProduct[];
  note: string;
}

export interface CuratedCatalog {
  merges: CuratedMerge[];
  games: CuratedGame[];
  relations: CuratedRelation[];
  dlcs: CuratedDlc[];
  editions: CuratedEdition[];
  releaseFixes: ReleaseFix[];
  switch2Editions: Switch2Edition[];
  compilations: CuratedCompilation[];
}

export const merges: CuratedMerge[] = [
  // scripts/data/ambiguous-families-2026-10-06.csv, rows marked keep: one family over several IGDB games. Target: the earliest
  // (date, then lowest id); note: the row's editions_by_igdb_game. Left out (R18a): compilations, which `compilations` makes
  // Products; different games that share a title; the FF III and IV Pixel Remasters, which aren't the DS remakes.
  // Left out in 6b: remakes the series scripts record, which are their own Games (see `relations`)
  // accident: swapped (11b), so the older Game is the target. IGDB, fetched 2026-12-09: #97907 (PC 2020-10-14, PS4, Xbox One) and
  // #202774 (Switch 2022-09-16) are the same car-crash rescue game
  { game: "accident", title: "Accident", target: 97907, sources: [202774], note: "accident #97907: PlayStation 4 2022-12-09, Xbox One 2022-12-09 | accident--1 #202774: Nintendo Switch 2022-09-16" },
  // ace-attorney-investigations-miles-edgeworth: ace-attorney-investigations-miles-edgeworth--2 #384241 is a piece of the Ace Attorney Investigations Collection compilation, which folds it
  // ace-attorney-investigations-miles-edgeworth: nothing left to merge
  { game: "adventures-of-lolo", title: "Adventures of Lolo", target: 3662, sources: [191467], note: "adventures-of-lolo #3662: Nintendo 3DS 2014-10-16, NES 1989-04-20, Wii 2007-06-08, Wii U 2014-05-15 | adventures-of-lolo--1 #191467: Game Boy 1995-12-31" },
  { game: "alone-in-the-dark-the-new-nightmare", title: "Alone in the Dark: The New Nightmare", target: 1960, sources: [266501], note: "alone-in-the-dark-the-new-nightmare #1960: PlayStation Portable 2010-08-04, PlayStation 2001-05-18, PlayStation 3 2010-08-04 | alone-in-the-dark-the-new-nightmare--2 #266501: PC 2001-06-22" },
  { game: "americas-next-top-model-1", title: "America's Next Top Model", target: 78528, sources: [50613], note: "americas-next-top-model--1 #78528: Nintendo DS 2010-06-01 | americas-next-top-model #50613: Wii 2010-07-23" },
  { game: "animaniacs", title: "Animaniacs", target: 228407, sources: [7756], note: "animaniacs #7756: Super Nintendo 1994-11-01 | animaniacs--2 #228407: Sega Genesis 1994-05-14" },
  // apollo-justice-ace-attorney: apollo-justice-ace-attorney--1 #253010 is a piece of the Apollo Justice: Ace Attorney Trilogy compilation, which folds it
  // apollo-justice-ace-attorney: nothing left to merge
  { game: "around-the-world-in-80-days", title: "Around the World in 80 Days", target: 6309, sources: [80445], note: "around-the-world-in-80-days #6309: Game Boy Advance 2004-07-05 | around-the-world-in-80-days--2 #80445: Nintendo DS 2008-12-22" },
  { game: "arthur-and-the-invisibles", title: "Arthur and the Invisibles", target: 21437, sources: [200689], note: "arthur-and-the-invisibles #21437: Game Boy Advance 2007-01-09, PlayStation Portable 2007-01-09, PlayStation 2 2007-02-02 | arthur-and-the-invisibles--1 #200689: Nintendo DS 2007-01-09, Game Boy Color 2007-02-02" },
  { game: "backyard-hockey", title: "Backyard Hockey", target: 49244, sources: [122753], note: "backyard-hockey #49244: Game Boy Advance 2003-11-09 | backyard-hockey--1 #122753: Nintendo DS 2007-10-02" },
  { game: "batman-forever", title: "Batman Forever", target: 19856, sources: [7769], note: "batman-forever #7769: Super Nintendo 1995-09-07 | batman-forever--3 #19856: Sega Genesis 1995-09-04" },
  { game: "batman-returns-3", title: "Batman Returns", target: 4379, sources: [121242, 121244], note: "batman-returns--3 #121242: Super Nintendo 1993-04-01 | batman-returns--5 #121244: NES 1993-01-01 | batman-returns #4379: Sega Genesis 1992-02-19" },
  { game: "batman-the-brave-and-the-bold-the-videogame", title: "Batman: The Brave and the Bold - The Videogame", target: 4707, sources: [343034], note: "batman-the-brave-and-the-bold-the-videogame #4707: Wii 2010-09-07 | batman-the-brave-and-the-bold-the-videogame--1 #343034: Nintendo DS 2010-09-07" },
  { game: "blade-2", title: "Blade", target: 122191, sources: [8719], note: "blade--2 #122191: Game Boy Color 2000-11-20 | blade #8719: PlayStation 2000-11-23" },
  // blind: dropped (11b), different games: #18378 is Tiny Bull Studios' 2018 VR narrative game (PS4), #216787 Happy Player's
  // 2022 otome game (IGDB, fetched 2026-12-09)
  { game: "bomberman-1", title: "Bomberman", target: 22287, sources: [129853], note: "bomberman--1 #22287: Nintendo DS 2005-06-21 | bomberman--5 #129853: PlayStation Portable 2006-09-12" },
  { game: "bomberman-land-2", title: "Bomberman Land", target: 21613, sources: [197973], note: "bomberman-land--2 #197973: PlayStation Portable 2008-01-29 | bomberman-land #21613: Wii 2008-01-29" },
  { game: "bram-stoker-s-dracula", title: "Bram Stoker's Dracula", target: 5366, sources: [14340], note: "bram-stoker-s-dracula #5366: Super Nintendo 1993-09-01 | bram-stokers-dracula--1 #14340: NES 1993-12-31, Master System 1993-12-31, Game Gear 1993-12-31" },
  { game: "breath-of-fire", title: "Breath of Fire", target: 11617, sources: [276017], note: "breath-of-fire #11617: Super Nintendo 1994-08-10, Wii U 2014-11-27 | breath-of-fire--1 #276017: Game Boy Advance 2001-07-06" },
  { game: "breath-of-fire-ii", title: "Breath of Fire II", target: 6337, sources: [276018], note: "breath-of-fire-ii #6337: Super Nintendo 1995-12-10, Wii 2007-08-10, Wii U 2013-09-05 | breath-of-fire-ii--1 #276018: Game Boy Advance 2001-12-14" },
  { game: "burning-secrets-a-bara-visual-novel", title: "Burning Secrets: A Bara Visual Novel", target: 236398, sources: [275891], note: "burning-secrets-a-bara-visual-novel #236398: PlayStation 5 2023-11-10 | burning-secrets-a-bara-visual-novel--1 #275891: Nintendo Switch 2023-11-10" },
  // cabelas-outdoor-adventures-2 (cabelas-outdoor-adventures--2 #3844, cabelas-outdoor-adventures #91390): different games, same title
  { game: "captain-planet-and-the-planeteers-1", title: "Captain Planet and the Planeteers", target: 4384, sources: [203494], note: "captain-planet-and-the-planeteers--1 #4384: NES 1991-09-01 | captain-planet-and-the-planeteers--2 #203494: Sega Genesis 1992-02-19" },
  { game: "chaotic-shadow-warriors-1", title: "Chaotic: Shadow Warriors", target: 24339, sources: [197894], note: "chaotic-shadow-warriors--1 #197894: Nintendo DS 2009-11-17 | chaotic-shadow-warriors #24339: Xbox 360 2009-12-10, Wii 2009-11-17, PlayStation 3 2009-11-17" },
  { game: "cheetahmen", title: "Cheetahmen", target: 243939, sources: [245125], note: "cheetahmen #243939: NES 1991-09-01 | cheetahmen--1 #245125: Sega Genesis 1993-05-28" },
  { game: "chessmaster-1", title: "Chessmaster", target: 342981, sources: [23714, 206921], note: "chessmaster--1 #206921: Game Boy Advance 2002-03-22 | chessmaster--2 #342981: Game Boy Color 1999-11-15 | chessmaster #23714: PlayStation 2 2003-04-25, Xbox 2004-10-26" },
  { game: "cliffhanger", title: "Cliffhanger", target: 5370, sources: [346266], note: "cliffhanger #5370: Super Nintendo 1993-10-01, Sega Genesis 1993-11-01 | cliffhanger--4 #346266: NES 1993-11-01" },
  // conan (conan #3862, conan--1 #9006): different games, same title
  // criss-cross: swapped (11b). IGDB, fetched 2026-12-09: #67520 (PC 2019-04-29, PS4, PS5) and #152756 (Switch 2023-11-25) are the
  // same 45-world visual novel
  { game: "criss-cross", title: "Criss Cross", target: 67520, sources: [152756], note: "criss-cross #67520: PlayStation 4 2023-12-02, PlayStation 5 2023-12-02 | criss-cross--1 #152756: Nintendo Switch 2023-11-25" },
  // crowd-city: dropped (11b). Swapped, the older #118715 (Voodoo, 2018) would be the target, but #268535 (the 2023 console
  // release, Voodoo and QubicGames) holds four Switch Releases (Standard, Complete, Treasure and Zombie Editions), and a fold
  // moves a Game's Releases into one Edition (edition-on-platform). The two stay apart
  { game: "ct-special-forces-3-bioterror-1", title: "CT Special Forces 3: BioTerror", target: 43898, sources: [49253], note: "ct-special-forces-3-bioterror--1 #49253: Game Boy Advance 2004-11-05 | ct-special-forces-3-bioterror #43898: PlayStation 2004-04-05" },
  { game: "darkman-1", title: "Darkman", target: 12037, sources: [365688], note: "darkman--1 #365688: Game Boy 1991-12-31 | darkman #12037: NES 1991-12-31" },
  { game: "dick-tracy-1", title: "Dick Tracy", target: 13058, sources: [83907, 83908], note: "dick-tracy--1 #83907: Game Boy 1991-12-01 | dick-tracy--2 #83908: NES 1990-08-01 | dick-tracy #13058: Master System 1990-03-31" },
  { game: "disneys-donald-duck-goin-quackers", title: "Disney's Donald Duck: Goin' Quackers", target: 53943, sources: [360], note: "disneys-donald-duck-goin-quackers #53943: Game Boy Color 2000-10-19 | disneys-donald-duck-goin-quackers--1 #360: Nintendo 64 2000-12-08, Dreamcast 2000-12-13" },
  { game: "disneys-talespin-4", title: "Disney's TaleSpin", target: 8067, sources: [138106], note: "disneys-talespin--4 #8067: NES 1991-12-11 | disneys-talespin--1 #138106: Sega Genesis 1991-12-31, Game Gear 1993-03-01" },
  { game: "disneys-treasure-planet", title: "Disney's Treasure Planet", target: 19248, sources: [49202, 144084], note: "disneys-treasure-planet #49202: Game Boy Advance 2002-12-01 | disneys-treasure-planet--2 #144084: PlayStation 2002-11-12 | disneys-treasure-planet--1 #19248: PlayStation 2 2002-11-12" },
  // dogfight: dropped (11b), different products: both released on PS4 and Switch. IGDB, fetched 2026-12-09: #147831 is
  // Sabec's 2020 jet game, #196924 katsu entertainment's 2023 shoot-'em-up
  // dogz: dropped (11b), different games. IGDB, fetched 2026-12-09: #131393 is the 1999 Game Boy Color port of Dogz: Your
  // Computer Pet (#22566, PC 1995), #47777 Ubisoft's 2006 GBA and DS Dogz. The port is a Release of #22566 (games)
  // donkey-kong-country: #150028, the GBA version, is an expanded game on IGDB, which the import never makes a Game, so
  // nothing folds; games gives it a GBA Release instead (R19, 11b)
  { game: "donkey-kong-country-tropical-freeze", title: "Donkey Kong Country: Tropical Freeze", target: 2923, sources: [85576], note: "donkey-kong-country-tropical-freeze #2923: Wii U 2014-02-21 | donkey-kong-country-tropical-freeze--1 #85576: Nintendo Switch 2018-05-04" },
  { game: "donkey-kong-jungle-beat", title: "Donkey Kong Jungle Beat", target: 1097, sources: [84699], note: "donkey-kong-jungle-beat #1097: GameCube 2005-03-14 | donkey-kong-jungle-beat--1 #84699: Wii 2009-05-04" },
  { game: "drawn-to-life-the-next-chapter", title: "Drawn to Life: The Next Chapter", target: 4820, sources: [240140], note: "drawn-to-life-the-next-chapter #4820: Nintendo DS 2009-10-08 | drawn-to-life-the-next-chapter--1 #240140: Wii 2009-10-08" },
  // dynasty-warriors-1 (dynasty-warriors #2982, dynasty-warriors--1 #100279): different games, same title
  { game: "ecw-hardcore-revolution-1", title: "ECW Hardcore Revolution", target: 3483, sources: [200887], note: "ecw-hardcore-revolution--1 #200887: Game Boy Color 2000-01-31 | ecw-hardcore-revolution #3483: PlayStation 2000-01-31, Nintendo 64 2000-01-31, Dreamcast 2000-01-31" },
  // final-fantasy: final-fantasy--7 #380632 is a piece of the Final Fantasy Origins compilation, which folds it
  { game: "final-fantasy", title: "Final Fantasy", target: 385, sources: [158980], note: "final-fantasy #385: NES 1990-07-12, Wii 2009-10-05 | final-fantasy--7 #380632: PlayStation 2003-04-08 | final-fantasy--3 #158980: Steam 2021-07-28, PlayStation 4 2023-04-19, Nintendo Switch 2023-04-19" },
  // final-fantasy-ii: final-fantasy-ii--7 #380633 is a piece of the Final Fantasy Origins compilation, which folds it
  // final-fantasy-ii: nothing left to merge
  // final-fantasy-iii: the Pixel Remaster (final-fantasy-iii--3 #158982) isn't the DS remake (#393); not merged
  // final-fantasy-iv: the Pixel Remaster (final-fantasy-iv--2 #158983) isn't the DS remake (#399); not merged
  // final-fantasy-v: final-fantasy-v--3 #288349 is a piece of the Final Fantasy Anthology compilation, which folds it
  // final-fantasy-v: nothing left to merge
  // final-fantasy-vi: final-fantasy-vi--4 #288348 is a piece of the Final Fantasy Anthology compilation, which folds it
  // final-fantasy-vi: nothing left to merge
  // final-fantasy-vii: dropped (11b). IGDB, fetched 2026-12-09: #207026, the PS4, Switch and Xbox One release, is a port of
  // the 2012 PC port #392808, so the import never makes it a Game and nothing folds; #427 is no main game either, so
  // final-fantasy-vii's games entry makes the Game with those Releases, after the merges ran (no Game on a first pass)
  { game: "from-shadows", title: "From Shadows", target: 29680, sources: [147675], note: "from-shadows #29680: PlayStation 4 2021-05-26, Nintendo Switch 2021-03-24 | from-shadows--1 #147675: Xbox One 2021-03-24" },
  { game: "gi-joe-the-rise-of-cobra", title: "G.I. Joe: The Rise of Cobra", target: 4877, sources: [200914], note: "gi-joe-the-rise-of-cobra #200914: Nintendo DS 2009-08-04 | g-i-joe-the-rise-of-cobra #4877: PlayStation Portable 2009-08-04, PlayStation 2 2009-08-04, Xbox 360 2009-08-04, Wii 2009-08-04, PlayStation 3 2009-08-04" },
  { game: "gadget-racers-4", title: "Gadget Racers", target: 250446, sources: [4088], note: "gadget-racers--4 #250446: Game Boy Advance 2001-10-27 | gadget-racers #4088: PlayStation 2 2001-12-31" },
  // gem-smashers (fix round 1): one game. IGDB, fetched 2026-12-09: #92200 (Funbox Media, PS4 2017-03-06, Switch 2018-03-15,
  // Xbox One 2018-11-02) has #6419's story and lists its PS4 and Switch releases again (Switch on the same 2018-03-15), so
  // those copies go and its Xbox One release folds in under Standard
  { game: "gem-smashers", title: "Gem Smashers", target: 6419, sources: [92200], sameReleases: ["ps4", "switch"], note: "gem-smashers #6419: Game Boy Advance 2003-07-01, PlayStation Vita 2017-02-24, Nintendo 3DS 2011-10-18, PlayStation 4 2017-02-24, Nintendo Switch 2018-03-15, Wii 2011-10-18 | gem-smashers--1 #92200: Xbox One 2017-03-06" },
  { game: "germanys-next-top-model-1", title: "Germany's Next Top Model", target: 82065, sources: [43377], note: "germanys-next-top-model--1 #82065: Nintendo DS 2009-04-07, PlayStation 2 2009-04-07, Wii 2009-04-07 | germanys-next-top-model #43377: PlayStation 3 2011-04-18" },
  // glo (11c, R45): one game. IGDB, fetched 2026-12-09: #165591 (Chronik Spartan Games, Eastasiasoft) lists #61638's PS4 and
  // Switch releases again (2021-09-09), which step 03 now joins to its own Game, so those copies go and its PS5 release folds in
  {
    game: "glo",
    title: "Glo",
    target: 61638,
    sources: [165591],
    sameReleases: ["ps4", "switch"],
    note: "glo #61638: PlayStation 4 2021-09-08, Nintendo Switch 2021-09-09 | glo--1 #165591: PlayStation 5 2021-09-08",
  },
  { game: "green-lantern-rise-of-the-manhunters", title: "Green Lantern: Rise of the Manhunters", target: 4896, sources: [196504], note: "green-lantern-rise-of-the-manhunters--1 #196504: Nintendo DS 2011-06-07, Nintendo 3DS 2011-06-07 | green-lantern-rise-of-the-manhunters #4896: PlayStation 3 2011-06-07" },
  { game: "guess-the-word-1", title: "Guess the Word", target: 115339, sources: [277341], note: "guess-the-word--1 #277341: PlayStation 5 2023-11-22 | guess-the-word #115339: Nintendo Switch 2019-02-14" },
  { game: "gunship-2", title: "Gunship", target: 133964, sources: [20295], note: "gunship--2 #20295: PlayStation 1996-12-31 | gunship--3 #133964: Sega Genesis 1994-01-01" },
  // hidden-agenda (hidden-agenda--2 #245669, hidden-agenda #37092): different games, same title
  { game: "international-athletics", title: "International Athletics", target: 20321, sources: [268173], note: "international-athletics #20321: Nintendo DS 2009-03-16, PlayStation Portable 2008-08-01 | international-athletics--1 #268173: Wii 2010-06-25" },
  { game: "international-track-and-field-1", title: "International Track & Field", target: 20406, sources: [266553], note: "international-track-and-field--1 #266553: Game Boy Color 2000-12-31 | international-track-and-field #20406: PlayStation 1996-06-15, PlayStation 3 2008-08-07" },
  { game: "iron-man-2-2", title: "Iron Man 2", target: 4936, sources: [80414, 200998], note: "iron-man-2--2 #200998: Nintendo DS 2010-04-30 | iron-man-2 #4936: Xbox 360 2010-04-30, PlayStation 3 2010-04-30 | iron-man-2--1 #80414: Wii 2010-04-30" },
  // jeopardy-8 (jeopardy #3396, jeopardy--8 #146802): different games, same title
  { game: "jonny-moseley-mad-trix", title: "Jonny Moseley: Mad Trix", target: 210006, sources: [49336], note: "jonny-moseley-mad-trix #49336: Game Boy Advance 2002-03-12 | jonny-moseley-mad-trix--1 #210006: PlayStation 2 2001-12-31" },
  { game: "jurassic-park-1", title: "Jurassic Park", target: 4519, sources: [11067, 25880, 134299], note: "jurassic-park--1 #11067: Super Nintendo 1993-10-01 | jurassic-park--3 #25880: NES 1993-12-31 | jurassic-park #4519: Sega Genesis 1993-08-26 | jurassic-park--6 #134299: Master System 1993-12-31, Game Gear 1993-12-31" },
  { game: "jurassic-park-part-2-the-chaos-continues-1", title: "Jurassic Park Part 2: The Chaos Continues", target: 10677, sources: [147052], note: "jurassic-park-part-2-the-chaos-continues--1 #147052: Game Boy 1995-02-01 | jurassic-park-part-2-the-chaos-continues #10677: Super Nintendo 1995-01-01" },
  { game: "killzone-liberation", title: "Killzone: Liberation", target: 1868, sources: [408989], note: "killzone-liberation #1868: PlayStation Portable 2006-10-31 | killzone-liberation--1 #408989: PlayStation 4 2023-06-20, PlayStation 5 2023-06-20" },
  { game: "kirikou", title: "Kirikou", target: 220785, sources: [50028], note: "kirikou #50028: Game Boy Color 2001-12-16 | kirikou--1 #220785: PlayStation 2001-11-09" },
  { game: "kung-fu-panda-2-1", title: "Kung Fu Panda 2", target: 4965, sources: [200906], note: "kung-fu-panda-2--1 #200906: Nintendo DS 2011-05-24 | kung-fu-panda-2 #4965: Xbox 360 2011-05-24, Wii 2011-05-24, PlayStation 3 2011-05-24" },
  { game: "lego-batman-2-dc-super-heroes", title: "LEGO Batman 2: DC Super Heroes", target: 6836, sources: [196417], note: "lego-batman-2-dc-super-heroes--1 #196417: Nintendo 3DS 2012-06-19, Nintendo DS 2012-06-19, PlayStation Vita 2012-06-19 | lego-batman-2-dc-super-heroes #6836: Xbox 360 2012-06-19, Wii 2012-06-19, Wii U 2013-05-21, PlayStation 3 2012-06-19, Steam 2012-06-19" },
  { game: "lego-batman-3-beyond-gotham", title: "LEGO Batman 3: Beyond Gotham", target: 7685, sources: [346951], note: "lego-batman-3-beyond-gotham #7685: PlayStation 4 2014-11-11, Wii U 2014-11-11, Xbox One 2014-11-11, PlayStation 3 2014-11-11, Xbox 360 2014-11-11, Steam 2014-11-11 | lego-batman-3-beyond-gotham--1 #346951: Nintendo 3DS 2014-11-11, PlayStation Vita 2014-11-11" },
  { game: "lego-batman-the-videogame", title: "LEGO Batman: The Videogame", target: 2738, sources: [259251], note: "lego-batman-the-videogame #2738: PlayStation 2 2008-09-23, Xbox 360 2008-09-23, Wii 2008-09-23, PlayStation 3 2008-09-23, Steam 2008-09-23 | lego-batman-the-videogame--1 #259251: Nintendo DS 2008-09-23" },
  { game: "lucky-luke-2", title: "Lucky Luke", target: 134833, sources: [46664, 131706], note: "lucky-luke--2 #134833: Game Boy 1996-12-31 | lucky-luke--1 #46664: PlayStation 1998-11-03 | lucky-luke--3 #131706: Super Nintendo 1997-10-27" },
  { game: "luv-me-buddies-wonderland-1", title: "Luv Me Buddies Wonderland", target: 85264, sources: [85265], note: "luv-me-buddies-wonderland--1 #85265: Nintendo 3DS 2015-02-19 | luv-me-buddies-wonderland #85264: Wii U 2014-05-29" },
  { game: "mahjong-solitaire-1", title: "Mahjong Solitaire", target: 230697, sources: [210172], note: "mahjong-solitaire--1 #210172: PlayStation Vita 2010-06-29, PlayStation Portable 2010-06-29 | mahjong-solitaire--2 #230697: Sega Genesis 2008-12-31" },
  { game: "mario-golf-1", title: "Mario Golf", target: 3401, sources: [135389], note: "mario-golf--1 #135389: Nintendo 3DS 2012-10-11, Game Boy Color 1999-10-05 | mario-golf #3401: Nintendo 64 1999-07-26, Wii 2008-10-06, Wii U 2015-09-03" },
  { game: "mario-tennis-1", title: "Mario Tennis", target: 3406, sources: [128874], note: "mario-tennis--1 #128874: Nintendo 3DS 2013-12-26, Game Boy Color 2001-01-16 | mario-tennis #3406: Nintendo 64 2000-08-28, Wii 2010-06-18, Wii U 2015-07-09" },
  // mario-vs-donkey-kong: mario-vs-donkey-kong--1 #266674 is the 2024 remake (import-donkey-kong-pass.ts), its own Game
  { game: "marvel-ultimate-alliance-2-1", title: "Marvel: Ultimate Alliance 2", target: 568, sources: [200963], note: "marvel-ultimate-alliance-2--1 #200963: Nintendo DS 2009-09-15 | marvel-ultimate-alliance-2 #568: PlayStation Portable 2009-09-22, PlayStation 2 2009-09-15, Xbox 360 2009-09-15, PlayStation 4 2016-07-26, Wii 2009-09-15, PlayStation 3 2009-09-15, Xbox One 2016-07-28" },
  // metal-slug-x: R18a took #191478 out as a compilation piece, but it's the PlayStation port, in no compilation: back
  // as a merge (R27), under Standard
  // metal-slug-x: dropped (11b). IGDB, fetched 2026-12-09: #191478, the PlayStation port, is a port, never a Game, so nothing
  // folds; #18840 is an expanded game of Metal Slug 2, made by metal-slug-x's games entry after the merges ran (no Game on
  // a first pass), and import-game-relations.ts then makes #191478's Releases under its Standard Edition
  { game: "midnight-club-street-racing", title: "Midnight Club: Street Racing", target: 6509, sources: [194265], note: "midnight-club-street-racing--1 #194265: Game Boy Advance 2001-11-14 | midnight-club-street-racing #6509: PlayStation 2 2000-10-26, PlayStation 3 2013-05-06" },
  { game: "mighty-morphin-power-rangers-fa4e8d30-d1cf-46cb-8c9c-e8dd087abaa8", title: "Mighty Morphin Power Rangers", target: 3324, sources: [75974, 75979], note: "mighty-morphin-power-rangers-fa4e8d30-d1cf-46cb-8c9c-e8dd087abaa8 #3324: Super Nintendo 1994-11-23 | mighty-morphin-power-rangers--1 #75974: Sega Genesis 1994-11-23 | mighty-morphin-power-rangers--3 #75979: Game Gear 1994-12-31" },
  { game: "mighty-morphin-power-rangers-the-movie", title: "Mighty Morphin Power Rangers: The Movie", target: 3288, sources: [75980, 75982], note: "mighty-morphin-power-rangers-the-movie #3288: Super Nintendo 1995-06-30 | mighty-morphin-power-rangers-the-movie--1 #75980: Sega Genesis 1995-09-01 | mighty-morphin-power-rangers-the-movie--3 #75982: Game Gear 1995-12-31" },
  { game: "monster-trucks-mayhem", title: "Monster Trucks Mayhem", target: 49248, sources: [50718], note: "monster-trucks-mayhem #49248: Game Boy Advance 2006-10-05 | monster-trucks-mayhem--1 #50718: Wii 2009-10-22" },
  { game: "motogp-07-1", title: "MotoGP '07", target: 7079, sources: [186046], note: "motogp-07--1 #186046: PlayStation 2 2007-10-01 | motogp-07 #7079: Xbox 360 2007-08-24" },
  { game: "my-farm-2", title: "My Farm", target: 84717, sources: [107900], note: "my-farm--2 #107900: Nintendo Switch 2018-08-23 | my-farm #84717: Wii U 2013-02-06" },
  { game: "need-for-speed-undercover", title: "Need for Speed: Undercover", target: 101, sources: [248142], note: "need-for-speed-undercover--4 #248142: PlayStation 2 2008-11-18 | need-for-speed-undercover #101: Xbox 360 2008-11-18, PlayStation 3 2008-11-18" },
  { game: "outlaw-golf-1", title: "Outlaw Golf", target: 200896, sources: [3438], note: "outlaw-golf #3438: GameCube 2002-10-29 | outlaw-golf--1 #200896: Xbox 2002-06-10" },
  // overwatch: dropped (11b), different products: both released on PC, PS4, Switch and Xbox One. #125174 is Overwatch 2 (2022;
  // IGDB names it Overwatch, with Overwatch 2 among its alternative names) and no remaster or port of #8173 (fetched 2026-12-09)
  // paper-mario-the-thousand-year-door: paper-mario-the-thousand-year-door--1 #266690 is the 2024 remake (import-paper-mario-pass.ts), its own Game
  { game: "perfect-dark-2", title: "Perfect Dark", target: 1463, sources: [1464], note: "perfect-dark--2 #1464: Game Boy Color 2000-08-28 | perfect-dark #1463: Nintendo 64 2000-05-22" },
  { game: "petanque-pro-1", title: "Petanque Pro", target: 362493, sources: [92622], note: "petanque-pro--1 #362493: PlayStation 2 2007-03-23 | petanque-pro #92622: Wii 2009-09-06" },
  // phoenix-wright-ace-attorney: phoenix-wright-ace-attorney--3 #221285 is a piece of the Phoenix Wright: Ace Attorney Trilogy compilation, which folds it
  // phoenix-wright-ace-attorney: nothing left to merge
  // phoenix-wright-ace-attorney-dual-destinies: phoenix-wright-ace-attorney-dual-destinies--1 #253012 is a piece of the Apollo Justice: Ace Attorney Trilogy compilation, which folds it
  // phoenix-wright-ace-attorney-dual-destinies: nothing left to merge
  // phoenix-wright-ace-attorney-spirit-of-justice: phoenix-wright-ace-attorney-spirit-of-justice--1 #253014 is a piece of the Apollo Justice: Ace Attorney Trilogy compilation, which folds it
  // phoenix-wright-ace-attorney-spirit-of-justice: nothing left to merge
  // phoenix-wright-ace-attorney-trials-and-tribulations: phoenix-wright-ace-attorney-trials-and-tribulations--1 #221287 is a piece of the Phoenix Wright: Ace Attorney Trilogy compilation, which folds it
  // phoenix-wright-ace-attorney-trials-and-tribulations: nothing left to merge
  { game: "pixel-paint-1", title: "Pixel Paint", target: 84818, sources: [85592, 223521], note: "pixel-paint--1 #85592: Nintendo 3DS 2016-08-25 | pixel-paint--2 #223521: Nintendo Switch 2022-10-31 | pixel-paint #84818: Wii U 2014-10-30" },
  { game: "popn-twinbee-2", title: "Pop'n TwinBee", target: 51948, sources: [144657], note: "popn-twinbee--2 #144657: Game Boy 1994-09-01 | popn-twinbee #51948: Super Nintendo 1993-11-01, Wii U 2014-10-07" },
  { game: "popstars-1", title: "Popstars", target: 268384, sources: [92843], note: "popstars--1 #268384: Nintendo DS 2010-01-01, Wii 2010-01-01 | popstars #92843: PlayStation 3 2011-01-12" },
  { game: "power-rangers-lightspeed-rescue-1", title: "Power Rangers: Lightspeed Rescue", target: 248766, sources: [3290, 275179], note: "power-rangers-lightspeed-rescue--1 #248766: Game Boy Color 2000-06-26 | power-rangers-lightspeed-rescue--2 #275179: PlayStation 2000-09-27 | power-rangers-lightspeed-rescue #3290: Nintendo 64 2000-09-28" },
  { game: "power-strike-ii", title: "Power Strike II", target: 46337, sources: [80837], note: "power-strike-ii #46337: Master System 1993-09-01 | power-strike-ii--1 #80837: Game Gear 1993-12-31" },
  { game: "rambo-iii-2", title: "Rambo III", target: 18145, sources: [136726], note: "rambo-iii--2 #136726: Sega Genesis 1989-12-01 | rambo-iii--1 #18145: Master System 1988-12-01" },
  // resident-evil: resident-evil--3 #8254 is a piece of the Resident Evil Origins Collection compilation, which folds it into the 2002 remake (resident-evil--1 #24869) as its HD Remaster Edition
  // resident-evil: resident-evil--1 #24869 is the 2002 GameCube remake (import-resident-evil-pass.ts), its own Game
  { game: "resident-evil", title: "Resident Evil", target: 424, sources: [288943], note: "resident-evil--1 #24869: GameCube 2002-04-30 | resident-evil #424: PlayStation 1996-03-30 | resident-evil--3 #8254: PlayStation 3 2015-01-20, Xbox 360 2015-01-20, PlayStation 4 2015-01-20, Xbox One 2015-01-20, Nintendo Switch 2019-05-21 | resident-evil--4 #288943: Sega Saturn 1997-08-31" },
  // resident-evil-4: resident-evil-4--3 #20065 is a piece of the Resident Evil Triple Pack compilation, which folds it
  { game: "resident-evil-4", title: "Resident Evil 4", target: 974, sources: [145191], note: "resident-evil-4 #974: GameCube 2005-01-11 | resident-evil-4--2 #145191: PlayStation 2 2005-10-25 | resident-evil-4--3 #20065: PlayStation 3 2011-09-20, Xbox 360 2011-09-20, Xbox One 2016-08-30, Nintendo Switch 2019-05-21" },
  { game: "rio-1", title: "Rio", target: 94083, sources: [209217], note: "rio--1 #209217: Nintendo DS 2011-04-07 | rio #94083: Xbox 360 2011-04-07, Wii 2011-04-07, PlayStation 3 2011-04-07" },
  // risk: dropped (11b), different products: both released on PS4. IGDB, fetched 2026-12-09: #16458 is PopCap's 2012 Risk,
  // #82434 Zoe Mode's 2015 Risk with modern armies
  { game: "road-rash-jailbreak", title: "Road Rash: Jailbreak", target: 44897, sources: [49178], note: "road-rash-jailbreak #49178: Game Boy Advance 2003-10-17 | road-rash-jailbreak--1 #44897: PlayStation 2000-01-26" },
  { game: "robocop-3-1", title: "RoboCop 3", target: 380155, sources: [19695], note: "robocop-3--1 #19695: Super Nintendo 1992-09-01 | robocop-3--4 #380155: NES 1992-08-01" },
  { game: "scooby-doo-mystery", title: "Scooby-Doo Mystery", target: 137094, sources: [2855], note: "scooby-doo-mystery #2855: Super Nintendo 1995-11-01 | scooby-doo-mystery--1 #137094: Sega Genesis 1995-09-01" },
  // shanghai-ii-dragon-s-eye: dropped (11b). #406086 (SNES) and #406087 (Genesis, Wii) are ports of the PC original #4450, which
  // the PC quality bar keeps out, so neither is a Game; games makes #4450 with the two console Releases (IGDB, fetched 2026-12-09)
  { game: "shooting-gallery-6", title: "Shooting Gallery", target: 79985, sources: [245091], note: "shooting-gallery--6 #245091: NES 1991-09-01 | shooting-gallery--3 #79985: Master System 1987-12-31" },
  { game: "shrek-the-third-1", title: "Shrek the Third", target: 200881, sources: [3669], note: "shrek-the-third--1 #200881: Game Boy Advance 2007-05-15, Nintendo DS 2007-05-08 | shrek-the-third #3669: PlayStation Portable 2007-05-15, PlayStation 2 2007-05-15, Xbox 360 2007-05-15, Wii 2007-05-15" },
  // silent-hill-2: silent-hill-2--2 #222485 is a piece of the Silent Hill HD Collection compilation, which folds it
  // silent-hill-2: nothing left to merge
  // silent-hill-3: silent-hill-3--1 #222486 is a piece of the Silent Hill HD Collection compilation, which folds it
  // silent-hill-3: nothing left to merge
  { game: "slalom", title: "Slalom", target: 14589, sources: [245138], note: "slalom #14589: NES 1987-08-01 | slalom--1 #245138: Sega Genesis 1993-05-28" },
  { game: "sled-storm-1", title: "Sled Storm", target: 81484, sources: [8264], note: "sled-storm--1 #81484: PlayStation 1999-07-31 | sled-storm #8264: PlayStation 2 2002-03-11" },
  { game: "small-soldiers-1", title: "Small Soldiers", target: 166528, sources: [71671], note: "small-soldiers--1 #166528: Game Boy 1998-11-01 | small-soldiers #71671: PlayStation 1998-11-02" },
  // sonic-the-hedgehog: dropped (11b), different games: both released on Wii. IGDB, fetched 2026-12-09: #106274 is Ancient's 8-bit
  // game for Master System and Game Gear, "a completely different game" from Sonic Team's Genesis original #3192 (R18a)
  // sonic-the-hedgehog-2: dropped (11b), different games: both released on 3DS and Wii. #112884 is Aspect's 8-bit game, #4438
  // the Genesis game (IGDB, fetched 2026-12-09; R18a)
  { game: "space-camp-1", title: "Space Camp", target: 68734, sources: [208867], note: "space-camp--1 #68734: Nintendo DS 2009-05-26 | space-camp--2 #208867: Wii 2009-05-26" },
  { game: "spider-man-2-2", title: "Spider-Man 2", target: 6285, sources: [200980], note: "spider-man-2--2 #200980: Game Boy Advance 2004-06-29 | spider-man-2 #6285: PlayStation 2 2004-06-28, GameCube 2004-06-28, Xbox 2004-06-28" },
  { game: "spider-man-3-1", title: "Spider-Man 3", target: 5178, sources: [200967, 252200], note: "spider-man-3--1 #200967: Game Boy Advance 2007-05-04 | spider-man-3--8 #252200: Nintendo DS 2007-05-04 | spider-man-3 #5178: Xbox 360 2007-05-04, PlayStation 3 2007-05-04" },
  { game: "sports-illustrated-championship-football-and-baseball-1", title: "Sports Illustrated: Championship Football & Baseball", target: 49013, sources: [273410], note: "sports-illustrated-championship-football-and-baseball--1 #49013: Game Boy 1993-11-01 | sports-illustrated-championship-football-and-baseball--2 #273410: Game Gear 1993-12-31" },
  { game: "star-wars-pinball", title: "Star Wars Pinball", target: 86260, sources: [136076], note: "star-wars-pinball #86260: PlayStation Vita 2013-05-14, Nintendo 3DS 2013-09-19, Wii U 2013-07-11 | star-wars-pinball--2 #136076: Nintendo Switch 2019-09-13" },
  { game: "star-wars-episode-i-jedi-power-battles", title: "Star Wars: Episode I - Jedi Power Battles", target: 6606, sources: [319362], note: "star-wars-episode-i-jedi-power-battles #6606: PlayStation 2000-04-04 | star-wars-episode-i-jedi-power-battles--3 #319362: Nintendo Switch 2025-01-23, Xbox One 2025-01-23, Xbox Series X|S 2025-01-23" },
  { game: "stardrone-1", title: "StarDrone", target: 10890, sources: [82029], note: "stardrone--1 #82029: PlayStation 4 2018-01-17, Nintendo Switch 2019-03-21 | stardrone #10890: PlayStation 3 2011-03-02" },
  { game: "stargate-1", title: "Stargate", target: 19689, sources: [10162], note: "stargate--1 #19689: Game Boy 1994-12-31, Game Gear 1994-12-31 | stargate #10162: Super Nintendo 1995-04-01, Sega Genesis 1995-03-01" },
  { game: "street-fighter-6", title: "Street Fighter 6", target: 191692, sources: [343673], note: "street-fighter-6 #191692: PlayStation 5 2023-06-02, Xbox Series X|S 2023-06-02 | street-fighter-6--1 #343673: Nintendo Switch 2 2025-06-05" },
  { game: "stuart-little-2", title: "Stuart Little 2", target: 121606, sources: [49218], note: "stuart-little-2 #49218: Game Boy Advance 2002-08-12 | stuart-little-2--1 #121606: PlayStation 2002-07-17" },
  { game: "super-black-bass", title: "Super Black Bass", target: 207214, sources: [49085], note: "super-black-bass #49085: Game Boy 1998-12-01 | super-black-bass--1 #207214: Super Nintendo 1993-12-31" },
  // super-mario-3d-world: super-mario-3d-world--1 #229339 is a piece of the Super Mario 3D World + Bowser's Fury compilation, which folds it
  // super-mario-3d-world: nothing left to merge
  // super-mario-galaxy-2: super-mario-galaxy-2--1 #366900 is a piece of the Super Mario Galaxy + Super Mario Galaxy 2 compilation, which folds it
  // super-mario-galaxy-2: nothing left to merge
  { game: "table-football-1", title: "Table Football", target: 85421, sources: [88895], note: "table-football--1 #88895: PlayStation Vita 2012-12-31 | table-football #85421: Wii 2008-08-15" },
  { game: "taxi-3-1", title: "Taxi 3", target: 282673, sources: [138156], note: "taxi-3--1 #282673: Game Boy Color 2003-01-30 | taxi-3 #138156: PlayStation 2 2003-02-23, GameCube 2003-02-23" },
  { game: "tecmo-super-bowl-2", title: "Tecmo Super Bowl", target: 16595, sources: [80373], note: "tecmo-super-bowl--2 #80373: PlayStation 1996-08-10 | tecmo-super-bowl--1 #16595: NES 1991-12-01" },
  { game: "teen-titans-1", title: "Teen Titans", target: 201730, sources: [4195], note: "teen-titans--1 #201730: Game Boy Advance 2005-10-16 | teen-titans #4195: PlayStation 2 2006-05-24" },
  { game: "teenage-mutant-ninja-turtles-tournament-fighters-1", title: "Teenage Mutant Ninja Turtles: Tournament Fighters", target: 134079, sources: [48274, 134080], note: "teenage-mutant-ninja-turtles-tournament-fighters--1 #134079: Super Nintendo 1993-09-04 | teenage-mutant-ninja-turtles-tournament-fighters #48274: NES 1994-02-01 | teenage-mutant-ninja-turtles-tournament-fighters--2 #134080: Sega Genesis 1993-12-01" },
  { game: "the-adventures-of-batman-robin", title: "The Adventures of Batman & Robin", target: 5346, sources: [234834], note: "the-adventures-of-batman-robin #5346: Super Nintendo 1994-12-01 | the-adventures-of-batman-and-robin--1 #234834: Sega Genesis 1995-08-02" },
  { game: "the-elder-scrolls-v-skyrim", title: "The Elder Scrolls V: Skyrim", target: 472, sources: [37034], note: "the-elder-scrolls-v-skyrim #472: PlayStation 3 2011-11-11, Xbox 360 2011-11-11 | the-elder-scrolls-v-skyrim--1 #37034: Nintendo Switch 2017-11-17" },
  { game: "the-incredible-crash-dummies", title: "The Incredible Crash Dummies", target: 2160, sources: [365655], note: "the-incredible-crash-dummies #2160: Super Nintendo 1993-10-01, Sega Genesis 1994-12-31 | the-incredible-crash-dummies--4 #365655: NES 1993-12-31" },
  { game: "the-land-before-time", title: "The Land Before Time", target: 209817, sources: [69555], note: "the-land-before-time #69555: Game Boy Advance 2002-02-01 | the-land-before-time--1 #209817: Game Boy Color 2001-07-01" },
  // the-legend-of-zelda-links-awakening: the-legend-of-zelda-links-awakening--1 #115284 is the 2019 remake (fix-links-awakening-switch.ts), its own Game
  { game: "the-legend-of-zelda-twilight-princess", title: "The Legend of Zelda: Twilight Princess", target: 134014, sources: [1036], note: "the-legend-of-zelda-twilight-princess--1 #134014: Wii 2006-11-19 | the-legend-of-zelda-twilight-princess #1036: GameCube 2006-12-11" },
  // the-lord-of-the-rings-the-return-of-the-king-2: dropped (11b), different games: both released on GBA. #308133 is Vast Fame's
  // unlicensed GBA game on the Pocky & Rocky engine, #2973 EA's (IGDB, fetched 2026-12-09)
  { game: "the-lost-world-jurassic-park-3", title: "The Lost World: Jurassic Park", target: 19536, sources: [147441, 147442], note: "the-lost-world-jurassic-park--3 #147441: Game Boy 1997-12-01 | the-lost-world-jurassic-park--1 #19536: PlayStation 1997-08-27, Sega Saturn 1997-09-30 | the-lost-world-jurassic-park--4 #147442: Game Gear 1997-12-01" },
  { game: "the-pirates-of-dark-water", title: "The Pirates of Dark Water", target: 8104, sources: [342059], note: "the-pirates-of-dark-water #8104: Super Nintendo 1994-05-01 | the-pirates-of-dark-water--2 #342059: Sega Genesis 1994-05-01" },
  { game: "the-rocketeer-1", title: "The Rocketeer", target: 48205, sources: [136871], note: "the-rocketeer--1 #136871: Super Nintendo 1992-12-31 | the-rocketeer #48205: NES 1991-06-01" },
  { game: "the-smurfs-2-1", title: "The Smurfs 2", target: 2597, sources: [83900], note: "the-smurfs-2--1 #83900: Nintendo DS 2013-07-18 | the-smurfs-2 #2597: Wii U 2013-07-18" },
  { game: "tom-clancy-s-splinter-cell", title: "Tom Clancy's Splinter Cell", target: 910, sources: [90689], note: "tom-clancy-s-splinter-cell #910: PlayStation 2 2003-03-28, Xbox 2002-11-12 | tom-clancys-splinter-cell #90689: Xbox One 2019-06-11" },
  { game: "toxic-crusaders-1", title: "Toxic Crusaders", target: 8022, sources: [175121], note: "toxic-crusaders--1 #175121: NES 1992-03-31 | toxic-crusaders #8022: Sega Genesis 1992-02-19" },
  { game: "toy-story-3-the-video-game-1", title: "Toy Story 3: The Video Game", target: 5240, sources: [202117], note: "toy-story-3-the-video-game--1 #202117: Nintendo DS 2010-07-15 | toy-story-3-the-video-game #5240: Xbox 360 2010-07-15, Wii 2010-07-15, PlayStation 3 2010-06-15" },
  { game: "toy-story-racer", title: "Toy Story Racer", target: 404086, sources: [18944], note: "toy-story-racer--1 #404086: Game Boy Color 2001-02-28 | toy-story-racer #18944: PlayStation 2001-03-02" },
  { game: "wave-race-64", title: "Wave Race 64", target: 3629, sources: [286694], note: "wave-race-64 #3629: Nintendo 64 1996-11-04, Wii U 2015-12-31 | wave-race-64--1 #286694: Wii 2007-08-06" },
  { game: "where-the-wild-things-are-1", title: "Where the Wild Things Are", target: 5278, sources: [200809], note: "where-the-wild-things-are--1 #200809: Nintendo DS 2009-10-13 | where-the-wild-things-are #5278: Xbox 360 2009-10-13, Wii 2009-10-13, PlayStation 3 2009-10-13" },
  { game: "who-framed-roger-rabbit-2", title: "Who Framed Roger Rabbit", target: 12826, sources: [75692], note: "who-framed-roger-rabbit--2 #75692: Game Boy 1991-12-25 | who-framed-roger-rabbit #12826: NES 1989-09-01" },
  { game: "winx-club-1", title: "Winx Club", target: 6680, sources: [200907], note: "winx-club--1 #200907: Game Boy Advance 2005-11-16 | winx-club #6680: PlayStation 2 2005-11-15" },
  { game: "worms-armageddon", title: "Worms Armageddon", target: 948, sources: [409027], note: "worms-armageddon #948: PlayStation Portable 2011-10-03, PlayStation 1999-11-30, Nintendo 64 1999-12-11, PlayStation 3 2011-10-03, Dreamcast 1999-11-30 | worms-armageddon--2 #409027: PlayStation 4 2022-06-13, PlayStation 5 2022-06-13" },
  { game: "wwf-royal-rumble", title: "WWF Royal Rumble", target: 38408, sources: [76766], note: "wwf-royal-rumble #38408: Super Nintendo 1993-02-01, Sega Genesis 1993-02-01 | wwf-royal-rumble--1 #76766: Dreamcast 2000-01-10" },
  { game: "xena-warrior-princess-2", title: "Xena: Warrior Princess", target: 3648, sources: [80369, 80370], note: "xena-warrior-princess--2 #80370: Game Boy Color 2001-12-31 | xena-warrior-princess #3648: PlayStation 1999-09-30 | xena-warrior-princess--1 #80369: PlayStation 2 2007-10-02" },
  { game: "xs-moto", title: "XS Moto", target: 205811, sources: [49350], note: "xs-moto #49350: Game Boy Advance 2004-07-12 | xs-moto--1 #205811: PlayStation 2003-06-30" },
  // xtreme-sports: dropped (11b), different games that share a title (R18a). IGDB, fetched 2026-12-09: #49869 is WayForward's Game
  // Boy Color game, #127512 Innerloop Studios' Dreamcast game (Sega Extreme Sports in Europe)
  { game: "zapper-one-wicked-cricket", title: "Zapper: One Wicked Cricket!", target: 4583, sources: [47332], note: "zapper-one-wicked-cricket--1 #47332: Game Boy Advance 2002-11-05 | zapper-one-wicked-cricket #4583: PlayStation 2 2002-11-03, GameCube 2002-11-16, Xbox 2002-11-03" },
  { game: "zeus-quest-remastered", title: "Zeus Quest Remastered", target: 32893, sources: [147435], note: "zeus-quest-remastered #32893: Nintendo 3DS 2018-07-05, PlayStation 4 2018-03-14 | zeus-quest-remastered--1 #147435: Nintendo Switch 2018-11-22" },
  // zombie-defense-1: dropped (11b), different games. IGDB, fetched 2026-12-09: #18464 is Teyon's 2015 tower defense game (Wii U,
  // PC), #246752 a 2023 four-player shooter (Switch, PC) with two Switch Editions
];

export const games: CuratedGame[] = [
  // import-switch1-special-editions.ts: families it created
  { game: "pokken-tournament", title: "Pokkén Tournament", igdbSlug: "pokken-tournament", releases: [{ platform: "wii-u", date: "2016-03-18" }] },
  { game: "xenoblade-chronicles-x", title: "Xenoblade Chronicles X", igdbSlug: "xenoblade-chronicles-x", releases: [{ platform: "wii-u", date: "2015-12-04" }] },
  { game: "dark-souls", title: "Dark Souls", igdbSlug: "dark-souls", releases: [{ platform: "ps3", date: "2011-10-04" }, { platform: "xbox-360", date: "2011-10-04" }] },
  // 11b: IGDB's slug is divinity-original-sin-ii (#11800, fetched 2026-12-09); the guessed one made a second Game
  { game: "divinity-original-sin-2", igdbId: 11800, title: "Divinity: Original Sin 2", igdbSlug: "divinity-original-sin-ii", releases: [{ platform: "steam", date: "2017-09-14" }] },
  // grand-theft-auto-the-trilogy-the-definitive-edition: dropped (R34). It's a compilation, so a Product holding the three
  // Definitive Editions (compilations), not a Game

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

  // scripts/data/nextgen-editions-review-2026-10-07.csv, rows marked keep: the store sells a native version IGDB has no date for, so the import leaves it out. No date: the old one was the family's, not this platform's. Title and IGDB slug from the row, to create a Game the import left out
  // 11c: its PS4 Release too (IGDB #143059, fetched 2026-12-10: PS4 NA 2017-08-15). The platform import skips it there for
  // #11434's title, and its Game is made only here, so a rebuild's second platform import used to add it
  {
    game: "3d-minigolf-1",
    igdbId: 143059,
    igdbSlug: "3d-minigolf--2",
    title: "3D MiniGolf",
    releases: [
      { platform: "ps4", igdbId: 143059, dates: { NORTH_AMERICA: "2017-08-15" } },
      { platform: "ps5", igdbId: 143059 },
    ],
    note: "store has a native version (second check, 2026-10-08) (PS Store UP1643-CUSA09279_00-3DMINIGOLF000000, UP1643-PPSA03647_00-3DMINIGOLFPS50US platforms ['PS4™', 'PS5'])",
  },
  { game: "amber-alert", igdbId: 306398, igdbSlug: "amber-alert", title: "Amber Alert", releases: [{ platform: "ps5", igdbId: 306398 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Amber Alert Director's cut\" platforms ['PS4', 'PS5'])" },
  { game: "astro-bouncer", igdbId: 103472, igdbSlug: "astro-bouncer", title: "Astro Bouncer", releases: [{ platform: "ps5", igdbId: 103472 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Cazzarion: Astro Bouncer\" platforms ['PS4', 'PS5'])" },
  { game: "cast-n", igdbId: 299489, igdbSlug: "cast-n", title: "Cast N", releases: [{ platform: "ps5", igdbId: 299489 }], note: "store has a native version (second check, 2026-10-08) (PS Store EP5645-PPSA29436_00-0003071209201979, UP5464-CUSA37262_00-7958152268145002 platforms ['PS4™', 'PS5'])" },
  { game: "cat-pipes", igdbId: 244275, igdbSlug: "cat-pipes", title: "Cat Pipes", releases: [{ platform: "ps5", igdbId: 244275 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP8511-PPSA17986_00-0119008763128775 platforms ['PS5'])" },
  { game: "cities-skylines-ii", igdbId: 240902, igdbSlug: "cities-skylines-ii", title: "Cities: Skylines II", releases: [{ platform: "ps5", igdbId: 240902 }], note: "console release is TBD on IGDB; kept as upcoming with its date cleared (PS Store platforms - products -)" },
  { game: "d-laser", igdbId: 272186, igdbSlug: "d-laser", title: "D Laser", releases: [{ platform: "ps5", igdbId: 272186 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP5464-CUSA35859_00-2258915926935858, UP5464-PPSA29536_00-0000000000DLASER platforms ['PS4™', 'PS5'])" },
  { game: "delirium-2", igdbId: 234755, igdbSlug: "delirium--2", title: "Delirium", releases: [{ platform: "ps5", igdbId: 234755 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Delirium PS4 & PS5\" platforms ['PS5'])" },
  { game: "dice-assassin", igdbId: 267806, igdbSlug: "dice-assassin", title: "Dice Assassin", releases: [{ platform: "ps5", igdbId: 267806 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP8511-CUSA50486_00-0767956673313146, UP8511-PPSA25238_00-0087613539028625 platforms ['PS4™', 'PS5'])" },
  { game: "nom-nom-apocalypse", igdbId: 104901, igdbSlug: "nom-nom-apocalypse", title: "Nom Nom Apocalypse", releases: [{ platform: "ps5", igdbId: 104901 }], note: "store has a native version (second check, 2026-10-08) (PS Store UB0837-CUSA55193_00-0858079139623763, UB0837-PPSA30965_00-0566231130514924 platforms ['PS4™', 'PS5'])" },
  { game: "rabisco", igdbId: 121867, igdbSlug: "rabisco", title: "Rabisco", releases: [{ platform: "ps5", igdbId: 121867 }], note: "store has a native version (second check, 2026-10-08) (PS Store \"Rabisco+ PS4 & PS5\" platforms ['PS5'])" },
  { game: "tappump", igdbId: 265085, igdbSlug: "tappump", title: "Tappump", releases: [{ platform: "ps5", igdbId: 265085 }], note: "store has a native version (second check, 2026-10-08) (PS Store UP5464-CUSA35927_00-8718572545418166, UP5464-PPSA29872_00-0184080560309048 platforms ['PS4™', 'PS5'])" },
  { game: "speed-dates", igdbId: 240701, igdbSlug: "speed-dates", title: "Speed Dates", releases: [{ platform: "xbox-series", igdbId: 240701 }], note: "store has a native version (second check, 2026-10-08) (Microsoft Store 9PHHZTX48T11 Speed dates - Winter edition gen9=yes console=yes; Microsoft Store 9P1QZ84FR33Q Speed Dates Summer Edition gen9=yes console=yes)" },
  { game: "adam-wolfe", igdbId: 26860, igdbSlug: "adam-wolfe", title: "Adam Wolfe", releases: [{ platform: "ps5", igdbId: 26860 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "case-2-animatronics-survival", igdbId: 99300, igdbSlug: "case-2-animatronics-survival", title: "Case 2: Animatronics Survival", releases: [{ platform: "ps5", igdbId: 99300 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "charlie-the-roach", igdbId: 156883, igdbSlug: "charlie-the-roach", title: "Charlie the Roach", releases: [{ platform: "ps5", igdbId: 156883 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "corbid-a-colorful-adventure", igdbId: 223157, igdbSlug: "corbid-a-colorful-adventure", title: "Corbid! A Colorful Adventure", releases: [{ platform: "ps5", igdbId: 223157 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "cybertrash-statyx", igdbId: 258390, igdbSlug: "cybertrash-statyx", title: "Cybertrash Statyx", releases: [{ platform: "ps5", igdbId: 258390 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "days-of-doom", igdbId: 251728, igdbSlug: "days-of-doom", title: "Days of Doom", releases: [{ platform: "ps5", igdbId: 251728 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "dead-age-2", igdbId: 127098, igdbSlug: "dead-age-2", title: "Dead Age 2", releases: [{ platform: "ps5", igdbId: 127098 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "dead-mans-diary", igdbId: 194871, igdbSlug: "dead-mans-diary", title: "Dead Man's Diary", releases: [{ platform: "ps5", igdbId: 194871 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "deathwish-enforcers", igdbId: 203766, igdbSlug: "deathwish-enforcers", title: "Deathwish Enforcers", releases: [{ platform: "ps5", igdbId: 203766 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "drive-me-crazy", igdbId: 327086, igdbSlug: "drive-me-crazy", title: "Drive Me Crazy", releases: [{ platform: "ps5", igdbId: 327086 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "dungeons-of-the-deep", igdbId: 151396, igdbSlug: "dungeons-of-the-deep", title: "Dungeons of the Deep", releases: [{ platform: "ps5", igdbId: 151396 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "erra-exordium", igdbId: 123101, igdbSlug: "erra-exordium", title: "Erra: Exordium", releases: [{ platform: "ps5", igdbId: 123101 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "hatup", igdbId: 204093, igdbSlug: "hatup", title: "Hatup", releases: [{ platform: "ps5", igdbId: 204093 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "juicy-realm", igdbId: 75263, igdbSlug: "juicy-realm", title: "Juicy Realm", releases: [{ platform: "ps5", igdbId: 75263 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "jump-challenge", igdbId: 185284, igdbSlug: "jump-challenge", title: "Jump Challenge!", releases: [{ platform: "ps5", igdbId: 185284 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "little-nightmares-ii", igdbId: 121760, igdbSlug: "little-nightmares-ii", title: "Little Nightmares II", releases: [{ platform: "ps5", igdbId: 121760 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "mech-armada", igdbId: 145929, igdbSlug: "mech-armada", title: "Mech Armada", releases: [{ platform: "ps5", igdbId: 145929 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "mineral", igdbId: 302438, igdbSlug: "mineral", title: "Mineral", releases: [{ platform: "ps5", igdbId: 302438 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "mystic-gate-1", igdbId: 212005, igdbSlug: "mystic-gate", title: "Mystic Gate", releases: [{ platform: "ps5", igdbId: 212005 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "neon-chrome", igdbId: 18954, igdbSlug: "neon-chrome", title: "Neon Chrome", releases: [{ platform: "ps5", igdbId: 18954 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "notice-me-leena-senpai", igdbId: 204057, igdbSlug: "notice-me-leena-senpai", title: "Notice Me, Leena-Senpai!", releases: [{ platform: "ps5", igdbId: 204057 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "pocket-bravery", igdbId: 145354, igdbSlug: "pocket-bravery", title: "Pocket Bravery", releases: [{ platform: "ps5", igdbId: 145354 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "pocket-puzzle", igdbId: 249935, igdbSlug: "pocket-puzzle", title: "Pocket Puzzle", releases: [{ platform: "ps5", igdbId: 249935 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "popcorn-rocket", igdbId: 226021, igdbSlug: "popcorn-rocket", title: "Popcorn Rocket", releases: [{ platform: "ps5", igdbId: 226021 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "richman-11", igdbId: 220664, igdbSlug: "richman-11", title: "RichMan 11", releases: [{ platform: "ps5", igdbId: 220664 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "rin-the-last-child", igdbId: 199253, igdbSlug: "rin-the-last-child", title: "Rin: The Last Child", releases: [{ platform: "ps5", igdbId: 199253 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "sakura-bunny-girls", igdbId: 255464, igdbSlug: "sakura-bunny-girls", title: "Sakura Bunny Girls", releases: [{ platform: "ps5", igdbId: 255464 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "shredders", igdbId: 136084, igdbSlug: "shredders", title: "Shredders", releases: [{ platform: "ps5", igdbId: 136084 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "swoon-earth-escape", igdbId: 225894, igdbSlug: "swoon-earth-escape", title: "Swoon! Earth Escape", releases: [{ platform: "ps5", igdbId: 225894 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "the-sisters-2-road-to-fame", igdbId: 249972, igdbSlug: "the-sisters-2-road-to-fame", title: "The Sisters 2: Road to Fame", releases: [{ platform: "ps5", igdbId: 249972 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "train-life-a-railway-simulator", igdbId: 163012, igdbSlug: "train-life-a-railway-simulator", title: "Train Life: A Railway Simulator", releases: [{ platform: "ps5", igdbId: 163012 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "tribe-primitive-builder", igdbId: 118137, igdbSlug: "tribe-primitive-builder", title: "Tribe: Primitive Builder", releases: [{ platform: "ps5", igdbId: 118137 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "trigger-dungeon", igdbId: 187256, igdbSlug: "trigger-dungeon", title: "Trigger Dungeon", releases: [{ platform: "ps5", igdbId: 187256 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "ufouria-the-saga-2", igdbId: 274086, igdbSlug: "ufouria-the-saga-2", title: "Ufouria: The Saga 2", releases: [{ platform: "ps5", igdbId: 274086 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS5'] products ['PPSA'])" },
  { game: "winter-sports-games", igdbId: 125029, igdbSlug: "winter-sports-games", title: "Winter Sports Games", releases: [{ platform: "ps5", igdbId: 125029 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['CUSA', 'PPSA'])" },
  { game: "would-you-like-to-run-an-idol-cafe-3", igdbId: 192650, igdbSlug: "would-you-like-to-run-an-idol-cafe-3", title: "Would You Like to Run an Idol Café? 3", releases: [{ platform: "ps5", igdbId: 192650 }], note: "store has a native version; IGDB is missing the date (PS Store platforms ['PS4', 'PS5'] products ['PPSA'])" },
  { game: "american-truck-simulator", igdbId: 9667, igdbSlug: "american-truck-simulator", title: "American Truck Simulator", releases: [{ platform: "xbox-series", igdbId: 9667 }], note: "store has a native version; IGDB is missing the date (9NBLGGH5KL3J American Truck Simulator 2016 gen9=no console=yes; 9NWWKCK9KD5F American Truck Simulator gen9=yes console=no)" },
  { game: "apolune-2", igdbId: 149511, igdbSlug: "apolune-2", title: "Apolune 2", releases: [{ platform: "xbox-series", igdbId: 149511 }], note: "store has a native version; IGDB is missing the date (search: 9PPDL14VGG0G Apolune 2 gen9=yes console=yes)" },
  { game: "behind-closed-doors-a-developers-tale", igdbId: 173211, igdbSlug: "behind-closed-doors-a-developers-tale", title: "Behind Closed Doors: A Developer's Tale", releases: [{ platform: "xbox-series", igdbId: 173211 }], note: "store has a native version; IGDB is missing the date (9P4W5FW4NMBN Behind Closed Doors: A Developer's Tale (Xbox Series X|S) gen9=yes console=yes; 9MZ1X3Z47DML Behind Closed Doors: A Developer's Tale gen9=no console=yes)" },
  { game: "curse-of-the-crimson-stag", igdbId: 400795, igdbSlug: "curse-of-the-crimson-stag", title: "Curse of the Crimson Stag", releases: [{ platform: "xbox-series", igdbId: 400795 }], note: "store has a native version; IGDB is missing the date (search: 9NJ95PDLR0GK Curse of the Crimson Stag gen9=yes console=no)" },
  { game: "dayz", igdbId: 2117, igdbSlug: "dayz", title: "DayZ", releases: [{ platform: "xbox-series", igdbId: 2117 }], note: "store has a native version; IGDB is missing the date (BSR9NLHVF1KL DayZ gen9=yes console=yes)" },
  { game: "disco-simulator", igdbId: 129269, igdbSlug: "disco-simulator", title: "Disco Simulator", releases: [{ platform: "xbox-series", igdbId: 129269 }], note: "store has a native version; IGDB is missing the date (search: 9NSZ56HL2GKZ Disco Simulator gen9=yes console=yes)" },
  { game: "euro-truck-simulator-2", igdbId: 3070, igdbSlug: "euro-truck-simulator-2", title: "Euro Truck Simulator 2", releases: [{ platform: "xbox-series", igdbId: 3070 }], note: "store has a native version; IGDB is missing the date (9NLVC6STPS52 Euro Truck Simulator 2 gen9=yes console=no)" },
  { game: "hard-west-2", igdbId: 116014, igdbSlug: "hard-west-2", title: "Hard West 2", releases: [{ platform: "xbox-series", igdbId: 116014 }], note: "store has a native version; IGDB is missing the date (9MXQXWV8CLV6 Hard West 2 gen9=yes console=no)" },
  { game: "little-nightmares-ii", igdbId: 121760, igdbSlug: "little-nightmares-ii", title: "Little Nightmares II", releases: [{ platform: "xbox-series", igdbId: 121760 }], note: "store has a native version; IGDB is missing the date (C1H74N0TR8KT Little Nightmares II Enhanced Edition gen9=yes console=yes)" },
  { game: "rin-the-last-child", igdbId: 199253, igdbSlug: "rin-the-last-child", title: "Rin: The Last Child", releases: [{ platform: "xbox-series", igdbId: 199253 }], note: "store has a native version; IGDB is missing the date (9N5WTLZRHLK0 RIN: The Last Child gen9=yes console=yes)" },
  { game: "the-sekimeiya-spun-glass", igdbId: 141500, igdbSlug: "the-sekimeiya-spun-glass", title: "The Sekimeiya: Spun Glass", releases: [{ platform: "xbox-series", igdbId: 141500 }], note: "store has a native version; IGDB is missing the date (search: 9P1F1B4S2GK8 The Sekimeiya: Spun Glass gen9=yes console=yes)" },
  { game: "vigor", igdbId: 103328, igdbSlug: "vigor", title: "Vigor", releases: [{ platform: "xbox-series", igdbId: 103328 }], note: "store has a native version; IGDB is missing the date (BQL8L17RV09Z Vigor gen9=yes console=yes)" },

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
  // hatsune-miku-vr-future-live: dropped (11b), VR-only: IGDB lists #99752 on PlayStation VR alone (fetched 2026-12-09)
  { game: "hole-io", igdbId: 263553, title: "Hole io", firstReleaseDate: "2023-09-01", note: "IGDB 2018-06-21 (later-western)" },
  { game: "hopes-farm", igdbId: 127000, title: "Hope's Farm", firstReleaseDate: "2021-07-03", note: "IGDB 2019-12-13 (later-western)" },
  { game: "hotel-mogul", igdbId: 54081, title: "Hotel Mogul", firstReleaseDate: "2009-12-01", note: "IGDB 2009-06-25 (later-western)" },
  { game: "ill-be-your-ideal-lover-my-dream-lover", igdbId: 231026, title: "I'll be your ideal lover! My Dream Lover", firstReleaseDate: "2023-01-05", note: "IGDB 2022-12-21 (later-western)" },
  { game: "infinite-arrow", igdbId: 187766, title: "Infinite Arrow", firstReleaseDate: "2020-12-17", note: "IGDB 2019-08-27 (later-western)" },
  // knives-out: dropped (11b). IGDB, fetched 2026-12-09: #77776's Western releases are PC (2017-05-23, below the PC quality bar
  // with 1 rating) and mobile; its PS4 and Switch releases are Japan-only (2019), not the old family's 2017-11-14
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
  // castle-of-shikigami (11b): IGDB, fetched 2026-12-09. #28519's own releases are Japan-only on PS2 and Xbox, and PC and iOS in
  // the West; the Western PS2 release is Mobile Light Force 2 (#407678, a port, NA 2003-03-19), a Release of this Game
  {
    game: "castle-of-shikigami",
    igdbId: 28519,
    igdbSlug: "castle-of-shikigami",
    title: "Castle of Shikigami",
    firstReleaseDate: "2003-03-19",
    releases: [{ platform: "ps2", igdbId: 407678, dates: { NORTH_AMERICA: "2003-03-19" }, cover: { igdbSlugs: ["mobile-light-force-2--1"] } }],
    note: "the family date was 2003-03-26",
  },
  { game: "cyberball-2072", igdbId: 23070, title: "Cyberball 2072", firstReleaseDate: "1989-12-31", note: "IGDB 1989-08-01 (unmatched)" },
  { game: "descent", igdbId: 1872, title: "Descent", firstReleaseDate: "1994-12-31", note: "IGDB 1995-03-03 (unmatched)" },
  // destinia: dropped (11b). IGDB's one Destinia (#349093) is a delisted iOS and Android game; IGDB has no PSP or Xbox 360
  // Destinia, the old family's editions (fetched 2026-12-09)
  { game: "doc-clock-the-toasted-sandwich-of-time", igdbId: 27900, title: "Doc Clock: The Toasted Sandwich of Time", firstReleaseDate: "2010-10-15", note: "IGDB 2010-10-16 (unmatched)" },
  { game: "equinox-1", igdbId: 100180, title: "Equinox", firstReleaseDate: "1993-03-01", note: "IGDB 1993-11-12 (unmatched)" },
  { game: "eyes-the-horror-game", igdbId: 63565, title: "Eyes: The Horror Game", firstReleaseDate: "2013-04-11", note: "IGDB 2013-02-11 (unmatched)" },
  { game: "fighting-vipers-2", igdbId: 39447, title: "Fighting Vipers 2", firstReleaseDate: "1998-04-01", note: "IGDB 1998-08-01 (unmatched)" },
  { game: "frankenstein-through-the-eyes-of-the-monster", igdbId: 46055, title: "Frankenstein: Through the Eyes of the Monster", firstReleaseDate: "1995-02-01", note: "IGDB 1995-10-03 (unmatched)" },
  // fraymakers: dropped (11b), not out: IGDB has #141090 in Early Access on PC, Mac and Linux, and its Switch release TBD
  // (fetched 2026-12-09)
  // latte-stand-tycoon-plus (11b): IGDB, fetched 2026-12-09. #130214 is a remake of the PC-only Latte Stand Tycoon (#113802), so
  // its own Game; Switch 2023-10-20, PC 2023-07-21 (the family date was 2019-11-30, which no IGDB release has)
  {
    game: "latte-stand-tycoon-plus",
    igdbId: 130214,
    igdbSlug: "latte-stand-tycoon-plus",
    title: "Latte Stand Tycoon +",
    firstReleaseDate: "2023-07-21",
    releases: [{ platform: "switch", date: "2023-10-20" }],
  },
  { game: "lethal-league", igdbId: 8262, title: "Lethal League", firstReleaseDate: "2013-04-30", note: "IGDB 2014-08-27 (unmatched)" },
  { game: "mobil-1-rally-championship", igdbId: 793, title: "Mobil 1 Rally Championship", firstReleaseDate: "2000-01-31", note: "IGDB 1999-11-19 (unmatched)" },
  { game: "nhl-powerplay-96", igdbId: 45122, title: "NHL Powerplay '96", firstReleaseDate: "1996-02-01", note: "IGDB 1996-07-01 (unmatched)" },
  { game: "parkasaurus", igdbId: 76422, title: "Parkasaurus", firstReleaseDate: "2020-08-12", note: "IGDB 2020-08-13 (unmatched)" },
  // pepsi-max-extreme-sports: dropped (11b). The old family's one edition, Dreamcast 2000-10-27, is Innerloop's Xtreme Sports
  // (#127512), its own Game; #110806 is that game's PC-only port, below the PC quality bar (IGDB, fetched 2026-12-09)
  { game: "rec-room", igdbId: 32617, title: "Rec Room", firstReleaseDate: "2016-06-01", note: "IGDB 2016-06-28 (unmatched)" },
  // strike-force-heroes (11b): IGDB, fetched 2026-12-09. The 2012 browser and PC original (#213516) is under the PC quality bar;
  // its remaster (#277203) shipped on PS5 2025-11-05 and Switch 2025-11-06, Releases of the original
  {
    game: "strike-force-heroes",
    igdbId: 213516,
    igdbSlug: "strike-force-heroes",
    title: "Strike Force Heroes",
    firstReleaseDate: "2012-07-09",
    releases: [
      { platform: "ps5", igdbId: 277203, date: "2025-11-05", cover: { igdbSlugs: ["strike-force-heroes--1"] } },
      { platform: "switch", igdbId: 277203, date: "2025-11-06", cover: { igdbSlugs: ["strike-force-heroes--1"] } },
    ],
  },
  // time-crisis-2nd-strike: dropped (11b). IGDB, fetched 2026-12-09: #21751 is a 2010 iOS, Android and Mac App Store game, under
  // the Mac quality bar; the old family's PS2 2001 edition was Time Crisis II, its own Game (#13893)
  { game: "total-football-management", igdbId: 94320, title: "Total Football Management", firstReleaseDate: "1996-12-31", note: "IGDB 1996-10-31 (unmatched)" },
  { game: "ultratron", igdbId: 14327, title: "Ultratron", firstReleaseDate: "2013-03-18", note: "IGDB 2005-06-15 (unmatched)" },
  { game: "voidtrain", igdbId: 123925, title: "Voidtrain", firstReleaseDate: "2021-08-12", note: "IGDB 2023-05-09 (unmatched)" },
  { game: "warcraft-ii-tides-of-darkness", igdbId: 130, title: "Warcraft II: Tides of Darkness", firstReleaseDate: "1995-12-09", note: "IGDB 1995-12-05 (unmatched)" },
  // zeldas-adventure: dropped (11b): IGDB lists #8534 on the Philips CD-i only, which isn't a catalog platform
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
  // IGDB id (11b): the NES game is the-chessmaster--2 #366556 (IGDB, fetched 2026-12-09)
  { game: "the-chessmaster", igdbId: 366556, title: "The Chessmaster", firstReleaseDate: "1989-11-01", note: "earliest edition (nes)" },
  { game: "resident-evil", firstReleaseDate: "1996-03-30", note: "no IGDB first Western release; earliest edition is PlayStation" },
  // Nintendo and JRPG series scripts (Task 6b). Families those scripts created are entries only where an IGDB id
  // (from the old scripts/data files, 8979e21) or the script's IGDB slug anchors them; a title-only entry could make a
  // second Game where import-game-relations.ts folds a port. A date the old date check (release-dates-*.json) later
  // replaced with IGDB's is left out of date fixes and given as IGDB's on created families, with the old value in the note.

  // import-zelda-pass.ts: families it created (IGDB ids from ambiguous-families-2026-10-06.csv and the
  // release-dates-*.json files), Releases it added, the date it set
  {
    game: "the-legend-of-zelda-twilight-princess",
    igdbId: 134014,
    igdbSlug: "the-legend-of-zelda-twilight-princess",
    title: "The Legend of Zelda: Twilight Princess",
    releases: [{ platform: "wii", date: "2006-11-19" }],
    note: "GameCube 2006-12-11 in the script; release-dates-leftovers-2026-10-07.json set IGDB's 2006-12-08, which the GameCube Release (#1036, the Game's own) gets from the import in Europe",
  },
  {
    game: "the-legend-of-zelda-the-wind-waker-hd",
    igdbId: 2276,
    igdbSlug: "the-legend-of-zelda-the-wind-waker-hd",
    title: "The Legend of Zelda: The Wind Waker HD",
    releases: [{ platform: "wii-u", date: "2013-09-20" }],
    note: "2013-10-04 in the script; release-dates-2026-10-06.json set IGDB's 2013-09-20",
  },
  {
    game: "the-legend-of-zelda-twilight-princess-hd",
    igdbSlug: "the-legend-of-zelda-twilight-princess-hd",
    title: "The Legend of Zelda: Twilight Princess HD",
    releases: [{ platform: "wii-u", date: "2016-03-04" }],
  },
  // The script also moved a seeded 2011 Wii U row to Wii; IGDB has the Wii release (its 2011-11-20 became IGDB's
  // 2011-11-18 in release-dates-leftovers-2026-10-07.json)
  {
    game: "the-legend-of-zelda-skyward-sword",
    igdbId: 534,
    title: "The Legend of Zelda: Skyward Sword",
    releases: [{ platform: "wii-u", date: "2016-09-01" }],
    note: "Wii U eShop release",
  },
  { game: "the-legend-of-zelda-breath-of-the-wild", title: "The Legend of Zelda: Breath of the Wild", releases: [{ platform: "wii-u", date: "2017-03-03" }] },
  { game: "the-legend-of-zelda-echoes-of-wisdom", title: "The Legend of Zelda: Echoes of Wisdom", releases: [{ platform: "switch", date: "2024-09-26" }] },

  // fix-links-awakening-switch.ts: the 2019 Switch remake, its own Game (curation rule); its IGDB id and slug from
  // ambiguous-families-2026-10-06.csv. The script's 2019 box art is this IGDB game's cover
  {
    game: "the-legend-of-zelda-links-awakening-1",
    igdbId: 115284,
    igdbSlug: "the-legend-of-zelda-links-awakening--1",
    title: "The Legend of Zelda: Link's Awakening",
    releases: [{ platform: "switch", date: "2019-09-20" }],
  },

  // import-live-a-live.ts: the Japan-only 1994 original, which the import's Western-release rule leaves out, and the
  // 2022 HD-2D remake as its own Game (fix-live-a-live-covers.ts repaired a wrong IGDB match; the import goes by id).
  // The original's IGDB slug: the remake is live-a-live--1 #191407 (igdb-ids-nextgen-2026-10-08.json)
  {
    game: "live-a-live",
    igdbSlug: "live-a-live",
    title: "Live A Live",
    firstReleaseDate: "1994-09-02",
    releases: [{ platform: "snes", dates: { JAPAN: "1994-09-02" } }],
  },
  {
    game: "live-a-live-1",
    igdbId: 191407,
    igdbSlug: "live-a-live--1",
    title: "Live A Live",
    releases: [{ platform: "switch", date: "2022-07-22" }, { platform: "ps4", date: "2023-04-27" }, { platform: "ps5", date: "2023-04-27" }],
  },

  // import-metroid-full-pass.ts: families it created (IGDB ids from the release-dates and family-dates JSON files) and Virtual Console
  // dates it fixed. Zero Mission Wii U (2016-01-14) and Other M Wii U (2016-12-08) became IGDB's 2015-03-12 and
  // 2016-03-31 in release-dates-leftovers-2026-10-07.json
  {
    game: "metroid",
    igdbId: 1101,
    igdbSlug: "metroid",
    title: "Metroid",
    releases: [{ platform: "nes", date: "1987-08-01" }, { platform: "wii", date: "2007-07-20" }, { platform: "wii-u", date: "2013-07-11" }],
    note: "NES 1987-08-15 and Wii 2007-08-13 in the script; release-dates-2026-10-06.json and release-dates-leftovers-2026-10-07.json set IGDB's",
  },
  { game: "metroid-samus-returns", igdbSlug: "metroid-samus-returns", title: "Metroid: Samus Returns", releases: [{ platform: "3ds", date: "2017-09-15" }] },
  {
    game: "metroid-dread",
    igdbId: 15698,
    igdbSlug: "metroid-dread",
    title: "Metroid Dread",
    releases: [{ platform: "switch", date: "2021-10-07" }],
    note: "2021-10-08 in the script; release-dates-2026-10-06.json set IGDB's 2021-10-07",
  },
  { game: "super-metroid", title: "Super Metroid", releases: [{ platform: "wii", date: "2007-08-20" }, { platform: "wii-u", date: "2013-05-15" }] },
  {
    game: "metroid-fusion",
    title: "Metroid Fusion",
    releases: [{ platform: "wii-u", date: "2014-04-03" }, { platform: "3ds", date: "2011-12-16" }],
    note: "3DS: Ambassador Program",
  },
  { game: "classic-nes-series-metroid", igdbId: 76247, title: "Classic NES Series: Metroid", releases: [{ platform: "gba", date: "2004-10-25" }] },
  { game: "metroid-ii-return-of-samus", igdbId: 1102, title: "Metroid II: Return of Samus", releases: [{ platform: "3ds", date: "2011-11-24" }] },
  { game: "metroid-prime-hunters", title: "Metroid Prime Hunters", releases: [{ platform: "wii-u", date: "2016-06-02" }] },

  // import-donkey-kong-pass.ts and fix-dkc-gba-merge.ts (IGDB ids from release-dates-2026-10-06.json and
  // ambiguous-families-2026-10-06.csv). The NA dates the scripts set on Donkey Kong Country SNES (1994-11-21),
  // Jungle Beat GameCube (2005-03-14) and Donkey Kong 64 Wii U (2015-04-16) became IGDB's in
  // release-dates-leftovers-2026-10-07.json. Families made from IGDB name searches with no id or slug recorded
  // (Donkey Kong Jr., Donkey Kong 3, Donkey Kong (1994), Donkey Konga 1 and 2, Diddy Kong Racing DS, Donkey Kong
  // Country Returns 3D and HD) come from the import
  {
    game: "donkey-kong-nes",
    igdbId: 141959,
    title: "Donkey Kong",
    releases: [{ platform: "nes", date: "1986-06-15" }],
    note: "1986-06-01 in the script; release-dates-2026-10-06.json set IGDB's 1986-06-15",
  },
  // The GBA ports (R19, 11b): Releases of their SNES originals under Standard, as fix-dkc-gba-merge.ts had them. IGDB lists
  // each as an expanded game of the original (donkey-kong-country--1 #150028, donkey-kong-country-2 #178237,
  // donkey-kong-country-3 #132723), which the import never makes a Game, so the Releases carry those ids; NA dates are
  // IGDB's (fetched 2026-12-09)
  {
    game: "donkey-kong-country",
    igdbId: 1090,
    title: "Donkey Kong Country",
    releases: [{ platform: "gba", igdbId: 150028, dates: { NORTH_AMERICA: "2003-06-09" } }],
  },
  // The GBA port was its own family, Donkey Kong Country 2; fix-dkc-gba-merge.ts moved its Release here with the NA date
  {
    game: "donkey-kong-country-2-diddy-s-kong-quest",
    igdbId: 1092,
    title: "Donkey Kong Country 2: Diddy's Kong Quest",
    releases: [{ platform: "snes", dates: { NORTH_AMERICA: "1995-11-20" } }, { platform: "gba", igdbId: 178237, dates: { NORTH_AMERICA: "2004-11-15" } }],
  },
  {
    game: "donkey-kong-country-3-dixie-kong-s-double-trouble",
    igdbId: 1094,
    title: "Donkey Kong Country 3: Dixie Kong's Double Trouble!",
    releases: [{ platform: "gba", igdbId: 132723, dates: { NORTH_AMERICA: "2005-11-07" } }],
    note: "the GBA port was its own family, Donkey Kong Country 3",
  },
  { game: "donkey-kong-country-tropical-freeze", igdbId: 2923, title: "Donkey Kong Country: Tropical Freeze", releases: [{ platform: "switch", date: "2018-05-04" }] },
  { game: "donkey-kong-jungle-beat", igdbId: 1097, title: "Donkey Kong Jungle Beat", releases: [{ platform: "wii", date: "2009-05-04" }] },
  { game: "dk-jungle-climber", igdbId: 1099, title: "DK: Jungle Climber", releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2007-09-10" } }] },
  { game: "dk-king-of-swing", igdbId: 1098, title: "DK: King of Swing", releases: [{ platform: "gba", dates: { NORTH_AMERICA: "2005-09-19" } }] },
  // The 2024 Switch remake, its own Game (the script's "Remake" version); IGDB id and slug from ambiguous-families-2026-10-06.csv
  {
    game: "mario-vs-donkey-kong-1",
    igdbId: 266674,
    igdbSlug: "mario-vs-donkey-kong--1",
    title: "Mario vs. Donkey Kong",
    releases: [{ platform: "switch", date: "2024-02-16" }],
  },

  // import-kirby-pass.ts: families it created (IGDB ids from the release-dates and family-dates JSON files) and the NA dates it fixed.
  // Kirby & the Amazing Mirror GBA (2004-10-18) became IGDB's 2004-07-02 in release-dates-leftovers-2026-10-07.json.
  // Kirby's Dream Course, Kirby's Dream Land 2, Kirby's Extra Epic Yarn and Dedede's Drum Dash Deluxe were made from
  // IGDB name searches with no id recorded and come from the import
  {
    game: "kirbys-avalanche",
    igdbId: 3727,
    title: "Kirby's Avalanche",
    releases: [{ platform: "snes", date: "1995-02-01" }],
    note: "1995-04-25 in the script; release-dates-2026-10-06.json set IGDB's 1995-02-01",
  },
  {
    game: "kirby-super-star",
    igdbId: 3719,
    title: "Kirby Super Star",
    releases: [{ platform: "snes", date: "1996-09-03" }],
    note: "1996-09-20 in the script; release-dates-2026-10-06.json set IGDB's 1996-09-03",
  },
  { game: "kirbys-dream-land-3", title: "Kirby's Dream Land 3", releases: [{ platform: "snes", dates: { NORTH_AMERICA: "1997-11-27" } }] },
  { game: "kirby-64-the-crystal-shards", title: "Kirby 64: The Crystal Shards", releases: [{ platform: "n64", dates: { NORTH_AMERICA: "2000-06-26" } }] },
  { game: "kirby-nightmare-in-dream-land", igdbId: 3726, title: "Kirby: Nightmare in Dream Land", releases: [{ platform: "gba", dates: { NORTH_AMERICA: "2002-12-02" } }] },
  { game: "kirby-mass-attack", title: "Kirby Mass Attack", releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2011-09-19" } }] },
  { game: "kirby-battle-royale", title: "Kirby Battle Royale", releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2018-01-19" } }] },
  { game: "kirby-triple-deluxe", title: "Kirby: Triple Deluxe", releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2014-05-02" } }] },
  { game: "kirby-planet-robobot", title: "Kirby: Planet Robobot", releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2016-06-10" } }] },
  { game: "kirbys-block-ball", title: "Kirby's Block Ball", releases: [{ platform: "game-boy", dates: { NORTH_AMERICA: "1996-05-01" } }] },

  // import-paper-mario-pass.ts: Virtual Console and eShop dates, the 2024 Switch remake of The Thousand-Year Door as its
  // own Game (IGDB id and slug from ambiguous-families-2026-10-06.csv), and the family it created
  { game: "paper-mario", title: "Paper Mario", releases: [{ platform: "wii", date: "2007-04-16" }, { platform: "wii-u", date: "2015-04-30" }] },
  { game: "super-paper-mario", title: "Super Paper Mario", releases: [{ platform: "wii-u", date: "2016-06-16" }] },
  {
    game: "paper-mario-the-thousand-year-door-1",
    igdbId: 266690,
    igdbSlug: "paper-mario-the-thousand-year-door--1",
    title: "Paper Mario: The Thousand-Year Door",
    releases: [{ platform: "switch", date: "2024-05-23" }],
  },
  {
    game: "paper-mario-color-splash",
    igdbId: 18169,
    igdbSlug: "paper-mario-color-splash",
    title: "Paper Mario: Color Splash",
    releases: [{ platform: "wii-u", date: "2016-10-06" }],
    note: "2016-10-07 in the script; release-dates-2026-10-06.json set IGDB's 2016-10-06",
  },

  // import-mario-luigi-pass.ts: dates it fixed and families it created, the 3DS remakes as their own Games
  // (IGDB ids from release-dates-2026-10-06.json)
  { game: "mario-luigi-superstar-saga", title: "Mario & Luigi: Superstar Saga", releases: [{ platform: "wii-u", date: "2014-04-03" }] },
  { game: "mario-luigi-partners-in-time", title: "Mario & Luigi: Partners in Time", releases: [{ platform: "wii-u", date: "2015-06-25" }] },
  {
    game: "mario-luigi-paper-jam",
    title: "Mario & Luigi: Paper Jam",
    releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2016-01-22" } }],
    note: "was seeded with the EU/JP date",
  },
  {
    game: "mario-and-luigi-dream-team",
    igdbId: 3365,
    igdbSlug: "mario-and-luigi-dream-team",
    title: "Mario & Luigi: Dream Team",
    releases: [{ platform: "3ds", date: "2013-07-12" }],
    note: "2013-08-11 in the script; release-dates-2026-10-06.json set IGDB's 2013-07-12",
  },
  {
    game: "mario-and-luigi-superstar-saga-plus-bowsers-minions",
    igdbId: 37151,
    igdbSlug: "mario-and-luigi-superstar-saga-plus-bowsers-minions",
    title: "Mario & Luigi: Superstar Saga + Bowser's Minions",
    releases: [{ platform: "3ds", date: "2017-10-05" }],
    note: "2017-10-06 in the script; release-dates-2026-10-06.json set IGDB's 2017-10-05",
  },
  // The remake is mario-and-luigi-bowsers-inside-story #270315 on IGDB (fetched 2026-12-09), which import-game-relations.ts
  // makes from the DS original's remakes; the slug this entry had is no IGDB game, so it made a second Game (11b)
  {
    game: "mario-and-luigi-bowsers-inside-story-plus-bowser-jrs-journey",
    igdbId: 270315,
    title: "Mario & Luigi: Bowser's Inside Story + Bowser Jr.'s Journey",
    releases: [{ platform: "3ds", date: "2019-01-11" }],
  },

  // import-super-mario-rpg.ts: the 2023 Switch remake, its own Game. The original's Virtual Console dates (Wii
  // 2008-09-01, Wii U 2016-06-30) became IGDB's in release-dates-leftovers-2026-10-07.json
  { game: "super-mario-rpg-2023", title: "Super Mario RPG", releases: [{ platform: "switch", date: "2023-11-17" }] },
  // import-super-mario-64-ds.ts: its own Game from IGDB (the script's date was IGDB's)
  { game: "super-mario-64-ds", igdbSlug: "super-mario-64-ds", title: "Super Mario 64 DS", releases: [{ platform: "nds" }] },

  // fix-final-fantasy-iii.ts and fix-final-fantasy-series.ts: the mainline families they created, with the regions
  // their comments give. R19 (11b; IGDB, fetched 2026-12-09): one Game per original. II's, III's and IV's are Japan-only
  // (#16474, #77234, #16587), so the import never makes them; IGDB's final-fantasy-ii (#387) is IV's North American SNES
  // release, which named the old FF II family wrongly. The DS 3D remakes (#393, #399) are their own Games, REMAKE_OF the
  // originals (relations). The Pixel Remasters are each original's Pixel Remaster Edition (editions), and the PS1 ports
  // Releases of the original
  {
    game: "final-fantasy-ii-1",
    igdbId: 16474,
    igdbSlug: "final-fantasy-ii--1",
    title: "Final Fantasy II",
    firstReleaseDate: "1988-12-17",
    releases: [{ platform: "nes", dates: { JAPAN: "1988-12-17" } }],
  },
  {
    game: "final-fantasy-iii-1",
    igdbId: 77234,
    igdbSlug: "final-fantasy-iii--1",
    title: "Final Fantasy III",
    firstReleaseDate: "1990-04-27",
    releases: [{ platform: "nes", dates: { JAPAN: "1990-04-27" } }],
  },
  { game: "final-fantasy-iii", igdbId: 393, igdbSlug: "final-fantasy-iii", title: "Final Fantasy III", firstReleaseDate: "2006-11-14", releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2006-11-14" } }] },
  // The SNES Release is #387, sold in North America as Final Fantasy II; the PS1 one #282725, in Final Fantasy Chronicles
  {
    game: "final-fantasy-iv-1",
    igdbId: 16587,
    igdbSlug: "final-fantasy-iv--1",
    title: "Final Fantasy IV",
    firstReleaseDate: "1991-11-23",
    releases: [
      { platform: "snes", igdbId: 387, dates: { NORTH_AMERICA: "1991-11-23" } },
      { platform: "ps1", igdbId: 282725, dates: { NORTH_AMERICA: "2001-06-29" } },
    ],
  },
  { game: "final-fantasy-iv", igdbId: 399, igdbSlug: "final-fantasy-iv", title: "Final Fantasy IV", releases: [{ platform: "nds", date: "2008-07-22" }] },
  // VI is #426, which IGDB names by its North American SNES title, Final Fantasy III, so the import makes it
  // final-fantasy-iii-7; it takes its own name (R36)
  { game: "final-fantasy-vi", igdbId: 426, title: "Final Fantasy VI", retitle: true },
  {
    game: "final-fantasy-v",
    igdbSlug: "final-fantasy-v",
    title: "Final Fantasy V",
    firstReleaseDate: "1992-12-06",
    releases: [{ platform: "snes", dates: { JAPAN: "1992-12-06" } }],
  },
  // IGDB id from ambiguous-families-2026-10-06.csv; the merges fold the PS4, Switch and Xbox One port (#207026) in
  {
    game: "final-fantasy-vii",
    igdbId: 427,
    igdbSlug: "final-fantasy-vii",
    title: "Final Fantasy VII",
    releases: [
      { platform: "ps1", date: "1997-09-07" },
      { platform: "ps4", date: "2015-12-05" },
      { platform: "switch", date: "2019-03-26" },
      { platform: "xbox-one", date: "2019-03-26" },
    ],
  },
  // The Xbox One row was backward compatibility (releaseFixes); the real platforms
  { game: "final-fantasy-xiii-2", title: "Final Fantasy XIII-2", releases: [{ platform: "xbox-360" }, { platform: "ps3", date: "2012-01-31" }] },

  // The remaining series scripts (Task 6c), same rules as 6b: a family a script created is an entry only where an IGDB
  // id (from the old scripts/data files, 8979e21) or an IGDB slug the script names anchors it; a date the old date
  // check (release-dates-*.json) later replaced with IGDB's is left out, or given as IGDB's on a created family with the
  // script's value in the note; a date the script tags with a region sets only that region. Releases that IGDB games
  // R18a took out of the merges hold (RE HD Remaster #8254, RE4 HD #20065, Metal Slug X PS1 #191478) come in through
  // the compilations' pieces and the restored metal-slug-x merge (R27).

  // import-resident-evil-pass.ts: the 2002 GameCube remake as its own Game (IGDB id and slug from
  // ambiguous-families-2026-10-06.csv), port dates, the remakes it created (IGDB ids and slugs from
  // igdb-ids-nextgen-2026-10-08.json) and Releases it added. The original's PlayStation date (1996-03-30) is IGDB's in
  // the CSV. Resident Evil 6 and Outbreak File #2 were made from IGDB name searches with no id recorded and come from the import
  {
    game: "resident-evil-1",
    igdbId: 24869,
    igdbSlug: "resident-evil--1",
    title: "Resident Evil",
    releases: [{ platform: "gamecube", date: "2002-04-30" }],
  },
  { game: "resident-evil-2-3", igdbId: 880, title: "Resident Evil 2", releases: [{ platform: "gamecube", date: "2003-01-14" }] },
  {
    game: "resident-evil-3-nemesis",
    igdbId: 966,
    title: "Resident Evil 3: Nemesis",
    releases: [{ platform: "gamecube", date: "2003-01-14" }, { platform: "dreamcast", date: "2000-11-16" }],
  },
  // Its Switch Release is the Cloud Version (editions)
  {
    game: "resident-evil-2-2019",
    igdbId: 19686,
    igdbSlug: "resident-evil-2--1",
    title: "Resident Evil 2",
    releases: [
      ...["ps4", "xbox-one", "steam"].map((platform) => ({ platform, date: "2019-01-25" })),
      ...["ps5", "xbox-series"].map((platform) => ({ platform, date: "2022-06-13" })),
      ...["ios", "macos"].map((platform) => ({ platform, date: "2024-12-10" })),
    ],
  },
  {
    game: "resident-evil-3-2020",
    igdbId: 115115,
    igdbSlug: "resident-evil-3",
    title: "Resident Evil 3",
    releases: [
      ...["ps4", "xbox-one", "steam"].map((platform) => ({ platform, date: "2020-04-03" })),
      ...["ps5", "xbox-series"].map((platform) => ({ platform, date: "2022-06-13" })),
    ],
  },
  {
    game: "resident-evil-4-2023",
    igdbId: 132181,
    igdbSlug: "resident-evil-4--1",
    title: "Resident Evil 4",
    releases: [
      ...["ps4", "ps5", "xbox-series", "steam"].map((platform) => ({ platform, date: "2023-03-24" })),
      ...["ios", "macos"].map((platform) => ({ platform, date: "2023-12-20" })),
    ],
  },
  // Resident Evil 5's and Revelations' dates here are their Remastered Editions' (editions)
  {
    game: "resident-evil-revelations-2",
    igdbId: 7725,
    title: "Resident Evil: Revelations 2",
    releases: [
      { platform: "vita", date: "2015-08-18" },
      { platform: "switch", date: "2017-11-28" },
      { platform: "ps3", date: "2015-02-24" },
      { platform: "xbox-360", date: "2015-02-24" },
    ],
  },
  {
    game: "resident-evil-code-veronica",
    title: "Resident Evil Code: Veronica",
    releases: [
      { platform: "ps2", date: "2001-08-21" },
      { platform: "gamecube", date: "2003-12-03" },
      { platform: "ps3", date: "2011-09-27" },
      { platform: "xbox-360", date: "2011-09-27" },
    ],
  },

  // fix-resident-evil-dates-and-versions.ts: dates on every platform (IGDB ids from family-dates-2026-10-06.json). The
  // Switch Releases are Cloud Versions and the RE7 and Village Switch 2 Releases Gold Editions (editions). Village's
  // Steam date (2021-05-07) became IGDB's 2021-05-06 in release-dates-2026-10-06.json
  {
    game: "resident-evil-7-biohazard",
    igdbId: 19562,
    title: "Resident Evil 7: Biohazard",
    releases: [
      ...["ps4", "xbox-one", "steam"].map((platform) => ({ platform, date: "2017-01-24" })),
      ...["ps5", "xbox-series"].map((platform) => ({ platform, date: "2022-06-13" })),
      ...["ios", "macos"].map((platform) => ({ platform, date: "2024-07-02" })),
    ],
  },
  {
    game: "resident-evil-village",
    igdbId: 55163,
    title: "Resident Evil Village",
    releases: [
      ...["ps4", "ps5", "xbox-one", "xbox-series"].map((platform) => ({ platform, date: "2021-05-07" })),
      { platform: "macos", date: "2022-10-28" },
      { platform: "ios", date: "2023-10-30" },
    ],
  },
  {
    game: "resident-evil-requiem",
    igdbId: 347668,
    title: "Resident Evil Requiem",
    releases: ["ps5", "xbox-series", "steam", "switch-2"].map((platform) => ({ platform, date: "2026-02-27" })),
  },

  // import-re-remakes-switch2.ts: RE3 on Switch 2 is the base game, sold under its own name (the RE2 and RE4 ones are
  // editions); the cover is the IGDB art the script names
  {
    game: "resident-evil-3-2020",
    igdbId: 115115,
    title: "Resident Evil 3",
    releases: [{ platform: "switch-2", igdbId: 115115, date: "2026-10-16", cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cocw1u.jpg" } }],
  },

  // import-horror-passes.ts: the Silent Hill 2 remake as its own Game (IGDB id and slug from
  // igdb-ids-nextgen-2026-10-08.json), Silent Hill f (IGDB id from release-dates-2026-10-06.json), Releases it added and
  // NA dates it fixed. Dead Space 3's seeded Xbox One row was moved to Xbox 360 with its date (releaseFixes removes the
  // Xbox One one). The Dead Space (2023) remake and Resident Evil: Deadly Silence were made from IGDB name searches
  // with no id recorded and come from the import; the Saturn Resident Evil is the merge's #288943 with this date
  {
    game: "silent-hill-2-2024",
    igdbId: 222341,
    igdbSlug: "silent-hill-2--1",
    title: "Silent Hill 2",
    releases: [{ platform: "ps5", date: "2024-10-08" }, { platform: "steam", date: "2024-10-08" }],
  },
  {
    game: "silent-hill-f",
    igdbId: 222343,
    title: "Silent Hill f",
    releases: ["ps5", "xbox-series", "steam"].map((platform) => ({ platform, date: "2025-09-23" })),
    note: "2025-09-25 in the script; release-dates-2026-10-06.json set IGDB's 2025-09-23",
  },
  { game: "silent-hill-downpour", title: "Silent Hill: Downpour", releases: [{ platform: "xbox-360", date: "2012-03-13" }] },
  { game: "silent-hill-3", igdbId: 482, title: "Silent Hill 3", releases: [{ platform: "ps2", dates: { NORTH_AMERICA: "2003-08-05" } }] },
  { game: "silent-hill-origins", title: "Silent Hill: Origins", releases: [{ platform: "ps2", dates: { NORTH_AMERICA: "2008-03-04" } }] },
  {
    game: "silent-hill-shattered-memories",
    title: "Silent Hill: Shattered Memories",
    releases: [{ platform: "ps2", dates: { NORTH_AMERICA: "2010-01-19" } }, { platform: "psp", dates: { NORTH_AMERICA: "2010-01-19" } }],
  },
  { game: "dead-space-3", title: "Dead Space 3", releases: [{ platform: "xbox-360" }, { platform: "ps3", date: "2013-02-05" }] },
  { game: "resident-evil-operation-raccoon-city", title: "Resident Evil: Operation Raccoon City", releases: [{ platform: "xbox-360", date: "2012-03-20" }] },

  // import-ace-attorney-pass.ts: the Japan-only 3DS originals of The Great Ace Attorney games, which the import's
  // Western-release rule leaves out, and the NA dates it fixed (IGDB ids from ambiguous-families-2026-10-06.csv and
  // release-dates-2026-10-06.json). Its collections are in `compilations`
  { game: "the-great-ace-attorney-adventures", title: "The Great Ace Attorney: Adventures", releases: [{ platform: "3ds", dates: { JAPAN: "2015-07-09" } }] },
  {
    game: "the-great-ace-attorney-2-resolve",
    igdbId: 146081,
    title: "The Great Ace Attorney 2: Resolve",
    releases: [{ platform: "3ds", dates: { JAPAN: "2017-08-03" } }],
  },
  { game: "phoenix-wright-ace-attorney", igdbId: 1426, title: "Phoenix Wright: Ace Attorney", releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2005-10-11" } }] },
  {
    game: "phoenix-wright-ace-attorney-justice-for-all",
    igdbId: 1427,
    title: "Phoenix Wright: Ace Attorney - Justice for All",
    releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2007-01-16" } }],
  },
  {
    game: "phoenix-wright-ace-attorney-trials-and-tribulations",
    igdbId: 1428,
    title: "Phoenix Wright: Ace Attorney - Trials and Tribulations",
    releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2007-10-23" } }],
  },
  { game: "apollo-justice-ace-attorney", igdbId: 1429, title: "Apollo Justice: Ace Attorney", releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2017-11-21" } }] },
  {
    game: "phoenix-wright-ace-attorney-dual-destinies",
    igdbId: 1432,
    title: "Phoenix Wright: Ace Attorney - Dual Destinies",
    releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2013-10-24" } }],
  },
  {
    game: "professor-layton-vs-phoenix-wright-ace-attorney",
    title: "Professor Layton vs. Phoenix Wright: Ace Attorney",
    releases: [{ platform: "3ds", dates: { NORTH_AMERICA: "2014-08-29" } }],
  },

  // import-castlevania-pass.ts: families it created (IGDB ids from release-dates-2026-10-06.json and
  // year-title-duplicates-2026-10-08.json), Releases it added and dates it fixed. Dawn of Sorrow's NA date (2005-10-04)
  // became IGDB's 2005-09-29 in release-dates-leftovers-2026-10-07.json. The Adventure ReBirth and Lords of Shadow 2 were
  // made from IGDB name searches with no id recorded and come from the import. The Rondo of Blood PSP entry is
  // The Dracula X Chronicles, and Symphony of the Night's PSP Release is inside it (`compilations`)
  {
    game: "castlevania-dracula-x",
    igdbId: 16476,
    title: "Castlevania: Dracula X",
    releases: [{ platform: "snes", date: "1995-09-05" }],
    note: "1995-09-01 in the script; release-dates-2026-10-06.json set IGDB's 1995-09-05",
  },
  { game: "castlevania-1999", igdbId: 1130, title: "Castlevania", releases: [{ platform: "n64", date: "1999-01-26" }] },
  {
    game: "castlevania-legacy-of-darkness",
    igdbId: 1131,
    title: "Castlevania: Legacy of Darkness",
    releases: [{ platform: "n64", date: "1999-12-08" }],
    note: "1999-11-30 in the script; release-dates-2026-10-06.json set IGDB's 1999-12-08",
  },
  // The TurboGrafx-16 original is the Japan-only PC Engine release, which the import's Western-release rule leaves out
  {
    game: "castlevania-rondo-of-blood",
    title: "Castlevania: Rondo of Blood",
    releases: [{ platform: "turbografx-16", dates: { JAPAN: "1993-10-29" } }, { platform: "wii", date: "2010-03-15" }],
  },
  { game: "castlevania-curse-of-darkness", title: "Castlevania: Curse of Darkness", releases: [{ platform: "xbox", date: "2005-11-01" }] },
  {
    game: "castlevania-symphony-of-the-night",
    igdbId: 1128,
    title: "Castlevania: Symphony of the Night",
    releases: [{ platform: "ps1", dates: { NORTH_AMERICA: "1997-10-02" } }, { platform: "psp", date: "2007-10-23" }, { platform: "xbox-360", date: "2007-03-21" }],
  },
  // import-missing-castlevania.ts made these from the IGDB slugs it names (linking them to the Anniversary Collection is
  // in `compilations`); Super Castlevania IV's NA date is import-castlevania-pass.ts'. Kid Dracula's Famicom release is Japan-only,
  // so the import leaves it out; its date is the family's in ambiguous-families-2026-10-06.csv, which the script took from IGDB
  {
    game: "castlevania-iii-dracula-s-curse",
    igdbSlug: "castlevania-iii-dracula-s-curse",
    title: "Castlevania III: Dracula's Curse",
    releases: [{ platform: "nes" }],
  },
  {
    game: "super-castlevania-iv",
    igdbId: 1124,
    igdbSlug: "super-castlevania-iv",
    title: "Super Castlevania IV",
    releases: [{ platform: "snes", dates: { NORTH_AMERICA: "1991-12-04" } }],
  },
  {
    game: "kid-dracula--1",
    igdbSlug: "kid-dracula--1",
    title: "Kid Dracula",
    firstReleaseDate: "1990-10-19",
    releases: [{ platform: "nes", dates: { JAPAN: "1990-10-19" } }],
  },

  // import-metal-slug-pass.ts: the Neo Geo originals, the ACA NeoGeo Switch and NeoGeo Station releases, the families
  // it created and the dates it fixed (IGDB ids from release-dates-2026-10-06.json). Metal Slug's Neo Geo date
  // (1996-04-19) became IGDB's 1996-05-24 there. Metal Slug X's PS1 Release is the IGDB game #191478 the metal-slug-x merge folds in
  {
    game: "metal-slug",
    igdbId: 1404,
    title: "Metal Slug",
    releases: [{ platform: "switch", date: "2017-03-30" }, { platform: "psp", date: "2010-12-21" }, { platform: "ps3", date: "2010-12-21" }],
  },
  { game: "metal-slug-2", igdbId: 1407, title: "Metal Slug 2", releases: [{ platform: "neo-geo", date: "1998-02-23" }, { platform: "switch", date: "2017-07-06" }] },
  { game: "metal-slug-3", igdbId: 1408, title: "Metal Slug 3", releases: [{ platform: "neo-geo", date: "2000-06-01" }, { platform: "switch", date: "2017-03-09" }] },
  { game: "metal-slug-4", igdbId: 1409, title: "Metal Slug 4", releases: [{ platform: "neo-geo", date: "2002-03-27" }, { platform: "switch", date: "2018-08-09" }] },
  { game: "metal-slug-5", igdbId: 1410, title: "Metal Slug 5", releases: [{ platform: "neo-geo", date: "2003-11-14" }, { platform: "switch", date: "2018-12-13" }] },
  {
    game: "metal-slug-x",
    igdbId: 18840,
    title: "Metal Slug X",
    releases: [{ platform: "neo-geo", date: "1999-05-27" }, { platform: "switch", date: "2017-10-05" }],
    note: "Neo Geo 1999-03-19 in the script; release-dates-2026-10-06.json set IGDB's 1999-05-27",
  },
  {
    game: "metal-slug-xx",
    igdbId: 21760,
    title: "Metal Slug XX",
    releases: [{ platform: "psp", date: "2010-03-23" }],
    note: "2010-02-23 in the script; release-dates-2026-10-06.json set IGDB's 2010-03-23",
  },
  { game: "metal-slug-7", title: "Metal Slug 7", releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2008-11-18" } }] },

  // import-cowabunga-collection.ts: families it created (IGDB ids from release-dates-2026-10-06.json), with the dates the
  // old date check set. Teenage Mutant Ninja Turtles II: The Arcade Game was made from an IGDB name search with no id
  // recorded and comes from the import; the Tournament Fighters NES and Genesis Releases are the merge's #48274 and
  // #134080 with these dates. The collection is in `compilations`
  {
    game: "teenage-mutant-ninja-turtles-nes",
    igdbId: 322537,
    title: "Teenage Mutant Ninja Turtles",
    releases: [{ platform: "nes", date: "1989-06-01" }],
    note: "made with IGDB's date of the day, 1989-12-31; release-dates-2026-10-06.json set IGDB's 1989-06-01",
  },
  {
    game: "tmnt-iv-turtles-in-time",
    igdbId: 14697,
    title: "Teenage Mutant Ninja Turtles IV: Turtles in Time",
    releases: [{ platform: "snes", date: "1992-08-15" }],
    note: "made with IGDB's date of the day, 1992-07-24; release-dates-2026-10-06.json set IGDB's 1992-08-15",
  },

  // import-tmnt-shredders-revenge-editions.ts: the launch platforms it added and the native PS5 date. The Xbox Series
  // Release was backward compatibility (releaseFixes); the Anniversary Edition and its DLC are in editions and dlcs
  {
    game: "teenage-mutant-ninja-turtles-shredders-revenge",
    title: "Teenage Mutant Ninja Turtles: Shredder's Revenge",
    releases: [...["ps4", "xbox-one", "steam"].map((platform) => ({ platform, date: "2022-06-16" })), { platform: "ps5", date: "2023-11-17" }],
  },

  // import-the-thing.ts: the 2002 game (IGDB id from release-dates-2026-10-06.json); its remaster is an Edition
  {
    game: "the-thing-2002",
    igdbId: 6199,
    title: "The Thing",
    releases: [{ platform: "ps2", date: "2002-09-10" }, { platform: "xbox", date: "2002-09-03" }],
    note: "2002-09-09 in the script; release-dates-2026-10-06.json set IGDB's",
  },

  // import-alone-in-the-dark-pass.ts: the 2008 game's dates and Releases (IGDB id from year-title-duplicates-2026-10-08.json),
  // families it created (IGDB ids from release-dates-2026-10-06.json and igdb-ids-nextgen-2026-10-08.json). The 1992
  // original (#1956), Alone in the Dark 2 and The New Nightmare came out as IGDB's dates in the release-dates files
  {
    game: "alone-in-the-dark-2008",
    igdbId: 1958,
    title: "Alone in the Dark",
    releases: [
      { platform: "xbox-360", dates: { NORTH_AMERICA: "2008-06-24" } },
      ...["wii", "ps2", "pc"].map((platform) => ({ platform, date: "2008-06-24" })),
    ],
  },
  { game: "alone-in-the-dark-3", igdbId: 1959, title: "Alone in the Dark 3", releases: [{ platform: "pc" }], note: "IGDB dates it 1996 (year only)" },
  {
    game: "alone-in-the-dark-illumination",
    igdbId: 7716,
    title: "Alone in the Dark: Illumination",
    releases: [{ platform: "steam", date: "2015-06-12" }],
    note: "2015-06-11 in the script; release-dates-2026-10-06.json set IGDB's 2015-06-12",
  },
  {
    game: "alone-in-the-dark-2024",
    igdbId: 213237,
    igdbSlug: "alone-in-the-dark--1",
    title: "Alone in the Dark",
    releases: ["ps5", "xbox-series", "steam"].map((platform) => ({ platform, date: "2024-03-20" })),
  },

  // fix-batman-platforms.ts and fix-batman-pc-lastgen.ts: Releases they added with NA dates (IGDB ids from
  // release-dates-2026-10-06.json). The Arkham Origins Steam (2013-10-25), Telltale Xbox 360 (2016-09-13) and Batman
  // Forever Genesis (1995-09-07) dates became IGDB's there. The Brave and the Bold DS, the LEGO Batman gaps and Batman
  // Forever Genesis are the merges' IGDB games with these dates (ambiguous-families-2026-10-06.csv). The Arkham Trilogy
  // Switch and Return to Arkham PS4 and Xbox One Releases exist only in those collections (`compilations`)
  {
    game: "batman-arkham-origins",
    igdbId: 2003,
    title: "Batman: Arkham Origins",
    releases: ["ps3", "xbox-360", "wii-u"].map((platform) => ({ platform, dates: { NORTH_AMERICA: "2013-10-25" } })),
  },
  { game: "batman-arkham-asylum", title: "Batman: Arkham Asylum", releases: [{ platform: "steam", dates: { NORTH_AMERICA: "2009-09-15" } }] },
  { game: "batman-arkham-city", title: "Batman: Arkham City", releases: [{ platform: "steam", dates: { NORTH_AMERICA: "2011-11-22" } }] },
  { game: "batman-arkham-knight", title: "Batman: Arkham Knight", releases: [{ platform: "steam", dates: { NORTH_AMERICA: "2015-06-23" } }] },
  {
    game: "batman-the-telltale-series",
    igdbId: 14746,
    title: "Batman: The Telltale Series",
    releases: [{ platform: "steam", dates: { NORTH_AMERICA: "2016-08-02" } }, { platform: "ps3", dates: { NORTH_AMERICA: "2016-09-13" } }],
  },
  { game: "batman-the-enemy-within", igdbId: 51525, title: "Batman: The Enemy Within", releases: [{ platform: "steam", dates: { NORTH_AMERICA: "2017-08-08" } }] },

  // import-sifu-switch-editions.ts: the Switch Release carried the PlayStation launch date (IGDB id from
  // release-dates-2026-10-06.json). Its Vengeance and Redemption Editions only add physical extras (SteelBook,
  // artbook, figurine), so they're Product variants, as is fix-sifu-vengeance-dates.ts' PS5 date for the Vengeance Edition
  { game: "sifu", igdbId: 144022, title: "Sifu", releases: [{ platform: "switch", date: "2022-11-08" }] },

  // import-2025-2026-wave.ts: the families it created that an IGDB slug it names or an IGDB id (release-dates-2026-10-06.json)
  // anchors, with IGDB's dates where the old date check replaced the script's. The others were IGDB name searches with no
  // id recorded and come from the import: Star Fox (2026), Fire Emblem: Fortune's Weave, Splatoon Raiders, Nintendo Switch
  // Sports Resort, Rhythm Heaven Groove, Tomodachi Life: Living the Dream, Dragon Quest I & II HD-2D Remake, Yakuza
  // Kiwami 3, The Duskbloods and Ghost of Yōtei. Final Fantasy VII Remake's later Releases are its Intergrade Edition
  { game: "final-fantasy-vii-remake", igdbSlug: "final-fantasy-vii-remake", title: "Final Fantasy VII Remake", releases: [{ platform: "ps4", date: "2020-04-10" }] },
  {
    game: "final-fantasy-vii-rebirth",
    igdbSlug: "final-fantasy-vii-rebirth",
    title: "Final Fantasy VII Rebirth",
    releases: [
      { platform: "ps5", date: "2024-02-29" },
      { platform: "steam", date: "2025-01-23" },
      { platform: "switch-2", date: "2026-06-03" },
      { platform: "xbox-series", date: "2026-06-03" },
    ],
  },
  {
    game: "dragon-quest-vii-reimagined",
    igdbId: 366884,
    title: "Dragon Quest VII Reimagined",
    // Switch 2 and PC are a Standard Edition entry (editions)
    releases: ["switch", "ps5", "xbox-series"].map((platform) => ({ platform, date: "2026-02-03" })),
    note: "2026-02-05 in the script; release-dates-2026-10-06.json set IGDB's 2026-02-03",
  },
  {
    game: "007-first-light",
    igdbId: 141114,
    title: "007 First Light",
    releases: [...["ps5", "xbox-series", "steam"].map((platform) => ({ platform, date: "2026-05-27" })), { platform: "switch-2", date: "2027-03-01" }],
    note: "2026-03-27 everywhere in the script; release-dates-2026-10-06.json set IGDB's (Switch 2: March 2027, month only)",
  },
  {
    game: "death-stranding-2-on-the-beach",
    igdbId: 228530,
    title: "Death Stranding 2: On the Beach",
    releases: [{ platform: "ps5", date: "2025-06-24" }],
    note: "2025-06-26 in the script; release-dates-2026-10-06.json set IGDB's 2025-06-24",
  },
  {
    game: "grand-theft-auto-vi",
    igdbSlug: "grand-theft-auto-vi",
    title: "Grand Theft Auto VI",
    releases: [{ platform: "ps5", date: "2026-11-19" }, { platform: "xbox-series", date: "2026-11-19" }],
  },

  // Task 11b: games the first full rebuild couldn't match or create, from IGDB (fetched 2026-12-09)
  // In place of the shanghai-ii-dragon-s-eye merge: the PC original (#4450) with its SNES (#406086) and Genesis (#406087)
  // ports. #406087's Wii release is Virtual Console, a Product, not a Release
  {
    game: "shanghai-ii-dragon-s-eye",
    igdbId: 4450,
    igdbSlug: "shanghai-ii-dragon-s-eye",
    title: "Shanghai II: Dragon's Eye",
    firstReleaseDate: "1990-12-31",
    releases: [
      { platform: "snes", igdbId: 406086, dates: { NORTH_AMERICA: "1993-02-01" } },
      { platform: "genesis", igdbId: 406087, dates: { NORTH_AMERICA: "1994-03-01" } },
    ],
  },
  // In place of the dogz merge: the Game Boy Color port (#131393) of the PC original Dogz: Your Computer Pet (#22566)
  {
    game: "dogz-your-computer-pet-1",
    igdbId: 22566,
    igdbSlug: "dogz-your-computer-pet--1",
    title: "Dogz: Your Computer Pet",
    firstReleaseDate: "1995-11-01",
    releases: [{ platform: "game-boy-color", igdbId: 131393, date: "1999-12-01", cover: { igdbSlugs: ["dogz--1"] } }],
  },
  // Its switch2Editions row (Standard): the platform import skips #373491 as non-retail (an itch.io and App Store link), so the
  // Game is made here, with its Switch and Switch 2 releases (both 2026-08-20) and the PC release's date as its first
  {
    game: "dogpile-1",
    igdbId: 373491,
    igdbSlug: "dogpile--1",
    title: "Dogpile",
    firstReleaseDate: "2025-12-10",
    releases: [
      { platform: "switch", date: "2026-08-20" },
      { platform: "switch-2", date: "2026-08-20" },
    ],
  },
  // Kirby's Return to Dream Land Deluxe: IGDB lists #217565 under the Wii original's remakes, so it's its own Game (REMAKE_OF in
  // relations), no longer a Deluxe Edition
  { game: "kirbys-return-to-dream-land-deluxe", igdbId: 217565, title: "Kirby's Return to Dream Land Deluxe", releases: [{ platform: "switch", date: "2023-02-24" }] },
  // Its switch2Editions row (Standard): the remake (#417178, of GX Tag Force 3) comes from import-game-relations.ts with its
  // Switch Release only; IGDB dates Switch 2 2027-02-16 too
  { game: "yu-gi-oh-tag-force-gx", igdbId: 417178, title: "Yu-Gi-Oh! Tag Force GX", releases: [{ platform: "switch-2", igdbId: 417178, date: "2027-02-16" }] },
  // Compilation members the catalog lacked (R24). Ace Attorney Investigations 2's original (Gyakuten Kenji 2, #84972) is
  // Japan-only; its only Western release is the remaster (#307145) in Ace Attorney Investigations Collection, 2024-09-06
  {
    game: "ace-attorney-investigations-2-prosecutors-gambit",
    igdbId: 84972,
    igdbSlug: "ace-attorney-investigations-2-prosecutors-gambit",
    title: "Ace Attorney Investigations 2: Prosecutor's Gambit",
    releases: ["switch", "ps4", "xbox-one", "pc"].map((platform) => ({ platform, igdbId: 307145, date: "2024-09-06" })),
  },
  // Metal Slug 6 (#1411): arcade 2006-02-24 and a Japan-only PS2 release, so in the West only inside Metal Slug Anthology. The
  // compilation dates its Releases
  { game: "metal-slug-6", igdbId: 1411, igdbSlug: "metal-slug-6", title: "Metal Slug 6", firstReleaseDate: "2006-02-24", releases: [{ platform: "ps2" }] },
  // TMNT II: The Arcade Game (#3816), the NES game (IGDB lists it as an expanded game of the arcade TMNT, which the import
  // never makes a Game)
  {
    game: "teenage-mutant-ninja-turtles-ii-the-arcade-game",
    igdbId: 3816,
    igdbSlug: "teenage-mutant-ninja-turtles-ii-the-arcade-game",
    title: "Teenage Mutant Ninja Turtles II: The Arcade Game",
    firstReleaseDate: "1990-12-01",
    releases: [{ platform: "nes", dates: { NORTH_AMERICA: "1990-12-01", EUROPE: "1991-11-14" } }],
  },
  // The Lunar Complete remakes (#13905, #44998) of the Sega CD games, which aren't on a catalog platform, so the import never
  // makes them, with their PlayStation releases. Their 2025 remasters are each one's Remastered Edition (editions)
  {
    game: "lunar-silver-star-story-complete",
    igdbId: 13905,
    igdbSlug: "lunar-silver-star-story-complete",
    title: "Lunar: Silver Star Story Complete",
    firstReleaseDate: "1999-05-28",
    releases: [{ platform: "ps1", dates: { NORTH_AMERICA: "1999-05-28" } }],
  },
  {
    game: "lunar-2-eternal-blue-complete",
    igdbId: 44998,
    igdbSlug: "lunar-2-eternal-blue-complete",
    title: "Lunar 2: Eternal Blue Complete",
    firstReleaseDate: "2000-12-15",
    releases: [{ platform: "ps1", dates: { NORTH_AMERICA: "2000-12-15" } }],
  },
  // 11c: owned games the import never makes (IGDB, fetched 2026-12-09). Pokémon Emerald (#1517) and Platinum (#1519) are
  // expanded games (game_type 10) of Ruby (#1557) and Diamond (#1560), which no import step makes. A third version sold and
  // tracked as its own game is its own Game (R40): as an Edition, its list would gate Ruby's and Diamond's Releases too. No
  // relation links them, since neither REMAKE_OF nor BASED_ON fits
  {
    game: "pokemon-emerald-version",
    igdbId: 1517,
    igdbSlug: "pokemon-emerald-version",
    title: "Pokémon Emerald Version",
    firstReleaseDate: "2005-05-01",
    releases: [{ platform: "gba", dates: { NORTH_AMERICA: "2005-05-01", EUROPE: "2005-10-21" } }],
  },
  {
    game: "pokemon-platinum-version",
    igdbId: 1519,
    igdbSlug: "pokemon-platinum-version",
    title: "Pokémon Platinum Version",
    firstReleaseDate: "2009-03-22",
    releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2009-03-22", EUROPE: "2009-05-22" } }],
  },
  // Yellow, Crystal, Ultra Sun, Ultra Moon and Explorers of Sky are expanded games too (of Red #1561, Silver #1513, Sun
  // #18100, Moon #18099 and Explorers of Time #2321), so their own Games by R40. Let's Go, Pikachu! and Eevee! are remakes
  // (game_type 8) of Yellow. IGDB, fetched 2026-12-22. The 3DS listings of Yellow and Crystal and the Wii U one of Explorers
  // of Sky are Virtual Console (R21), left out, and so is Explorers of Sky's "worldwide" 2009-04-18, before its Western dates
  {
    game: "pokemon-yellow-version-special-pikachu-edition",
    igdbId: 1512,
    igdbSlug: "pokemon-yellow-version-special-pikachu-edition",
    title: "Pokémon Yellow Version: Special Pikachu Edition",
    firstReleaseDate: "1999-09-03",
    releases: [
      {
        platform: "game-boy",
        dates: { JAPAN: "1998-09-12", AUSTRALIA: "1999-09-03", NORTH_AMERICA: "1999-10-18", BRAZIL: "1999-12-31", EUROPE: "2000-06-16" },
      },
    ],
  },
  {
    game: "pokemon-mystery-dungeon-explorers-of-sky",
    igdbId: 2323,
    igdbSlug: "pokemon-mystery-dungeon-explorers-of-sky",
    title: "Pokémon Mystery Dungeon: Explorers of Sky",
    firstReleaseDate: "2009-10-12",
    releases: [{ platform: "nds", dates: { NORTH_AMERICA: "2009-10-12", EUROPE: "2009-11-20" } }],
  },
  {
    game: "pokemon-crystal-version",
    igdbId: 1514,
    igdbSlug: "pokemon-crystal-version",
    title: "Pokémon Crystal Version",
    firstReleaseDate: "2001-07-30",
    releases: [
      {
        platform: "game-boy-color",
        dates: { JAPAN: "2000-12-14", NORTH_AMERICA: "2001-07-30", AUSTRALIA: "2001-09-30", EUROPE: "2001-11-02", BRAZIL: "2001-12-31" },
      },
    ],
  },
  {
    game: "pokemon-ultra-sun",
    igdbId: 36792,
    igdbSlug: "pokemon-ultra-sun",
    title: "Pokémon Ultra Sun",
    firstReleaseDate: "2017-11-17",
    releases: [{ platform: "3ds", dates: { WORLDWIDE: "2017-11-17" } }],
  },
  {
    game: "pokemon-ultra-moon",
    igdbId: 36793,
    igdbSlug: "pokemon-ultra-moon",
    title: "Pokémon Ultra Moon",
    firstReleaseDate: "2017-11-17",
    releases: [{ platform: "3ds", dates: { WORLDWIDE: "2017-11-17" } }],
  },
  {
    game: "pokemon-lets-go-pikachu",
    igdbId: 25877,
    igdbSlug: "pokemon-lets-go-pikachu",
    title: "Pokémon: Let's Go, Pikachu!",
    firstReleaseDate: "2018-11-16",
    releases: [{ platform: "switch", dates: { JAPAN: "2018-11-16", NORTH_AMERICA: "2018-11-16", EUROPE: "2018-11-16" } }],
  },
  {
    game: "pokemon-lets-go-eevee",
    igdbId: 102873,
    igdbSlug: "pokemon-lets-go-eevee",
    title: "Pokémon: Let's Go, Eevee!",
    firstReleaseDate: "2018-11-16",
    releases: [{ platform: "switch", dates: { JAPAN: "2018-11-16", NORTH_AMERICA: "2018-11-16", EUROPE: "2018-11-16" } }],
  },
  // Gran Turismo 4 and 5 are expanded games of their own Prologues (#1604 and #1599), which came out first as paid previews,
  // so their own Games by R40. IGDB, fetched 2026-12-22
  {
    game: "gran-turismo-4",
    igdbId: 1601,
    igdbSlug: "gran-turismo-4",
    title: "Gran Turismo 4",
    firstReleaseDate: "2005-02-22",
    releases: [{ platform: "ps2", dates: { JAPAN: "2004-12-28", NORTH_AMERICA: "2005-02-22", EUROPE: "2005-03-09" } }],
  },
  {
    game: "gran-turismo-5",
    igdbId: 1602,
    igdbSlug: "gran-turismo-5",
    title: "Gran Turismo 5",
    firstReleaseDate: "2010-11-24",
    releases: [
      { platform: "ps3", dates: { NORTH_AMERICA: "2010-11-24", EUROPE: "2010-11-24", JAPAN: "2010-11-25", AUSTRALIA: "2010-11-25" } },
    ],
  },
  // Unreal Tournament 2004 and Worms Reloaded are expanded games of Unreal Tournament 2003 (#926) and Worms 2: Armageddon
  // (#20480), sold as games of their own, so their own Games by R40. IGDB, fetched 2026-12-22
  {
    game: "unreal-tournament-2004",
    igdbId: 927,
    igdbSlug: "unreal-tournament-2004",
    title: "Unreal Tournament 2004",
    firstReleaseDate: "2004-03-16",
    releases: [
      { platform: "pc", dates: { NORTH_AMERICA: "2004-03-16", EUROPE: "2004-03-19" } },
      { platform: "macos", dates: { NORTH_AMERICA: "2004-03-16", EUROPE: "2004-03-19" } },
      { platform: "linux", dates: { NORTH_AMERICA: "2004-03-16", EUROPE: "2004-03-19" } },
    ],
  },
  {
    game: "worms-reloaded",
    igdbId: 1017,
    igdbSlug: "worms-reloaded",
    title: "Worms Reloaded",
    firstReleaseDate: "2010-08-26",
    releases: [
      { platform: "pc", dates: { WORLDWIDE: "2010-08-26" } },
      { platform: "macos", dates: { WORLDWIDE: "2011-05-17", EUROPE: "2011-06-29" } },
      { platform: "linux", dates: { WORLDWIDE: "2013-10-15" } },
    ],
  },
  // Owned Japan-only GBA games: the platform import drops them for having no Western release (IGDB #6557 and #49418,
  // fetched 2026-12-09, list Japan only)
  {
    game: "rhythm-tengoku",
    igdbId: 6557,
    igdbSlug: "rhythm-tengoku",
    title: "Rhythm Tengoku",
    firstReleaseDate: "2006-08-03",
    releases: [{ platform: "gba", dates: { JAPAN: "2006-08-03" } }],
  },
  {
    game: "shin-bokura-no-taiyou-gyakushuu-no-sabata",
    igdbId: 49418,
    igdbSlug: "shin-bokura-no-taiyou-gyakushuu-no-sabata--1",
    title: "Shin Bokura no Taiyou: Gyakushuu no Sabata",
    firstReleaseDate: "2005-08-28",
    releases: [{ platform: "gba", dates: { JAPAN: "2005-08-28" } }],
  },
  // Super Mario Bros. 2 (#1067): IGDB has it as a port (game_type 11) of Yume Koujou: Doki Doki Panic (#41233, Famicom Disk
  // System, Japan-only), which no import makes, so neither is it. Its GBA Release is the Super Mario Advance version (#270345),
  // which IGDB calls a remake but is the All-Stars version enhanced, not rebuilt from scratch: carrying that id, it keeps
  // import-game-relations.ts from making it a Game. The cartridge is a compilation (compilations). Its Wii, Wii U and 3DS
  // listings are Virtual Console (R21), left out
  {
    game: "super-mario-bros-2",
    igdbId: 1067,
    igdbSlug: "super-mario-bros-2",
    title: "Super Mario Bros. 2",
    firstReleaseDate: "1988-10-09",
    releases: [
      { platform: "nes", dates: { NORTH_AMERICA: "1988-10-09", EUROPE: "1989-04-28" } },
      { platform: "gba", igdbId: 270345, dates: { NORTH_AMERICA: "2001-06-11", EUROPE: "2001-06-22" } },
    ],
  },
  // R44: Mario Bros. (#3105) is an arcade game, not on a catalog platform, so no import makes it, and its home versions are
  // ports of it (IGDB, fetched 2026-12-09): the NES one (#172201, NA 1986-06-20, EU 1986-09-01), and the Atari ones, which
  // import-game-relations.ts adds once the Game exists. Its GBA Release is the version in every Super Mario Advance
  // cartridge (#192277), which IGDB calls a remake but is the game updated, not rebuilt from scratch: carrying that id keeps
  // import-game-relations.ts from making it a Game. The NES port's Wii, Wii U and 3DS listings are Virtual Console (R21)
  {
    game: "mario-bros",
    igdbId: 3105,
    igdbSlug: "mario-bros",
    title: "Mario Bros.",
    firstReleaseDate: "1983-07-20",
    releases: [
      { platform: "nes", igdbId: 172201, dates: { NORTH_AMERICA: "1986-06-20", EUROPE: "1986-09-01" } },
      { platform: "gba", igdbId: 192277, dates: { NORTH_AMERICA: "2001-06-11", EUROPE: "2001-06-22" } },
    ],
  },
  // Marvel Heroes (#50867) has 7 IGDB ratings, under the import's PC bar of 25, so no import makes it. Its port Marvel
  // Heroes Omega (#28080, PS4 and Xbox One, 2017-06-20) is on PlayStation trophy lists, and import-game-relations.ts adds
  // it as the "Omega" Edition once the Game exists. Dates are IGDB's worldwide ones (fetched 2026-12-13)
  {
    game: "marvel-heroes",
    igdbId: 50867,
    igdbSlug: "marvel-heroes",
    title: "Marvel Heroes",
    firstReleaseDate: "2013-06-04",
    releases: [
      { platform: "pc", igdbId: 50867, dates: { WORLDWIDE: "2013-06-04" } },
      { platform: "macos", igdbId: 50867, dates: { WORLDWIDE: "2014-06-24" } },
    ],
  },
];

export const relations: CuratedRelation[] = [
  // Remakes the series scripts record (as a "Remake" version, or as their own family with a distinct title), linked
  // here in case IGDB's remakes don't list them
  {
    game: "the-legend-of-zelda-links-awakening-1",
    igdbId: 115284,
    kind: "REMAKE_OF",
    of: { game: "the-legend-of-zelda-links-awakening", igdbId: 1028 },
    note: "fix-links-awakening-switch.ts: the 2019 Switch remake",
  },
  {
    game: "paper-mario-the-thousand-year-door-1",
    igdbId: 266690,
    kind: "REMAKE_OF",
    of: { game: "paper-mario-the-thousand-year-door", igdbId: 3349 },
    note: "import-paper-mario-pass.ts: the 2024 Switch remake",
  },
  {
    game: "mario-vs-donkey-kong-1",
    igdbId: 266674,
    kind: "REMAKE_OF",
    of: { game: "mario-vs-donkey-kong", igdbId: 6505 },
    note: "import-donkey-kong-pass.ts: the 2024 Switch remake",
  },
  { game: "live-a-live-1", igdbId: 191407, kind: "REMAKE_OF", of: { game: "live-a-live", title: "Live A Live" }, note: "import-live-a-live.ts: the 2022 HD-2D remake" },
  {
    game: "super-mario-rpg-2023",
    title: "Super Mario RPG",
    kind: "REMAKE_OF",
    of: { game: "super-mario-rpg-legend-of-the-seven-stars", igdbId: 5418 },
    note: "import-super-mario-rpg.ts: the 2023 Switch remake of Legend of the Seven Stars",
  },
  {
    game: "super-mario-64-ds",
    title: "Super Mario 64 DS",
    kind: "REMAKE_OF",
    of: { game: "super-mario-64", igdbId: 1074 },
    note: "import-super-mario-64-ds.ts: an enhanced remake with new content",
  },
  {
    game: "mario-and-luigi-superstar-saga-plus-bowsers-minions",
    igdbId: 37151,
    kind: "REMAKE_OF",
    of: { game: "mario-luigi-superstar-saga", title: "Mario & Luigi: Superstar Saga" },
    note: "import-mario-luigi-pass.ts: the 3DS remake",
  },
  {
    game: "mario-and-luigi-bowsers-inside-story-plus-bowser-jrs-journey",
    igdbId: 270315,
    title: "Mario & Luigi: Bowser's Inside Story + Bowser Jr.'s Journey",
    kind: "REMAKE_OF",
    // 11b: the DS original is mario-luigi-bowser-s-inside-story #3363 (IGDB, fetched 2026-12-09)
    of: { game: "mario-luigi-bowser-s-inside-story", igdbId: 3363 },
    note: "import-mario-luigi-pass.ts: the 3DS remake",
  },
  // IGDB lists both under Yellow's remakes (fetched 2026-12-22)
  { game: "pokemon-lets-go-pikachu", igdbId: 25877, kind: "REMAKE_OF", of: { game: "pokemon-yellow-version-special-pikachu-edition", igdbId: 1512 }, note: "the Switch remake of Yellow" },
  { game: "pokemon-lets-go-eevee", igdbId: 102873, kind: "REMAKE_OF", of: { game: "pokemon-yellow-version-special-pikachu-edition", igdbId: 1512 }, note: "the Switch remake of Yellow" },
  // R19 (11b): the DS 3D remakes of Final Fantasy III and IV, whose originals IGDB lists them under (fetched 2026-12-09)
  { game: "final-fantasy-iii", igdbId: 393, kind: "REMAKE_OF", of: { game: "final-fantasy-iii-1", igdbId: 77234 }, note: "the DS 3D remake" },
  { game: "final-fantasy-iv", igdbId: 399, kind: "REMAKE_OF", of: { game: "final-fantasy-iv-1", igdbId: 16587 }, note: "the DS 3D remake" },
  // 11b: IGDB lists #217565 under #3725's remakes (fetched 2026-12-09)
  {
    game: "kirbys-return-to-dream-land-deluxe",
    igdbId: 217565,
    kind: "REMAKE_OF",
    of: { game: "kirbys-return-to-dream-land", igdbId: 3725 },
    note: "the Switch remake, an Edition of the original until 11b",
  },
  // Task 6c. The originals' IGDB ids from ambiguous-families-2026-10-06.csv and release-dates-2026-10-06.json. The Dead
  // Space (2023) remake (import-horror-passes.ts) has no IGDB id or slug recorded, so only IGDB's remakes can link it
  {
    game: "resident-evil-1",
    igdbId: 24869,
    kind: "REMAKE_OF",
    of: { game: "resident-evil", igdbId: 424 },
    note: "import-resident-evil-pass.ts: the 2002 GameCube remake (its \"Remake\" version)",
  },
  {
    game: "resident-evil-2-2019",
    igdbId: 19686,
    kind: "REMAKE_OF",
    of: { game: "resident-evil-2-3", igdbId: 880 },
    note: "import-resident-evil-pass.ts: the 2019 remake",
  },
  {
    game: "resident-evil-3-2020",
    igdbId: 115115,
    kind: "REMAKE_OF",
    of: { game: "resident-evil-3-nemesis", igdbId: 966 },
    note: "import-resident-evil-pass.ts: the 2020 remake",
  },
  {
    game: "resident-evil-4-2023",
    igdbId: 132181,
    kind: "REMAKE_OF",
    of: { game: "resident-evil-4", igdbId: 974 },
    note: "import-resident-evil-pass.ts: the 2023 remake",
  },
  {
    game: "silent-hill-2-2024",
    igdbId: 222341,
    kind: "REMAKE_OF",
    of: { game: "silent-hill-2", igdbId: 481 },
    note: "import-horror-passes.ts: the 2024 remake",
  },
  {
    game: "alone-in-the-dark-2024",
    igdbId: 213237,
    kind: "REMAKE_OF",
    of: { game: "alone-in-the-dark-1992", igdbId: 1956 },
    note: "import-alone-in-the-dark-pass.ts: the 2024 reboot of the 1992 original, which reclaimed the plain title",
  },
  {
    game: "final-fantasy-vii-remake",
    title: "Final Fantasy VII Remake",
    kind: "REMAKE_OF",
    of: { game: "final-fantasy-vii", igdbId: 427 },
    note: "import-2025-2026-wave.ts: Final Fantasy VII Remake",
  },
];

export const dlcs: CuratedDlc[] = [
  // import-switch2-special-editions.ts: the Elden Ring Tarnished Edition's description says it includes this expansion
  { game: "elden-ring", title: "Elden Ring", name: "Shadow of the Erdtree", type: "EXPANSION" },
  // import-tmnt-shredders-revenge-editions.ts (it dated the DLC 2023-08-31; a DLC has no date). The Anniversary Edition includes it
  {
    game: "teenage-mutant-ninja-turtles-shredders-revenge",
    title: "Teenage Mutant Ninja Turtles: Shredder's Revenge",
    name: "Dimension Shellshock",
    type: "DLC",
    description: "Adds Survival Mode, playable Usagi Yojimbo and Karai, and new color palettes.",
  },
];

export const editions: CuratedEdition[] = [
  // import-switch1-special-editions.ts, with covers from fix-split-shared-edition-versions.ts (Deluxe). 11c: a Release
  // carries its IGDB game where the owner's cached copy names it. IGDB (fetched 2026-12-09) has NSMBU Deluxe #109457, MK8
  // Deluxe #26764 and Pokkén Tournament DX #36794 as expanded games (game_type 10), which no import step makes
  {
    game: "new-super-mario-bros-u",
    title: "New Super Mario Bros. U",
    name: "Deluxe",
    cover: { igdbSlugs: ["new-super-mario-bros-u-deluxe"] },
    releases: [{ platform: "switch", igdbId: 109457 }],
    note: "was its own family, New Super Mario Bros. U Deluxe (import-nsmbu-deluxe.ts made it from IGDB)",
  },
  { game: "hyrule-warriors", title: "Hyrule Warriors", name: "Definitive Edition", releases: [{ platform: "switch", date: "2018-05-18" }], note: "was its own family, Hyrule Warriors: Definitive Edition" },
  { game: "mario-kart-8", title: "Mario Kart 8", name: "Deluxe", cover: { igdbSlugs: ["mario-kart-8-deluxe"] }, releases: [{ platform: "switch", igdbId: 26764, date: "2017-04-28" }] },
  { game: "pikmin-3", title: "Pikmin 3", name: "Deluxe", cover: { igdbSlugs: ["pikmin-3-deluxe"] }, releases: [{ platform: "switch", date: "2020-10-30" }] },
  { game: "pokken-tournament", title: "Pokkén Tournament", name: "DX", cover: { igdbSlugs: ["pokken-tournament-dx"] }, releases: [{ platform: "switch", igdbId: 36794, date: "2017-09-22" }] },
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
  // R33a: Sniper Elite 5 on Xbox Series X|S is native (Microsoft's catalog: 9PP8Q82H79LC optimized for Series X|S). IGDB lists
  // #116238's Series X|S release 2022-05-26 as a Next-Gen Optimization Patch Release, so no import makes Standard's
  {
    game: "sniper-elite-5",
    igdbId: 116238,
    title: "Sniper Elite 5",
    name: "Standard",
    releases: [{ platform: "xbox-series", igdbId: 116238, date: "2022-05-26" }],
  },
  // Dragon Quest VII Reimagined (#366884) ships on Switch 2 and PC too (IGDB: Full Release 2026-02-05 on both, fetched
  // 2026-12-10), but no import makes those Standard Releases. In its games entry the Digital Deluxe Edition's Releases
  // there (#367098) would stand in for them; its date is the games entry's
  {
    game: "dragon-quest-vii-reimagined",
    igdbId: 366884,
    title: "Dragon Quest VII Reimagined",
    name: "Standard",
    releases: ["switch-2", "steam"].map((platform) => ({ platform, igdbId: 366884, date: "2026-02-03" })),
  },
  // The Switch 2 Remastered (11b), its switch2Editions row's Edition. IGDB has it as an update (#415005, Switch 2 2026-09-29,
  // fetched 2026-12-09), not on #1942's platforms, so the platform import's Switch 2 plan never lists it
  {
    game: "the-witcher-3-wild-hunt",
    igdbId: 1942,
    title: "The Witcher 3: Wild Hunt",
    name: "Remastered",
    releases: [{ platform: "switch-2", igdbId: 1942, date: "2026-09-29" }],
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
    igdbId: 11800,
    title: "Divinity: Original Sin 2",
    name: "Definitive Edition",
    // 11b: IGDB's Definitive Edition is divinity-original-sin-ii-definitive-edition #103337, an expanded game the import skips;
    // dates as IGDB has them (fetched 2026-12-09)
    cover: { igdbSlugs: ["divinity-original-sin-ii-definitive-edition"] },
    releases: [
      { platform: "ps4", igdbId: 103337, date: "2018-08-31" },
      { platform: "xbox-one", igdbId: 103337, date: "2018-08-31" },
      { platform: "switch", igdbId: 103337, date: "2019-09-04" },
    ],
  },

  // add-switch2-editions.ts (names, covers, the launch date it created them with), with the dates
  // import-switch2-special-editions.ts set. import-wonder.ts names the Wonder Edition and its cover slug the same way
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
    // #343673 is IGDB's Switch 2 entry, an expanded game import-game-relations.ts adds under Standard
    releases: [{ platform: "switch-2", igdbId: 343673, moveFrom: "Standard", date: "2025-06-05" }],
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
  // Cover also in fix-split-shared-edition-versions.ts (Director's Cut). IGDB #338084 is an expanded game (fetched 2026-12-09)
  {
    game: "yakuza-0",
    title: "Yakuza 0",
    name: "Director's Cut",
    cover: { igdbSlugs: ["yakuza-0-directors-cut"] },
    releases: [{ platform: "switch-2", igdbId: 338084, date: "2025-06-05" }],
  },
  { game: "hitman-world-of-assassination", title: "Hitman: World of Assassination", name: "Signature Edition", releases: [{ platform: "switch-2", date: "2025-06-05" }] },

  // fix-kirby-switch2.ts (name, date; it replaced add-kirby-switch2.ts's "Deluxe Edition") and
  // update-kirby-cover.ts. includedDlcs: fix-kirby-switch2.ts calls Star-Crossed World the DLC this Edition includes. IGDB
  // #338074 is an expanded game (fetched 2026-12-09)
  {
    game: "kirby-and-the-forgotten-land",
    title: "Kirby and the Forgotten Land",
    name: "Nintendo Switch 2 Edition + Star-Crossed World",
    cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/co9m76.jpg" },
    releases: [{ platform: "switch-2", igdbId: 338074, date: "2025-08-28" }],
    includedDlcs: ["Star-Crossed World"],
  },

  // import-all-platform-editions.ts, with covers from fix-version-covers.ts (Restless Dreams, FES) and
  // fix-split-shared-edition-versions.ts (Director's Cut), and IGDB ids from
  // scripts/data/igdb-ids-nextgen-2026-10-08.json
  {
    game: "silent-hill-2",
    title: "Silent Hill 2",
    name: "Restless Dreams",
    // 11b: IGDB's slug for #22066 (fetched 2026-12-09)
    cover: { igdbSlugs: ["silent-hill-2-restless-dreams--1"] },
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
  // The Steam Releases from fix-batman-pc-lastgen.ts, which linked the Steam games to this edition too (no date of their own)
  {
    game: "batman-arkham-asylum",
    title: "Batman: Arkham Asylum",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2010-05-11" }, { platform: "xbox-360", date: "2010-05-11" }, { platform: "steam" }],
  },
  {
    game: "batman-arkham-city",
    title: "Batman: Arkham City",
    name: "Game of the Year Edition",
    releases: [{ platform: "ps3", date: "2012-05-29" }, { platform: "xbox-360", date: "2012-05-29" }, { platform: "steam" }],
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
  // scripts/data/igdb-ids-nextgen-2026-10-08.json. The Editions come from import-resident-evil-pass.ts, which dated the
  // RE2 and RE3 ones, and fix-resident-evil-dates-and-versions.ts, which dated the RE7 and Village ones.
  {
    game: "resident-evil-7-biohazard",
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-7-biohazard-cloud"] },
    releases: [{ platform: "switch", igdbId: 102075, date: "2022-12-16" }],
  },
  {
    game: "resident-evil-village",
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-village-cloud", "resident-evil-village-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217560, date: "2022-10-28" }],
  },
  {
    game: "resident-evil-2-2019",
    igdbId: 19686,
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-2-cloud", "resident-evil-2-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217561, date: "2022-11-11" }],
  },
  {
    game: "resident-evil-3-2020",
    igdbId: 115115,
    name: "Cloud Version",
    cover: { igdbSlugs: ["resident-evil-3-cloud", "resident-evil-3-cloud-version"] },
    releases: [{ platform: "switch", igdbId: 217562, date: "2022-11-18" }],
  },

  // import-zelda-pass.ts (the Game Boy Color release and date), with the cover fix-version-covers.ts set. The family's
  // IGDB id from ambiguous-families-2026-10-06.csv
  {
    game: "the-legend-of-zelda-links-awakening",
    igdbId: 1028,
    title: "The Legend of Zelda: Link's Awakening",
    name: "DX",
    // 11b: IGDB's slug for #1027 (fetched 2026-12-09)
    cover: { igdbSlugs: ["the-legend-of-zelda-link-s-awakening-dx"] },
    releases: [{ platform: "game-boy-color", date: "1998-12-01" }],
  },
  // import-metroid-prime-remastered.ts: a remaster of the GameCube game (its IGDB id from ambiguous-families-2026-10-06.csv)
  {
    game: "metroid-prime",
    igdbId: 1105,
    title: "Metroid Prime",
    name: "Remastered",
    cover: { igdbSlugs: ["metroid-prime-remastered"] },
    releases: [{ platform: "switch", date: "2023-02-08" }],
  },
  // import-metroid-full-pass.ts names the Switch 2 Release's Edition. It gives no date: this is the launch date that
  // import-switch2-special-editions.ts gives the cross-gen Switch Release (games, above)
  {
    game: "metroid-prime-4-beyond",
    title: "Metroid Prime 4: Beyond",
    name: "Nintendo Switch 2 Edition",
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2025-12-04" }],
  },
  // import-ff-collections-pixel-remasters.ts: the Pixel Remaster as an Edition. The merges fold it (#158980) under
  // Standard, with its own IGDB cover; IGDB ids and dates as ambiguous-families-2026-10-06.csv has them. The script's
  // cover slugs (final-fantasy-pixel-remaster, final-fantasy--pixel-remaster) aren't the Pixel Remaster's IGDB slug
  // (final-fantasy--3 there), so they're left out
  {
    game: "final-fantasy",
    igdbId: 385,
    title: "Final Fantasy",
    name: "Pixel Remaster",
    releases: [
      { platform: "steam", igdbId: 158980, date: "2021-07-28" },
      { platform: "ps4", igdbId: 158980, date: "2023-04-19" },
      { platform: "switch", igdbId: 158980, date: "2023-04-19" },
    ],
  },
  // R34: the GTA Definitive Editions, remasters of each original (IGDB, fetched 2026-12-09: III #178123, Vice City #178125,
  // San Andreas #178126) that import-game-relations.ts names Remastered. PC, PS4, PS5, Switch, Xbox One and Xbox Series
  // 2021-11-11, iOS and Android 2023-12-14; IGDB has Vice City's Xbox Series release as a next-gen patch, not a release
  ...(
    [
      ["grand-theft-auto-iii", 730, 178123, true],
      ["grand-theft-auto-vice-city", 733, 178125, false],
      ["grand-theft-auto-san-andreas", 732, 178126, true],
    ] as const
  ).map(([game, igdbId, remaster, series]) => ({
    game,
    igdbId,
    name: "Definitive Edition",
    releases: [
      ...["pc", "ps4", "ps5", "switch", "xbox-one", ...(series ? ["xbox-series"] : [])].map((platform) => ({ platform, igdbId: remaster, date: "2021-11-11" })),
      ...["ios", "android"].map((platform) => ({ platform, igdbId: remaster, date: "2023-12-14" })),
    ],
  })),
  // R37: the Lunar Complete remasters (IGDB, fetched 2026-12-09: #328113 and #328114, no version title, so Remastered by
  // Task 5's rule), each its original's Remastered Edition, on the Lunar Remastered Collection's platforms 2025-04-18
  ...(
    [
      ["lunar-silver-star-story-complete", 13905, 328113],
      ["lunar-2-eternal-blue-complete", 44998, 328114],
    ] as const
  ).map(([game, igdbId, remaster]) => ({
    game,
    igdbId,
    name: "Remastered",
    releases: ["switch", "ps4", "xbox-one", "pc"].map((platform) => ({ platform, igdbId: remaster, date: "2025-04-18" })),
  })),
  // R19 (11b): the Pixel Remasters of II to VI as an Edition of each original, as FF I's. IGDB ids and dates as IGDB has them
  // (fetched 2026-12-09): PC, iOS and Android first, PS4 and Switch 2023-04-19, Xbox Series 2024-09-26. V's and VI's were
  // the import's Remastered Editions, renamed
  ...(
    [
      ["final-fantasy-ii-1", 16474, 158981, "2021-07-28"],
      ["final-fantasy-iii-1", 77234, 158982, "2021-07-28"],
      ["final-fantasy-iv-1", 16587, 158983, "2021-09-08"],
      ["final-fantasy-v", 419, 158984, "2021-11-10"],
      ["final-fantasy-vi", 426, 158985, "2022-02-23"],
    ] as const
  ).map(([game, igdbId, remaster, first]) => ({
    game,
    igdbId,
    name: "Pixel Remaster",
    releases: [
      ...["steam", "ios", "android"].map((platform) => ({ platform, igdbId: remaster, date: first })),
      ...["ps4", "switch"].map((platform) => ({ platform, igdbId: remaster, date: "2023-04-19" })),
      { platform: "xbox-series", igdbId: remaster, date: "2024-09-26" },
    ],
  })),

  // The remaining series scripts (Task 6c). The covers of the Gold Editions, Director's Cut and Inferno are
  // fix-split-shared-edition-versions.ts', the Anniversary Edition's fix-version-covers.ts' (6a's cover-only entries,
  // folded in here). Game IGDB ids from igdb-ids-nextgen-2026-10-08.json, family-dates-2026-10-06.json,
  // year-title-duplicates-2026-10-08.json and ambiguous-families-2026-10-06.csv. An Edition whose Releases were the old
  // platform rows' only version takes the Standard Release on that platform (moveFrom); one that sat beside Standard
  // on the same row gets a Release of its own.

  // import-resident-evil-pass.ts: the PlayStation Director's Cut, the Zero HD Remaster, the Gold Editions of RE5 and
  // the RE4 remake. The HD Remaster of the 2002 remake is the IGDB game #8254: its Edition entry follows the RE4 remake's
  {
    game: "resident-evil",
    igdbId: 424,
    title: "Resident Evil",
    name: "Director's Cut",
    cover: { igdbSlugs: ["resident-evil-directors-cut"] },
    releases: [{ platform: "ps1", date: "1997-09-30" }],
  },
  {
    game: "resident-evil-zero",
    title: "Resident Evil Zero",
    name: "HD Remaster",
    // What import-game-relations.ts names a folded remaster without a version title (R11)
    aliases: ["Remastered"],
    releases: [
      ...["ps3", "xbox-360", "ps4", "xbox-one"].map((platform) => ({ platform, moveFrom: "Standard", date: "2016-01-19" })),
      { platform: "switch", moveFrom: "Standard", date: "2019-05-21" },
    ],
  },
  // The script's dates for Resident Evil 5 and Revelations on later platforms, whose only Releases there are their
  // Remastered Editions' (IGDB #23215 and #150045). A games entry leaves another Edition's Release to that Edition
  {
    game: "resident-evil-5",
    title: "Resident Evil 5",
    name: "Remastered",
    releases: [{ platform: "ps4", date: "2016-06-28" }, { platform: "xbox-one", date: "2016-06-28" }, { platform: "switch", date: "2019-10-29" }],
  },
  {
    game: "resident-evil-revelations",
    title: "Resident Evil: Revelations",
    name: "Remastered",
    releases: [
      ...["wii-u", "ps3", "xbox-360"].map((platform) => ({ platform, date: "2013-05-21" })),
      ...["ps4", "xbox-one"].map((platform) => ({ platform, date: "2017-08-29" })),
      { platform: "switch", date: "2017-11-28" },
    ],
  },
  {
    game: "resident-evil-5",
    title: "Resident Evil 5",
    name: "Gold Edition",
    cover: { igdbSlugs: ["resident-evil-5-gold-edition"] },
    releases: [{ platform: "ps3", date: "2010-03-09" }, { platform: "xbox-360", date: "2010-03-09" }],
  },
  // The Switch 2 Release from import-re-remakes-switch2.ts, which names its cover
  {
    game: "resident-evil-4-2023",
    igdbId: 132181,
    title: "Resident Evil 4",
    name: "Gold Edition",
    cover: { igdbSlugs: ["resident-evil-4-gold-edition", "resident-evil-4-remake-gold-edition"] },
    releases: [
      ...["ps4", "ps5", "xbox-series"].map((platform) => ({ platform, date: "2024-02-09" })),
      {
        platform: "switch-2",
        igdbId: 132181,
        moveFrom: "Standard",
        date: "2026-10-16",
        cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cocveq.jpg" },
      },
    ],
  },
  // import-resident-evil-pass.ts' "HD Remaster" version of the Resident Evil family is the IGDB game #8254, a remaster
  // of the 2002 remake (R27): an Edition of resident-evil--1 #24869, with the script's dates. The Origins Collection's
  // pieces fold #8254 in under it when the import kept it apart
  {
    game: "resident-evil-1",
    igdbId: 24869,
    title: "Resident Evil",
    name: "HD Remaster",
    // What import-game-relations.ts names a folded remaster without a version title (R11)
    aliases: ["Remastered"],
    releases: [
      ...["ps3", "xbox-360", "ps4", "xbox-one"].map((platform) => ({ platform, igdbId: 8254, date: "2015-01-20" })),
      { platform: "switch", igdbId: 8254, date: "2019-05-21" },
    ],
  },
  // import-re-remakes-switch2.ts: RE2 on Switch 2 is the Deluxe Edition only
  {
    game: "resident-evil-2-2019",
    igdbId: 19686,
    title: "Resident Evil 2",
    name: "Deluxe Edition",
    releases: [
      {
        platform: "switch-2",
        igdbId: 19686,
        moveFrom: "Standard",
        date: "2026-10-16",
        cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cocvic.jpg" },
      },
    ],
  },
  // fix-resident-evil-dates-and-versions.ts: on Switch 2 RE7 and Village are the Gold Edition (the script relinked
  // Village's from Standard and says that one includes Winters' Expansion and the Trauma Pack); fix-re-gold-covers.ts
  // gave them the Gold Edition art (the same IGDB slugs)
  {
    game: "resident-evil-7-biohazard",
    igdbId: 19562,
    title: "Resident Evil 7: Biohazard",
    name: "Gold Edition",
    cover: { igdbSlugs: ["resident-evil-7-biohazard-gold-edition"] },
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2026-02-27" }],
  },
  {
    game: "resident-evil-village",
    igdbId: 55163,
    title: "Resident Evil Village",
    name: "Gold Edition",
    cover: { igdbSlugs: ["resident-evil-village-gold-edition"] },
    releases: [{ platform: "switch-2", moveFrom: "Standard", date: "2026-02-27" }],
    includedDlcs: ["Winters' Expansion", "Trauma Pack"],
  },

  // import-alone-in-the-dark-pass.ts: the enhanced PS3 release, the PS3 row's only version
  {
    game: "alone-in-the-dark-2008",
    igdbId: 1958,
    title: "Alone in the Dark",
    name: "Inferno",
    description: "Enhanced PS3 release of Alone in the Dark (2008) with reworked controls and driving sequences.",
    cover: { igdbSlugs: ["alone-in-the-dark-inferno"] },
    releases: [{ platform: "ps3", moveFrom: "Standard", date: "2008-11-18" }],
  },

  // import-tmnt-shredders-revenge-editions.ts: the one content edition (the DLC on the cartridge or disc). Its
  // Signature, Classic, Radical and Anniversary Classic Editions only add physical extras: Product variants
  {
    game: "teenage-mutant-ninja-turtles-shredders-revenge",
    title: "Teenage Mutant Ninja Turtles: Shredder's Revenge",
    name: "Anniversary Edition",
    description: "Merge Games physical (2023-11-17) with the Dimension Shellshock DLC included on cartridge/disc.",
    cover: { igdbSlugs: ["teenage-mutant-ninja-turtles-shredders-revenge-anniversary-edition", "tmnt-shredders-revenge-anniversary-edition"] },
    releases: ["switch", "ps4", "ps5"].map((platform) => ({ platform, date: "2023-11-17" })),
    includedDlcs: ["Dimension Shellshock"],
  },

  // import-the-thing.ts: the 2024 remaster, which the script gave its own family for its distinct title
  {
    game: "the-thing-2002",
    igdbId: 6199,
    title: "The Thing",
    name: "Remastered",
    releases: ["ps4", "ps5", "xbox-one", "xbox-series", "switch", "steam"].map((platform) => ({ platform, moveFrom: "Standard", date: "2024-12-05" })),
    note: "was its own family, The Thing: Remastered",
  },

  // fix-batman-platforms.ts: the Wii U Armored Edition (NA), its own version with its art
  {
    game: "batman-arkham-city",
    title: "Batman: Arkham City",
    name: "Armored Edition",
    cover: { igdbSlugs: ["batman-arkham-city-armored-edition"] },
    releases: [{ platform: "wii-u", moveFrom: "Standard", dates: { NORTH_AMERICA: "2012-11-18" } }],
  },
  // fix-batman-pc-lastgen.ts: the digital-only port of the Vita and 3DS game, NA
  {
    game: "batman-arkham-origins-blackgate",
    title: "Batman: Arkham Origins Blackgate",
    name: "Deluxe Edition",
    cover: { igdbSlugs: ["batman-arkham-origins-blackgate-deluxe-edition", "batman-arkham-origins-blackgate-the-deluxe-edition"] },
    releases: ["ps3", "xbox-360", "wii-u", "steam"].map((platform) => ({ platform, moveFrom: "Standard", dates: { NORTH_AMERICA: "2014-04-01" } })),
  },

  // import-2025-2026-wave.ts: Final Fantasy VII Remake's later Releases, which had only this version
  {
    game: "final-fantasy-vii-remake",
    title: "Final Fantasy VII Remake",
    name: "Intergrade",
    releases: [
      { platform: "ps5", moveFrom: "Standard", date: "2021-06-10" },
      { platform: "steam", moveFrom: "Standard", date: "2021-12-16" },
      { platform: "switch-2", moveFrom: "Standard", date: "2026-01-22" },
      { platform: "xbox-series", moveFrom: "Standard", date: "2026-01-22" },
    ],
  },
];

/**
 * IGDB versions that only add physical extras under a name PHYSICAL_EXTRAS_EDITION (scripts/lib/catalog-import.ts) doesn't
 * catch, by IGDB id (R43). import-game-relations.ts lists them in the extras CSV for Products, as a version child or as a
 * remaster or port, and never makes them an Edition. The note is the evidence (IGDB and the publisher, fetched 2026-12-09).
 */
export interface PhysicalExtras {
  game: string;
  igdbId: number;
  name: string;
  note: string;
}

export const physicalExtras: PhysicalExtras[] = [
  {
    game: "marvel-cosmic-invasion",
    igdbId: 432125,
    name: "Marvel Cosmic Invasion: Deluxe Edition",
    note: "IGDB: a steelbook, sticker sheet, poster and art cards in a deluxe box; Dotemu's physical editions announcement (Gematsu, 2025-11): the game plus those items, no added content",
  },
  {
    game: "the-thing-2002",
    igdbId: 383010,
    name: "The Thing: Remastered - Deluxe Edition",
    note: "Nightdive Studios' press release (2025-02-19): the game plus a Deluxe box, steelbook, poster, Captain Blake ID card replica and sew-on patches",
  },
  {
    game: "the-legend-of-zelda-links-awakening-1",
    igdbId: 136334,
    name: "The Legend of Zelda: Link's Awakening - Dreamer Edition",
    note: "IGDB: the game and a soft-cover art book in a collector's box; Nintendo's E3 2019 announcement: the game and an art book",
  },
  {
    game: "the-legend-of-zelda-links-awakening-1",
    igdbId: 136899,
    name: "The Legend of Zelda: Link's Awakening - Artbook Set",
    note: "IGDB: the base game (region free) and a Japanese art book",
  },
];

export const releaseFixes: ReleaseFix[] = [
  // scripts/data/edition-platform-fixes-2026-10-07.json (applied by fix-edition-platforms.ts); titles from nextgen-editions-review-2026-10-07.csv
  { kind: "move", game: "astebros", igdbId: 250797, igdbSlug: "astebros", title: "Astebros", from: "ps5", to: "ps4", date: "2024-03-14", note: "PlayStation Store https://store.playstation.com/en-us/concept/10009343 sells CUSA45479 (PS4 only), released 2024-03-14" },
  { kind: "move", game: "kukoos-lost-pets", igdbId: 165463, igdbSlug: "kukoos-lost-pets", title: "Kukoos: Lost Pets", from: "ps5", to: "ps4", date: "2022-12-06", note: "PlayStation Store https://store.playstation.com/en-us/concept/10006108 sells CUSA36592 (PS4 only), released 2022-12-06" },
  { kind: "move", game: "ruff-ghanor", igdbId: 271605, igdbSlug: "ruff-ghanor", title: "Ruff Ghanor", from: "ps5", to: "ps4", date: "2024-02-25", note: "PlayStation Store https://store.playstation.com/en-us/concept/10005992 sells CUSA36207 (PS4 only), released 2024-02-25" },
  { kind: "move", game: "teravit", igdbId: 167863, igdbSlug: "teravit", title: "Teravit", from: "ps5", to: "ps4", date: "2024-06-06", note: "PlayStation Store https://store.playstation.com/en-us/concept/10003938 sells CUSA37429 (PS4 only), released 2024-06-06" },
  { kind: "move", game: "jump-challenge", igdbId: 185284, igdbSlug: "jump-challenge", title: "Jump Challenge!", from: "xbox-series", to: "xbox-one", date: "2022-09-14", note: "Microsoft Store 9PHWTTLDLC75 has no Optimized for Xbox Series X|S flag, released 2022-09-14" },
  { kind: "move", game: "zaxoid", igdbId: 392247, igdbSlug: "zaxoid", title: "Zaxoid", from: "xbox-series", to: "xbox-one", date: "2026-07-03", note: "Microsoft Store 9N16MXZ75D9P has no Optimized for Xbox Series X|S flag, released 2026-07-03" },
  // scripts/data/edition-platform-fixes-2026-10-08.json (applied by fix-edition-platforms.ts); titles from nextgen-editions-review-2026-10-07.csv
  { kind: "move", game: "dros", igdbId: 172216, igdbSlug: "dros", title: "Dros", from: "ps5", to: "ps4", date: "2025-04-30", note: "PS Store UP8203-CUSA50832_00-0183941669016891 platforms ['PS4™'] (PS4 only)" },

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
  // R33a audit: full scope. IGDB has #103054 on PS5 as a Next-Gen Optimization Patch Release; PlayStation Store concept 229601
  // sells only PS4 products (CUSA09311, the Ultimate Edition included)
  { kind: "remove", game: "assassins-creed-odyssey", igdbId: 103054, platform: "ps5", note: "IGDB patch Aug 24, 2021" },
  { kind: "remove", game: "assassins-creed-origins", igdbId: 28540, platform: "ps5", note: "IGDB patch Jun 02, 2022" },
  { kind: "remove", game: "assassins-creed-syndicate", igdbId: 8263, platform: "ps5", note: "IGDB patch Nov 18, 2024" },
  { kind: "remove", game: "call-of-duty-modern-warfare", igdbId: 119177, platform: "ps5", note: "IGDB patch Jun 17, 2021" },
  // R33a audit: Standard only. Days Gone on PS5 is IGDB's Next-Gen Optimization Patch and PlayStation Store's PS4 product
  // (CUSA08966); Days Gone Remastered (#331206, PS5 2025-04-25) is a PS5 product (PPSA28180) with its own Edition
  { kind: "remove", game: "days-gone", igdbId: 19561, platform: "ps5", editions: ["Standard"], note: "IGDB patch Nov 12, 2020" },
  { kind: "remove", game: "dreams", igdbId: 11155, platform: "ps5", note: "IGDB patch Jul 08, 2021" },
  { kind: "remove", game: "far-cry-5", igdbId: 28552, platform: "ps5", note: "IGDB patch Mar 16, 2023" },
  { kind: "remove", game: "far-cry-new-dawn", igdbId: 113111, platform: "ps5", note: "IGDB patch Feb 03, 2025" },
  { kind: "remove", game: "far-cry-primal", igdbId: 13182, platform: "ps5", note: "IGDB patch Jan 21, 2026" },
  { kind: "remove", game: "for-honor", igdbId: 11162, platform: "ps5", note: "IGDB patch Nov 12, 2020" },
  { kind: "remove", game: "generation-zero", igdbId: 65445, platform: "ps5", note: "IGDB patch Feb 13, 2024" },
  { kind: "remove", game: "kingdom-come-deliverance", igdbId: 4843, platform: "ps5", note: "IGDB patch Feb 13, 2026" },
  { kind: "remove", game: "psychonauts-2", igdbId: 14741, platform: "ps5", note: "IGDB patch Nov 03, 2021" },
  // R33a audit: full scope. IGDB has #105049 on PS5 as a patch; PlayStation Store concept 231129 sells only PS4 products
  // (CUSA10507, the Complete Edition bundle included)
  { kind: "remove", game: "remnant-from-the-ashes", igdbId: 105049, platform: "ps5", note: "IGDB patch May 13, 2021" },
  { kind: "remove", game: "rocket-league", igdbId: 11198, platform: "ps5", note: "IGDB patch Aug 24, 2021" },
  { kind: "remove", game: "shadow-of-the-tomb-raider", igdbId: 37777, platform: "ps5", note: "IGDB patch Jul 23, 2021" },
  { kind: "remove", game: "sniper-elite-4", igdbId: 18366, platform: "ps5", note: "IGDB patch Jul 23, 2021" },
  { kind: "remove", game: "star-wars-squadrons", igdbId: 134706, platform: "ps5", note: "IGDB patch Nov 25, 2020" },
  { kind: "remove", game: "tom-clancys-ghost-recon-breakpoint", igdbId: 118218, platform: "ps5", note: "IGDB patch Nov 16, 2020" },
  { kind: "remove", game: "war-thunder", igdbId: 2165, platform: "ps5", note: "IGDB patch Nov 12, 2020; Unverified: I recall native current-gen versions; IGDB may be wrong here" },
  { kind: "remove", game: "a-hat-in-time", igdbId: 6705, platform: "xbox-series", note: "IGDB patch Mar 31, 2021" },
  { kind: "remove", game: "access-denied-escape", igdbId: 240807, platform: "xbox-series", note: "IGDB patch Nov 15, 2024" },
  // R33a audit: full scope. Microsoft's catalog has the game (BW9TWC8L4JCS) and its Ultimate Edition (BRQGNR1PZHP4)
  // optimized for Xbox One only, compatible with Series X|S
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
  // R33a audit: full scope. Microsoft's catalog has the game (9PBHXGWZTS2N) and its Complete Edition (9PC09KXKZS1B) optimized
  // for Xbox One only, compatible with Series X|S
  { kind: "remove", game: "remnant-from-the-ashes", igdbId: 105049, platform: "xbox-series", note: "IGDB patch May 13, 2021" },
  { kind: "remove", game: "rocket-league", igdbId: 11198, platform: "xbox-series", note: "IGDB patch Dec 08, 2020" },
  { kind: "remove", game: "shadow-of-the-tomb-raider", igdbId: 37777, platform: "xbox-series", note: "IGDB patch Jul 23, 2021" },
  // sniper-elite-5 / xbox-series: dropped (R33a). A native release: Microsoft's catalog has Sniper Elite 5 (9PP8Q82H79LC), its
  // Deluxe (9P8LMSMZ7KH0) and Complete (9NX6FB6V0L2N) Editions optimized for Xbox Series X|S, and IGDB has the Complete
  // Edition (#263228) as a Series X|S Full Release; its Standard Release is an editions entry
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
  // R33a audit: Standard only. The Special Edition (#258257, PS5 2023-10-27) is Numskull Games' physical release, sold as a
  // PlayStation 5 product at retail (GameStop, Target); PlayStation Store concept 10006414 sells only the PS4 game (CUSA38315)
  { kind: "remove", game: "formula-retro-racing-world-tour", igdbId: 219322, platform: "ps5", editions: ["Standard"], note: "store sells the last-gen version only, which the family already has (PS Store platforms ['PS4'] products ['CUSA'])" },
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

  // import-donkey-kong-pass.ts and import-kirby-pass.ts: cancelled games the old catalog had seeded as real. The Kirby pass
  // also dropped "Kirby's Air Ride" (an empty duplicate of Kirby Air Ride, no Releases) and "Untitled Kirby Game"
  // (a placeholder with no platform named)
  { kind: "remove", game: "donkey-kong-racing", title: "Donkey Kong Racing", platform: "gamecube", note: "cancelled" },
  { kind: "remove", game: "diddy-kong-pilot", title: "Diddy Kong Pilot", platform: "gba", note: "cancelled" },
  { kind: "remove", game: "donkey-kong-coconut-crackers", title: "Donkey Kong: Coconut Crackers", platform: "gba", note: "cancelled" },
  { kind: "remove", game: "kid-kirby", title: "Kid Kirby", platform: "snes", note: "cancelled" },
  { kind: "remove", game: "kirby-bowl-64", title: "Kirby Bowl 64", platform: "n64", note: "cancelled" },
  // fix-final-fantasy-series.ts
  { kind: "remove", game: "final-fantasy-xiii-2", title: "Final Fantasy XIII-2", platform: "xbox-one", note: "backward compatibility only; the game is on Xbox 360 and PS3 (games)" },
  { kind: "remove", game: "final-fantasy-xv", title: "Final Fantasy XV", platform: "switch", note: "never shipped on Switch" },

  // Task 6c. import-castlevania-pass.ts and import-horror-passes.ts deleted these families; the platform is the one each
  // was announced for (Silent Hills on PS4, Silent Hill DS by its name, Resurrection on Dreamcast)
  { kind: "remove", game: "castlevania-resurrection", title: "Castlevania: Resurrection", platform: "dreamcast", note: "cancelled" },
  { kind: "remove", game: "silent-hills", title: "Silent Hills", platform: "ps4", note: "cancelled in 2015" },
  { kind: "remove", game: "silent-hill-ds", title: "Silent Hill DS", platform: "nds", note: "never existed" },
  // import-horror-passes.ts moved this seeded row to Xbox 360 (games adds that and the PS3 Release)
  { kind: "remove", game: "dead-space-3", title: "Dead Space 3", platform: "xbox-one", note: "never shipped on Xbox One" },
  // import-tmnt-shredders-revenge-editions.ts removed the Xbox Series Release as "backward compatibility only, no native
  // release". Dropped (R33a): Microsoft's catalog has the game (9NS3673HVH41) and its Ultimate Edition (9NPCKJHS6BPB)
  // optimized for Xbox Series X|S, and IGDB has #144465 on Series X|S 2022-06-16 with no patch status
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
  // 11c (R43): its Deluxe Edition only adds physical extras, so the Switch 2 game is Standard's. IGDB #337035 lists Switch 2 2025-12-01, worldwide
  { game: "marvel-cosmic-invasion", igdbId: 337035, title: "Marvel Cosmic Invasion", decision: "added", name: "Standard", date: "2025-12-01", note: "https://www.nintendo.com/us/store/products/marvel-cosmic-invasion-switch-2/" },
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

// R26: a compilation is sold as a disc or cartridge by platform; Steam (a pc storefront) and the Wii U eShop sell it
// as a download
const CARTRIDGE_PLATFORMS = new Set(["switch", "3ds", "nds", "gba"]);
const physical = (platform: string, more: Partial<CompilationProduct> = {}): CompilationProduct => ({
  platform,
  format: CARTRIDGE_PLATFORMS.has(platform) ? "CARTRIDGE" : "DISC",
  ...more,
});
const steam = (more: Partial<CompilationProduct> = {}): CompilationProduct => ({ platform: "pc", format: "DIGITAL", storefront: "Steam", ...more });

export const compilations: CuratedCompilation[] = [
  // The old scripts' COLLECTION bundles, one Product per platform and region (R26). A region only where the script
  // names one; dates as the script has them, or IGDB's first release date where the script took it from IGDB (no
  // `date`). igdbSlugs: the slug the script looked up, or, marked "derived", the IGDB slug of the name it searched
  // for. Members of remaster collections are on the compilation's platform (R24); `only` marks the script's
  // carriers, sold only inside it. Retro collections of emulated originals hold the original Releases (R24a):
  // platforms marked "public" come from the games' own release history, not from the script. `pieces` are the IGDB
  // games R18a took out of the merges (ambiguous-families-2026-10-06.csv)

  // import-ace-attorney-pass.ts (bundles, members, dates, platforms) and fix-ace-attorney-carriers.ts (carriers: PW
  // trilogy on 3DS 2014-04-17 JP and on Switch, PS4, Xbox One and Steam 2019-04-09; the Apollo trilogy and Miles
  // Edgeworth on Switch, PS4, Xbox One and Steam; the Great Ace Attorney games on Steam). Both searched IGDB by name
  {
    name: "Phoenix Wright: Ace Attorney Trilogy",
    igdbSlugs: ["phoenix-wright-ace-attorney-trilogy"], // derived
    date: "2014-04-17",
    members: [
      { game: "phoenix-wright-ace-attorney", igdbId: 1426, pieces: [221285], only: ["3ds", "switch", "ps4", "xbox-one", "pc"] },
      { game: "phoenix-wright-ace-attorney-justice-for-all", igdbId: 1427, only: ["3ds", "switch", "ps4", "xbox-one", "pc"] },
      { game: "phoenix-wright-ace-attorney-trials-and-tribulations", igdbId: 1428, pieces: [221287], only: ["3ds", "switch", "ps4", "xbox-one", "pc"] },
    ],
    products: [
      physical("3ds", { region: "JAPAN" }),
      ...["switch", "ps4", "xbox-one"].map((platform) => physical(platform, { date: "2019-04-09" })),
      steam({ date: "2019-04-09" }),
    ],
    note: "JP 3DS 2014-04-17, then the 2019 console wave",
  },
  {
    name: "Apollo Justice: Ace Attorney Trilogy",
    igdbSlugs: ["apollo-justice-ace-attorney-trilogy"], // derived
    date: "2024-01-25",
    members: [
      { game: "apollo-justice-ace-attorney", igdbId: 1429, pieces: [253010], only: ["switch", "ps4", "xbox-one", "pc"] },
      { game: "phoenix-wright-ace-attorney-dual-destinies", igdbId: 1432, pieces: [253012], only: ["switch", "ps4", "xbox-one", "pc"] },
      { game: "phoenix-wright-ace-attorney-spirit-of-justice", igdbId: 12077, pieces: [253014], only: ["switch", "ps4", "xbox-one", "pc"] },
    ],
    products: [physical("switch"), physical("ps4"), physical("xbox-one"), steam()],
    note: "created by import-ace-attorney-pass.ts",
  },
  {
    name: "Ace Attorney Investigations Collection",
    igdbSlugs: ["ace-attorney-investigations-collection"], // derived
    date: "2024-09-06",
    members: [
      { game: "ace-attorney-investigations-miles-edgeworth", igdbId: 1430, pieces: [384241], only: ["switch", "ps4", "xbox-one", "pc"] },
      // No carrier in the script. 11b: its games entry makes it, with Releases only inside this compilation
      { game: "ace-attorney-investigations-2-prosecutors-gambit", igdbId: 84972, only: ["switch", "ps4", "xbox-one", "pc"] },
    ],
    products: [physical("switch"), physical("ps4"), physical("xbox-one"), steam()],
    note: "created by import-ace-attorney-pass.ts",
  },
  {
    name: "The Great Ace Attorney Chronicles",
    igdbSlugs: ["the-great-ace-attorney-chronicles"], // derived
    date: "2021-07-27",
    members: [
      { game: "the-great-ace-attorney-adventures", title: "The Great Ace Attorney: Adventures", only: ["pc"] },
      { game: "the-great-ace-attorney-2-resolve", igdbId: 146081, only: ["pc"] },
    ],
    products: [physical("switch"), physical("ps4"), steam()],
    note: "a compilation family import-ace-attorney-pass.ts turned into a bundle",
  },
  // After the trilogies, whose entries fold and date these Releases. The Xbox Series package holds the Xbox One games
  {
    name: "Ace Attorney Anthology",
    igdbSlugs: ["ace-attorney-anthology"], // derived
    date: "2024-06-06",
    members: [
      { game: "phoenix-wright-ace-attorney", igdbId: 1426 },
      { game: "phoenix-wright-ace-attorney-justice-for-all", igdbId: 1427 },
      { game: "phoenix-wright-ace-attorney-trials-and-tribulations", igdbId: 1428 },
      { game: "apollo-justice-ace-attorney", igdbId: 1429 },
      { game: "phoenix-wright-ace-attorney-dual-destinies", igdbId: 1432 },
      { game: "phoenix-wright-ace-attorney-spirit-of-justice", igdbId: 12077 },
    ],
    products: [physical("switch"), physical("ps4"), physical("xbox-one"), physical("xbox-series", { releasesOn: "xbox-one" }), steam()],
    note: "2024 physical, both trilogies",
  },

  // import-castlevania-collections.ts (IGDB slugs, platforms, members; name, cover and date from IGDB) and
  // import-missing-castlevania.ts (CV3 on NES, Super Castlevania IV on SNES, the Famicom Kid Dracula, linked to the
  // Anniversary Collection)
  {
    name: "Castlevania Anniversary Collection",
    igdbSlugs: ["castlevania-anniversary-collection"],
    members: [
      { game: "castlevania", igdbId: 1114, platform: "nes" }, // public
      { game: "castlevania-ii-simon-s-quest", title: "Castlevania II: Simon's Quest", platform: "nes" }, // public
      { game: "castlevania-iii-dracula-s-curse", title: "Castlevania III: Dracula's Curse", platform: "nes" },
      { game: "super-castlevania-iv", igdbId: 1124, platform: "snes" },
      { game: "castlevania-the-adventure", igdbId: 1118, platform: "game-boy" }, // public
      { game: "castlevania-ii-belmont-s-revenge", title: "Castlevania II: Belmont's Revenge", platform: "game-boy" }, // public
      { game: "castlevania-bloodlines", title: "Castlevania: Bloodlines", platform: "genesis" }, // public
      // The Famicom Kid Dracula (kid-dracula--1), not the Game Boy one
      { game: "kid-dracula-1", title: "Kid Dracula", platform: "nes" },
    ],
    products: [physical("switch"), physical("ps4"), physical("xbox-one")],
    note: "retro collection",
  },
  {
    name: "Castlevania Advance Collection",
    igdbSlugs: ["castlevania-advance-collection"],
    members: [
      { game: "castlevania-circle-of-the-moon", title: "Castlevania: Circle of the Moon", platform: "gba" }, // public
      { game: "castlevania-harmony-of-dissonance", title: "Castlevania: Harmony of Dissonance", platform: "gba" }, // public
      { game: "castlevania-aria-of-sorrow", title: "Castlevania: Aria of Sorrow", platform: "gba" }, // public
      // The script names "Castlevania: Rondo of Blood" with the comment "Dracula X": the SNES game, its own Game now
      { game: "castlevania-dracula-x", igdbId: 16476, platform: "snes" }, // public
    ],
    products: [physical("switch"), physical("ps4"), physical("xbox-one")],
    note: "retro collection",
  },
  {
    name: "Castlevania Dominus Collection",
    igdbSlugs: ["castlevania-dominus-collection"],
    members: [
      { game: "castlevania-dawn-of-sorrow", igdbId: 1136, platform: "nds" }, // public
      { game: "castlevania-portrait-of-ruin", title: "Castlevania: Portrait of Ruin", platform: "nds" }, // public
      { game: "castlevania-order-of-ecclesia", title: "Castlevania: Order of Ecclesia", platform: "nds" }, // public
    ],
    products: [physical("switch"), physical("ps5"), physical("xbox-series")],
    note: "retro collection; no PS4, next-gen only",
  },
  // import-castlevania-requiem.ts: PS4, its IGDB slug (name, cover and date from IGDB)
  {
    name: "Castlevania Requiem: Symphony of the Night & Rondo of Blood",
    igdbSlugs: ["castlevania-requiem-symphony-of-the-night-and-rondo-of-blood"],
    members: [
      { game: "castlevania-symphony-of-the-night", igdbId: 1128, platform: "ps1" }, // public
      { game: "castlevania-rondo-of-blood", title: "Castlevania: Rondo of Blood", platform: "turbografx-16" }, // public
    ],
    products: [physical("ps4")],
    note: "retro collection",
  },
  // import-castlevania-pass.ts: "the PSP entry [of Rondo of Blood] is Dracula X Chronicles", and Symphony of the
  // Night's PSP Release is "in DXC, 2007-10-23". Not a remake there, so no Game of its own (R27); no IGDB entry named
  // and none removed
  {
    name: "Castlevania: The Dracula X Chronicles",
    date: "2007-10-23",
    members: [
      { game: "castlevania-rondo-of-blood", title: "Castlevania: Rondo of Blood" },
      { game: "castlevania-symphony-of-the-night", igdbId: 1128 },
    ],
    products: [physical("psp")],
    note: "Rondo of Blood's PSP Release, with Symphony of the Night inside",
  },

  // import-kirby-pass.ts (bundle-only: no member Releases on Wii). Dream Land 2 and Super Star are the families it
  // created (Game Boy, SNES), Dream Land 3 and Kirby 64 the Releases it dated (SNES, N64)
  {
    name: "Kirby's Dream Collection: Special Edition",
    igdbSlugs: ["kirbys-dream-collection-special-edition"], // IGDB #84168 (11b, fetched 2026-12-09)
    date: "2012-09-16",
    members: [
      { game: "kirby-s-dream-land", title: "Kirby's Dream Land", platform: "game-boy" }, // public
      { game: "kirby-s-adventure", title: "Kirby's Adventure", platform: "nes" }, // public
      { game: "kirby-s-dream-land-2", title: "Kirby's Dream Land 2", platform: "game-boy" },
      { game: "kirby-super-star", igdbId: 3719, platform: "snes" },
      { game: "kirby-s-dream-land-3", title: "Kirby's Dream Land 3", platform: "snes" },
      { game: "kirby-64-the-crystal-shards", title: "Kirby 64: The Crystal Shards", platform: "n64" },
    ],
    products: [physical("wii")],
    note: "retro collection",
  },

  // import-lunar-remastered.ts (platforms, IGDB slug; name, cover and date from IGDB) and import-lunar-games.ts (the
  // members' IGDB slugs). The script linked every family with "Lunar" in its title; the collection holds the two
  // Complete games (R27)
  {
    name: "Lunar Remastered Collection",
    igdbSlugs: ["lunar-remastered-collection"],
    // 11b: the members by IGDB id (their games entries make them). IGDB has the collection (#317623) on Switch, PS4, Xbox One and
    // PC, 2025-04-18 (fetched 2026-12-09): the PS5 and Xbox Series packages the script listed would have made backward
    // compatibility Releases, so Steam takes their place
    members: [
      { game: "lunar-silver-star-story-complete", igdbId: 13905, edition: "Remastered" },
      { game: "lunar-2-eternal-blue-complete", igdbId: 44998, edition: "Remastered" },
    ],
    products: [...["switch", "ps4", "xbox-one"].map((platform) => physical(platform)), steam()],
    note: "remaster collection",
  },
  // import-suikoden-remaster.ts: the members by IGDB slug (ids from release-dates-2026-10-06.json), the bundle by IGDB
  // name search (name, cover and date from IGDB); its fallback slug was suikoden-i-ii-hd-remaster
  {
    name: "Suikoden I & II HD Remaster: Gate Rune and Dunan Unification Wars",
    igdbSlugs: ["suikoden-i-and-ii-hd-remaster-gate-rune-and-dunan-unification-wars", "suikoden-i-ii-hd-remaster"], // derived
    members: [
      { game: "suikoden", igdbId: 1447 },
      { game: "suikoden-ii", igdbId: 1454 },
    ],
    products: ["switch", "ps5", "ps4", "xbox-series", "xbox-one"].map((platform) => physical(platform)),
    note: "remaster collection",
  },

  // import-mario-galaxy-collection.ts and import-mario-3d-world-bowsers-fury.ts: Switch carriers with the compilation's
  // box art (Bowser's Fury had its own Switch family)
  // 11c: its members are the 2025 remasters (IGDB #366899 and #366900, fetched 2026-12-09, in bundle #366878), each its
  // Game's Remastered Edition. Galaxy's Standard Switch Release is the Super Mario 3D All-Stars port (#229246, bundle #138225)
  {
    name: "Super Mario Galaxy + Super Mario Galaxy 2",
    igdbSlugs: ["super-mario-galaxy-plus-super-mario-galaxy-2"],
    date: "2025-10-02",
    members: [
      { game: "super-mario-galaxy", igdbId: 1077, edition: "Remastered", only: ["switch"] },
      { game: "super-mario-galaxy-2", igdbId: 1078, edition: "Remastered", pieces: [366900], only: ["switch"] },
    ],
    products: [physical("switch")],
    note: "neither game is sold alone on Switch",
  },
  {
    name: "Super Mario 3D World + Bowser's Fury",
    igdbSlugs: ["super-mario-3d-world-plus-bowsers-fury"],
    date: "2021-02-12",
    members: [
      { game: "super-mario-3d-world", igdbId: 2180, pieces: [229339], only: ["switch"] },
      { game: "bowser-s-fury", title: "Bowser's Fury" },
    ],
    products: [physical("switch")],
    note: "3D World is sold on Switch only in the compilation",
  },
  // import-metroid-full-pass.ts: Wii retail 2009-08-24 and Wii U eShop 2015-01-29, with compilation-only Prime and
  // Prime 2 on both and Prime 3 on Wii U, carrying the Trilogy's cover. The Wii Prime and Prime 2 pieces are the
  // non-western #134257 and #134258 (ambiguous-families-2026-10-06.csv)
  {
    name: "Metroid Prime Trilogy",
    igdbSlugs: ["metroid-prime-trilogy"],
    date: "2009-08-24",
    members: [
      { game: "metroid-prime", igdbId: 1105, pieces: [134257], only: ["wii", "wii-u"] },
      { game: "metroid-prime-2-echoes", igdbId: 1108, pieces: [134258], only: ["wii", "wii-u"] },
      { game: "metroid-prime-3-corruption", title: "Metroid Prime 3: Corruption", only: ["wii-u"] },
    ],
    products: [physical("wii"), { platform: "wii-u", format: "DIGITAL", storefront: "Nintendo eShop", date: "2015-01-29" }],
    note: "Prime 3 is sold alone on Wii",
  },

  // fix-batman-platforms.ts: the Trilogy's Switch Releases "only shipped via the Trilogy" (dated 2023-12-01, its box
  // art as their cover) and Return to Arkham's PS4 and Xbox One carriers (NA 2016-10-18, its box art)
  {
    name: "Batman: Arkham Trilogy",
    igdbSlugs: ["batman-arkham-trilogy"],
    date: "2023-12-01",
    members: [
      { game: "batman-arkham-asylum", title: "Batman: Arkham Asylum", only: ["switch"] },
      { game: "batman-arkham-city", title: "Batman: Arkham City", only: ["switch"] },
      { game: "batman-arkham-knight", title: "Batman: Arkham Knight", only: ["switch"] },
    ],
    products: [physical("switch")],
    note: "Includes Batman: Arkham Asylum, Batman: Arkham City, and Batman: Arkham Knight, plus all DLC, on Nintendo Switch.",
  },
  {
    name: "Batman: Return to Arkham",
    igdbSlugs: ["batman-return-to-arkham"],
    date: "2016-10-18",
    members: [
      { game: "batman-arkham-asylum", title: "Batman: Arkham Asylum", only: ["ps4", "xbox-one"] },
      { game: "batman-arkham-city", title: "Batman: Arkham City", only: ["ps4", "xbox-one"] },
    ],
    products: [physical("ps4", { region: "NORTH_AMERICA" }), physical("xbox-one", { region: "NORTH_AMERICA" })],
    note: "Remastered versions of Batman: Arkham Asylum and Batman: Arkham City, including all DLC, for PS4 and Xbox One.",
  },

  // import-resident-evil-pass.ts: RE and RE Zero on PS4 and Xbox One (their HD Remaster Editions; RE's is #8254, R27).
  // IGDB by name search (2016)
  {
    name: "Resident Evil Origins Collection",
    igdbSlugs: ["resident-evil-origins-collection"], // derived
    date: "2016-01-19",
    members: [
      { game: "resident-evil-1", igdbId: 24869, edition: "HD Remaster", pieces: [8254] },
      { game: "resident-evil-zero", title: "Resident Evil Zero", edition: "HD Remaster" },
    ],
    products: [physical("ps4"), physical("xbox-one")],
    note: "both games are sold alone too",
  },
  // import-horror-passes.ts: the Triple Pack and the Chronicles HD Collection (bundles over existing families, IGDB by
  // name search), and the Silent Hill HD Collection with compilation-only SH2 and SH3 on PS3 and Xbox 360. RE4's
  // later ports are the IGDB game #20065 (R27: under RE4's Standard)
  {
    name: "Resident Evil Triple Pack",
    igdbSlugs: ["resident-evil-triple-pack"], // derived
    date: "2019-10-29",
    members: [
      { game: "resident-evil-4", igdbId: 974, pieces: [20065] },
      { game: "resident-evil-5", title: "Resident Evil 5" },
      { game: "resident-evil-6", title: "Resident Evil 6" },
    ],
    products: [physical("switch")],
    note: "RE4 on Switch is sold alone too (2019-05-21)",
  },
  {
    name: "Resident Evil: Chronicles HD Collection",
    igdbSlugs: ["resident-evil-chronicles-hd-collection"], // derived
    date: "2012-06-26",
    members: [
      { game: "resident-evil-the-umbrella-chronicles", igdbId: 975 },
      { game: "resident-evil-the-darkside-chronicles", igdbId: 497 },
    ],
    products: [physical("ps3")],
    note: "remaster collection",
  },
  {
    name: "Silent Hill HD Collection",
    igdbSlugs: ["silent-hill-hd-collection"], // derived
    date: "2012-03-20",
    members: [
      { game: "silent-hill-2", igdbId: 481, pieces: [222485], only: ["ps3", "xbox-360"] },
      { game: "silent-hill-3", igdbId: 482, pieces: [222486], only: ["ps3", "xbox-360"] },
    ],
    products: [physical("ps3"), physical("xbox-360")],
    note: "SH2 and SH3 are sold on PS3 and Xbox 360 only in the collection",
  },

  // import-metal-slug-pass.ts: Wii, PSP, PS2 and PS4, 2006-12-14, MS1 to 6 and X (bundle-only). The script gives MS1
  // to 5 and X their Neo Geo originals; Metal Slug 6's original is an arcade board, so its PS2 port
  {
    name: "Metal Slug Anthology",
    igdbSlugs: ["metal-slug-anthology"], // derived
    date: "2006-12-14",
    members: [
      { game: "metal-slug", igdbId: 1404, platform: "neo-geo" },
      { game: "metal-slug-2", igdbId: 1407, platform: "neo-geo" },
      { game: "metal-slug-x", igdbId: 18840, platform: "neo-geo" },
      { game: "metal-slug-3", igdbId: 1408, platform: "neo-geo" },
      { game: "metal-slug-4", igdbId: 1409, platform: "neo-geo" },
      { game: "metal-slug-5", igdbId: 1410, platform: "neo-geo" },
      // 11b: in the West only inside the Anthology, so a Release on each of its platforms (R24), not the Japan-only PS2 port
      { game: "metal-slug-6", igdbId: 1411, only: ["wii", "psp", "ps2", "ps4"] },
    ],
    products: ["wii", "psp", "ps2", "ps4"].map((platform) => physical(platform)),
    note: "retro collection",
  },

  // import-cowabunga-collection.ts: bundle-only ("no per-family Games on the modern platforms"); it made TMNT and TMNT
  // II: The Arcade Game on NES and Turtles in Time on SNES, and added Tournament Fighters on NES and Genesis
  {
    name: "Teenage Mutant Ninja Turtles: The Cowabunga Collection",
    igdbSlugs: ["teenage-mutant-ninja-turtles-the-cowabunga-collection"], // derived
    date: "2022-08-30",
    members: [
      { game: "teenage-mutant-ninja-turtles-nes", igdbId: 322537, platform: "nes" },
      { game: "teenage-mutant-ninja-turtles-ii-the-arcade-game", igdbId: 3816, platform: "nes" },
      { game: "teenage-mutant-ninja-turtles-iii-the-manhattan-project", title: "Teenage Mutant Ninja Turtles III: The Manhattan Project", platform: "nes" }, // public
      { game: "teenage-mutant-ninja-turtles-tournament-fighters-1", igdbId: 134079, platform: "snes" }, // public
      { game: "teenage-mutant-ninja-turtles-tournament-fighters-1", igdbId: 134079, platform: "nes" },
      { game: "teenage-mutant-ninja-turtles-tournament-fighters-1", igdbId: 134079, platform: "genesis" },
      { game: "tmnt-iv-turtles-in-time", igdbId: 14697, platform: "snes" },
      { game: "teenage-mutant-ninja-turtles-the-hyperstone-heist", title: "Teenage Mutant Ninja Turtles: The HyperStone Heist", platform: "genesis" }, // public
      { game: "teenage-mutant-ninja-turtles-fall-of-the-foot-clan", title: "Teenage Mutant Ninja Turtles: Fall of the Foot Clan", platform: "game-boy" }, // public
      { game: "teenage-mutant-ninja-turtles-ii-back-from-the-sewers", title: "Teenage Mutant Ninja Turtles II: Back from the Sewers", platform: "game-boy" }, // public
      { game: "teenage-mutant-ninja-turtles-iii-radical-rescue", title: "Teenage Mutant Ninja Turtles III: Radical Rescue", platform: "game-boy" }, // public
    ],
    products: [...["ps4", "ps5", "xbox-one", "xbox-series", "switch"].map((platform) => physical(platform)), steam()],
    note: "retro collection; the two arcade originals have no tracked platform",
  },

  // import-ff-collections-pixel-remasters.ts: the NA PS1 collections with their carriers (dated as the bundle), and
  // the physical I-VI Pixel Remaster Collection (PS4, Switch). FF IV's and Chrono Trigger's PS1 pieces are the
  // non-western #282725 and #263446. The members are the originals (R19, 11b): VI is #426, which IGDB names by its North
  // American SNES title, Final Fantasy III, until its games entry retitles it (R36); each Pixel Remaster is its original's
  // Pixel Remaster Edition
  {
    name: "Final Fantasy Anthology",
    igdbSlugs: ["final-fantasy-anthology"],
    date: "1999-09-30",
    members: [
      { game: "final-fantasy-v", igdbId: 419, pieces: [288349], only: ["ps1"] },
      { game: "final-fantasy-vi", igdbId: 426, pieces: [288348], only: ["ps1"] },
    ],
    products: [physical("ps1", { region: "NORTH_AMERICA" })],
    note: "FF V and VI",
  },
  {
    name: "Final Fantasy Chronicles",
    igdbSlugs: ["final-fantasy-chronicles"],
    date: "2001-06-29",
    members: [
      { game: "final-fantasy-iv-1", igdbId: 16587, pieces: [282725], only: ["ps1"] },
      { game: "chrono-trigger", igdbId: 1802, pieces: [263446], only: ["ps1"] },
    ],
    products: [physical("ps1", { region: "NORTH_AMERICA" })],
    note: "FF IV and Chrono Trigger",
  },
  {
    name: "Final Fantasy Origins",
    igdbSlugs: ["final-fantasy-origins"],
    date: "2003-04-08",
    members: [
      { game: "final-fantasy", igdbId: 385, pieces: [380632], only: ["ps1"] },
      { game: "final-fantasy-ii-1", igdbId: 16474, pieces: [380633], only: ["ps1"] },
    ],
    products: [physical("ps1", { region: "NORTH_AMERICA" })],
    note: "FF I and II",
  },
  // Not in Task 7's list; included by R27
  {
    name: "Final Fantasy I-VI Pixel Remaster Collection",
    igdbSlugs: ["final-fantasy-pixel-remaster-collection"], // IGDB #159253 (11b, fetched 2026-12-09)
    date: "2023-04-19",
    members: [
      { game: "final-fantasy", igdbId: 385, edition: "Pixel Remaster" },
      { game: "final-fantasy-ii-1", igdbId: 16474, edition: "Pixel Remaster" },
      { game: "final-fantasy-iii-1", igdbId: 77234, edition: "Pixel Remaster" },
      { game: "final-fantasy-iv-1", igdbId: 16587, edition: "Pixel Remaster" },
      { game: "final-fantasy-v", igdbId: 419, edition: "Pixel Remaster" },
      { game: "final-fantasy-vi", igdbId: 426, edition: "Pixel Remaster" },
    ],
    products: [physical("ps4"), physical("switch")],
    note: "the Pixel Remasters are sold alone too",
  },
  // R34: was a games entry. IGDB's bundle (#53070, fetched 2026-12-09) holds the three Definitive Editions, on Switch, PS4,
  // PS5, Xbox One, Xbox Series and PC; Vice City's Xbox Series Release is made here, as IGDB has none (R24)
  {
    name: "Grand Theft Auto: The Trilogy - The Definitive Edition",
    igdbSlugs: ["grand-theft-auto-the-trilogy-the-definitive-edition--1"],
    members: [
      { game: "grand-theft-auto-iii", igdbId: 730, edition: "Definitive Edition" },
      { game: "grand-theft-auto-vice-city", igdbId: 733, edition: "Definitive Edition" },
      { game: "grand-theft-auto-san-andreas", igdbId: 732, edition: "Definitive Edition" },
    ],
    products: [...["switch", "ps4", "ps5", "xbox-one", "xbox-series"].map((platform) => physical(platform)), { platform: "pc", format: "DIGITAL" }],
    note: "remaster collection",
  },
  // Castlevania Double Pack: no script in scripts/ holds its data, so it's left out (R22)

  // 11c: owned compilations, whose cached copies name the compilation's own IGDB game, so the restore finds them by name
  // (IGDB, fetched 2026-12-09). Super Mario Advance (#81197, a bundle) holds SMB2's GBA version (#270345) and Mario Bros.'
  // (#192277), which every Super Mario Advance cartridge carries, so it keeps its own cover and dates
  {
    name: "Super Mario Advance",
    igdbSlugs: ["super-mario-advance"],
    date: "2001-06-11",
    members: [
      { game: "super-mario-bros-2", igdbId: 1067, only: ["gba"] },
      { game: "mario-bros", igdbId: 3105 },
    ],
    products: [physical("gba")],
    note: "SMB2's GBA version is sold only in it",
  },
  // The Legend of Zelda: A Link to the Past & Four Swords (#77336, a bundle) holds A Link to the Past's GBA version (#229416,
  // an expanded game of #1026 the import never makes, so its Release is made here, R24) and Four Swords (#163572)
  {
    name: "The Legend of Zelda: A Link to the Past & Four Swords",
    igdbSlugs: ["the-legend-of-zelda-a-link-to-the-past-and-four-swords"],
    date: "2002-12-02",
    members: [
      { game: "the-legend-of-zelda-a-link-to-the-past", igdbId: 1026, only: ["gba"] },
      { game: "the-legend-of-zelda-four-swords", igdbId: 163572, only: ["gba"] },
    ],
    products: [physical("gba")],
    note: "neither game is sold alone on GBA",
  },
  // RetroRealms Double Feature: Halloween + Ash vs. Evil Dead (#320204, a bundle) holds RetroRealms Arcade (#317276) with its
  // two games, which IGDB and the catalog have as Arcade's DLC (#313489, #313490). Only the owned Switch Product: IGDB lists
  // the bundle on PS4, PS5, Xbox One, Xbox Series and PC too, without saying how it's sold there
  {
    name: "RetroRealms Double Feature: Halloween + Ash vs. Evil Dead",
    igdbSlugs: ["retrorealms-double-feature-halloween-plus-ash-vs-evil-dead"],
    date: "2024-10-18",
    members: [{ game: "retrorealms-arcade", igdbId: 317276, dlcs: ["RetroRealms: Halloween", "RetroRealms: Ash vs. Evil Dead"] }],
    products: [physical("switch")],
    note: "the two games are Arcade's add-ons",
  },
];
