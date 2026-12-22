/**
 * The platform games importer's decisions, without IGDB or the database:
 * which IGDB games are left out and why, which existing Game a game joins
 * (or which duplicate it is), slugs and release dates. The rules are the old
 * import-platform-region.ts and cleanup-weird-titles.ts ones; each says where
 * it came from.
 */

import { Region } from "@prisma/client";
import { normalizeForSearch } from "../../src/lib/normalize-search.js";
import { games as curatedGames, physicalExtras, releaseFixes } from "../data/curated-catalog.js";
import {
  isShippedRelease,
  meetsCatalogQualityBar,
  type IgdbCandidateGame,
  type IgdbReleaseDateRow,
} from "../../src/lib/igdb.js";

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

const BLOCKED_KEYWORD_FRAGMENTS = ["homebrew", "rom hack", "fangame", "fan game", "unofficial"];
const BLOCKED_WEBSITE_FRAGMENTS = ["itch.io", "romhacking.net"];

export function looksNonRetail(game: IgdbCandidateGame): boolean {
  const keyword = (game.keywords ?? []).some(({ name }) =>
    BLOCKED_KEYWORD_FRAGMENTS.some((fragment) => name.trim().toLowerCase().includes(fragment))
  );
  return (
    keyword ||
    (game.websites ?? []).some(({ url }) => BLOCKED_WEBSITE_FRAGMENTS.some((fragment) => url.trim().toLowerCase().includes(fragment)))
  );
}

export function looksJapaneseTitle(title: string): boolean {
  return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(title);
}

// From cleanup-weird-titles.ts: known legitimate games with short or unusual names
const LEGITIMATE_GAMES = new Set(["VVVVVV", "Fe", "Go", "Ib", "QV", "Up", "In", "Ro", "MM", "Q", "X", "V4", "A", "Z", "O", "Y"]);

/** Why a title looks like shovelware or junk (cleanup-weird-titles.ts), or null. */
export function weirdTitleReason(title: string): string | null {
  const trimmed = title.trim();
  if (LEGITIMATE_GAMES.has(trimmed)) return null;
  if (trimmed.length === 1) return "Single character";
  // Letters of Latin, CJK, Japanese, Korean, Cyrillic, Greek, Arabic or Hebrew, or digits
  if (!/[a-zA-Z0-9一-鿿぀-ゟ゠-ヿ가-힯Ѐ-ӿͰ-Ͽ؀-ۿ֐-׿]/.test(trimmed)) {
    return "No alphanumeric characters";
  }
  if (/^[_\-.]+$/.test(trimmed)) return "Only underscores/dashes/dots";
  if (/^([^a-zA-Z])\1+$/.test(trimmed)) return "Repeated single non-letter character";
  if (/^_{3,}/.test(trimmed) && trimmed.length < 10) return "Starts with many underscores";
  return null;
}

/**
 * The first filter a retail-looking IGDB game (looksNonRetail runs as pages
 * arrive, before --limit) fails before release dates are fetched, or null.
 */
export function screenCandidate(
  game: IgdbCandidateGame,
  platformSlug: string,
  includeJapaneseTitles: boolean
): "below-quality-bar" | "japanese-title" | "weird-title" | null {
  if (!meetsCatalogQualityBar(game, platformSlug).ok) return "below-quality-bar";
  if (!includeJapaneseTitles && looksJapaneseTitle(game.name)) return "japanese-title";
  if (weirdTitleReason(game.name) !== null) return "weird-title";
  return null;
}

// ---------------------------------------------------------------------------
// Titles, slugs, companies
// ---------------------------------------------------------------------------

// Accents and punctuation don't make a different title ("Zhēnběn Xīyóujì" is
// "Zhen Ben Xi You Ji"), but "&" is a word: "Alphadia I & II" isn't "Alphadia
// III". A year in brackets at the end is the catalog telling same-named games
// apart ("Castlevania (1999)"), not part of IGDB's name. A title with no Latin
// letters or digits keeps its own characters, so Japanese titles don't all
// compare equal.
export function normalizeTitle(title: string): string {
  const name = title.replace(/\s*\((?:19|20)\d{2}\)\s*$/, "");
  return normalizeForSearch(name.replace(/&/g, " and ")) || name.trim().toLowerCase();
}

const UUID_SUFFIX = /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Lowercase letters and digits joined by "-": Game, Edition and DLC slugs. "" when the text has none. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .substring(0, 100);
}

/**
 * IGDB's slug without the UUID it tells same-named games apart with
 * ("twisted-metal-3bd4555a-..."), then -1, -2 while it's taken.
 */
export function gameSlug(game: Pick<IgdbCandidateGame, "id" | "slug">, title: string, taken: ReadonlySet<string>): string {
  const igdbSlug = game.slug?.trim().replace(UUID_SUFFIX, "");
  const preferred = slugify(igdbSlug || title) || `game-${game.id}`;
  let slug = preferred;
  for (let counter = 1; taken.has(slug); counter++) slug = `${preferred}-${counter}`;
  return slug;
}

// ---------------------------------------------------------------------------
// Editions
// ---------------------------------------------------------------------------

// What an IGDB version child or port adds to its original's name: "Hero
// Quest: Game of the Year Edition" past "Hero Quest" is "Game of the Year
// Edition". A name that doesn't start with the original's whole name
// ("Rail Riders" for "Rail Rider") is kept whole.
function nameBeyond(name: string, parentName: string): string {
  const trimmed = name.trim();
  const parent = parentName.trim();
  const after = trimmed.slice(parent.length);
  const rest = trimmed.toLowerCase().startsWith(parent.toLowerCase()) && !/^[\p{L}\p{N}]/u.test(after) ? after : trimmed;
  return rest.replace(/^[\s:;,.\-–—|/([]+|[\s:;,.\-–—|/)\]]+$/g, "");
}

/** IGDB's version title, else the name past the parent's. "" means the parent's own content: its default Edition. */
export function editionName(name: string, parentName: string, versionTitle?: string): string {
  return versionTitle?.trim() || nameBeyond(name, parentName);
}

/**
 * Editions that only add physical extras, which the curation rules make
 * Product variants rather than Editions. Content variants (Game of the Year,
 * Complete, Definitive, Deluxe, Director's Cut, Special, Gold, Ultimate) stay
 * Editions.
 */
export const PHYSICAL_EXTRAS_EDITION = /\b(collector|limited|steel\s?book|signature|day[\s-]?one|launch edition)/i;

// The parent's name is left out: "Limited Run Hero: Deluxe Edition" is a Deluxe Edition
export function isPhysicalExtrasEdition(name: string, parentName: string, versionTitle?: string): boolean {
  return PHYSICAL_EXTRAS_EDITION.test(`${versionTitle ?? ""} ${nameBeyond(name, parentName)}`);
}

// Physical extras under a content-variant name, by IGDB id (R43): the curated data's physicalExtras
const CURATED_PHYSICAL_EXTRAS = new Set(physicalExtras.map((row) => row.igdbId));
export const isCuratedPhysicalExtras = (igdbId: number) => CURATED_PHYSICAL_EXTRAS.has(igdbId);

// Games the curated data makes, by IGDB id. An expanded game among them (Pokémon Emerald, Metal Slug X) is a Game of its own (R40)
const CURATED_GAMES = new Set(curatedGames.map((entry) => entry.igdbId));
export const isCuratedGame = (igdbId: number) => CURATED_GAMES.has(igdbId);

/**
 * Emulated store re-releases (R32): a DIGITAL Product holding the original
 * Release, never an Edition or Release of their own. Matched in any case,
 * ignoring spaces and punctuation, since IGDB writes ACA NeoGeo as "ACA Neo Geo".
 */
export const EMULATED_RE_RELEASE = ["ACA NeoGeo", "Arcade Archives", "Virtual Console", "Sega Ages", "Capcom Arcade Stadium"];
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// The parent's name is left out, as for physical extras: Capcom Arcade Stadium's own ports aren't re-releases
export function isEmulatedReRelease(name: string, parentName: string, versionTitle?: string): boolean {
  const text = squash(`${versionTitle ?? ""} ${nameBeyond(name, parentName)}`);
  return EMULATED_RE_RELEASE.some((marker) => text.includes(squash(marker)));
}

// Developers only: a publisher says little, since licensed games often had a
// different developer on each platform under one publisher (Sega published
// both The Lost World: Jurassic Park games of 1997). A game IGDB lists no
// developer for is often self-published, so its companies stand in (Nostatic
// Software is only PixelMaker's publisher there).
export function developersOf(game: Pick<IgdbCandidateGame, "involved_companies">): Set<number> {
  const companies = game.involved_companies ?? [];
  const developers = companies.filter((involved) => involved.developer);
  return new Set((developers.length > 0 ? developers : companies).map((involved) => involved.company.id));
}

/** Developer, publisher and genre names for the Game, comma-separated. */
export function gameCredits(game: IgdbCandidateGame) {
  const names = (role: "developer" | "publisher") =>
    (game.involved_companies ?? []).filter((involved) => involved[role]).map((involved) => involved.company.name).join(", ") || null;
  return {
    developer: names("developer"),
    publisher: names("publisher"),
    genre: (game.genres ?? []).map((genre) => genre.name).join(", ") || null,
  };
}

// ---------------------------------------------------------------------------
// Release dates
// ---------------------------------------------------------------------------

const REGION_BY_IGDB_ID: Record<number, Region> = {
  1: Region.EUROPE,
  2: Region.NORTH_AMERICA,
  3: Region.AUSTRALIA,
  4: Region.AUSTRALIA, // New Zealand
  5: Region.JAPAN,
  6: Region.ASIA, // China
  7: Region.ASIA,
  8: Region.WORLDWIDE,
  9: Region.KOREA,
  10: Region.BRAZIL,
};

export function regionOf(igdbRegionId: number | undefined): Region {
  return REGION_BY_IGDB_ID[igdbRegionId ?? 0] ?? Region.OTHER;
}

export interface GameDates {
  /** Earliest shipped release in the run's regions on any platform: Game.firstReleaseDate */
  first: Date;
  /** Earliest shipped release in the run's regions on the platform being imported */
  here: Date;
  /** Earliest shipped release on the platform per region, every region: the ReleaseDates */
  byRegion: Map<Region, Date>;
}

/**
 * Dates per IGDB game from its release_dates. Only shipped releases count
 * (isShippedRelease: not cancelled, alpha, beta, next-gen patches or Xbox
 * backward compatibility). A game with no shipped release in `regionIds` on
 * the platform is left out of the map, and so out of the import.
 */
export function datesByGame(
  rows: IgdbReleaseDateRow[],
  platformIgdbIds: readonly number[],
  regionIds: readonly number[]
): Map<number, GameDates> {
  type Pending = { first?: number; here?: number; byRegion: Map<Region, number> };
  const partial = new Map<number, Pending>();
  for (const row of rows.filter(isShippedRelease)) {
    const dates: Pending = partial.get(row.game) ?? { byRegion: new Map() };
    partial.set(row.game, dates);
    const counts = row.release_region !== undefined && regionIds.includes(row.release_region);
    const onPlatform = platformIgdbIds.includes(row.platform);
    if (counts) dates.first = Math.min(dates.first ?? row.date, row.date);
    if (counts && onPlatform) dates.here = Math.min(dates.here ?? row.date, row.date);
    if (onPlatform) {
      const region = regionOf(row.release_region);
      dates.byRegion.set(region, Math.min(dates.byRegion.get(region) ?? row.date, row.date));
    }
  }
  const out = new Map<number, GameDates>();
  for (const [game, { first, here, byRegion }] of partial) {
    if (first === undefined || here === undefined) continue;
    const toDate = (seconds: number) => new Date(seconds * 1000);
    out.set(game, {
      first: toDate(first),
      here: toDate(here),
      byRegion: new Map([...byRegion].map(([region, seconds]) => [region, toDate(seconds)])),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The catalog the importer decides against
// ---------------------------------------------------------------------------

export interface KnownGame {
  id: string;
  slug: string;
  title: string;
  normalizedTitle: string;
  igdbId: number | null;
  first: Date | null;
  coverUrl: string | null;
  baseGame: boolean;
  defaultEditionId: string | null;
  platformIds: Set<string>;
}

/**
 * Games and releases by every key a decision looks them up by. Loaded once
 * from the database and kept up to date as the run creates games and
 * releases, so a game written earlier in the run counts exactly as it would
 * after a rerun: an interrupted run and its rerun end where one run does.
 */
export interface Catalog {
  games: Map<string, KnownGame>;
  // A Game's own IGDB id wins over one of its Releases' ids
  gameIdByIgdbId: Map<number, string>;
  gamesByTitle: Map<string, KnownGame[]>;
  slugs: Set<string>;
  releaseIgdbIdsByPlatform: Map<string, Set<number>>;
  // Titles of Releases on the platform with no IGDB id: they may be any game with that name
  unidentifiedTitlesByPlatform: Map<string, Set<string>>;
  // Releases on the platform by title: their date there and their Game's first release
  platformDatesByTitle: Map<string, Map<string, Array<{ here: Date; first: Date | null }>>>;
  // IGDB game id -> developer company ids, filled from IGDB as needed
  developers: Map<number, Set<number>>;
}

export function emptyCatalog(): Catalog {
  return {
    games: new Map(),
    gameIdByIgdbId: new Map(),
    gamesByTitle: new Map(),
    slugs: new Set(),
    releaseIgdbIdsByPlatform: new Map(),
    unidentifiedTitlesByPlatform: new Map(),
    platformDatesByTitle: new Map(),
    developers: new Map(),
  };
}

const getOrSet = <K, V>(map: Map<K, V>, key: K, make: () => V): V => {
  const value = map.get(key) ?? make();
  map.set(key, value);
  return value;
};

export function addGame(catalog: Catalog, game: Omit<KnownGame, "normalizedTitle" | "platformIds">): KnownGame {
  const known: KnownGame = { ...game, normalizedTitle: normalizeTitle(game.title), platformIds: new Set() };
  catalog.games.set(known.id, known);
  getOrSet(catalog.gamesByTitle, known.normalizedTitle, () => []).push(known);
  catalog.slugs.add(known.slug);
  if (known.igdbId !== null) catalog.gameIdByIgdbId.set(known.igdbId, known.id);
  return known;
}

/** `here` is the release's earliest date in the run's regions, null when it has none. */
export function addRelease(catalog: Catalog, game: KnownGame, platformId: string, igdbId: number | null, here: Date | null) {
  game.platformIds.add(platformId);
  if (igdbId !== null) {
    getOrSet(catalog.releaseIgdbIdsByPlatform, platformId, () => new Set()).add(igdbId);
    if (!catalog.gameIdByIgdbId.has(igdbId)) catalog.gameIdByIgdbId.set(igdbId, game.id);
  } else {
    getOrSet(catalog.unidentifiedTitlesByPlatform, platformId, () => new Set()).add(game.normalizedTitle);
  }
  if (here) {
    const byTitle = getOrSet(catalog.platformDatesByTitle, platformId, () => new Map());
    getOrSet(byTitle, game.normalizedTitle, () => []).push({ here, first: game.first });
  }
}

// ---------------------------------------------------------------------------
// Curated removals (R33)
// ---------------------------------------------------------------------------

/** How an import finds the Games of the curated data's remove entries. */
export interface RemovalLookup {
  // The Game with this IGDB id, else the one holding a Release with it
  byIgdbId: (igdbId: number) => string | undefined;
  bySlug: (slug: string) => string | undefined;
  byTitle: (title: string) => string[];
}

const STOREFRONT_PLATFORMS: Record<string, string> = { steam: "pc", epic: "pc", gog: "pc" };

/**
 * A curated `remove` entry is authoritative (R33): no import makes a Release it covers, or apply-curated-catalog.ts
 * would remove it again every rebuild. An entry covers its Game's Releases on the platform under its `editions`, every
 * Edition when it names none (R33a). Its Game is found as that script finds it: by IGDB id when the entry has one, else
 * by slug, else by a title only one Game has; a Game an import is about to create, by its IGDB id or slug.
 */
export function curatedRemovals(platformSlug: string, lookup: RemovalLookup) {
  const entries = releaseFixes.flatMap((fix) => {
    if (fix.kind !== "remove" || (STOREFRONT_PLATFORMS[fix.platform] ?? fix.platform) !== platformSlug) return [];
    const titled = fix.igdbId === undefined && fix.title ? lookup.byTitle(fix.title) : [];
    const gameId = fix.igdbId !== undefined ? lookup.byIgdbId(fix.igdbId) : (lookup.bySlug(fix.game) ?? (titled.length === 1 ? titled[0] : undefined));
    return [{ gameId, igdbId: fix.igdbId, slug: fix.igdbId === undefined ? fix.game : undefined, editions: fix.editions && new Set(fix.editions.map(slugify)) }];
  });
  const covers = (editions: Set<string> | undefined, editionSlug: string) => !editions || editions.has(editionSlug);
  return {
    // A Release of an existing Game under the Edition with this slug ("standard" is the default Edition)
    blocks: (gameId: string, editionSlug: string) => entries.some((entry) => entry.gameId === gameId && covers(entry.editions, editionSlug)),
    // The Standard Release of a Game about to be made from this IGDB game, with this slug
    blocksNew: (igdbId: number, slug: string) => entries.some((entry) => (entry.igdbId === igdbId || entry.slug === slug) && covers(entry.editions, "standard")),
  };
}

// ---------------------------------------------------------------------------
// Where a game goes
// ---------------------------------------------------------------------------

export interface Candidate {
  game: IgdbCandidateGame;
  title: string;
  first: Date;
  here: Date;
}

export interface PlatformView {
  catalog: Catalog;
  platformId: string;
  // Switch for Switch 2: a game already there needs its Switch 2 Edition named
  // (official name and cover, which IGDB rarely has), so it's listed instead
  basePlatformId: string | null;
}

export type Decision =
  | { action: "create"; reason: "new-game" }
  | { action: "join"; reason: "same-igdb-id" | "igdb-port" | "same-title" | "same-developer"; gameId: string; note?: string }
  | { action: "skip"; reason: "game-on-platform" | "needs-edition-name"; gameId: string; note?: string }
  | { action: "skip"; reason: "title-on-platform" };

const A_YEAR_MS = 366 * 24 * 60 * 60 * 1000;
// Two same-titled games out on one platform this close together are one
// release that IGDB lists twice, whatever their first releases: a Switch port
// often has its own entry, dated years after the PC original (Monomals, Pocket
// Pool)
const SAME_RELEASE_MS = 45 * 24 * 60 * 60 * 1000;

const within = (ms: number) => (date: Date | null, other: Date) =>
  date !== null && Math.abs(date.getTime() - other.getTime()) <= ms;
const withinAYear = within(A_YEAR_MS);
const sameRelease = within(SAME_RELEASE_MS);

// The game's first release, not its date on this platform, so a re-release
// (ActRaiser on the Wii U Virtual Console) still finds its 1991 game while a
// new game of the same name (Alone in the Dark, 2008) doesn't join the 1992 one
const withinFiveYears = (date: Date | null, other: Date) =>
  date !== null && Math.abs(date.getUTCFullYear() - other.getUTCFullYear()) <= 5;

/**
 * Whether an IGDB game that passed the filters becomes a new Game, a Release
 * of an existing one, or is a duplicate of one already on the platform. The
 * rules of import-platform-region.ts, in its order.
 */
export function decideGame(candidate: Candidate, existing: PlatformView): Decision {
  const { catalog, platformId, basePlatformId } = existing;
  const title = normalizeTitle(candidate.title);
  const gameOf = (id: string) => catalog.games.get(id)!;
  const onPlatform = (id: string) => gameOf(id).platformIds.has(platformId);

  // A Game has one Release per platform
  const join = (reason: "same-igdb-id" | "igdb-port" | "same-title" | "same-developer", gameId: string, note?: string): Decision => {
    if (onPlatform(gameId)) return { action: "skip", reason: "game-on-platform", gameId, note };
    if (basePlatformId && gameOf(gameId).platformIds.has(basePlatformId)) {
      return { action: "skip", reason: "needs-edition-name", gameId, note };
    }
    return { action: "join", reason, gameId, note };
  };

  // The Game is this IGDB game or has a Release of it
  const known = catalog.gameIdByIgdbId.get(candidate.game.id);
  if (known) return join("same-igdb-id", known);

  // IGDB lists a port of this game. A port's Game under another title only
  // counts when it's already here, which makes this game a duplicate (Final
  // Fantasy III is the SNES Final Fantasy VI). Otherwise it would put the game
  // under the port's name (Farming Simulator 25 under "Farming Simulator:
  // Signature Edition"). Remakes and remasters aren't followed: they're often
  // their own Game (Final Fantasy VII Remake).
  const port = (candidate.game.ports ?? []).find((id) => {
    const gameId = catalog.gameIdByIgdbId.get(id);
    return gameId !== undefined && (gameOf(gameId).normalizedTitle === title || onPlatform(gameId));
  });
  if (port !== undefined) return join("igdb-port", catalog.gameIdByIgdbId.get(port)!, `IGDB lists #${port} as its port`);

  // A second IGDB entry of a same-titled game already here. A year apart here
  // is only the same game when the first releases are close too: Sonic the
  // Hedgehog (2006) on Xbox 360 isn't the 1991 game's 2007 Xbox Live Arcade
  // release
  const here = catalog.platformDatesByTitle.get(platformId)?.get(title) ?? [];
  if (
    here.some(
      (other) =>
        sameRelease(other.here, candidate.here) ||
        (withinAYear(other.here, candidate.here) && withinAYear(other.first, candidate.first))
    )
  ) {
    return { action: "skip", reason: "title-on-platform" };
  }

  // Title matches reach only BASE_GAME Games. By title alone, only Games with
  // no IGDB id: one that has an id is a specific game, and a same-named game
  // isn't it (Need for Speed: Most Wanted 2012 is not the 2005 game)
  const sameTitle = (catalog.gamesByTitle.get(title) ?? []).filter((game) => game.baseGame);
  const byTitle = sameTitle.find(
    (game) => game.igdbId === null && !onPlatform(game.id) && withinFiveYears(game.first, candidate.first)
  );
  if (byTitle) return join("same-title", byTitle.id);

  // A same-titled Game of another IGDB game, first released within a year by a
  // developer this game shares. Not for a re-release: the arcade Teenage Mutant
  // Ninja Turtles (1989) on Xbox 360 shares Konami and its year with the
  // different NES game
  const developers = developersOf(candidate.game);
  const byDeveloper = sameTitle.find(
    (game) =>
      game.igdbId !== null &&
      withinAYear(candidate.here, candidate.first) &&
      withinAYear(game.first, candidate.first) &&
      [...(catalog.developers.get(game.igdbId) ?? [])].some((developer) => developers.has(developer))
  );
  if (byDeveloper) return join("same-developer", byDeveloper.id, `shares a developer with #${byDeveloper.igdbId}`);

  return { action: "create", reason: "new-game" };
}

/** Same-titled Games with an IGDB id whose developers decideGame may compare, not yet known. */
export function developerLookups(candidates: Candidate[], catalog: Catalog): number[] {
  const ids = new Set<number>();
  for (const candidate of candidates) {
    for (const game of catalog.gamesByTitle.get(normalizeTitle(candidate.title)) ?? []) {
      if (game.baseGame && game.igdbId !== null && !catalog.developers.has(game.igdbId) && withinAYear(game.first, candidate.first)) {
        ids.add(game.igdbId);
      }
    }
  }
  return [...ids];
}
