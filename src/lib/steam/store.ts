/**
 * What Steam sync keeps between requests: the last preview per user, so a
 * sync only accepts apps the server matched itself, and each game's last sync
 * time, so the preview can flag games played since.
 */

import { getRedis } from "../redis.js";

/** One matched app as the preview saw it. */
export interface PreviewEntry {
  appId: number;
  name: string;
  releaseId: string;
  playtimeMinutes: number;
  deckMinutes: number;
  recentMinutes: number;
  lastPlayedAt: string | null;
  hasStats: boolean;
}

export interface SyncStore {
  /** Kept 15 minutes. */
  savePreview(userId: string, entries: PreviewEntry[]): Promise<void>;
  loadPreview(userId: string): Promise<PreviewEntry[] | null>;
  /** appId → epoch ms of its last sync. */
  lastSyncs(userId: string): Promise<Map<number, number>>;
  markSynced(userId: string, appId: number, at: Date): Promise<void>;
}

const PREVIEW_SECONDS = 15 * 60;
const LAST_SYNC_SECONDS = 90 * 24 * 60 * 60;

/** The Redis store, or null without Redis. */
export function redisSyncStore(): SyncStore | null {
  const redis = getRedis();
  if (!redis) return null;
  const previewKey = (userId: string) => `steam-sync:preview:${userId}`;
  const lastKey = (userId: string) => `steam-sync:last:${userId}`;
  return {
    async savePreview(userId, entries) {
      await redis.set(previewKey(userId), JSON.stringify(entries), "EX", PREVIEW_SECONDS);
    },
    async loadPreview(userId) {
      const raw = await redis.get(previewKey(userId));
      return raw ? (JSON.parse(raw) as PreviewEntry[]) : null;
    },
    async lastSyncs(userId) {
      const hash = await redis.hgetall(lastKey(userId));
      return new Map(Object.entries(hash).map(([appId, at]) => [Number(appId), Number(at)]));
    },
    async markSynced(userId, appId, at) {
      await redis.multi().hset(lastKey(userId), String(appId), String(at.getTime())).expire(lastKey(userId), LAST_SYNC_SECONDS).exec();
    },
  };
}

/** An in-memory store for checks and local scripts. Previews don't expire. */
export function memorySyncStore(): SyncStore {
  const previews = new Map<string, PreviewEntry[]>();
  const last = new Map<string, Map<number, number>>();
  return {
    async savePreview(userId, entries) {
      previews.set(userId, entries);
    },
    async loadPreview(userId) {
      return previews.get(userId) ?? null;
    },
    async lastSyncs(userId) {
      return new Map(last.get(userId));
    },
    async markSynced(userId, appId, at) {
      if (!last.has(userId)) last.set(userId, new Map());
      last.get(userId)!.set(appId, at.getTime());
    },
  };
}
