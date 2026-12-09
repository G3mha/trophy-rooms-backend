/**
 * Import IGDB's games per platform into Games, their default Edition,
 * Releases and ReleaseDates. Rewrites import-platform-region.ts for the
 * Game / Edition / Release model; the decisions live in lib/catalog-import.ts.
 *
 * Per platform: IGDB's main games there (game_type 0, no version_parent),
 * minus homebrew, ROM hacks and fan games, games below the catalog's quality
 * bar, Japanese-script titles (unless --include-japanese-titles), junk titles,
 * games the platform already has, and games with no shipped release on it in
 * North America, Europe, Australia, New Zealand, Brazil or worldwide (with
 * --region, in that region). Each remaining game becomes a Release of an
 * existing Game it's the same game as, or a new Game with its Standard
 * Edition, or is skipped as a duplicate (decideGame). Its ReleaseDates are
 * its shipped releases on the platform, earliest per region; a new Game is
 * dated by its first release in the regions above on any platform. A game
 * skipped as a same-titled game already on the platform, whose own IGDB game
 * a later platform makes a Game, joins that Game at the end of the run (R45),
 * so the result doesn't depend on platform order.
 *
 * A Switch 2 game whose Game is on Switch isn't imported: its Switch 2
 * Edition needs the official name and cover, so it's listed in --plan-out as
 * needs-edition-name for the curated data to add.
 *
 * Every game is written in one transaction, so a crash leaves whole games.
 * A rerun skips releases it finds by IGDB id and decides the rest the same
 * way, so it ends where an uninterrupted run would.
 *
 * Without --platform, every platform with releases runs, oldest launch
 * (PlatformRelease) first and Switch before Switch 2.
 *
 * Usage:
 *   npx tsx scripts/import-platform-games.ts [--platform <slug>]... [--region NA|EU|JP] [--limit n]
 *     [--include-japanese-titles] [--plan-out plan.csv] [--apply]
 * Dry run unless --apply. The plan CSV has one row per game that got past the
 * filters, in the columns of the old reviewed Switch 2 sheet (now switch2Editions
 * in scripts/data/curated-catalog.ts, which apply-curated-catalog.ts
 * --switch2-plan names the needs-edition-name rows from) plus platform, action
 * and reason (switch_2_release is the date on the row's platform).
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GameType, PrismaClient } from "@prisma/client";
import { normalizeForSearch } from "../src/lib/normalize-search.js";
import {
  fetchGamesByIds,
  fetchPlatformGames,
  fetchReleaseDates,
  getCoverUrl,
  IGDB_PLATFORM_MAP,
  WESTERN_RELEASE_REGION_IDS,
  type IgdbCandidateGame,
} from "../src/lib/igdb.js";
import {
  addGame,
  addRelease,
  curatedRemovals,
  datesByGame,
  decideGame,
  developerLookups,
  developersOf,
  emptyCatalog,
  gameCredits,
  gameSlug,
  looksNonRetail,
  normalizeTitle,
  regionOf,
  screenCandidate,
  type Candidate,
  type Catalog,
  type KnownGame,
} from "./lib/catalog-import.js";

export interface ImportOptions {
  platforms?: string[];
  region?: "NA" | "EU" | "JP";
  limit?: number;
  includeJapaneseTitles?: boolean;
  planOut?: string;
  apply?: boolean;
  // The IGDB games to consider per IGDB platform id, instead of each platform's
  // whole catalog (import-game-relations.ts brings remakes in through here)
  games?: ReadonlyMap<number, IgdbCandidateGame[]>;
}

export interface DecisionRow {
  igdbId: number;
  title: string;
  action: "create" | "join" | "skip";
  reason: string;
}

const REGION_IDS = { NA: [2], EU: [1], JP: [5] } as const;
// Switch 2 games already on Switch need an edition name (decideGame)
const BASE_PLATFORM: Record<string, string> = { "switch-2": "switch" };
const STANDARD = { name: "Standard", slug: "standard", isDefault: true };
const PAGE = 500; // fetchPlatformGames' page size
const PLAN_COLUMNS = [
  "platform",
  "action",
  "reason",
  "decision",
  "game",
  "family_slug",
  "family_date",
  "switch_2_release",
  "igdb_game",
  "edition_name",
  "switch_2_cover",
  "notes",
] as const;
type PlanRow = Record<(typeof PLAN_COLUMNS)[number], string>;

type Platform = { id: string; slug: string; name: string };

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";
const coverOf = (game: IgdbCandidateGame) => (game.cover?.image_id ? getCoverUrl(game.cover.image_id, "cover_big") : null);

// A game skipped for another game's title on a platform, kept to join its own Game if a later platform makes one (R45)
interface TitleSkip {
  platform: Platform;
  basePlatformId: string | null;
  candidate: Candidate;
  releaseDates: Array<{ region: ReturnType<typeof regionOf>; date: Date }>;
  decision: DecisionRow;
  row: PlanRow;
}

/** A Release of `joined` on the platform, made from the candidate's IGDB game. */
async function joinGame(db: PrismaClient, catalog: Catalog, joined: KnownGame, platform: Platform, candidate: Candidate, releaseDates: TitleSkip["releaseDates"], apply: boolean) {
  const { game } = candidate;
  // Another IGDB entry's own cover; the Game's own entry shows the Game's
  const cover = coverOf(game);
  const coverUrl = cover && game.id !== joined.igdbId && cover !== joined.coverUrl ? cover : null;
  if (apply) {
    const release = { platformId: platform.id, igdbId: game.id, coverUrl, releaseDates: { create: releaseDates } };
    if (joined.defaultEditionId) {
      await db.release.create({ data: { editionId: joined.defaultEditionId, ...release } });
    } else {
      // A Game from elsewhere without its default Edition gets it here
      joined.defaultEditionId = (await db.edition.create({ data: { gameId: joined.id, ...STANDARD, releases: { create: release } } })).id;
    }
  }
  addRelease(catalog, joined, platform.id, game.id, candidate.here);
}

async function selectPlatforms(db: PrismaClient, slugs: string[] | undefined): Promise<Platform[]> {
  const all = await db.platform.findMany({
    where: { hasReleases: true },
    select: { id: true, slug: true, name: true, launchDates: { select: { releaseDate: true } } },
  });
  const importable = all.filter((platform) => IGDB_PLATFORM_MAP[platform.slug]?.length);
  const unknown = (slugs ?? []).filter((slug) => !importable.some((platform) => platform.slug === slug));
  if (unknown.length > 0) throw new Error(`Unknown platform or platform without releases: ${unknown.join(", ")}`);

  const launch = (platform: (typeof all)[number]) => Math.min(...platform.launchDates.map((row) => row.releaseDate.getTime()));
  const ordered = importable
    .filter((platform) => !slugs || slugs.includes(platform.slug))
    // Undated platforms (Infinity) last, by slug
    .sort((a, b) => launch(a) - launch(b) || a.slug.localeCompare(b.slug));
  for (const [enhanced, base] of Object.entries(BASE_PLATFORM)) {
    const at = ordered.findIndex((platform) => platform.slug === enhanced);
    const baseAt = ordered.findIndex((platform) => platform.slug === base);
    if (at >= 0 && at < baseAt) ordered.splice(baseAt, 0, ...ordered.splice(at, 1));
  }
  return ordered;
}

// Four flat queries rather than nested includes: the catalog holds tens of thousands of games
async function loadCatalog(db: PrismaClient, regionIds: readonly number[]): Promise<Catalog> {
  const regions = new Set(regionIds.map(regionOf));
  const [games, editions, releases, releaseDates] = await Promise.all([
    db.game.findMany({ select: { id: true, slug: true, title: true, igdbId: true, firstReleaseDate: true, coverUrl: true, type: true } }),
    db.edition.findMany({ select: { id: true, gameId: true, isDefault: true } }),
    db.release.findMany({ select: { id: true, editionId: true, platformId: true, igdbId: true } }),
    db.releaseDate.findMany({ select: { releaseId: true, region: true, date: true } }),
  ]);
  const catalog = emptyCatalog();
  const defaultEdition = new Map(editions.filter((edition) => edition.isDefault).map((edition) => [edition.gameId, edition.id]));
  const gameOfEdition = new Map(editions.map((edition) => [edition.id, edition.gameId]));
  for (const game of games) {
    addGame(catalog, {
      id: game.id,
      slug: game.slug,
      title: game.title,
      igdbId: game.igdbId,
      first: game.firstReleaseDate,
      coverUrl: game.coverUrl,
      baseGame: game.type === GameType.BASE_GAME,
      defaultEditionId: defaultEdition.get(game.id) ?? null,
    });
  }
  // A release's date "here" is its earliest in the run's regions, as for the games being imported
  const here = new Map<string, Date>();
  for (const row of releaseDates) {
    const current = here.get(row.releaseId);
    if (regions.has(row.region) && (!current || row.date < current)) here.set(row.releaseId, row.date);
  }
  for (const release of releases) {
    const game = catalog.games.get(gameOfEdition.get(release.editionId)!)!;
    addRelease(catalog, game, release.platformId, release.igdbId, here.get(release.id) ?? null);
  }
  return catalog;
}

async function importPlatform(
  db: PrismaClient,
  platform: Platform,
  catalog: Catalog,
  basePlatformId: string | null,
  options: ImportOptions,
  regionIds: readonly number[],
  plan: PlanRow[],
  titleSkips: TitleSkip[],
  log: (line: string) => void
): Promise<DecisionRow[]> {
  const igdbIds = IGDB_PLATFORM_MAP[platform.slug]!;
  const decisions: DecisionRow[] = [];
  const drop = (game: IgdbCandidateGame, reason: string) =>
    decisions.push({ igdbId: game.id, title: game.name, action: "skip", reason });

  // Main games on the platform; --limit counts the retail-looking ones
  let games: IgdbCandidateGame[] = [];
  for (const igdbId of igdbIds) {
    for (let offset = 0; !(options.limit && games.length >= options.limit); offset += PAGE) {
      const page = options.games ? (offset ? [] : (options.games.get(igdbId) ?? [])) : await fetchPlatformGames(igdbId, { offset });
      for (const game of page) {
        if (looksNonRetail(game)) drop(game, "non-retail");
        else games.push(game);
      }
      if (page.length < PAGE) break;
    }
  }
  if (options.limit) games = games.slice(0, options.limit);

  const onPlatform = catalog.releaseIgdbIdsByPlatform.get(platform.id) ?? new Set<number>();
  const unidentified = catalog.unidentifiedTitlesByPlatform.get(platform.id) ?? new Set<string>();
  const seen = new Set<number>();
  const screened = games.filter((game) => {
    const reason =
      screenCandidate(game, platform.slug, options.includeJapaneseTitles ?? false) ??
      (onPlatform.has(game.id) || seen.has(game.id) ? "already-imported" : null) ??
      (unidentified.has(normalizeTitle(game.name)) ? "unidentified-title-on-platform" : null);
    seen.add(game.id);
    if (reason) drop(game, reason);
    return !reason;
  });

  // Release dates last, only for games past the cheaper filters
  log(`  ${games.length} retail-looking IGDB games, ${screened.length} past the filters; fetching release dates`);
  const dates = datesByGame(await fetchReleaseDates(screened.map((game) => game.id)), igdbIds, regionIds);
  const candidates: Candidate[] = [];
  for (const game of screened) {
    const gameDates = dates.get(game.id);
    if (gameDates) candidates.push({ game, title: game.name.trim(), first: gameDates.first, here: gameDates.here });
    else drop(game, "no-shipped-release");
  }

  const lookups = developerLookups(candidates, catalog);
  for (const id of lookups) catalog.developers.set(id, new Set());
  for (const game of await fetchGamesByIds<IgdbCandidateGame>(lookups, "involved_companies.company.name, involved_companies.developer")) {
    catalog.developers.set(game.id, developersOf(game));
  }

  // The pooler closes connections left idle while IGDB is read, and Prisma
  // only finds out when the next query fails; reconnecting avoids that
  if (options.apply) await db.$disconnect();

  // Games known by IGDB id go first, so a second IGDB entry for one of them
  // (PixelMaker has two on Wii U) is seen as a game already on the platform
  const known = (candidate: Candidate) => catalog.gameIdByIgdbId.has(candidate.game.id);
  const removed = curatedRemovals(platform.slug, {
    byIgdbId: (id) => catalog.gameIdByIgdbId.get(id),
    bySlug: (slug) => [...catalog.games.values()].find((game) => game.slug === slug)?.id,
    byTitle: (title) => (catalog.gamesByTitle.get(normalizeTitle(title)) ?? []).map((game) => game.id),
  });
  for (const candidate of [...candidates.filter(known), ...candidates.filter((candidate) => !known(candidate))]) {
    const { game, title } = candidate;
    const decision = decideGame(candidate, { catalog, platformId: platform.id, basePlatformId });
    // R33: a Release the curated data removes is never made
    if (
      decision.action === "create"
        ? removed.blocksNew(game.id, gameSlug(game, title, new Set()))
        : decision.action === "join" && removed.blocks(decision.gameId, "standard")
    ) {
      drop(game, "curated-removal");
      continue;
    }
    const releaseDates = [...dates.get(game.id)!.byRegion].map(([region, date]) => ({ region, date }));
    let target = "gameId" in decision ? catalog.games.get(decision.gameId)! : undefined;

    if (decision.action === "create") {
      const slug = gameSlug(game, title, catalog.slugs);
      const coverUrl = coverOf(game);
      let id = `planned:${game.id}`;
      let defaultEditionId: string | null = null;
      if (options.apply) {
        const created = await db.game.create({
          data: {
            title,
            slug,
            searchTitle: normalizeForSearch(title),
            igdbId: game.id,
            description: game.summary?.trim() || null,
            coverUrl,
            ...gameCredits(game),
            firstReleaseDate: candidate.first,
            type: GameType.BASE_GAME,
            editions: {
              create: { ...STANDARD, releases: { create: { platformId: platform.id, igdbId: game.id, releaseDates: { create: releaseDates } } } },
            },
          },
          select: { id: true, editions: { select: { id: true } } },
        });
        id = created.id;
        defaultEditionId = created.editions[0]!.id;
      }
      target = addGame(catalog, { id, slug, title, igdbId: game.id, first: candidate.first, coverUrl, baseGame: true, defaultEditionId });
      catalog.developers.set(game.id, developersOf(game));
      addRelease(catalog, target, platform.id, game.id, candidate.here);
    } else if (decision.action === "join") {
      await joinGame(db, catalog, target!, platform, candidate, releaseDates, options.apply ?? false);
    }

    const row: DecisionRow = { igdbId: game.id, title, action: decision.action, reason: decision.reason };
    decisions.push(row);
    const planRow: PlanRow = {
      platform: platform.slug,
      action: decision.reason === "needs-edition-name" ? decision.reason : decision.action,
      reason: decision.reason,
      decision: "",
      game: title,
      family_slug: target?.slug ?? "",
      family_date: day(target?.first ?? null),
      switch_2_release: day(candidate.here),
      igdb_game: `${game.slug ?? ""} #${game.id}`,
      edition_name: "",
      switch_2_cover: "",
      notes: "note" in decision ? (decision.note ?? "") : "",
    };
    plan.push(planRow);
    if (decision.reason === "title-on-platform") titleSkips.push({ platform, basePlatformId, candidate, releaseDates, decision: row, row: planRow });
  }
  return decisions;
}

function summarize(decisions: DecisionRow[], apply: boolean): string[] {
  return (["create", "join", "skip"] as const).map((action) => {
    const rows = decisions.filter((row) => row.action === action);
    const reasons = new Map<string, number>();
    for (const row of rows) reasons.set(row.reason, (reasons.get(row.reason) ?? 0) + 1);
    const detail = action === "create" ? "" : ` (${[...reasons].sort().map(([reason, count]) => `${reason} ${count}`).join(", ")})`;
    return `  ${apply ? "" : "would "}${action}: ${rows.length}${rows.length ? detail : ""}`;
  });
}

const csvCell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export async function importPlatformGames(db: PrismaClient, options: ImportOptions, log: (line: string) => void = () => {}) {
  const regionIds = options.region ? REGION_IDS[options.region] : WESTERN_RELEASE_REGION_IDS;
  const platforms = await selectPlatforms(db, options.platforms);
  const platformIdBySlug = new Map(
    (await db.platform.findMany({ select: { id: true, slug: true } })).map((platform) => [platform.slug, platform.id])
  );
  const catalog = await loadCatalog(db, regionIds);
  const plan: PlanRow[] = [];
  const results: Array<{ slug: string; decisions: DecisionRow[] }> = [];
  const titleSkips: TitleSkip[] = [];

  for (const platform of platforms) {
    log(`\n${platform.name} (${platform.slug})`);
    const basePlatformId = platformIdBySlug.get(BASE_PLATFORM[platform.slug] ?? "") ?? null;
    const decisions = await importPlatform(db, platform, catalog, basePlatformId, options, regionIds, plan, titleSkips, log);
    for (const line of summarize(decisions, options.apply ?? false)) log(line);
    results.push({ slug: platform.slug, decisions });
  }

  // R45: the result can't depend on platform order. A game skipped for another's title whose own IGDB game a later
  // platform made a Game is decided again, as the next run would: IGDB identity beats a title collision
  const later = titleSkips.filter((skip) => catalog.gameIdByIgdbId.has(skip.candidate.game.id));
  if (later.length > 0) log(`\nSkipped for another game's title, then made a Game on a later platform (R45): ${later.length}`);
  for (const skip of later) {
    const { platform, candidate } = skip;
    const decision = decideGame(candidate, { catalog, platformId: platform.id, basePlatformId: skip.basePlatformId });
    const removed = curatedRemovals(platform.slug, {
      byIgdbId: (id) => catalog.gameIdByIgdbId.get(id),
      bySlug: (slug) => [...catalog.games.values()].find((game) => game.slug === slug)?.id,
      byTitle: (title) => (catalog.gamesByTitle.get(normalizeTitle(title)) ?? []).map((game) => game.id),
    });
    // A curated removal keeps it off the platform, as it would on the next run
    if (decision.action === "join" && removed.blocks(decision.gameId, "standard")) continue;
    const target = "gameId" in decision ? catalog.games.get(decision.gameId)! : undefined;
    if (decision.action === "join") await joinGame(db, catalog, target!, platform, candidate, skip.releaseDates, options.apply ?? false);
    Object.assign(skip.decision, { action: decision.action, reason: decision.reason });
    Object.assign(skip.row, {
      action: decision.reason === "needs-edition-name" ? decision.reason : decision.action,
      reason: decision.reason,
      family_slug: target?.slug ?? "",
      family_date: day(target?.first ?? null),
    });
    log(`  ${platform.slug}: ${candidate.title} #${candidate.game.id} ${decision.action} ${decision.reason}${target ? ` (${target.slug})` : ""}`);
  }

  if (options.planOut) {
    const lines = [PLAN_COLUMNS.join(","), ...plan.map((row) => PLAN_COLUMNS.map((column) => csvCell(row[column])).join(","))];
    writeFileSync(options.planOut, `${lines.join("\n")}\n`);
    log(`\nWrote ${plan.length} rows to ${options.planOut}`);
  }
  return { platforms: results };
}

function parseArgs(args: string[]): ImportOptions {
  const options: ImportOptions = {};
  const platforms: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const value = () => {
      const next = args[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next.trim();
    };
    if (arg === "--platform") platforms.push(value().toLowerCase());
    else if (arg === "--region") {
      const region = value().toUpperCase();
      if (!(region in REGION_IDS)) throw new Error(`--region must be NA, EU or JP, got ${region}`);
      options.region = region as ImportOptions["region"];
    } else if (arg === "--limit") {
      const limit = Number.parseInt(value(), 10);
      if (!(limit > 0)) throw new Error("--limit must be a positive number");
      options.limit = limit;
    } else if (arg === "--include-japanese-titles") options.includeJapaneseTitles = true;
    else if (arg === "--plan-out") options.planOut = value();
    else if (arg === "--apply") options.apply = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (platforms.length > 0) options.platforms = platforms;
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Import Platform Games (IGDB) ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      console.log(`Regions: ${options.region ?? "Western"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      await importPlatformGames(prisma, options, console.log);
      if (!options.apply) console.log("\n[DRY RUN] Nothing was written. Run with --apply to import.");
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
