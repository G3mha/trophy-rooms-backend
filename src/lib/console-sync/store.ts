/**
 * What Xbox, PlayStation and RetroAchievements sync keep between requests, like Steam's store:
 * the last preview per user, so a sync only accepts titles the server matched
 * itself, and each title's last sync time, so the preview can flag titles
 * played since.
 */

import { getRedis } from "../redis.js";

export type ConsoleSource = "xbox" | "psn" | "ra";

/** One matched title as the preview saw it. */
export interface ConsoleEntry {
  /** Xbox titleId, PlayStation npCommunicationId or RetroAchievements game ID. */
  id: string;
  name: string;
  releaseId: string;
  lastPlayedAt: string | null;
  earned: number;
  total: number;
  /** PlayStation only: which trophy service the title's calls need. */
  npServiceName?: "trophy" | "trophy2";
  /** PlayStation add-on trophy lists and RetroAchievements subsets of the same release, shown on this row and imported with it. */
  addOns?: ConsoleEntry[];
}

export type PreviewGame = Omit<ConsoleEntry, "npServiceName" | "addOns"> & { synced: boolean; playedSinceSync: boolean };

export interface ConsoleStore {
  /** Kept 15 minutes. */
  savePreview(source: ConsoleSource, userId: string, entries: ConsoleEntry[]): Promise<void>;
  loadPreview(source: ConsoleSource, userId: string): Promise<ConsoleEntry[] | null>;
  /** Title ID → epoch ms of its last sync. */
  lastSyncs(source: ConsoleSource, userId: string): Promise<Map<string, number>>;
  markSynced(source: ConsoleSource, userId: string, id: string, at: Date): Promise<void>;
}

const PREVIEW_SECONDS = 15 * 60;
const LAST_SYNC_SECONDS = 90 * 24 * 60 * 60;

/** The Redis store, or null without Redis. */
export function redisConsoleStore(): ConsoleStore | null {
  const redis = getRedis();
  if (!redis) return null;
  const previewKey = (source: ConsoleSource, userId: string) => `${source}-sync:preview:${userId}`;
  const lastKey = (source: ConsoleSource, userId: string) => `${source}-sync:last:${userId}`;
  return {
    async savePreview(source, userId, entries) {
      await redis.set(previewKey(source, userId), JSON.stringify(entries), "EX", PREVIEW_SECONDS);
    },
    async loadPreview(source, userId) {
      const raw = await redis.get(previewKey(source, userId));
      return raw ? (JSON.parse(raw) as ConsoleEntry[]) : null;
    },
    async lastSyncs(source, userId) {
      const hash = await redis.hgetall(lastKey(source, userId));
      return new Map(Object.entries(hash).map(([id, at]) => [id, Number(at)]));
    },
    async markSynced(source, userId, id, at) {
      const key = lastKey(source, userId);
      await redis.multi().hset(key, id, String(at.getTime())).expire(key, LAST_SYNC_SECONDS).exec();
    },
  };
}

/** An in-memory store for checks and local scripts. Previews don't expire. */
export function memoryConsoleStore(): ConsoleStore {
  const previews = new Map<string, ConsoleEntry[]>();
  const last = new Map<string, Map<string, number>>();
  const key = (source: ConsoleSource, userId: string) => `${source}:${userId}`;
  return {
    async savePreview(source, userId, entries) {
      previews.set(key(source, userId), entries);
    },
    async loadPreview(source, userId) {
      return previews.get(key(source, userId)) ?? null;
    },
    async lastSyncs(source, userId) {
      return new Map(last.get(key(source, userId)));
    },
    async markSynced(source, userId, id, at) {
      const k = key(source, userId);
      if (!last.has(k)) last.set(k, new Map());
      last.get(k)!.set(id, at.getTime());
    },
  };
}

/**
 * Saves the preview, then flags each entry: synced means a sync recorded it,
 * and played since means it was last played after that sync.
 */
export async function previewGames(store: ConsoleStore, source: ConsoleSource, userId: string, entries: ConsoleEntry[]): Promise<PreviewGame[]> {
  await store.savePreview(source, userId, entries);
  const lastSyncs = await store.lastSyncs(source, userId);
  return entries.map(({ npServiceName: _service, addOns: _addOns, ...entry }) => {
    const syncedAt = lastSyncs.get(entry.id);
    const playedAt = entry.lastPlayedAt ? Date.parse(entry.lastPlayedAt) : null;
    return { ...entry, synced: syncedAt !== undefined, playedSinceSync: syncedAt !== undefined && playedAt !== null && playedAt > syncedAt };
  });
}
