import type { Prisma } from "@prisma/client";
import type { GameResult, Preview, PreviewGame } from "../../lib/steam/sync.js";
import type { MutationError } from "../../lib/errors.js";
import { builder, MutationErrorRef } from "../builder.js";
import { ReleaseRef } from "./release.js";

export const SteamSyncStatusEnum = builder.enumType("SteamSyncStatus", {
  values: ["READY", "NOT_CONNECTED", "NO_GAMES"] as const,
});

// What the Release object needs loaded up front
export const steamReleaseInclude = { edition: { include: { game: true } } } satisfies Prisma.ReleaseInclude;
export type SteamSyncGameShape = PreviewGame & { release: Prisma.ReleaseGetPayload<{ include: typeof steamReleaseInclude }> };

const required = { nullable: false } as const;

export const SteamSyncGameRef = builder.objectRef<SteamSyncGameShape>("SteamSyncGame").implement({
  fields: (t) => ({
    appId: t.exposeInt("appId", required),
    name: t.exposeString("name", { ...required, description: "Steam's name for the app." }),
    release: t.field({ type: ReleaseRef, ...required, resolve: (game) => game.release }),
    playtimeMinutes: t.exposeInt("playtimeMinutes", required),
    lastPlayedAt: t.expose("lastPlayedAt", { type: "DateTime", nullable: true }),
    synced: t.exposeBoolean("synced", { ...required, description: "The user already has a Steam copy of this release." }),
    playedSinceSync: t.exposeBoolean("playedSinceSync", { ...required, description: "Synced, and played on Steam since its last sync." }),
  }),
});

export const SteamUnmatchedGameRef = builder.objectRef<{ appId: number; name: string }>("SteamUnmatchedGame").implement({
  fields: (t) => ({
    appId: t.exposeInt("appId", required),
    name: t.exposeString("name", required),
  }),
});

export const SteamSyncPreviewRef = builder
  .objectRef<Omit<Preview, "games"> & { games: SteamSyncGameShape[] }>("SteamSyncPreview")
  .implement({
    fields: (t) => ({
      status: t.expose("status", { type: SteamSyncStatusEnum, ...required }),
      games: t.expose("games", { type: [SteamSyncGameRef], ...required, description: "Owned games matched to a PC release." }),
      unmatched: t.expose("unmatched", { type: [SteamUnmatchedGameRef], ...required }),
    }),
  });

export const SteamSyncGameResultRef = builder.objectRef<GameResult>("SteamSyncGameResult").implement({
  fields: (t) => ({
    appId: t.exposeInt("appId", required),
    runId: t.exposeID("runId", { nullable: true }),
    ticked: t.exposeInt("ticked", { ...required, description: "Achievements newly ticked by this sync." }),
    trophyEarned: t.exposeBoolean("trophyEarned", required),
    error: t.exposeString("error", { nullable: true }),
  }),
});

export const SteamSyncResultRef = builder
  .objectRef<{ success: boolean; error: MutationError | null; games: GameResult[] }>("SteamSyncResult")
  .implement({
    fields: (t) => ({
      success: t.exposeBoolean("success", required),
      error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
      games: t.expose("games", { type: [SteamSyncGameResultRef], ...required }),
    }),
  });
