/**
 * Restore the owner's runs, copies and buylist from the app's cached GraphQL
 * responses (recovery-2026-12-09/<device>/APICache/*.json, each
 * {timestamp, data: base64 JSON}) into the rebuilt catalog. The newest copy
 * of each file wins, by its own timestamp.
 *
 * Matching, in order:
 * - Game: the IGDB cover image id in the cached cover URL, looked up once
 *   (fetchGameByCoverImageId, kept in <recovery>/cover-ids.json), to the Game
 *   holding that IGDB id, or holding a Release with it. A cover two cached
 *   titles share (Super Mario Galaxy and Galaxy 2) is never looked up: the
 *   one Game with the cached title is the entry's.
 * - Release: the cached platform (steam is pc) under the Edition the cached
 *   name names. No name is the default Edition. When the default Edition
 *   (named or not) has no Release on the platform, it's the Game's only
 *   Release there, or of several the one the cover's IGDB game is (The Thing:
 *   Remastered). A name that only adds physical extras (Sifu's Vengeance
 *   Edition) is the default Edition, and the Copy's Product carries the name
 *   as its variant. A name with "Remake" in it names the remake, its own Game
 *   (REMAKE_OF): the Game itself when it's a remake, else its one remake with
 *   a Release on the platform. Another name the Game lacks is its only
 *   Edition, if it has one.
 *   Both guesses (the only Edition, a Release off the default Edition) are
 *   listed in review.csv too.
 * - A library entry on Switch 2 whose copy is a Switch copy is a Run of the
 *   Switch Release on a Switch 2, backward compatible (a Run's copy must hold
 *   its Release), also when the Game has a Switch 2 Release: then it's listed
 *   as maybe the Switch 2 Edition via upgrade pack. If the cached copy is a
 *   Switch copy that didn't restore, the entry goes to review. An entry on
 *   Switch 2 with no cached copy, of a Game with no Switch 2 Release, plays the
 *   owner's one restored copy holding the Game's Switch Release.
 * - A bundle is the curated compilation Product of that name on the platform
 *   (no creator): the copy's region, else WORLDWIDE. Without one, the owner's
 *   Product of that name, platform and region holding its members' Releases
 *   on the platform, when every member matches.
 * - A game or buylist item whose cover is a compilation's own IGDB game, which
 *   is no Game in the catalog, is the curated compilation Product of its
 *   cached title (RetroRealms Double Feature). A library entry whose Game isn't
 *   found plays the Game of its cached title in its restored copy (Super Mario
 *   3D World in its bundle), else the one whose Release there carries its
 *   cover (Super Mario Bros. 2 in Super Mario Advance), else the copy's only
 *   Game.
 * Anything unmatched or ambiguous, and every Switch copy played on Switch 2,
 * goes to <recovery>/review.csv with the reason. No catalog row is made but
 * the owner's Products.
 *
 * Library entries are Runs (status as cached, createdAt = addedAt). Ticks in
 * cached game_<id>.json files are restored by achievement title within the
 * Run's Game, never by list title (lists were renamed). A run the cache shows
 * complete (every gating achievement ticked) keeps completedAt (the entry's
 * updatedAt, the cache has no completedAt) and its Trophy even when its list
 * has grown since; otherwise settleRun applies the trophy rule.
 * Collection items are Copies of a Product per (Release, region, variant)
 * made by the owner; buylist items are BuylistItems, priority kept.
 *
 * Idempotent: Runs match on (owner, Release, createdAt), Copies on (owner,
 * Product, createdAt), the owner's Products on (name, platform, region,
 * format, variant, and for one game the Release), BuylistItems on (owner,
 * Release or Product), ticks on (Run, Achievement); the oldest row wins. One transaction; a dry run rolls it back, so it reports
 * what --apply does. Prices and notes are never printed.
 *
 * Usage:
 *   npx tsx scripts/restore-from-app-cache.ts (--owner <supabase user id> | --owner-file <path>) [--recovery-dir dir] [--apply]
 * --owner-file reads the id from a file (rebuild-catalog.sh uses it), so it's never in argv or ps.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BuylistPriority, GameRelationKind, PlayMethod, PrismaClient, ProductFormat, Region, RunStatus, type Prisma } from "@prisma/client";
import { fetchGameByCoverImageId } from "../src/lib/igdb.js";
import { runProgress, settleRun } from "../src/lib/trophies.js";
import { PHYSICAL_EXTRAS_EDITION } from "./lib/catalog-import.js";

type Tx = Prisma.TransactionClient;

// The cached payloads, only the fields used
interface LibraryEntry {
  gameId: string;
  gameTitle: string;
  gameCoverUrl: string | null;
  platformSlug: string | null;
  gameVersionName?: string | null;
  status: string;
  bundles: { name: string }[];
  addedAt: string;
  updatedAt: string;
}
interface CollectionItem {
  gameId?: string | null;
  game?: { title: string; coverUrl: string | null } | null;
  gameVersion?: { name: string } | null;
  platform: { slug: string };
  region: string;
  isDigital?: boolean;
  hasDisc: boolean;
  hasBox: boolean;
  hasManual: boolean;
  hasExtras: boolean;
  isSealed: boolean;
  notes?: string | null;
  bundle?: { name: string; gameFamilies?: { title: string; coverUrl: string | null }[] } | null;
  createdAt: string;
}
interface BuylistEntry {
  itemType: string;
  displayTitle: string;
  displayCoverUrl: string | null;
  displayPlatform: { slug: string } | null;
  priority: string;
  addedAt: string;
}
interface CachedSet {
  type: string;
  visibility: string;
  countsTowardTrophy: boolean;
  achievements: { title: string; tier: string; isCompleted: boolean }[];
}

export interface RestoreOptions {
  owner: string;
  recoveryDir: string;
  apply?: boolean;
}
export interface ReviewRow {
  kind: "run" | "copy" | "buylist" | "tick";
  title: string;
  platform: string;
  edition: string;
  reason: string;
}

export const DEFAULT_RECOVERY_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../recovery-2026-12-09");
const SUPABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Storefronts, not platforms (seed-platforms.ts)
const platformSlug = (slug: string) => ({ steam: "pc", epic: "pc", gog: "pc" })[slug] ?? slug;
const REGIONS: Record<string, Region> = { NTSC_U: Region.NORTH_AMERICA, PAL: Region.EUROPE, NTSC_J: Region.JAPAN };
// shortcut: CARD (Vita, HuCard) isn't told apart; the cache only holds Nintendo handhelds and Switch
const CARTRIDGE_PLATFORMS = new Set(["nes", "snes", "n64", "game-boy", "game-boy-color", "gba", "nds", "3ds", "switch", "switch-2", "master-system", "genesis", "game-gear", "atari-2600", "atari-7800", "neo-geo"]);
// Editions curated-catalog.ts calls physical extras that PHYSICAL_EXTRAS_EDITION doesn't catch
const PHYSICAL_EXTRAS: Record<string, string[]> = {
  sifu: ["vengeance edition", "redemption edition"],
  "teenage mutant ninja turtles: shredder's revenge": ["signature edition", "classic edition", "radical edition", "anniversary classic edition"],
};
const isPhysicalExtras = (gameTitle: string, name: string) =>
  PHYSICAL_EXTRAS_EDITION.test(name) || (PHYSICAL_EXTRAS[gameTitle.toLowerCase()] ?? []).includes(name.toLowerCase());
const coverImageId = (url: string | null | undefined) => (url?.startsWith("https://images.igdb.com/") ? /\/([A-Za-z0-9_-]+)\.\w+$/.exec(url)?.[1] : undefined);
const csvCell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
const ROLLBACK = new Error("dry run");
// Every lookup that could match more than one row picks the oldest
const OLDEST = [{ createdAt: "asc" as const }, { id: "asc" as const }];

/** The newest copy of each cached file, by name, across the devices' APICache folders. */
function newestCacheFiles(recoveryDir: string): Map<string, unknown> {
  const newest = new Map<string, { timestamp: number; data: string }>();
  for (const device of readdirSync(recoveryDir, { withFileTypes: true })) {
    const dir = join(recoveryDir, device.name, "APICache");
    if (!device.isDirectory() || !existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const file = JSON.parse(readFileSync(join(dir, name), "utf8")) as { timestamp: number; data: string };
      if ((newest.get(name)?.timestamp ?? -Infinity) < file.timestamp) newest.set(name, file);
    }
  }
  return new Map([...newest].map(([name, file]) => [name, JSON.parse(Buffer.from(file.data, "base64").toString("utf8"))]));
}

/** What the old trophy rule counted: gating sets' non-Platinum achievements, all ticked. */
function cacheShowsComplete(sets: CachedSet[]): boolean {
  const gating = sets
    .filter((set) => set.countsTowardTrophy && (set.type !== "CUSTOM" || set.visibility === "PUBLIC"))
    .flatMap((set) => set.achievements.filter((achievement) => achievement.tier !== "PLATINUM"));
  return gating.length > 0 && gating.every((achievement) => achievement.isCompleted);
}

export async function restoreFromAppCache(db: PrismaClient, options: RestoreOptions, log: (line: string) => void = () => {}) {
  if (!SUPABASE_ID.test(options.owner)) throw new Error("--owner must be the owner's Supabase user id (a UUID)");
  const files = newestCacheFiles(options.recoveryDir);
  const library = ((files.get("library.json") as { myGamesByStatus?: LibraryEntry[] })?.myGamesByStatus ?? []) as LibraryEntry[];
  const collection = ((files.get("collection.json") as { myCollection?: CollectionItem[] })?.myCollection ?? []) as CollectionItem[];
  const buylist = ((files.get("buylist.json") as { myBuylist?: BuylistEntry[] })?.myBuylist ?? []) as BuylistEntry[];
  const cachedSets = (oldGameId: string) => (files.get(`game_${oldGameId}.json`) as { game?: { achievementSets?: CachedSet[] } } | undefined)?.game?.achievementSets;
  log(`Cache: ${library.length} library entries, ${collection.length} collection items, ${buylist.length} buylist items`);

  // A cover two cached titles share can't tell them apart
  const titlesByCover = new Map<string, Set<string>>();
  const seen = (url: string | null | undefined, title: string | undefined) => {
    const id = coverImageId(url);
    if (id && title) titlesByCover.set(id, (titlesByCover.get(id) ?? new Set()).add(title));
  };
  library.forEach((entry) => seen(entry.gameCoverUrl, entry.gameTitle));
  collection.forEach((item) => seen(item.game?.coverUrl, item.game?.title));
  collection.forEach((item) => item.bundle?.gameFamilies?.forEach((member) => seen(member.coverUrl, member.title)));
  buylist.forEach((item) => seen(item.itemType === "BUNDLE" ? null : item.displayCoverUrl, item.displayTitle));

  const coverIdsPath = join(options.recoveryDir, "cover-ids.json");
  const coverIds: Record<string, number | null> = existsSync(coverIdsPath) ? JSON.parse(readFileSync(coverIdsPath, "utf8")) : {};
  for (const [id, titles] of [...titlesByCover].sort(([a], [b]) => a.localeCompare(b))) {
    if (titles.size > 1 || id in coverIds) continue;
    coverIds[id] = await fetchGameByCoverImageId(id);
    // Each lookup is kept as it comes, so a crash doesn't repeat them
    writeFileSync(coverIdsPath, `${JSON.stringify(coverIds, null, 2)}\n`);
  }

  const review: ReviewRow[] = [];
  const fromCache: string[] = [];
  const counts = { users: 0, products: 0, copies: 0, runs: 0, ticks: 0, trophies: 0, buylistItems: 0 };

  const run = async (tx: Tx) => {
    const platformIds = new Map((await tx.platform.findMany({ select: { id: true, slug: true } })).map((row) => [row.slug, row.id]));
    let owner = await tx.user.findUnique({ where: { supabaseId: options.owner } });
    if (!owner) {
      // As the sign-up path makes it, less the email and name the cache doesn't hold
      owner = await tx.user.create({ data: { profile: { connectOrCreate: { where: { supabaseId: options.owner }, create: { supabaseId: options.owner } } } } });
      counts.users++;
    }
    const userId = owner.id;
    const trophiesBefore = await tx.trophy.count({ where: { userId } });

    type CatalogGame = NonNullable<Awaited<ReturnType<typeof loadGame>>>;
    const withReleases = { editions: { include: { releases: true } } } as const;
    const loadGame = (where: Prisma.GameWhereUniqueInput) =>
      tx.game.findUnique({
        where,
        include: {
          ...withReleases,
          // A remake is its own Game: whether this one is, and its remakes
          relationsFrom: { where: { kind: GameRelationKind.REMAKE_OF }, select: { id: true } },
          relationsTo: { where: { kind: GameRelationKind.REMAKE_OF }, select: { fromGame: { include: withReleases } } },
        },
      });
    async function findGame(url: string | null | undefined, title: string | undefined): Promise<CatalogGame | string> {
      const id = coverImageId(url);
      if (!id) return "no IGDB cover";
      const titles = titlesByCover.get(id)!;
      if (titles.size > 1) {
        // The cached title tells them apart (Super Mario Galaxy and Galaxy 2 carry their compilation's cover)
        const titled = await tx.game.findMany({ where: { title: { equals: title ?? "", mode: "insensitive" } }, select: { id: true }, take: 2 });
        return (titled.length === 1 && (await loadGame({ id: titled[0]!.id }))) || `cover shared by ${[...titles].sort().join(" and ")}`;
      }
      const igdbId = coverIds[id];
      if (igdbId == null) return `no IGDB game has cover ${id}`;
      const game = await loadGame({ igdbId });
      if (game) return game;
      const holders = await tx.release.findMany({ where: { igdbId }, select: { edition: { select: { gameId: true } } } });
      const gameIds = [...new Set(holders.map((release) => release.edition.gameId))];
      if (gameIds.length > 1) return `IGDB #${igdbId} is a Release of ${gameIds.length} Games`;
      return (gameIds[0] && (await loadGame({ id: gameIds[0] }))) || `IGDB #${igdbId} isn't in the catalog`;
    }

    // The IGDB game a cached cover is, when it was looked up
    const coverIgdbId = (url: string | null | undefined) => coverIds[coverImageId(url) ?? ""] ?? undefined;

    function findRelease(found: CatalogGame, cachedName: string | null | undefined, slug: string, igdbId?: number) {
      const platformId = platformIds.get(platformSlug(slug));
      if (!platformId) return `unknown platform ${slug}`;
      let game: Pick<CatalogGame, "id" | "title" | "editions"> = found;
      let name = cachedName;
      // The old "Remake" version names the remake, now its own Game: this one when it's a remake, else its one remake on the platform
      const remakes = found.relationsTo.map((row) => row.fromGame).filter((remake) => remake.editions.some((row) => row.releases.some((r) => r.platformId === platformId)));
      if (name && /\bremake\b/i.test(name) && (found.relationsFrom.length > 0 || remakes.length === 1)) {
        game = found.relationsFrom.length > 0 ? found : remakes[0]!;
        name = null;
      }
      const variant = name && isPhysicalExtras(game.title, name) ? name : null;
      const named = name && !variant ? game.editions.find((edition) => edition.name.toLowerCase() === name.toLowerCase()) : undefined;
      // A name the Game lacks (the old "Remake" version of what is now its own Game) can only be its one Edition
      const edition = named ?? (name && !variant ? (game.editions.length === 1 ? game.editions[0] : undefined) : game.editions.find((row) => row.isDefault));
      if (!edition) return `no Edition named "${name}"`;
      const release = edition.releases.find((row) => row.platformId === platformId);
      if (release) {
        const guess = name && !variant && !named ? `no Edition by that name; on the Game's only Edition, ${edition.name}` : undefined;
        return { game, release, edition, variant, guess };
      }
      if (!name || named?.isDefault) {
        // No version cached, or the default Edition, and no default Release here: the Game's one Release on the platform
        // under another Edition, or of several the one the cover's IGDB game is
        const onPlatform = game.editions.flatMap((row) => row.releases).filter((row) => row.platformId === platformId);
        const covered = onPlatform.filter((row) => igdbId !== undefined && row.igdbId === igdbId);
        const pick = onPlatform.length === 1 ? onPlatform[0] : covered.length === 1 ? covered[0] : undefined;
        if (!pick && onPlatform.length > 1) return `several candidate Releases on ${slug}`;
        const other = pick && game.editions.find((row) => row.id === pick.editionId);
        const why = name ? `no ${edition.name} Release on ${platformSlug(slug)}` : "no version cached";
        const which = onPlatform.length === 1 ? `the Game's only ${platformSlug(slug)} Release` : `the ${platformSlug(slug)} Release of the cover's IGDB game`;
        if (pick && other) return { game, release: pick, edition: other, variant, guess: `${why}; on ${which}, ${other.name}` };
      }
      return `no ${edition.name} Release on ${platformSlug(slug)}`;
    }

    async function compilationProduct(name: string, slug: string, region: Region | null) {
      const products = await tx.product.findMany({
        where: { name, platformId: platformIds.get(platformSlug(slug)) ?? "", createdByUserId: null },
        include: { releases: { select: { id: true } } },
        orderBy: OLDEST,
      });
      return products.find((row) => row.region === region) ?? products.find((row) => row.region === Region.WORLDWIDE) ?? (products.length === 1 ? products[0] : undefined);
    }

    // Collection: Copies, kept by the old game id (or bundle name) for the library's runs
    type Restored = { id: string; releaseIds: Set<string>; edition?: string };
    const copies = new Map<string, Restored>();
    for (const item of collection) {
      const row = { kind: "copy" as const, title: item.bundle?.name ?? item.game?.title ?? "?", platform: item.platform.slug, edition: item.gameVersion?.name ?? "" };
      const region = REGIONS[item.region];
      if (!region) {
        review.push({ ...row, reason: `unknown region ${item.region}` });
        continue;
      }
      const format = item.isDigital ? ProductFormat.DIGITAL : CARTRIDGE_PLATFORMS.has(platformSlug(item.platform.slug)) ? ProductFormat.CARTRIDGE : ProductFormat.DISC;
      let product: { id: string; releases: { id: string }[] } | undefined;
      if (item.bundle) {
        product = await compilationProduct(item.bundle.name, item.platform.slug, region);
        if (!product) {
          // No curated compilation (the Castlevania Double Pack): the owner's Product, holding every member's Release
          const platformId = platformIds.get(platformSlug(item.platform.slug));
          const members = item.bundle.gameFamilies ?? [];
          let problem = !platformId ? `unknown platform ${item.platform.slug}` : members.length === 0 ? "no compilation Product, and no members cached" : undefined;
          const releaseIds: string[] = [];
          for (const member of problem ? [] : members) {
            const game = await findGame(member.coverUrl, member.title);
            const found = typeof game === "string" ? game : findRelease(game, null, item.platform.slug, coverIgdbId(member.coverUrl));
            if (typeof found === "string") {
              problem = `no compilation Product, and member ${member.title}: ${found}`;
              break;
            }
            if (found.guess) review.push({ ...row, reason: `member ${member.title}: ${found.guess}` });
            releaseIds.push(found.release.id);
          }
          if (problem || !platformId) {
            review.push({ ...row, reason: problem ?? "" });
            continue;
          }
          const key = { createdByUserId: userId, name: item.bundle.name, platformId, region, format, variant: null };
          product = (await tx.product.findFirst({ where: key, include: { releases: { select: { id: true } } }, orderBy: OLDEST })) ?? undefined;
          if (!product) {
            product = await tx.product.create({ data: { ...key, releases: { connect: releaseIds.map((id) => ({ id })) } }, include: { releases: { select: { id: true } } } });
            counts.products++;
          }
        }
      } else {
        const game = await findGame(item.game?.coverUrl, item.game?.title);
        // A compilation's own IGDB game is no Game: its curated Product, by the cached title (RetroRealms Double Feature)
        const compilation = typeof game === "string" && item.game ? await compilationProduct(item.game.title, item.platform.slug, region) : undefined;
        if (compilation) product = compilation;
        else {
          const found = typeof game === "string" ? game : findRelease(game, item.gameVersion?.name, item.platform.slug, coverIgdbId(item.game?.coverUrl));
          if (typeof found === "string") {
            review.push({ ...row, reason: found });
            continue;
          }
          if (found.guess) review.push({ ...row, reason: found.guess });
          // The name is in the key: an owner-made bundle Product holds this Release too
          const name = found.edition.isDefault ? found.game.title : `${found.game.title} ${found.edition.name}`;
          const key = { createdByUserId: userId, name, platformId: found.release.platformId, region, format, variant: found.variant };
          product =
            (await tx.product.findFirst({ where: { ...key, releases: { some: { id: found.release.id } } }, include: { releases: { select: { id: true } } }, orderBy: OLDEST })) ??
            undefined;
          if (!product) {
            product = await tx.product.create({ data: { ...key, releases: { connect: { id: found.release.id } } }, include: { releases: { select: { id: true } } } });
            counts.products++;
          }
        }
      }
      const createdAt = new Date(item.createdAt);
      let copy = await tx.copy.findFirst({ where: { userId, productId: product.id, createdAt }, orderBy: OLDEST });
      if (!copy) {
        const { hasDisc, hasBox, hasManual, hasExtras, isSealed } = item;
        copy = await tx.copy.create({ data: { userId, productId: product.id, hasDisc, hasBox, hasManual, hasExtras, isSealed, notes: item.notes?.trim() || null, createdAt } });
        counts.copies++;
      }
      copies.set(item.bundle ? `bundle:${item.bundle.name}` : (item.gameId ?? ""), {
        id: copy.id,
        releaseIds: new Set(product.releases.map((release) => release.id)),
        edition: item.gameVersion?.name,
      });
    }

    // The copy's Game of the entry's title, else the one whose Release in the copy carries the entry's cover (a compilation's
    // cover on the game sold only in it: Super Mario Bros. 2 in Super Mario Advance, beside Mario Bros.), else its only Game
    async function gameInCopy(copy: Restored, title: string, url: string | null) {
      const releases = await tx.release.findMany({ where: { id: { in: [...copy.releaseIds] } }, select: { coverUrl: true, edition: { select: { game: { select: { id: true, title: true } } } } } });
      const games = [...new Map(releases.map((row) => [row.edition.game.id, row.edition.game])).values()];
      const titled = games.filter((game) => game.title.toLowerCase() === title.toLowerCase());
      const covered = [...new Set(releases.filter((row) => coverImageId(row.coverUrl) && coverImageId(row.coverUrl) === coverImageId(url)).map((row) => row.edition.game.id))];
      const id = titled.length === 1 ? titled[0]!.id : covered.length === 1 ? covered[0] : games.length === 1 ? games[0]!.id : undefined;
      return id ? loadGame({ id }) : null;
    }

    // Library: Runs, their ticks and trophies. The cached copy's platform counts even when the copy didn't restore
    const cachedCopyPlatform = new Map(collection.filter((item) => item.gameId).map((item) => [item.gameId!, item.platform.slug]));
    const switch2 = platformIds.get("switch-2");
    const switch1 = platformIds.get("switch");
    for (const entry of library) {
      const slug = entry.platformSlug ?? "";
      const row = { kind: "run" as const, title: entry.gameTitle, platform: slug, edition: entry.gameVersionName ?? "" };
      if (!(entry.status in RunStatus)) {
        review.push({ ...row, reason: `unknown status ${entry.status}` });
        continue;
      }
      const cachedCopy = copies.get(entry.gameId) ?? entry.bundles.map((bundle) => copies.get(`bundle:${bundle.name}`)).find(Boolean);
      let game = await findGame(entry.gameCoverUrl, entry.gameTitle);
      // A compilation's own IGDB game is no Game: the copy's Game of the cached title or cover, else its only Game (Super
      // Mario 3D World in its compilation with Bowser's Fury, RetroRealms Arcade in its Double Feature)
      if (typeof game === "string" && cachedCopy) game = (await gameInCopy(cachedCopy, entry.gameTitle, entry.gameCoverUrl)) ?? game;
      if (typeof game === "string") {
        review.push({ ...row, reason: game });
        continue;
      }
      const deviceId = platformIds.get(platformSlug(slug));
      const releases = game.editions.flatMap((edition) => edition.releases);
      // An entry on Switch 2 the cache ties to no copy, of a Game with no Switch 2 Release, plays the owner's one restored
      // copy holding its Switch Release (the Galaxy runs and their compilation)
      const held =
        deviceId === switch2 && !releases.some((row) => row.platformId === switch2)
          ? [...copies.values()].filter((restored) => releases.some((row) => row.platformId === switch1 && restored.releaseIds.has(row.id)))
          : [];
      const copy = cachedCopy ?? (held.length === 1 ? held[0] : undefined);
      // A Switch copy played on Switch 2 is the Switch Release, backward compatible: a Run's copy must hold its Release
      let release = deviceId === switch2 && copy ? releases.find((row) => row.platformId === switch1 && copy.releaseIds.has(row.id)) : undefined;
      let method: PlayMethod = PlayMethod.NATIVE;
      // The Release's Game, which a cached "Remake" makes the remake
      let gameId = game.id;
      if (release) {
        method = PlayMethod.BACKWARD_COMPATIBLE;
        review.push({
          ...row,
          reason: releases.some((row) => row.platformId === switch2)
            ? "may have been the Switch 2 Edition via upgrade pack"
            : "Switch copy played on Switch 2: on the Switch Release, backward compatible",
        });
      } else if (deviceId === switch2 && cachedCopyPlatform.get(entry.gameId) === "switch") {
        review.push({ ...row, reason: "Switch copy played on Switch 2, but the copy wasn't restored on a Switch Release of this Game" });
        continue;
      } else {
        const found = findRelease(game, entry.gameVersionName ?? copy?.edition, slug, coverIgdbId(entry.gameCoverUrl));
        if (typeof found === "string") {
          review.push({ ...row, reason: found });
          continue;
        }
        if (found.guess) review.push({ ...row, reason: found.guess });
        release = found.release;
        gameId = found.game.id;
      }

      const sets = cachedSets(entry.gameId);
      const complete = !!sets && cacheShowsComplete(sets);
      const createdAt = new Date(entry.addedAt);
      let restored = await tx.run.findFirst({ where: { userId, releaseId: release.id, createdAt }, orderBy: OLDEST });
      if (!restored) {
        restored = await tx.run.create({
          data: {
            userId,
            releaseId: release.id,
            deviceId: deviceId ?? null,
            method,
            copyId: copy?.releaseIds.has(release.id) ? copy.id : null,
            status: entry.status as RunStatus,
            createdAt,
            completedAt: complete ? new Date(entry.updatedAt) : null,
          },
        });
        counts.runs++;
      }
      for (const title of (sets ?? []).flatMap((set) => set.achievements.filter((a) => a.isCompleted && a.tier !== "PLATINUM").map((a) => a.title))) {
        const matches = await tx.achievement.findMany({
          where: { title, tier: { not: "PLATINUM" }, achievementSet: { gameId, releases: { some: { id: release.id } } } },
          select: { id: true },
        });
        if (matches.length !== 1) {
          review.push({ kind: "tick", title: entry.gameTitle, platform: slug, edition: title, reason: matches.length ? "several achievements by this title" : "no achievement by this title on the Run's Release" });
          continue;
        }
        counts.ticks += (await tx.runAchievement.createMany({ data: { runId: restored.id, achievementId: matches[0]!.id }, skipDuplicates: true })).count;
      }
      await settleRun(tx, restored.id);
      if (complete) {
        const { ticked, total } = await runProgress(tx, restored.id);
        if (total === 0 || ticked < total) fromCache.push(entry.gameTitle);
      }
    }
    counts.trophies = (await tx.trophy.count({ where: { userId } })) - trophiesBefore;

    // Buylist
    for (const item of buylist) {
      const slug = item.displayPlatform?.slug ?? "";
      const row = { kind: "buylist" as const, title: item.displayTitle, platform: slug, edition: "" };
      if (!(item.priority in BuylistPriority)) {
        review.push({ ...row, reason: `unknown priority ${item.priority}` });
        continue;
      }
      let target: { productId: string } | { releaseId: string };
      if (item.itemType === "BUNDLE") {
        const product = await compilationProduct(item.displayTitle, slug, null);
        if (!product) {
          review.push({ ...row, reason: "no compilation Product of that name on the platform" });
          continue;
        }
        target = { productId: product.id };
      } else {
        const game = await findGame(item.displayCoverUrl, item.displayTitle);
        // A compilation's own IGDB game is no Game: its curated Product, by the cached title (A Link to the Past & Four Swords)
        const product = typeof game === "string" ? await compilationProduct(item.displayTitle, slug, null) : undefined;
        const found = product ?? (typeof game === "string" ? game : findRelease(game, null, slug, coverIgdbId(item.displayCoverUrl)));
        if (typeof found === "string") {
          review.push({ ...row, reason: found });
          continue;
        }
        if ("guess" in found && found.guess) review.push({ ...row, reason: found.guess });
        target = "release" in found ? { releaseId: found.release.id } : { productId: found.id };
      }
      if (await tx.buylistItem.findFirst({ where: { userId, ...target } })) continue;
      await tx.buylistItem.create({ data: { userId, ...target, priority: item.priority as BuylistPriority, addedAt: new Date(item.addedAt) } });
      counts.buylistItems++;
    }

    if (!options.apply) throw ROLLBACK;
  };
  await db.$transaction(run, { timeout: 600_000, maxWait: 60_000 }).catch((error) => {
    if (error !== ROLLBACK) throw error;
  });

  // Written in a dry run too: it's for a person, not the database
  const reviewPath = join(options.recoveryDir, "review.csv");
  const columns = ["kind", "title", "platform", "edition", "reason"] as const;
  writeFileSync(reviewPath, `${[columns.join(","), ...review.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\n")}\n`);
  return { counts, review, fromCache, reviewPath };
}

export function parseArgs(args: string[]): RestoreOptions {
  const options: Partial<RestoreOptions> = { recoveryDir: DEFAULT_RECOVERY_DIR };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--apply") options.apply = true;
    else if (arg === "--owner" || arg === "--owner-file" || arg === "--recovery-dir") {
      const value = args[++i]?.trim();
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg !== "--recovery-dir" && options.owner !== undefined) throw new Error("give --owner or --owner-file, not both");
      if (arg === "--owner") options.owner = value;
      else if (arg === "--owner-file") {
        options.owner = readFileSync(value, "utf8").trim();
        if (!options.owner) throw new Error("--owner-file is empty");
      } else options.recoveryDir = value;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (!options.owner) throw new Error("--owner <supabase user id> or --owner-file <path> is required");
  return options as RestoreOptions;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Restore From App Cache ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      const result = await restoreFromAppCache(prisma, options, console.log);
      console.log(`\nCreated: ${Object.entries(result.counts).map(([what, n]) => `${what} ${n}`).join(", ")}`);
      if (result.fromCache.length > 0) console.log(`Complete from the cache, not the ticks (${result.fromCache.length}): ${result.fromCache.join("; ")}`);
      const reasons = new Map<string, number>();
      for (const row of result.review) {
        const reason = `${row.kind}: ${row.reason.replace(/".*"|#\d+|cover \S+|by .+ and .+/, "…")}`;
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      }
      console.log(`\nFor review (${result.review.length} rows in ${result.reviewPath}):`);
      for (const [reason, n] of [...reasons].sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${String(n).padStart(3)}  ${reason}`);
      if (!options.apply) console.log("\n[DRY RUN] Nothing was written to the database. Run with --apply to write.");
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
