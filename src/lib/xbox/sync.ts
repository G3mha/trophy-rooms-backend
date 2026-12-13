/**
 * Xbox sync: preview a user's Xbox title history against the catalog, then
 * import the titles they pick as runs with their achievements ticked,
 * creating a title's list the first time anyone syncs it. Every outside
 * system (Xbox, Supabase, Redis) comes in through XboxSyncDeps, so checks
 * swap them all for fakes.
 */

import { AchievementTier, ExternalSource, type PrismaClient, type User } from "@prisma/client";
import { importConsoleTitle, runConsoleBatch, type SyncGameResult } from "../console-sync/import.js";
import { ensureExternalLists, knownExternalIds } from "../console-sync/lists.js";
import { matchTitles, platformSlugs, XBOX_PLATFORMS } from "../console-sync/match.js";
import { memoryConsoleStore, previewGames, redisConsoleStore, type ConsoleEntry, type ConsoleStore, type PreviewGame } from "../console-sync/store.js";
import { AppError, createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { getRedis } from "../redis.js";
import { tierFor } from "../steam/rules.js";
import { xuidFor } from "../supabase.js";
import { XboxApiError, xboxApi, type XboxAchievement, type XboxApi } from "./api.js";
import { loadXboxToken, type XboxToken } from "./auth.js";

export interface XboxSyncDeps {
  xbox: XboxApi;
  xuidFor(supabaseId: string): Promise<string | null>;
  loadToken(xuid: string): Promise<XboxToken | null>;
  store: ConsoleStore;
}

let override: XboxSyncDeps | null = null;

/** Swaps every outside system (checks, local scripts). Null restores the real ones. */
export function setXboxSyncDeps(next: XboxSyncDeps | null): void {
  override = next;
}

let localStore: ConsoleStore | null = null;

/**
 * The override, else the real modules with Redis. Without Redis, a local
 * server keeps previews in memory and has no tokens, since only the bridge
 * stores them; production returns null.
 */
export function xboxSyncDeps(): XboxSyncDeps | null {
  if (override) return override;
  const redis = getRedis();
  const store = redisConsoleStore();
  if (redis && store) return { xbox: xboxApi, xuidFor, loadToken: (xuid) => loadXboxToken(redis, xuid), store };
  if (process.env.NODE_ENV === "production") return null;
  return { xbox: xboxApi, xuidFor, loadToken: async () => null, store: (localStore ??= memoryConsoleStore()) };
}

type SyncUser = Pick<User, "id" | "supabaseId">;

export interface XboxPreview {
  status: "READY" | "NOT_CONNECTED" | "NEEDS_AUTHORIZATION" | "NO_GAMES";
  games: PreviewGame[];
  unmatched: Array<{ id: string; name: string }>;
}

const SIGN_IN_AGAIN = "Sign in with Xbox again to sync.";
const XBOX_DEVICES = new Set(["XboxSeries", "XboxOne", "PC", "Xbox360"]);
const expired = (error: unknown) => error instanceof XboxApiError && error.status === 401;

/** The user's XUID, and their token when the bridge holds one for that XUID. */
async function identity(deps: XboxSyncDeps, user: SyncUser): Promise<{ xuid: string | null; token: XboxToken | null }> {
  const xuid = await deps.xuidFor(user.supabaseId);
  const token = xuid ? await deps.loadToken(xuid) : null;
  return { xuid, token: token?.xuid === xuid ? token : null };
}

/**
 * Matches the user's played Xbox games to releases and keeps the matches for
 * the sync. Writes nothing to the database.
 */
export async function previewXbox(db: PrismaClient, deps: XboxSyncDeps, user: SyncUser): Promise<XboxPreview> {
  const empty = (status: XboxPreview["status"]): XboxPreview => ({ status, games: [], unmatched: [] });
  const { xuid, token } = await identity(deps, user);
  if (!xuid) return empty("NOT_CONNECTED");
  if (!token) return empty("NEEDS_AUTHORIZATION");
  let titles;
  try {
    titles = await deps.xbox.titleHistory(token);
  } catch (error) {
    if (expired(error)) return empty("NEEDS_AUTHORIZATION");
    if (error instanceof XboxApiError) throw new AppError("Xbox didn’t answer. Try again in a few minutes.", ErrorCode.INTERNAL_ERROR);
    throw error;
  }
  // Xbox also lists PC games its app only noticed (Win32) and phone games: no Xbox achievements, so left out
  const games = titles.filter((title) => title.type === "Game" && title.devices.some((device) => XBOX_DEVICES.has(device)));
  if (games.length === 0) return empty("NO_GAMES");

  // An Xbox 360 game, even one played on an Xbox One, is the 360 release, which sync can't read yet
  const matched = await matchTitles(
    db,
    games.map((title) => ({
      id: title.titleId,
      name: title.name,
      platforms: title.devices.includes("Xbox360") ? [] : platformSlugs(XBOX_PLATFORMS, title.devices),
      playedAt: title.lastPlayedAt,
    }))
  );
  const entries: ConsoleEntry[] = [];
  const unmatched: XboxPreview["unmatched"] = [];
  for (const title of games) {
    const releaseId = matched.get(title.titleId);
    if (!releaseId) {
      unmatched.push({ id: title.titleId, name: title.name });
      continue;
    }
    entries.push({ id: title.titleId, name: title.name, releaseId, lastPlayedAt: title.lastPlayedAt?.toISOString() ?? null, earned: title.earned, total: title.total });
  }
  entries.sort((a, b) => (b.lastPlayedAt ?? "").localeCompare(a.lastPlayedAt ?? ""));
  unmatched.sort((a, b) => a.name.localeCompare(b.name));
  return { status: "READY", games: await previewGames(deps.store, "xbox", user.id, entries), unmatched };
}

export const XBOX_LIST_TITLE = "Xbox Achievements";

/**
 * Rarity as Steam does it when Xbox has it (contract 2 never did in the
 * spike); else 50+ Gamerscore GOLD, 30+ SILVER, otherwise BRONZE, which keeps
 * Bronze the most common on the 10 to 50 scale games use.
 */
export function xboxTierFor(achievement: Pick<XboxAchievement, "rarityPercent" | "gamerscore">): AchievementTier {
  if (achievement.rarityPercent !== null) return tierFor(achievement.rarityPercent);
  if (achievement.gamerscore >= 50) return AchievementTier.GOLD;
  if (achievement.gamerscore >= 30) return AchievementTier.SILVER;
  return AchievementTier.BRONZE;
}

/**
 * Imports up to 10 titles from the user's latest preview. A token that
 * expires mid-batch stops it, since every later title would fail too.
 */
export async function syncXbox(
  db: PrismaClient,
  deps: XboxSyncDeps,
  user: SyncUser,
  ids: string[]
): Promise<{ error: MutationError } | { games: SyncGameResult[] }> {
  const { xuid, token } = await identity(deps, user);
  if (!xuid) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, "Connect Xbox first.") };
  if (!token) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, SIGN_IN_AGAIN) };
  return runConsoleBatch(db, deps.store, "xbox", user.id, ids, {
    refresh: "Open Xbox sync again to refresh your games.",
    syncedAtField: "xboxSyncedAt",
    importOne: (entry) => importTitle(db, deps, user.id, token, entry),
    errorFor: (error) => {
      if (expired(error)) return { message: SIGN_IN_AGAIN, stopsBatch: true };
      if (error instanceof XboxApiError) return { message: "Xbox didn’t answer for this game. Try again in a few minutes.", stopsBatch: false };
      return { message: "Couldn’t import this game.", stopsBatch: false };
    },
  });
}

/** One title: everything from Xbox first, so an Xbox failure writes nothing. */
async function importTitle(db: PrismaClient, deps: XboxSyncDeps, userId: string, token: XboxToken, entry: ConsoleEntry) {
  const achievements = await deps.xbox.achievements(token, entry.id);
  const externalId = (a: XboxAchievement) => `${entry.id}:${a.id}`;
  if (achievements.length) {
    const release = await db.release.findUniqueOrThrow({
      where: { id: entry.releaseId },
      select: { id: true, edition: { select: { gameId: true } }, platform: { select: { name: true } } },
    });
    const known = await knownExternalIds(db, ExternalSource.XBOX, release.id);
    if (achievements.some((a) => !known.has(externalId(a)))) {
      await ensureExternalLists(db, ExternalSource.XBOX, { id: release.id, gameId: release.edition.gameId, platformName: release.platform.name }, [
        {
          title: XBOX_LIST_TITLE,
          countsTowardTrophy: true,
          achievements: achievements.map((a) => ({ externalId: externalId(a), title: a.name, description: a.description, iconUrl: a.iconUrl, tier: xboxTierFor(a) })),
        },
      ]);
    }
  }
  return importConsoleTitle(db, userId, {
    source: ExternalSource.XBOX,
    releaseId: entry.releaseId,
    lastPlayedAt: entry.lastPlayedAt ? new Date(entry.lastPlayedAt) : null,
    tag: { xboxTitleId: entry.id },
    unlocks: achievements.filter((a) => a.achieved).map((a) => ({ externalId: externalId(a), unlockedAt: a.unlockedAt })),
  });
}
