import type { Prisma } from "@prisma/client";
import type { SyncGameResult } from "../../lib/console-sync/import.js";
import type { PreviewGame } from "../../lib/console-sync/store.js";
import type { MutationError } from "../../lib/errors.js";
import { builder, MutationErrorRef } from "../builder.js";
import { ReleaseRef } from "./release.js";
import { steamReleaseInclude } from "./steam.js";

// Xbox, PlayStation and RetroAchievements sync share these types; each has its own status enum,
// since shipped apps can't decode a new value on an existing enum.

export const XboxSyncStatusEnum = builder.enumType("XboxSyncStatus", {
  values: ["READY", "NOT_CONNECTED", "NEEDS_AUTHORIZATION", "NO_GAMES"] as const,
});

export const PlayStationSyncStatusEnum = builder.enumType("PlayStationSyncStatus", {
  values: ["READY", "NOT_LINKED", "PRIVATE", "NO_GAMES", "UNAVAILABLE"] as const,
});

export const RetroAchievementsSyncStatusEnum = builder.enumType("RetroAchievementsSyncStatus", {
  values: ["READY", "NOT_LINKED", "NO_GAMES", "UNAVAILABLE"] as const,
});

// What the Release object needs loaded up front
export const consoleReleaseInclude = steamReleaseInclude;
export type ConsoleSyncGameShape = PreviewGame & { release: Prisma.ReleaseGetPayload<{ include: typeof consoleReleaseInclude }> };

const required = { nullable: false } as const;

export const ConsoleSyncGameRef = builder.objectRef<ConsoleSyncGameShape>("ConsoleSyncGame").implement({
  fields: (t) => ({
    id: t.exposeString("id", { ...required, description: "Xbox titleId, PlayStation npCommunicationId or RetroAchievements game ID." }),
    name: t.exposeString("name", { ...required, description: "The platform's name for the title." }),
    release: t.field({ type: ReleaseRef, ...required, resolve: (game) => game.release }),
    lastPlayedAt: t.field({ type: "DateTime", nullable: true, resolve: (game) => (game.lastPlayedAt ? new Date(game.lastPlayedAt) : null) }),
    earned: t.exposeInt("earned", { ...required, description: "Achievements or trophies earned on the platform." }),
    total: t.exposeInt("total", required),
    synced: t.exposeBoolean("synced", { ...required, description: "A sync has imported this title." }),
    playedSinceSync: t.exposeBoolean("playedSinceSync", { ...required, description: "Synced, and played since its last sync." }),
  }),
});

export const SyncUnmatchedGameRef = builder.objectRef<{ id: string; name: string }>("SyncUnmatchedGame").implement({
  fields: (t) => ({
    id: t.exposeString("id", required),
    name: t.exposeString("name", required),
  }),
});

type PreviewShape<Status> = { status: Status; games: ConsoleSyncGameShape[]; unmatched: Array<{ id: string; name: string }> };

export const XboxSyncPreviewRef = builder.objectRef<PreviewShape<(typeof XboxSyncStatusEnum)["$inferType"]>>("XboxSyncPreview").implement({
  fields: (t) => ({
    status: t.expose("status", { type: XboxSyncStatusEnum, ...required }),
    games: t.expose("games", { type: [ConsoleSyncGameRef], ...required, description: "Played games matched to a release, last played first." }),
    unmatched: t.expose("unmatched", { type: [SyncUnmatchedGameRef], ...required }),
  }),
});

export const PlayStationSyncPreviewRef = builder
  .objectRef<PreviewShape<(typeof PlayStationSyncStatusEnum)["$inferType"]>>("PlayStationSyncPreview")
  .implement({
    fields: (t) => ({
      status: t.expose("status", { type: PlayStationSyncStatusEnum, ...required }),
      games: t.expose("games", { type: [ConsoleSyncGameRef], ...required, description: "PS5, PS4, PS3 and Vita titles matched to a release, last played first." }),
      unmatched: t.expose("unmatched", { type: [SyncUnmatchedGameRef], ...required }),
    }),
  });

export const RetroAchievementsSyncPreviewRef = builder
  .objectRef<PreviewShape<(typeof RetroAchievementsSyncStatusEnum)["$inferType"]>>("RetroAchievementsSyncPreview")
  .implement({
    fields: (t) => ({
      status: t.expose("status", { type: RetroAchievementsSyncStatusEnum, ...required }),
      games: t.expose("games", { type: [ConsoleSyncGameRef], ...required, description: "Started games with a set, matched to a release, last unlock first." }),
      unmatched: t.expose("unmatched", { type: [SyncUnmatchedGameRef], ...required }),
    }),
  });

export const SyncGameResultRef = builder.objectRef<SyncGameResult>("SyncGameResult").implement({
  fields: (t) => ({
    id: t.exposeString("id", required),
    runId: t.exposeID("runId", { nullable: true }),
    ticked: t.exposeInt("ticked", { ...required, description: "Achievements newly ticked by this sync." }),
    trophyEarned: t.exposeBoolean("trophyEarned", required),
    error: t.exposeString("error", { nullable: true }),
  }),
});

export const SyncResultRef = builder.objectRef<{ success: boolean; error: MutationError | null; games: SyncGameResult[] }>("SyncResult").implement({
  fields: (t) => ({
    success: t.exposeBoolean("success", required),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
    games: t.expose("games", { type: [SyncGameResultRef], ...required }),
  }),
});

/** Loads the releases a preview's games point at, for the GraphQL shape. */
export async function withReleases<Status>(db: Prisma.TransactionClient, preview: { status: Status; games: PreviewGame[]; unmatched: Array<{ id: string; name: string }> }): Promise<PreviewShape<Status>> {
  const releases = await db.release.findMany({ where: { id: { in: preview.games.map((game) => game.releaseId) } }, include: consoleReleaseInclude });
  const byId = new Map(releases.map((release) => [release.id, release]));
  return { ...preview, games: preview.games.map((game) => ({ ...game, release: byId.get(game.releaseId)! })) };
}

export const PlayStationLinkStartRef = builder
  .objectRef<{ success: boolean; error: MutationError | null; code: string | null; onlineId: string | null }>("PlayStationLinkStart")
  .implement({
    fields: (t) => ({
      success: t.exposeBoolean("success", required),
      error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
      code: t.exposeString("code", { nullable: true, description: "Goes in the PlayStation profile's About Me, for 30 minutes." }),
      onlineId: t.exposeString("onlineId", { nullable: true, description: "The Online ID as PlayStation spells it." }),
    }),
  });

export const PlayStationLinkResultRef = builder.objectRef<{ success: boolean; error: MutationError | null }>("PlayStationLinkResult").implement({
  fields: (t) => ({
    success: t.exposeBoolean("success", required),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

export const RetroAchievementsLinkStartRef = builder
  .objectRef<{ success: boolean; error: MutationError | null; code: string | null; username: string | null }>("RetroAchievementsLinkStart")
  .implement({
    fields: (t) => ({
      success: t.exposeBoolean("success", required),
      error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
      code: t.exposeString("code", { nullable: true, description: "Goes in the RetroAchievements profile's Motto, for 30 minutes." }),
      username: t.exposeString("username", { nullable: true, description: "The username as RetroAchievements spells it." }),
    }),
  });

export const RetroAchievementsLinkResultRef = builder.objectRef<{ success: boolean; error: MutationError | null }>("RetroAchievementsLinkResult").implement({
  fields: (t) => ({
    success: t.exposeBoolean("success", required),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});
