/**
 * Add what IGDB knows about the catalog's Games beyond their main entries.
 * Runs after import-platform-games.ts, over every Game with an IGDB id:
 *
 * - Remakes (IGDB `remakes`) are their own Games, linked REMAKE_OF the
 *   original. A remake the platform import didn't bring in goes through its
 *   filters and creation here (so do the remakes of those); one that fails
 *   them is reported.
 * - Remasters, ports and expanded games (Ultimate Marvel vs. Capcom 3) are
 *   Releases of the original Game. A remaster or port the platform import
 *   made a Game of its own is folded in: its Releases move under an Edition
 *   of the original and its Game is deleted. An expanded game that is a Game
 *   of its own, or that the curated data makes one, stays one. A Game older than the
 *   original, or one anything hangs off (runs, copies, products, buylist
 *   items, lists, DLC, relations, showcases), is reported and left alone. A
 *   remaster or port not in the catalog gets Releases on the platforms where
 *   it passes the platform import's gate (non-retail, quality bar, Japanese or
 *   junk title, a shipped Western release there).
 * - Version children (IGDB `version_parent`) are Editions of their Game, with
 *   a Release on each platform where they shipped in a Western region. A
 *   child that only adds physical extras (PHYSICAL_EXTRAS_EDITION, or a
 *   version, remaster or port the curated physicalExtras names, R43) is a
 *   Product variant, not an Edition: it's listed in --extras-out instead.
 *   So is a child, remaster or port that is an emulated store re-release
 *   (EMULATED_RE_RELEASE: ACA NeoGeo, Arcade Archives, ...), which R32 makes
 *   a DIGITAL Product holding the original Release. The CSV's kind column
 *   says which.
 * - DLC and expansions are DLC rows on the Game's Releases on their
 *   platforms. Standalone expansions are Games and aren't followed. Editions
 *   get no included DLC here; that comes from the curated data only.
 *
 * Edition names: IGDB's version title, else "Remastered" for a remaster,
 * else the name past the original's. A child or port with the original's own
 * name goes under the default Edition. DLC are named by the part past the
 * Game's title ("Watch Dogs: Bad Blood" is Watch Dogs' "Bad Blood"). Editions
 * are matched by (Game, slug) and DLC by (Game, slug of that name). A Release
 * carries the IGDB id of the entry it came from, and a Game with a Release of
 * that entry on the platform under any Edition (a renamed one too) has it.
 * ReleaseDates are every region's earliest shipped date on the platform.
 *
 * Each Game's writes, and each fold, are one transaction, so a crash leaves
 * whole games and a rerun finishes the job. A second run changes nothing.
 *
 * Usage:
 *   npx tsx scripts/import-game-relations.ts [--extras-out extras.csv] [--apply]
 * Dry run unless --apply. A dry run can't plan what follows from a remake it
 * would create (its relation, editions and DLC). The extras CSV is a review
 * sheet (scripts/lib/review-sheet.ts) for the curated data to turn rows into
 * Products.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DLCType, GameRelationKind, PrismaClient, type Prisma } from "@prisma/client";
import {
  fetchEditionsOf,
  fetchGamesByIds,
  fetchRelatedGames,
  fetchReleaseDates,
  getCoverUrl,
  IGDB_PLATFORM_MAP,
  PLATFORM_GAME_FIELDS,
  WESTERN_RELEASE_REGION_IDS,
  type IgdbCandidateGame,
  type IgdbEditionRow,
  type IgdbRelatedRow,
  type IgdbReleaseDateRow,
} from "../src/lib/igdb.js";
import {
  curatedRemovals,
  datesByGame,
  editionName,
  isCuratedGame,
  isCuratedPhysicalExtras,
  isEmulatedReRelease,
  isPhysicalExtrasEdition,
  looksNonRetail,
  screenCandidate,
  slugify,
  type GameDates,
} from "./lib/catalog-import.js";
import { dlcName, findOrCreateDlc } from "./lib/dlc.js";
import { importPlatformGames } from "./import-platform-games.js";

export interface RelationsOptions {
  apply?: boolean;
  extrasOut?: string;
}

/** An IGDB entry left out, with the slug of the Game it relates to. */
export interface Skip {
  game: string;
  igdbId: number;
  name: string;
  reason: string;
}

// An IGDB child the curated data turns into a Product, not an Edition: physical extras, or an emulated store re-release (R32)
export interface Extra {
  kind: "physical-extras" | "emulated-re-release";
  parentSlug: string;
  parentIgdbId: number;
  name: string;
  igdbId: number;
}

// IGDB's games with platforms as ids, as fetched here
type IgdbGame = Omit<IgdbCandidateGame, "platforms"> & { platforms?: number[]; version_title?: string };
type Source = Pick<IgdbGame, "id" | "name" | "cover">;
type Platform = { id: string; slug: string };

const BATCH = 500;
const DETAIL_FIELDS = `${PLATFORM_GAME_FIELDS}, platforms, version_title`;
const DLC_FIELDS = "id, name, summary, cover.image_id, platforms";

const asCandidate = ({ platforms: _platforms, ...game }: IgdbGame): IgdbCandidateGame => game;
const coverOf = (game: Source) => (game.cover?.image_id ? getCoverUrl(game.cover.image_id, "cover_big") : null);
const getOrSet = <K, V>(map: Map<K, V>, key: K, make: () => V): V => {
  const value = map.get(key) ?? make();
  map.set(key, value);
  return value;
};
// An expanded game (Ultimate Marvel vs. Capcom 3, FIFA 14's PS4 version) is named like a port
const remastersAndPorts = (row: IgdbRelatedRow | undefined) =>
  [
    ...(row?.remasters ?? []).map((id) => ({ kind: "remaster" as const, id })),
    ...(row?.ports ?? []).map((id) => ({ kind: "port" as const, id })),
    ...(row?.expanded_games ?? []).map((id) => ({ kind: "expanded" as const, id })),
  ].sort((a, b) => a.id - b.id);

// ---------------------------------------------------------------------------
// The catalog in memory, kept up to date as the run writes
// ---------------------------------------------------------------------------

interface ModelGame {
  id: string;
  igdbId: number | null;
  title: string;
  slug: string;
  coverUrl: string | null;
  first: Date | null;
}
interface ModelEdition {
  id: string;
  gameId: string;
  slug: string;
  isDefault: boolean;
}
interface ModelRelease {
  id: string;
  editionId: string;
  platformId: string;
  igdbId: number | null;
  coverUrl: string | null;
}
interface Model {
  games: Map<string, ModelGame>;
  gameIdByIgdbId: Map<number, string>;
  editionsByGame: Map<string, ModelEdition[]>;
  releasesByEdition: Map<string, ModelRelease[]>;
  // Games with a Release of the IGDB entry
  releaseGames: Map<number, Set<string>>;
}

async function loadModel(db: PrismaClient): Promise<Model> {
  const [games, editions, releases] = await Promise.all([
    db.game.findMany({ select: { id: true, igdbId: true, title: true, slug: true, coverUrl: true, firstReleaseDate: true } }),
    db.edition.findMany({ select: { id: true, gameId: true, slug: true, isDefault: true } }),
    db.release.findMany({ select: { id: true, editionId: true, platformId: true, igdbId: true, coverUrl: true } }),
  ]);
  const model: Model = { games: new Map(), gameIdByIgdbId: new Map(), editionsByGame: new Map(), releasesByEdition: new Map(), releaseGames: new Map() };
  for (const { firstReleaseDate, ...game } of games) {
    model.games.set(game.id, { ...game, first: firstReleaseDate });
    if (game.igdbId !== null) model.gameIdByIgdbId.set(game.igdbId, game.id);
  }
  const gameOfEdition = new Map(editions.map((edition) => [edition.id, edition.gameId]));
  for (const edition of editions) getOrSet(model.editionsByGame, edition.gameId, () => []).push(edition);
  for (const release of releases) addRelease(model, gameOfEdition.get(release.editionId)!, release);
  return model;
}

function addRelease(model: Model, gameId: string, release: ModelRelease) {
  getOrSet(model.releasesByEdition, release.editionId, () => []).push(release);
  if (release.igdbId !== null) getOrSet(model.releaseGames, release.igdbId, () => new Set()).add(gameId);
}

const releasesOf = (model: Model, gameId: string) =>
  (model.editionsByGame.get(gameId) ?? []).flatMap((edition) => model.releasesByEdition.get(edition.id) ?? []);

// "" is the default Edition
const editionOf = (model: Model, gameId: string, name: string) =>
  (model.editionsByGame.get(gameId) ?? []).find((edition) => (name ? edition.slug === slugify(name) : edition.isDefault));

// Oldest first, so a rerun folds and creates in the order the first run did
const byAge = (a: Pick<ModelGame, "first" | "igdbId">, b: Pick<ModelGame, "first" | "igdbId">) =>
  (a.first?.getTime() ?? Infinity) - (b.first?.getTime() ?? Infinity) || (a.igdbId ?? 0) - (b.igdbId ?? 0);

// Anything a fold would lose: user data, lists, DLC, relations
export async function gamesWithData(db: PrismaClient | Prisma.TransactionClient, gameIds: string[]): Promise<Set<string>> {
  const [games, releases] = await Promise.all([
    db.game.findMany({
      where: { id: { in: gameIds } },
      select: { id: true, _count: { select: { achievementSets: true, dlcs: true, relationsFrom: true, relationsTo: true, showcaseEntries: true } } },
    }),
    db.release.findMany({
      where: { edition: { gameId: { in: gameIds } } },
      select: {
        edition: { select: { gameId: true } },
        _count: { select: { runs: true, trophies: true, products: true, buylistItems: true, achievementSets: true } },
      },
    }),
  ]);
  const used = (counts: Record<string, number>) => Object.values(counts).some((n) => n > 0);
  return new Set([
    ...games.filter((game) => used(game._count)).map((game) => game.id),
    ...releases.filter((release) => used(release._count)).map((release) => release.edition.gameId),
  ]);
}

// ---------------------------------------------------------------------------
// Folding a Game into another (here for remasters and ports, and in
// apply-curated-catalog.ts for the curated merges)
// ---------------------------------------------------------------------------

type FoldGame = Pick<ModelGame, "id" | "coverUrl" | "first" | "igdbId">;
type FoldRelease = { id: string; platformId: string; coverUrl: string | null };

export interface Fold {
  source: FoldGame;
  original: FoldGame;
  // The original's Edition the source's Releases go under: "" is its default Edition
  name: string;
  // That Edition, when the original has it, with its Releases
  target: { id: string; releases: Array<Pick<FoldRelease, "platformId">> } | undefined;
  moving: FoldRelease[];
  // gamesWithData has the source
  hasData: boolean;
}

/** Why the fold can't happen, or null. */
export function foldBlocker({ source, original, name, target, moving, hasData }: Fold): string | null {
  // IGDB also lists an original under its newer entry's ports; the older Game stays the Game
  if (byAge(source, original) < 0) return "older-than-original";
  if (hasData) return "has-user-or-catalog-data";
  if (name && !slugify(name)) return "no-slug";
  const taken = new Set((target?.releases ?? []).map((release) => release.platformId));
  if (moving.some((release) => taken.has(release.platformId)) || new Set(moving.map((release) => release.platformId)).size < moving.length) {
    return "edition-on-platform";
  }
  if (!name && !target) return "no-default-edition";
  return null;
}

// The remaster's own cover, as for a Release joined from another IGDB entry
export const foldCover = (release: Pick<FoldRelease, "coverUrl">, source: FoldGame, original: FoldGame) =>
  release.coverUrl ?? (source.coverUrl !== original.coverUrl ? source.coverUrl : null);

/** The fold's writes, once foldBlocker allows it: the Edition made if missing, the Releases moved, the source Game deleted. Returns the Edition's id. */
export async function foldInto(tx: Prisma.TransactionClient, { source, original, name, target, moving }: Fold): Promise<string> {
  const editionId = target?.id ?? (await tx.edition.create({ data: { gameId: original.id, name, slug: slugify(name) }, select: { id: true } })).id;
  for (const release of moving) {
    await tx.release.update({ where: { id: release.id }, data: { editionId, coverUrl: foldCover(release, source, original) } });
  }
  await tx.game.delete({ where: { id: source.id } });
  return editionId;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

// Thrown by the first write of a probe: the game has something to write
const NEEDS_WRITE = new Error("needs write");
type Mode = { tx: Prisma.TransactionClient | null; probe: boolean };

export async function importGameRelations(db: PrismaClient, options: RelationsOptions, log: (line: string) => void = () => {}) {
  const apply = options.apply ?? false;
  const counts: Record<string, number> = {};
  const count = (key: string, n = 1) => void (counts[key] = (counts[key] ?? 0) + n);
  const skipped: Skip[] = [];
  const extras: Extra[] = [];
  let planned = 0;
  const plannedId = (kind: string) => `planned:${kind}:${++planned}`;
  const transaction = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction(work, { timeout: 120_000 });

  const platformByIgdbId = new Map<number, Platform>();
  for (const platform of await db.platform.findMany({ where: { hasReleases: true }, select: { id: true, slug: true } })) {
    for (const igdbId of IGDB_PLATFORM_MAP[platform.slug] ?? []) platformByIgdbId.set(igdbId, platform);
  }

  // 1. Remakes the platform import didn't bring in, through its filters and
  // creation, then those remakes' own remakes
  log("\nRemakes");
  const related = new Map<number, IgdbRelatedRow>();
  const fetched = new Set<number>();
  const attempted = new Set<number>();
  for (;;) {
    const [games, releases] = await Promise.all([
      db.game.findMany({ where: { igdbId: { not: null } }, select: { igdbId: true, slug: true } }),
      db.release.findMany({ where: { igdbId: { not: null } }, select: { igdbId: true } }),
    ]);
    const known = new Set([...games, ...releases].map((row) => row.igdbId!));
    const unfetched = games.map((game) => game.igdbId!).filter((id) => !fetched.has(id));
    unfetched.forEach((id) => fetched.add(id));
    for (const row of await fetchRelatedGames(unfetched)) related.set(row.id, row);

    const originalOf = new Map<number, string>();
    for (const game of games) {
      for (const id of related.get(game.igdbId!)?.remakes ?? []) if (!originalOf.has(id)) originalOf.set(id, game.slug);
    }
    const missing = [...originalOf.keys()].filter((id) => !known.has(id) && !attempted.has(id)).sort((a, b) => a - b);
    if (missing.length === 0) break;
    missing.forEach((id) => attempted.add(id));

    const details = new Map((await fetchGamesByIds<IgdbGame>(missing, DETAIL_FIELDS)).map((game) => [game.id, game]));
    const byPlatform = new Map<number, IgdbCandidateGame[]>();
    const slugs = new Set<string>();
    for (const game of details.values()) {
      for (const igdbPlatformId of new Set(game.platforms ?? [])) {
        const platform = platformByIgdbId.get(igdbPlatformId);
        if (!platform) continue;
        getOrSet(byPlatform, igdbPlatformId, () => []).push(asCandidate(game));
        slugs.add(platform.slug);
      }
    }
    const result = slugs.size > 0 ? await importPlatformGames(db, { platforms: [...slugs], games: byPlatform, apply }, log) : { platforms: [] };
    const decisions = result.platforms.flatMap((platform) => platform.decisions);
    for (const row of decisions) if (row.action !== "skip") count(row.action === "create" ? "remake-game" : "remake-release");
    for (const id of missing) {
      const rows = decisions.filter((row) => row.igdbId === id);
      if (rows.some((row) => row.action !== "skip")) continue;
      const reason = [...new Set(rows.map((row) => row.reason))].join(", ") || (details.has(id) ? "no-catalog-platform" : "not-on-igdb");
      skipped.push({ game: originalOf.get(id)!, igdbId: id, name: details.get(id)?.name ?? "", reason });
    }
    // A dry run created nothing to follow
    if (!apply) break;
  }

  const model = await loadModel(db);
  const originals = () => [...model.games.values()].filter((game) => game.igdbId !== null).sort(byAge);

  // 2. Remasters and ports: details for those that are Games (their version
  // title) and those not in the catalog (the gate)
  const portIds = new Set<number>();
  for (const game of originals()) {
    for (const { id } of remastersAndPorts(related.get(game.igdbId!))) {
      const gameId = model.gameIdByIgdbId.get(id);
      if (gameId ? gameId !== game.id : !model.releaseGames.has(id)) portIds.add(id);
    }
  }
  const details = new Map((await fetchGamesByIds<IgdbGame>([...portIds], DETAIL_FIELDS)).map((game) => [game.id, game]));

  log("\nRemasters and ports imported as their own Games");
  const foldable = [...portIds].map((id) => model.gameIdByIgdbId.get(id)).filter((id): id is string => id !== undefined);
  const withData = foldable.length > 0 ? await gamesWithData(db, foldable) : new Set<string>();
  for (const original of originals()) {
    if (!model.games.has(original.id)) continue;
    for (const { kind, id } of remastersAndPorts(related.get(original.igdbId!))) {
      const sourceId = model.gameIdByIgdbId.get(id);
      // An expanded game the catalog has as its own Game was curated that way (Metal Slug XX)
      if (!sourceId || sourceId === original.id || kind === "expanded") continue;
      const source = model.games.get(sourceId)!;
      const name = details.get(id)?.version_title?.trim() || (kind === "remaster" ? "Remastered" : editionName(source.title, original.title));
      const target = editionOf(model, original.id, name);
      const moving = releasesOf(model, sourceId);
      const plan: Fold = {
        source,
        original,
        name,
        target: target && { id: target.id, releases: model.releasesByEdition.get(target.id) ?? [] },
        moving,
        hasData: withData.has(sourceId),
      };
      const blocker = foldBlocker(plan);
      if (blocker) {
        skipped.push({ game: original.slug, igdbId: id, name: source.title, reason: blocker });
        continue;
      }

      const fold = async (tx: Prisma.TransactionClient | null) => {
        const edition = target ?? { id: plannedId("edition"), gameId: original.id, slug: slugify(name), isDefault: false };
        if (tx) edition.id = await foldInto(tx, plan);
        if (!target) {
          getOrSet(model.editionsByGame, original.id, () => []).push(edition);
          count("edition");
        }
        for (const release of moving) {
          const coverUrl = foldCover(release, source, original);
          const from = model.releasesByEdition.get(release.editionId)!;
          from.splice(from.indexOf(release), 1);
          Object.assign(release, { editionId: edition.id, coverUrl });
          getOrSet(model.releasesByEdition, edition.id, () => []).push(release);
          if (release.igdbId !== null) {
            model.releaseGames.get(release.igdbId)!.delete(sourceId);
            model.releaseGames.get(release.igdbId)!.add(original.id);
          }
        }
        model.games.delete(sourceId);
        model.editionsByGame.delete(sourceId);
        if (source.igdbId !== null) model.gameIdByIgdbId.delete(source.igdbId);
      };
      await (apply ? transaction(fold) : fold(null));
      count("fold");
      log(`  ${apply ? "folded" : "would fold"} ${source.slug} into ${original.slug} (${name || "default Edition"})`);
    }
  }

  // 3. Per batch of Games: version children, remasters and ports not in the
  // catalog, remake relations, DLC
  log("\nEditions, releases, remake relations and DLC");
  // R33: the Releases the curated data removes, per platform, its Games found after the folds above
  const removals = new Map<string, ReturnType<typeof curatedRemovals>>();
  const removedOn = (platform: Platform, gameId: string, editionName: string) =>
    getOrSet(removals, platform.slug, () =>
      curatedRemovals(platform.slug, {
        byIgdbId: (id) => model.gameIdByIgdbId.get(id) ?? (model.releaseGames.get(id)?.size === 1 ? [...model.releaseGames.get(id)!][0] : undefined),
        bySlug: (slug) => [...model.games.values()].find((game) => game.slug === slug)?.id,
        byTitle: (title) => [...model.games.values()].filter((game) => game.title.toLowerCase() === title.toLowerCase()).map((game) => game.id),
      })
    ).blocks(gameId, editionName ? slugify(editionName) : "standard");
  const list = originals();
  for (let start = 0; start < list.length; start += BATCH) {
    const batch = list.slice(start, start + BATCH);
    const gameIds = batch.map((game) => game.id);
    const children = new Map<number, IgdbEditionRow[]>();
    for (const child of (await fetchEditionsOf(batch.map((game) => game.igdbId!))).sort((a, b) => a.id - b.id)) {
      getOrSet(children, child.version_parent, () => []).push(child);
    }
    const dlcIds = new Set(batch.flatMap((game) => [...(related.get(game.igdbId!)?.dlcs ?? []), ...(related.get(game.igdbId!)?.expansions ?? [])]));
    const dlcDetails = new Map((await fetchGamesByIds<IgdbGame>([...dlcIds], DLC_FIELDS)).map((dlc) => [dlc.id, dlc]));
    const dated = [
      ...[...children.values()].flat().map((child) => child.id),
      ...batch.flatMap((game) => remastersAndPorts(related.get(game.igdbId!)).map(({ id }) => id)).filter((id) => details.has(id)),
    ];
    const dateRows: IgdbReleaseDateRow[] = dated.length > 0 ? await fetchReleaseDates(dated) : [];
    const datesOnPlatform = new Map<string, Map<number, GameDates>>();
    const shippedOn = (platform: Platform, igdbId: number) =>
      getOrSet(datesOnPlatform, platform.slug, () => datesByGame(dateRows, IGDB_PLATFORM_MAP[platform.slug]!, WESTERN_RELEASE_REGION_IDS)).get(igdbId);

    const dlcRows = new Map<string, { id: string; releaseIds: Set<string> }>();
    for (const dlc of await db.dLC.findMany({ where: { gameId: { in: gameIds } }, select: { id: true, gameId: true, slug: true, releases: { select: { id: true } } } })) {
      dlcRows.set(`${dlc.gameId} ${dlc.slug}`, { id: dlc.id, releaseIds: new Set(dlc.releases.map((release) => release.id)) });
    }
    const remakeLinks = new Set(
      (await db.gameRelation.findMany({ where: { kind: GameRelationKind.REMAKE_OF, toGameId: { in: gameIds } }, select: { fromGameId: true, toGameId: true } })).map(
        (link) => `${link.fromGameId} ${link.toGameId}`
      )
    );

    for (const game of batch) {
      const row = related.get(game.igdbId!);
      const work = async ({ tx, probe }: Mode) => {
        const skip = (igdbId: number, name: string, reason: string) => {
          if (!probe) skipped.push({ game: game.slug, igdbId, name, reason });
        };

        const createEdition = async (name: string) => {
          if (probe) throw NEEDS_WRITE;
          const edition: ModelEdition = { id: plannedId("edition"), gameId: game.id, slug: slugify(name), isDefault: false };
          if (tx) edition.id = (await tx.edition.create({ data: { gameId: game.id, name, slug: edition.slug }, select: { id: true } })).id;
          getOrSet(model.editionsByGame, game.id, () => []).push(edition);
          count("edition");
          return edition;
        };

        // A Release of `source` under the Edition `name` on each of its
        // platforms where it passes `gate` and shipped in a Western region
        const addReleases = async (source: Source, name: string, igdbPlatformIds: number[], gate?: (platform: Platform) => string | null) => {
          if (name && !slugify(name)) return skip(source.id, source.name, "no-slug");
          if (!name && !editionOf(model, game.id, "")) return skip(source.id, source.name, "no-default-edition");
          const reasons = new Set<string>();
          let found = false;
          for (const platform of new Set(igdbPlatformIds.map((id) => platformByIgdbId.get(id)).filter((p): p is Platform => p !== undefined))) {
            const failed = removedOn(platform, game.id, name) ? "curated-removal" : gate?.(platform);
            const shipped = failed ? undefined : shippedOn(platform, source.id);
            if (failed || !shipped) {
              reasons.add(failed ?? "no-shipped-release");
              continue;
            }
            // Under any Edition: the curated data may have renamed the one it went under
            if (releasesOf(model, game.id).some((release) => release.igdbId === source.id && release.platformId === platform.id)) {
              found = true;
              continue;
            }
            if ((model.releasesByEdition.get(editionOf(model, game.id, name)?.id ?? "") ?? []).some((release) => release.platformId === platform.id)) {
              reasons.add("edition-on-platform");
              continue;
            }
            if (probe) throw NEEDS_WRITE;
            const edition = editionOf(model, game.id, name) ?? (await createEdition(name));
            const cover = coverOf(source);
            const release: ModelRelease = {
              id: plannedId("release"),
              editionId: edition.id,
              platformId: platform.id,
              igdbId: source.id,
              coverUrl: cover && cover !== game.coverUrl ? cover : null,
            };
            const releaseDates = [...shipped.byRegion].map(([region, date]) => ({ region, date }));
            if (tx) {
              const { id: _planned, ...data } = release;
              release.id = (await tx.release.create({ data: { ...data, releaseDates: { create: releaseDates } }, select: { id: true } })).id;
            }
            addRelease(model, game.id, release);
            count("release");
            found = true;
          }
          if (!found) skip(source.id, source.name, [...reasons].sort().join(", ") || "no-catalog-platform");
        };

        const listExtra = (kind: Extra["kind"], child: { id: number; name: string }) => {
          if (!probe) extras.push({ kind, parentSlug: game.slug, parentIgdbId: game.igdbId!, name: child.name, igdbId: child.id });
        };
        for (const child of children.get(game.igdbId!) ?? []) {
          if (isPhysicalExtrasEdition(child.name, game.title, child.version_title) || isCuratedPhysicalExtras(child.id)) {
            listExtra("physical-extras", child);
            continue;
          }
          if (isEmulatedReRelease(child.name, game.title, child.version_title)) {
            listExtra("emulated-re-release", child);
            continue;
          }
          await addReleases(child, editionName(child.name, game.title, child.version_title), child.platforms ?? []);
        }

        for (const { kind, id } of remastersAndPorts(row)) {
          // A Game of its own was folded or reported above
          if (model.gameIdByIgdbId.has(id)) continue;
          const owners = model.releaseGames.get(id);
          const port = details.get(id);
          if (owners) {
            if (!owners.has(game.id)) skip(id, port?.name ?? "", "release-of-another-game");
          } else if (!port) {
            skip(id, "", "not-on-igdb");
          } else if (kind === "expanded" && isCuratedGame(id)) {
            // As an Edition here, apply-curated-catalog.ts would find its Release and not make the Game
            skip(id, port.name, "curated-game");
          } else if (looksNonRetail(asCandidate(port))) {
            skip(id, port.name, "non-retail");
          } else if (isCuratedPhysicalExtras(id) || (kind === "expanded" && isPhysicalExtrasEdition(port.name, game.title, port.version_title))) {
            listExtra("physical-extras", port);
          } else if (isEmulatedReRelease(port.name, game.title, port.version_title)) {
            listExtra("emulated-re-release", port);
          } else {
            const name = port.version_title?.trim() || (kind === "remaster" ? "Remastered" : editionName(port.name, game.title));
            await addReleases(port, name, port.platforms ?? [], (platform) => screenCandidate(asCandidate(port), platform.slug, false));
          }
        }

        for (const id of row?.remakes ?? []) {
          // A remake that failed the platform import was reported above
          const remakeId = model.gameIdByIgdbId.get(id) ?? [...(model.releaseGames.get(id) ?? [])][0];
          if (!remakeId || remakeLinks.has(`${remakeId} ${game.id}`)) continue;
          if (remakeId === game.id) {
            skip(id, "", "remake-is-a-release-of-the-original");
            continue;
          }
          if (probe) throw NEEDS_WRITE;
          if (tx) await tx.gameRelation.create({ data: { fromGameId: remakeId, toGameId: game.id, kind: GameRelationKind.REMAKE_OF } });
          remakeLinks.add(`${remakeId} ${game.id}`);
          count("remake-of");
        }

        const addOns = [
          ...(row?.dlcs ?? []).map((id) => ({ id, type: DLCType.DLC })),
          ...(row?.expansions ?? []).map((id) => ({ id, type: DLCType.EXPANSION })),
        ];
        for (const { id, type } of addOns) {
          const dlc = dlcDetails.get(id);
          const slug = slugify(dlc ? dlcName(dlc.name, game.title) : "");
          if (!dlc || !slug) {
            skip(id, dlc?.name ?? "", dlc ? "no-slug" : "not-on-igdb");
            continue;
          }
          const platformIds = new Set((dlc.platforms ?? []).map((igdbId) => platformByIgdbId.get(igdbId)?.id));
          const releaseIds = releasesOf(model, game.id)
            .filter((release) => platformIds.has(release.platformId))
            .map((release) => release.id);
          let known = dlcRows.get(`${game.id} ${slug}`);
          if (!known) {
            if (probe) throw NEEDS_WRITE;
            known = { id: plannedId("dlc"), releaseIds: new Set() };
            if (tx) {
              const created = await findOrCreateDlc(tx, { gameId: game.id, gameTitle: game.title, name: dlc.name, type, description: dlc.summary?.trim() || null, coverUrl: coverOf(dlc) });
              known.id = created.id;
            }
            dlcRows.set(`${game.id} ${slug}`, known);
            count("dlc");
          }
          const unlinked = releaseIds.filter((releaseId) => !known.releaseIds.has(releaseId));
          if (unlinked.length > 0) {
            if (probe) throw NEEDS_WRITE;
            if (tx) await tx.dLC.update({ where: { id: known.id }, data: { releases: { connect: unlinked.map((releaseId) => ({ id: releaseId })) } } });
            unlinked.forEach((releaseId) => known.releaseIds.add(releaseId));
            count("dlc-link", unlinked.length);
          }
        }
      };

      // Only a Game with something to write opens a transaction: a rerun is mostly reads
      const writes = apply && (await work({ tx: null, probe: true }).then(() => false, (error) => (error === NEEDS_WRITE ? true : Promise.reject(error))));
      await (writes ? transaction((tx) => work({ tx, probe: false })) : work({ tx: null, probe: false }));
    }
  }

  if (options.extrasOut) {
    const csv = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const lines = [
      "decision,kind,parent_slug,parent_igdb_id,child_name,child_igdb_id",
      ...extras.map((row) => ["", row.kind, row.parentSlug, String(row.parentIgdbId), row.name, String(row.igdbId)].map(csv).join(",")),
    ];
    writeFileSync(options.extrasOut, `${lines.join("\n")}\n`);
    log(`\nWrote ${extras.length} extras to ${options.extrasOut}`);
  }

  log(`\n${apply ? "" : "Would have: "}${Object.entries(counts).map(([key, n]) => `${key} ${n}`).join(", ") || "nothing to write"}`);
  const ofKind = (kind: Extra["kind"]) => extras.filter((row) => row.kind === kind).length;
  log(`Extras skipped: ${ofKind("physical-extras")} physical-extras, ${ofKind("emulated-re-release")} emulated re-releases`);
  for (const skip of skipped) log(`  skipped ${skip.reason}: ${skip.name || "?"} #${skip.igdbId} (${skip.game})`);
  return { counts, skipped, extras };
}

function parseArgs(args: string[]): RelationsOptions {
  const options: RelationsOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--apply") options.apply = true;
    else if (arg === "--extras-out") {
      const value = args[++i];
      if (value === undefined) throw new Error("--extras-out needs a file");
      options.extrasOut = value.trim();
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Import Game Relations (IGDB) ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      await importGameRelations(prisma, options, console.log);
      if (!options.apply) console.log("\n[DRY RUN] Nothing was written. Run with --apply to import.");
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
