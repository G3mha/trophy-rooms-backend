/**
 * RetroAchievements sync: preview a linked user's started RA games against the
 * catalog, then import the ones they pick as runs with every unlock ticked,
 * softcore included. A game's set becomes its "RetroAchievements list" the
 * first time anyone syncs it, or maps onto the one the list scripts imported.
 * A subset becomes an optional list of its own that never gates the trophy.
 */

import { AchievementSetType, ExternalSource, PlayMethod, type PrismaClient, type User } from "@prisma/client";
import { importConsoleTitle, runConsoleBatch, type SyncGameResult } from "../console-sync/import.js";
import { ensureExternalLists, knownExternalIds } from "../console-sync/lists.js";
import { matchTitles } from "../console-sync/match.js";
import { previewGames, type ConsoleEntry, type PreviewGame } from "../console-sync/store.js";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { gatingSetsWhere } from "../trophies.js";
import { RaBusyError, RaKeyError, RaUnavailableError } from "./api.js";
import type { RaDeps } from "./deps.js";
import { openRaKey } from "./key.js";
import { RA_LIST_TITLE, RA_PLATFORMS, raAchievements, raDate, raTitle, subsetListTitle } from "./rules.js";

type SyncUser = Pick<User, "id" | "raUlid" | "raUsername" | "raApiKey">;

export interface RetroAchievementsPreview {
  status: "READY" | "NOT_LINKED" | "KEY_REFUSED" | "NO_GAMES" | "UNAVAILABLE";
  games: PreviewGame[];
  unmatched: Array<{ id: string; name: string }>;
}

const BUSY = "RetroAchievements is busy right now. Try again in a few minutes.";
const UNAVAILABLE = "RetroAchievements sync isn’t available right now.";
const KEY_REFUSED = "RetroAchievements didn’t accept your API key. Link RetroAchievements again with your current key.";
const raDown = (error: unknown) => error instanceof RaUnavailableError || error instanceof RaBusyError;

/** The linked account's ULID and opened key, or null when either is missing or the key can't be opened. */
function account(user: SyncUser): { ulid: string; key: string } | null {
  const key = user.raApiKey ? openRaKey(user.raApiKey) : null;
  return user.raUlid && key ? { ulid: user.raUlid, key } : null;
}

/**
 * Matches the linked account's started games that have a set to releases and
 * keeps the matches for the sync. Every name of a " | " title has to land on
 * the same release, so a set never goes to the wrong one of two games. A
 * subset rides on its base game's row when that's in the list too, and syncs
 * with it. Writes nothing to the database.
 */
export async function previewRetroAchievements(db: PrismaClient, deps: RaDeps, user: SyncUser): Promise<RetroAchievementsPreview> {
  const empty = (status: RetroAchievementsPreview["status"]): RetroAchievementsPreview => ({ status, games: [], unmatched: [] });
  const linked = account(user);
  if (!linked) return empty("NOT_LINKED");
  let started;
  try {
    started = (await deps.ra.games(linked.key, linked.ulid)).filter((game) => game.total > 0);
  } catch (error) {
    if (error instanceof RaKeyError) return empty("KEY_REFUSED");
    if (raDown(error)) return empty("UNAVAILABLE");
    throw error;
  }
  if (started.length === 0) return empty("NO_GAMES");

  const candidates = started.map((game) => ({ game, names: raTitle(game.title)?.names, platform: RA_PLATFORMS[game.consoleId] }));
  const matched = await matchTitles(
    db,
    candidates.flatMap(({ game, names, platform }) =>
      names && platform ? names.map((name, i) => ({ id: `${game.gameId}#${i}`, name, platforms: [platform], playedAt: game.lastUnlockAt })) : []
    )
  );
  const entries: ConsoleEntry[] = [];
  const unmatched: RetroAchievementsPreview["unmatched"] = [];
  for (const { game, names } of candidates) {
    const releases = new Set((names ?? []).map((_name, i) => matched.get(`${game.gameId}#${i}`)));
    const [releaseId] = releases;
    if (releases.size !== 1 || !releaseId) {
      unmatched.push({ id: String(game.gameId), name: game.title });
      continue;
    }
    entries.push({ id: String(game.gameId), name: game.title, releaseId, lastPlayedAt: game.lastUnlockAt?.toISOString() ?? null, earned: game.earned, total: game.total });
  }
  const isSubset = (entry: ConsoleEntry) => raTitle(entry.name)?.subset != null;
  const bases = new Map(entries.filter((entry) => !isSubset(entry)).map((entry) => [entry.releaseId, entry]));
  const rows: ConsoleEntry[] = [];
  for (const entry of entries) {
    const base = isSubset(entry) ? bases.get(entry.releaseId) : undefined;
    if (!base) {
      rows.push(entry);
      continue;
    }
    base.addOns = [...(base.addOns ?? []), entry];
    base.earned += entry.earned;
    base.total += entry.total;
    if ((entry.lastPlayedAt ?? "") > (base.lastPlayedAt ?? "")) base.lastPlayedAt = entry.lastPlayedAt;
  }
  rows.sort((a, b) => (b.lastPlayedAt ?? "").localeCompare(a.lastPlayedAt ?? ""));
  unmatched.sort((a, b) => a.name.localeCompare(b.name));
  const releases = await db.release.findMany({ where: { id: { in: rows.map((entry) => entry.releaseId) } }, select: { id: true, edition: { select: { game: { select: { title: true } } } } } });
  const gameTitles = new Map(releases.map((release) => [release.id, release.edition.game.title]));
  const games = await previewGames(deps.store, "ra", user.id, rows);
  // Our name, not RA's ("Legend of Zelda, The: …"); a subset on a row of its own keeps RA's, which names the subset
  return { status: "READY", games: games.map((game) => (isSubset(game) ? game : { ...game, name: gameTitles.get(game.releaseId) ?? game.name })), unmatched };
}

/** Imports up to 10 games from the user's latest preview. RA being busy or refusing the key stops the batch. */
export async function syncRetroAchievements(
  db: PrismaClient,
  deps: RaDeps,
  user: SyncUser,
  ids: string[]
): Promise<{ error: MutationError } | { games: SyncGameResult[] }> {
  const linked = account(user);
  if (!linked) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, "Link RetroAchievements first.") };
  // People can rename on RA; the ULID stays
  try {
    const profile = await deps.ra.profile(linked.key, linked.ulid);
    if (profile && profile.username !== user.raUsername) await db.user.update({ where: { id: user.id }, data: { raUsername: profile.username } });
  } catch (error) {
    if (error instanceof RaKeyError) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, KEY_REFUSED) };
    if (error instanceof RaBusyError) return { error: createMutationError(ErrorCode.INTERNAL_ERROR, BUSY) };
    if (error instanceof RaUnavailableError) return { error: createMutationError(ErrorCode.INTERNAL_ERROR, UNAVAILABLE) };
    throw error;
  }
  return runConsoleBatch(db, deps.store, "ra", user.id, ids, {
    refresh: "Open RetroAchievements sync again to refresh your games.",
    syncedAtField: "raSyncedAt",
    importOne: async (entry) => {
      const result = await importGame(db, deps, user.id, linked, entry);
      // Subsets never gate, so they only add ticks
      for (const subset of entry.addOns ?? []) result.ticked += (await importGame(db, deps, user.id, linked, subset)).ticked;
      return result;
    },
    errorFor: (error) => {
      if (error instanceof RaKeyError) return { message: KEY_REFUSED, stopsBatch: true };
      if (error instanceof RaBusyError) return { message: BUSY, stopsBatch: true };
      if (error instanceof RaUnavailableError) return { message: UNAVAILABLE, stopsBatch: true };
      return { message: "Couldn’t import this game.", stopsBatch: false };
    },
  });
}

/**
 * One game: its set and the user's unlocks in one call, so an RA failure
 * writes nothing. A new list gates unless the release already has a curated
 * gating list, since a fan-made set shouldn't raise that bar; a subset's list
 * never gates. The run is emulated, on a device RA doesn't name.
 */
async function importGame(db: PrismaClient, deps: RaDeps, userId: string, linked: { ulid: string; key: string }, entry: ConsoleEntry) {
  const gameId = Number(entry.id);
  const achievements = await deps.ra.game(linked.key, linked.ulid, gameId);
  const set = raAchievements(gameId, achievements);
  const known = await knownExternalIds(db, ExternalSource.RETROACHIEVEMENTS, entry.releaseId);
  if (set.some((a) => !known.has(a.externalId))) {
    const release = await db.release.findUniqueOrThrow({
      where: { id: entry.releaseId },
      select: { id: true, edition: { select: { gameId: true } }, platform: { select: { name: true } } },
    });
    const subset = raTitle(entry.name)?.subset;
    const list = subset
      ? { title: subsetListTitle(subset), countsTowardTrophy: false }
      : { title: RA_LIST_TITLE, countsTowardTrophy: (await db.achievementSet.count({ where: { AND: [gatingSetsWhere(release.id), { type: { not: AchievementSetType.CUSTOM } }] } })) === 0 };
    await ensureExternalLists(db, ExternalSource.RETROACHIEVEMENTS, { id: release.id, gameId: release.edition.gameId, platformName: release.platform.name }, [
      { ...list, achievements: set },
    ]);
  }
  return importConsoleTitle(db, userId, {
    source: ExternalSource.RETROACHIEVEMENTS,
    releaseId: entry.releaseId,
    lastPlayedAt: entry.lastPlayedAt ? new Date(entry.lastPlayedAt) : null,
    tag: { raGameId: gameId },
    play: { method: PlayMethod.EMULATOR, deviceId: null },
    unlocks: achievements.flatMap((a) => {
      const unlockedAt = raDate(a.DateEarned);
      return unlockedAt ? [{ externalId: `${gameId}:${a.ID}`, unlockedAt }] : [];
    }),
  });
}
