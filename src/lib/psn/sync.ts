/**
 * PlayStation sync: preview a linked user's trophy titles against the
 * catalog, then import the ones they pick as runs with their trophies ticked.
 * The base game's trophies become a gating list with its Platinum, and each
 * DLC group a list that doesn't gate until curation ties it to a DLC.
 */

import { AchievementTier, ExternalSource, type PrismaClient, type User } from "@prisma/client";
import { importConsoleTitle, runConsoleBatch, type SyncGameResult } from "../console-sync/import.js";
import { ensureExternalLists, knownExternalIds, type ExternalList } from "../console-sync/lists.js";
import { matchTitles, platformSlugs, PSN_PLATFORMS } from "../console-sync/match.js";
import { previewGames, type ConsoleEntry, type PreviewGame } from "../console-sync/store.js";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { PsnBusyError, PsnUnavailableError, type PsnTrophy } from "./api.js";
import type { PsnDeps } from "./deps.js";

type SyncUser = Pick<User, "id" | "psnAccountId" | "psnOnlineId">;

export interface PlayStationPreview {
  status: "READY" | "NOT_LINKED" | "PRIVATE" | "NO_GAMES" | "UNAVAILABLE";
  games: PreviewGame[];
  unmatched: Array<{ id: string; name: string }>;
}

const BUSY = "PlayStation is busy right now. Try again in a few minutes.";
const UNAVAILABLE = "PlayStation sync isn’t available right now.";
const sonyDown = (error: unknown) => error instanceof PsnUnavailableError || error instanceof PsnBusyError;

/** Matches the linked account's PS5, PS4, PS3 and Vita titles to releases and keeps the matches for the sync. Writes nothing to the database. */
export async function previewPlayStation(db: PrismaClient, deps: PsnDeps, user: SyncUser): Promise<PlayStationPreview> {
  const empty = (status: PlayStationPreview["status"]): PlayStationPreview => ({ status, games: [], unmatched: [] });
  if (!user.psnAccountId) return empty("NOT_LINKED");
  let titles;
  try {
    titles = await deps.psn.titles(user.psnAccountId);
  } catch (error) {
    if (sonyDown(error)) return empty("UNAVAILABLE");
    throw error;
  }
  if (titles === "PRIVATE") return empty("PRIVATE");
  const ours = titles
    .map((title) => ({ title, platforms: platformSlugs(PSN_PLATFORMS, title.platforms) }))
    .filter(({ platforms }) => platforms.length > 0);
  if (ours.length === 0) return empty("NO_GAMES");

  const matched = await matchTitles(db, ours.map(({ title, platforms }) => ({ id: title.npCommunicationId, name: title.name, platforms, playedAt: title.lastPlayedAt })));
  const entries: ConsoleEntry[] = [];
  const unmatched: PlayStationPreview["unmatched"] = [];
  for (const { title } of ours) {
    const releaseId = matched.get(title.npCommunicationId);
    if (!releaseId) {
      unmatched.push({ id: title.npCommunicationId, name: title.name });
      continue;
    }
    entries.push({
      id: title.npCommunicationId,
      name: title.name,
      releaseId,
      lastPlayedAt: title.lastPlayedAt?.toISOString() ?? null,
      earned: title.earned,
      total: title.total,
      npServiceName: title.npServiceName,
    });
  }
  entries.sort((a, b) => (b.lastPlayedAt ?? "").localeCompare(a.lastPlayedAt ?? ""));
  unmatched.sort((a, b) => a.name.localeCompare(b.name));
  return { status: "READY", games: await previewGames(deps.store, "psn", user.id, entries), unmatched };
}

export const PSN_LIST_TITLE = "PlayStation Trophies";

const TIERS: Record<PsnTrophy["type"], AchievementTier> = {
  platinum: AchievementTier.PLATINUM,
  gold: AchievementTier.GOLD,
  silver: AchievementTier.SILVER,
  bronze: AchievementTier.BRONZE,
};

/** Imports up to 10 titles from the user's latest preview. Sony being busy or our account failing stops the batch. */
export async function syncPlayStation(
  db: PrismaClient,
  deps: PsnDeps,
  user: SyncUser,
  ids: string[]
): Promise<{ error: MutationError } | { games: SyncGameResult[] }> {
  const accountId = user.psnAccountId;
  if (!accountId) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, "Link PlayStation first.") };
  // People can change their Online ID; the account ID stays
  try {
    const profile = await deps.psn.profileByAccountId(accountId);
    if (profile && profile.onlineId !== user.psnOnlineId) await db.user.update({ where: { id: user.id }, data: { psnOnlineId: profile.onlineId } });
  } catch (error) {
    if (error instanceof PsnBusyError) return { error: createMutationError(ErrorCode.INTERNAL_ERROR, BUSY) };
    if (error instanceof PsnUnavailableError) return { error: createMutationError(ErrorCode.INTERNAL_ERROR, UNAVAILABLE) };
    throw error;
  }
  return runConsoleBatch(db, deps.store, "psn", user.id, ids, {
    refresh: "Open PlayStation sync again to refresh your games.",
    syncedAtField: "psnSyncedAt",
    importOne: (entry) => importTitle(db, deps, user.id, accountId, entry),
    errorFor: (error) => {
      if (error instanceof PsnBusyError) return { message: BUSY, stopsBatch: true };
      if (error instanceof PsnUnavailableError) return { message: UNAVAILABLE, stopsBatch: true };
      return { message: "Couldn’t import this game.", stopsBatch: false };
    },
  });
}

/** One title: the earned list first, and the definitions only when a trophy isn't on the release yet. */
async function importTitle(db: PrismaClient, deps: PsnDeps, userId: string, accountId: string, entry: ConsoleEntry) {
  const service = entry.npServiceName ?? "trophy";
  const externalId = (trophyId: number) => `${entry.id}:${trophyId}`;
  const earned = await deps.psn.earned(accountId, entry.id, service);
  const known = await knownExternalIds(db, ExternalSource.PSN, entry.releaseId);
  if (earned.some((trophy) => !known.has(externalId(trophy.trophyId)))) {
    const groups = await deps.psn.groups(entry.id, service);
    const trophies = await deps.psn.trophies(entry.id, service);
    const names = new Map(groups.map((group) => [group.groupId, group.name]));
    const groupIds = [...new Set(["default", ...groups.map((group) => group.groupId), ...trophies.map((trophy) => trophy.groupId)])];
    const lists: ExternalList[] = groupIds
      .map((groupId) => ({
        title: groupId === "default" ? PSN_LIST_TITLE : (names.get(groupId) ?? `Add-on ${groupId}`),
        countsTowardTrophy: groupId === "default",
        achievements: trophies
          .filter((trophy) => trophy.groupId === groupId)
          .map((trophy) => ({ externalId: externalId(trophy.trophyId), title: trophy.name, description: trophy.detail, iconUrl: trophy.iconUrl, tier: TIERS[trophy.type] })),
      }))
      .filter((list) => list.achievements.length > 0);
    const release = await db.release.findUniqueOrThrow({
      where: { id: entry.releaseId },
      select: { id: true, edition: { select: { gameId: true } }, platform: { select: { name: true } } },
    });
    await ensureExternalLists(db, ExternalSource.PSN, { id: release.id, gameId: release.edition.gameId, platformName: release.platform.name }, lists);
  }
  return importConsoleTitle(db, userId, {
    source: ExternalSource.PSN,
    releaseId: entry.releaseId,
    lastPlayedAt: entry.lastPlayedAt ? new Date(entry.lastPlayedAt) : null,
    tag: { psnCommunicationId: entry.id },
    // A Platinum is never ticked: importConsoleTitle skips it
    unlocks: earned.filter((trophy) => trophy.earned).map((trophy) => ({ externalId: externalId(trophy.trophyId), unlockedAt: trophy.earnedAt })),
  });
}
