/**
 * Steam sync: preview a user's Steam library against the catalog, then import
 * the games they pick as Steam copies and runs with their unlocks ticked.
 * Every outside system (Steam, IGDB, Supabase, Redis) comes in through
 * SyncDeps, so checks swap them all for fakes.
 */

import { AchievementSetType, AchievementSetVisibility, PlayMethod, ProductFormat, Region, type Prisma, type PrismaClient, type User } from "@prisma/client";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { igdbIdsForSteamApps } from "../igdb.js";
import { logger } from "../logger.js";
import { steamIdFor } from "../supabase.js";
import { deviceSlugFor, listTitles, matchByTitle, statusFor, tierFor } from "./rules.js";
import { gatingSetsWhere, notPlatinum, settleRun } from "../trophies.js";
import { memorySyncStore, redisSyncStore, type PreviewEntry, type SyncStore } from "./store.js";
import { steamApi, type OwnedGame, type SchemaAchievement, type SteamApi } from "./web-api.js";

export interface SyncDeps {
  steam: SteamApi;
  igdbIdsForSteamApps(ids: number[]): Promise<Map<number, number>>;
  steamIdFor(supabaseId: string): Promise<string | null>;
  store: SyncStore;
}

let override: SyncDeps | null = null;

/** Swaps every outside system (checks). Null restores the real ones. */
export function setSteamSyncDeps(next: SyncDeps | null): void {
  override = next;
}

let localStore: SyncStore | null = null;

/**
 * The override, else the real modules with the Redis store. Without Redis,
 * a local server keeps one in-memory store; production returns null.
 */
export function steamSyncDeps(): SyncDeps | null {
  if (override) return override;
  let store = redisSyncStore();
  if (!store && process.env.NODE_ENV !== "production") store = localStore ??= memorySyncStore();
  return store ? { steam: steamApi, igdbIdsForSteamApps, steamIdFor, store } : null;
}

type SyncUser = Pick<User, "id" | "supabaseId">;

export interface PreviewGame {
  appId: number;
  name: string;
  releaseId: string;
  playtimeMinutes: number;
  lastPlayedAt: Date | null;
  synced: boolean;
  playedSinceSync: boolean;
}

export interface Preview {
  status: "READY" | "NOT_CONNECTED" | "NO_GAMES";
  games: PreviewGame[];
  unmatched: Array<{ appId: number; name: string }>;
}

const steamProductWhere = { format: ProductFormat.DIGITAL, storefront: "Steam" } satisfies Prisma.ProductWhereInput;

/** A copy of a Steam product that holds the release. */
export function isSteamCopyWhere(releaseId: string): Prisma.CopyWhereInput {
  return { product: { ...steamProductWhere, releases: { some: { id: releaseId } } } };
}

/**
 * Matches the user's owned Steam apps to `pc` Releases (through IGDB, the
 * default Edition's release first) and keeps the matches for the sync. Writes
 * nothing to the database.
 */
export async function previewSteamLibrary(db: PrismaClient, deps: SyncDeps, user: SyncUser): Promise<Preview> {
  const steamId = await deps.steamIdFor(user.supabaseId);
  if (!steamId) return { status: "NOT_CONNECTED", games: [], unmatched: [] };
  const owned = await deps.steam.ownedGames(steamId);
  if (!owned?.length) return { status: "NO_GAMES", games: [], unmatched: [] };

  const igdbByApp = await deps.igdbIdsForSteamApps(owned.map((game) => game.appId));
  const releases = await db.release.findMany({
    where: { igdbId: { in: [...new Set(igdbByApp.values())] }, platform: { slug: "pc" } },
    select: { id: true, igdbId: true },
    orderBy: [{ edition: { isDefault: "desc" } }, { createdAt: "asc" }],
  });
  const releaseByIgdb = new Map<number, string>();
  for (const { id, igdbId } of releases) {
    if (igdbId !== null && !releaseByIgdb.has(igdbId)) releaseByIgdb.set(igdbId, id);
  }

  const entries: PreviewEntry[] = [];
  const unmatched: Preview["unmatched"] = [];
  for (const game of owned) {
    const igdbId = igdbByApp.get(game.appId);
    const releaseId = igdbId === undefined ? undefined : releaseByIgdb.get(igdbId);
    if (!releaseId) {
      unmatched.push({ appId: game.appId, name: game.name });
      continue;
    }
    entries.push({
      appId: game.appId,
      name: game.name,
      releaseId,
      playtimeMinutes: game.playtimeMinutes,
      deckMinutes: game.deckMinutes,
      recentMinutes: game.recentMinutes,
      lastPlayedAt: game.lastPlayedAt?.toISOString() ?? null,
      hasStats: game.hasStats,
    });
  }
  entries.sort((a, b) => b.playtimeMinutes - a.playtimeMinutes);
  unmatched.sort((a, b) => a.name.localeCompare(b.name));
  await deps.store.savePreview(user.id, entries);

  const copies = await db.copy.findMany({
    where: { userId: user.id, product: { ...steamProductWhere, releases: { some: { id: { in: entries.map((e) => e.releaseId) } } } } },
    select: { product: { select: { releases: { select: { id: true } } } } },
  });
  const synced = new Set(copies.flatMap((copy) => copy.product.releases.map((release) => release.id)));
  const lastSyncs = await deps.store.lastSyncs(user.id);

  const games = entries.map((entry) => {
    const lastPlayedAt = entry.lastPlayedAt ? new Date(entry.lastPlayedAt) : null;
    const isSynced = synced.has(entry.releaseId);
    return {
      appId: entry.appId,
      name: entry.name,
      releaseId: entry.releaseId,
      playtimeMinutes: entry.playtimeMinutes,
      lastPlayedAt,
      synced: isSynced,
      playedSinceSync: isSynced && lastPlayedAt !== null && lastPlayedAt.getTime() > (lastSyncs.get(entry.appId) ?? 0),
    };
  });
  return { status: "READY", games, unmatched };
}

export const MAX_APPS_PER_SYNC = 10;

export interface GameResult {
  appId: number;
  runId: string | null;
  ticked: number;
  trophyEarned: boolean;
  error: string | null;
}

const REFRESH = "Open Steam sync again to refresh your games.";

/**
 * Imports up to 10 apps from the user's latest preview, one at a time. A game
 * that fails reports its error and the rest go on. Refuses the whole call
 * when there's nothing to sync, too much, no Steam identity or no preview
 * holding every app.
 */
export async function syncSteamApps(
  db: PrismaClient,
  deps: SyncDeps,
  user: SyncUser,
  appIds: number[]
): Promise<{ error: MutationError } | { games: GameResult[] }> {
  const ids = [...new Set(appIds)];
  if (ids.length === 0 || ids.length > MAX_APPS_PER_SYNC) {
    return { error: createMutationError(ErrorCode.VALIDATION_ERROR, `Pick between 1 and ${MAX_APPS_PER_SYNC} games.`, "appIds") };
  }
  const steamId = await deps.steamIdFor(user.supabaseId);
  if (!steamId) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, "Connect Steam first.") };
  const preview = await deps.store.loadPreview(user.id);
  const entries = ids.map((id) => preview?.find((entry) => entry.appId === id));
  if (entries.some((entry) => !entry)) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, REFRESH, "appIds") };

  const games: GameResult[] = [];
  for (const entry of entries as PreviewEntry[]) {
    try {
      games.push(await importApp(db, deps, user, steamId, entry));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn({ appId: entry.appId, userId: user.id, error: message }, "Steam sync failed for a game");
      games.push({
        appId: entry.appId,
        runId: null,
        ticked: 0,
        trophyEarned: false,
        error: message.startsWith("Steam ") ? "Steam didn’t answer for this game. Try again in a few minutes." : "Couldn’t import this game.",
      });
      continue;
    }
    await deps.store
      .markSynced(user.id, entry.appId, new Date())
      .catch((error: unknown) => logger.warn({ appId: entry.appId, error }, "Could not record a Steam sync time"));
  }
  if (games.some((game) => !game.error)) {
    await db.user
      .update({ where: { id: user.id }, data: { steamSyncedAt: new Date() } })
      .catch((error: unknown) => logger.warn({ userId: user.id, error }, "Could not record the user's Steam sync time"));
  }
  return { games };
}

/**
 * One app: everything from Steam first, so a Steam failure writes nothing,
 * then the product, copy and run in one transaction that holds the
 * release's lock.
 */
async function importApp(db: PrismaClient, deps: SyncDeps, user: SyncUser, steamId: string, entry: PreviewEntry): Promise<GameResult> {
  const game: OwnedGame = { ...entry, lastPlayedAt: entry.lastPlayedAt ? new Date(entry.lastPlayedAt) : null };
  const unlocks = game.hasStats ? await deps.steam.playerAchievements(steamId, entry.appId) : [];
  if (unlocks.length) {
    const release = await db.release.findUniqueOrThrow({ where: { id: entry.releaseId }, select: { id: true, edition: { select: { gameId: true } } } });
    await ensureSteamList(db, deps.steam, { id: release.id, gameId: release.edition.gameId }, entry.appId, unlocks.map((u) => u.apiName));
  }

  return db.$transaction(
    async (tx) => {
      await lockRelease(tx, entry.releaseId);
      const release = await tx.release.findUniqueOrThrow({ where: { id: entry.releaseId }, select: { id: true, platformId: true } });
      const productId = await steamProductFor(tx, release, entry.name);
      const copy =
        (await tx.copy.findFirst({ where: { userId: user.id, productId }, orderBy: { createdAt: "asc" }, select: { id: true } })) ??
        (await tx.copy.create({ data: { userId: user.id, productId }, select: { id: true } }));
      const runId = await runFor(tx, user.id, release, copy.id, game);
      const achieved = unlocks.filter((u) => u.achieved);
      if (achieved.length === 0) return { appId: entry.appId, runId, ticked: 0, trophyEarned: false, error: null };

      const hadTrophy = (await tx.trophy.count({ where: { userId: user.id, releaseId: release.id } })) > 0;
      const targets = await tx.achievement.findMany({
        where: { steamApiName: { in: achieved.map((u) => u.apiName) }, achievementSet: { releases: { some: { id: release.id } } }, ...notPlatinum },
        select: { id: true, steamApiName: true },
      });
      const unlockedAt = new Map(achieved.map((u) => [u.apiName, u.unlockedAt]));
      const { count: ticked } = await tx.runAchievement.createMany({
        // An unlock Steam has no time for is dated now (the column's default)
        data: targets.map((a) => ({ runId, achievementId: a.id, earnedAt: unlockedAt.get(a.steamApiName ?? "") ?? undefined })),
        skipDuplicates: true,
      });
      const last = await tx.runAchievement.aggregate({
        where: { runId, achievement: { ...notPlatinum, achievementSet: gatingSetsWhere(release.id) } },
        _max: { earnedAt: true },
      });
      await settleRun(tx, runId, { completedAt: last._max.earnedAt ?? undefined });
      const trophyEarned = !hadTrophy && (await tx.trophy.count({ where: { userId: user.id, releaseId: release.id } })) > 0;
      return { appId: entry.appId, runId, ticked, trophyEarned, error: null };
    },
    { timeout: 30_000 }
  );
}

/**
 * Serializes sync writes for one release: its product, and its lists. Xbox
 * and PlayStation sync take it too, since an Xbox PC title lands on the same
 * `pc` release as Steam.
 */
export async function lockRelease(tx: Prisma.TransactionClient, releaseId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`steam:${releaseId}`}))`;
}

/** The Steam product holding just this release, created when missing. A compilation doesn't count. */
async function steamProductFor(tx: Prisma.TransactionClient, release: { id: string; platformId: string }, name: string): Promise<string> {
  const candidates = await tx.product.findMany({
    where: { ...steamProductWhere, platformId: release.platformId, releases: { some: { id: release.id } } },
    select: { id: true, _count: { select: { releases: true } } },
    orderBy: { createdAt: "asc" },
  });
  const single = candidates.find((product) => product._count.releases === 1);
  if (single) return single.id;
  const created = await tx.product.create({
    data: {
      name,
      platformId: release.platformId,
      format: ProductFormat.DIGITAL,
      storefront: "Steam",
      region: Region.WORLDWIDE,
      releases: { connect: { id: release.id } },
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * The user's latest run on a Steam copy of the release; else their latest
 * copy-less run, which gets this copy and nothing else; else a new run.
 */
async function runFor(
  tx: Prisma.TransactionClient,
  userId: string,
  release: { id: string; platformId: string },
  copyId: string,
  game: OwnedGame
): Promise<string> {
  const latest = [{ createdAt: "desc" as const }, { id: "asc" as const }];
  const onSteam = await tx.run.findFirst({ where: { userId, releaseId: release.id, copy: isSteamCopyWhere(release.id) }, orderBy: latest, select: { id: true } });
  if (onSteam) return onSteam.id;
  const loose = await tx.run.findFirst({ where: { userId, releaseId: release.id, copyId: null }, orderBy: latest, select: { id: true } });
  if (loose) {
    await tx.run.update({ where: { id: loose.id }, data: { copyId } });
    return loose.id;
  }
  const slug = deviceSlugFor(game);
  const deviceId = slug === "pc" ? release.platformId : ((await tx.platform.findUnique({ where: { slug }, select: { id: true } }))?.id ?? release.platformId);
  const created = await tx.run.create({
    data: { userId, releaseId: release.id, deviceId, method: PlayMethod.NATIVE, copyId, status: statusFor(game), steamAppId: game.appId },
    select: { id: true },
  });
  return created.id;
}

export const STEAM_LIST_TITLE = "Steam Achievements";

/** OFFICIAL lists linked to the release: the only lists Steam's API names go on. */
const officialOn = (releaseId: string) => ({ type: AchievementSetType.OFFICIAL, releases: { some: { id: releaseId } } }) satisfies Prisma.AchievementSetWhereInput;

async function knownApiNames(db: Prisma.TransactionClient, releaseId: string): Promise<Set<string>> {
  const rows = await db.achievement.findMany({
    where: { achievementSet: officialOn(releaseId), steamApiName: { not: null } },
    select: { steamApiName: true },
  });
  return new Set(rows.map((row) => row.steamApiName!));
}

/**
 * Makes sure every one of `apiNames` has an achievement on the release, the
 * first time anyone syncs the app:
 * - no achievement mapped yet: map Steam's achievements onto the release's
 *   OFFICIAL lists by title when at least half match (never onto a
 *   Platinum), else create a Steam list;
 * - a Steam list exists: append the achievements it lacks;
 * - otherwise (a mapped, curated list): only log what's missing.
 * Steam is asked only when a name is unknown, and before the lock is taken.
 */
export async function ensureSteamList(
  db: PrismaClient,
  steam: SteamApi,
  release: { id: string; gameId: string },
  appId: number,
  apiNames: string[]
): Promise<void> {
  const missing = (known: Set<string>) => apiNames.filter((name) => !known.has(name));
  if (missing(await knownApiNames(db, release.id)).length === 0) return;
  const [schema, percents] = await Promise.all([steam.schema(appId), steam.globalPercentages(appId)]);
  if (schema.length === 0) return;
  const tiered = (entries: SchemaAchievement[], titles: string[]) =>
    entries.map((a, i) => ({
      title: titles[i] ?? a.displayName,
      description: a.description,
      iconUrl: a.iconUrl,
      tier: tierFor(percents.get(a.apiName)),
      steamApiName: a.apiName,
    }));

  await db.$transaction(
    async (tx) => {
      await lockRelease(tx, release.id);
      const known = await knownApiNames(tx, release.id);
      const unknown = missing(known);
      if (unknown.length === 0) return;

      if (known.size === 0) {
        const ours = await tx.achievement.findMany({
          where: { achievementSet: officialOn(release.id), ...notPlatinum },
          select: { id: true, title: true },
          orderBy: [{ achievementSet: { countsTowardTrophy: "desc" } }, { achievementSet: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
        });
        const { byApiName, unmatched } = matchByTitle(schema, ours);
        if (byApiName.size * 2 >= schema.length) {
          for (const [steamApiName, id] of byApiName) await tx.achievement.update({ where: { id }, data: { steamApiName } });
          if (unmatched.length) logger.info({ releaseId: release.id, appId, unmatched }, "Steam achievements with no match in the mapped lists");
          return;
        }
        await tx.achievementSet.create({
          data: {
            title: STEAM_LIST_TITLE,
            type: AchievementSetType.OFFICIAL,
            visibility: AchievementSetVisibility.PUBLIC,
            countsTowardTrophy: true,
            gameId: release.gameId,
            releases: { connect: { id: release.id } },
            achievements: { create: tiered(schema, listTitles(schema)) },
          },
        });
        return;
      }

      const steamList = await tx.achievementSet.findFirst({
        where: { ...officialOn(release.id), title: STEAM_LIST_TITLE, createdByUserId: null },
        select: { id: true, achievements: { select: { title: true, steamApiName: true } } },
      });
      if (!steamList) {
        logger.info({ releaseId: release.id, appId, unknown }, "Steam achievements missing from a mapped list");
        return;
      }
      const inList = new Set(steamList.achievements.map((a) => a.steamApiName));
      const added = schema.filter((a) => !inList.has(a.apiName));
      const taken = new Set(steamList.achievements.map((a) => a.title));
      const fresh = listTitles(added);
      const titles = added.map((a, i) => {
        const title = fresh[i] ?? a.displayName;
        return taken.has(title) ? `${a.displayName} (${a.apiName})` : title;
      });
      await tx.achievement.createMany({ data: tiered(added, titles).map((a) => ({ ...a, achievementSetId: steamList.id })) });
    },
    { timeout: 30_000 }
  );
}
