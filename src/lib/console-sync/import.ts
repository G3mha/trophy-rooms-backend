/**
 * Importing console titles: one title becomes a run with its unlocks ticked,
 * and a batch runs up to 10 of them from the user's latest preview. No
 * service says how a game was bought, so sync never creates a copy.
 */

import { PlayMethod, RunStatus, type ExternalSource, type PrismaClient } from "@prisma/client";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { logger } from "../logger.js";
import { lockRelease } from "../steam/sync.js";
import { gatingSetsWhere, notPlatinum, settleRun } from "../trophies.js";
import type { ConsoleEntry, ConsoleSource, ConsoleStore } from "./store.js";

export const MAX_TITLES_PER_SYNC = 10;
const PLAYING_MS = 14 * 24 * 60 * 60 * 1000;

/** Played in the last 14 days: PLAYING. Otherwise PAUSED. Every title in these histories was launched, so never BACKLOG. */
export function consoleStatusFor(lastPlayedAt: Date | null, now: Date): RunStatus {
  return lastPlayedAt && now.getTime() - lastPlayedAt.getTime() <= PLAYING_MS ? RunStatus.PLAYING : RunStatus.PAUSED;
}

/** Marks a run sync created, so the feed's started entries skip it. */
export type RunTag = { xboxTitleId: string } | { psnCommunicationId: string } | { raGameId: number };

export interface Unlock {
  externalId: string;
  /** Null: dated now. */
  unlockedAt: Date | null;
}

/**
 * In one transaction holding the release's sync lock: the user's latest run
 * of the release, whatever its copy, left as it is; else a new run with no
 * copy, played natively on the release's own platform unless `play` says
 * otherwise. Then the unlocks get ticked, found through ExternalAchievement,
 * never a Platinum, and the run settles with its last gating unlock as the
 * trophy date.
 */
export async function importConsoleTitle(
  db: PrismaClient,
  userId: string,
  input: {
    source: ExternalSource;
    releaseId: string;
    lastPlayedAt: Date | null;
    tag: RunTag;
    unlocks: Unlock[];
    play?: { method: PlayMethod; deviceId: string | null };
  },
  now: Date = new Date()
): Promise<{ runId: string; ticked: number; trophyEarned: boolean }> {
  return db.$transaction(
    async (tx) => {
      await lockRelease(tx, input.releaseId);
      const release = await tx.release.findUniqueOrThrow({ where: { id: input.releaseId }, select: { id: true, platformId: true } });
      const latest = await tx.run.findFirst({
        where: { userId, releaseId: release.id },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: { id: true },
      });
      const runId =
        latest?.id ??
        (
          await tx.run.create({
            data: {
              userId,
              releaseId: release.id,
              deviceId: input.play ? input.play.deviceId : release.platformId,
              method: input.play?.method ?? PlayMethod.NATIVE,
              status: consoleStatusFor(input.lastPlayedAt, now),
              ...input.tag,
            },
            select: { id: true },
          })
        ).id;
      if (input.unlocks.length === 0) return { runId, ticked: 0, trophyEarned: false };

      const hadTrophy = (await tx.trophy.count({ where: { userId, releaseId: release.id } })) > 0;
      const ids = input.unlocks.map((u) => u.externalId);
      const onPlatform = { source: input.source, externalId: { in: ids } };
      const targets = await tx.achievement.findMany({
        where: { achievementSet: { releases: { some: { id: release.id } } }, ...notPlatinum, externalIds: { some: onPlatform } },
        select: { id: true, externalIds: { where: onPlatform, select: { externalId: true } } },
      });
      const unlockedAt = new Map(input.unlocks.map((u) => [u.externalId, u.unlockedAt]));
      const { count: ticked } = await tx.runAchievement.createMany({
        data: targets.map((a) => ({ runId, achievementId: a.id, earnedAt: unlockedAt.get(a.externalIds[0]?.externalId ?? "") ?? undefined })),
        skipDuplicates: true,
      });
      const last = await tx.runAchievement.aggregate({
        where: { runId, achievement: { ...notPlatinum, achievementSet: gatingSetsWhere(release.id) } },
        _max: { earnedAt: true },
      });
      await settleRun(tx, runId, { completedAt: last._max.earnedAt ?? undefined });
      const trophyEarned = !hadTrophy && (await tx.trophy.count({ where: { userId, releaseId: release.id } })) > 0;
      return { runId, ticked, trophyEarned };
    },
    { timeout: 30_000 }
  );
}

export interface SyncGameResult {
  id: string;
  runId: string | null;
  ticked: number;
  trophyEarned: boolean;
  error: string | null;
}

/**
 * Imports up to 10 titles from the user's latest preview, one at a time. A
 * title that fails reports its error and the rest go on, unless `errorFor`
 * says the failure stops the batch: then every later title gets the same
 * message, unimported. Refuses the whole call when there's nothing to sync,
 * too much, or no preview holding every ID.
 */
export async function runConsoleBatch(
  db: PrismaClient,
  store: ConsoleStore,
  source: ConsoleSource,
  userId: string,
  ids: string[],
  opts: {
    refresh: string;
    syncedAtField: "xboxSyncedAt" | "psnSyncedAt" | "raSyncedAt";
    importOne(entry: ConsoleEntry): Promise<Omit<SyncGameResult, "id" | "error">>;
    errorFor(error: unknown): { message: string; stopsBatch: boolean };
  }
): Promise<{ error: MutationError } | { games: SyncGameResult[] }> {
  const unique = [...new Set(ids)];
  if (unique.length === 0 || unique.length > MAX_TITLES_PER_SYNC) {
    return { error: createMutationError(ErrorCode.VALIDATION_ERROR, `Pick between 1 and ${MAX_TITLES_PER_SYNC} games.`, "ids") };
  }
  const preview = await store.loadPreview(source, userId);
  const entries = unique.map((id) => preview?.find((entry) => entry.id === id));
  if (entries.some((entry) => !entry)) return { error: createMutationError(ErrorCode.VALIDATION_ERROR, opts.refresh, "ids") };

  const games: SyncGameResult[] = [];
  let stopped: string | null = null;
  for (const entry of entries as ConsoleEntry[]) {
    const failed = (message: string) => games.push({ id: entry.id, runId: null, ticked: 0, trophyEarned: false, error: message });
    if (stopped) {
      failed(stopped);
      continue;
    }
    try {
      games.push({ id: entry.id, ...(await opts.importOne(entry)), error: null });
    } catch (error) {
      const { message, stopsBatch } = opts.errorFor(error);
      logger.warn({ source, id: entry.id, userId, error: error instanceof Error ? error.message : String(error) }, "Console sync failed for a game");
      failed(message);
      if (stopsBatch) stopped = message;
      continue;
    }
    await store
      .markSynced(source, userId, entry.id, new Date())
      .catch((error: unknown) => logger.warn({ source, id: entry.id, error }, "Could not record a console sync time"));
  }
  if (games.some((game) => !game.error)) {
    await db.user
      .update({ where: { id: userId }, data: { [opts.syncedAtField]: new Date() } })
      .catch((error: unknown) => logger.warn({ userId, source, error }, "Could not record the user's console sync time"));
  }
  return { games };
}
