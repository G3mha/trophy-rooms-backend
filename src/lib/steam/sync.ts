/**
 * Steam sync: preview a user's Steam library against the catalog, then import
 * the games they pick as Steam copies and runs with their unlocks ticked.
 * Every outside system (Steam, IGDB, Supabase, Redis) comes in through
 * SyncDeps, so checks swap them all for fakes.
 */

import { ProductFormat, type Prisma, type PrismaClient, type User } from "@prisma/client";
import { igdbIdsForSteamApps } from "../igdb.js";
import { steamIdFor } from "../supabase.js";
import { redisSyncStore, type PreviewEntry, type SyncStore } from "./store.js";
import { steamApi, type SteamApi } from "./web-api.js";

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

/** The override, else the real modules with the Redis store; null without Redis. */
export function steamSyncDeps(): SyncDeps | null {
  if (override) return override;
  const store = redisSyncStore();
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
