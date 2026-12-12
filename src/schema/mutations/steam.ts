import { builder } from "../builder.js";
import { createMutationError, ErrorCode } from "../../lib/errors.js";
import { MAX_APPS_PER_SYNC, steamSyncDeps, syncSteamApps } from "../../lib/steam/sync.js";
import { SteamSyncResultRef } from "../types/steam.js";

// Imports picked apps from the user's latest steamSyncPreview, up to 10 per call
builder.mutationField("syncSteamGames", (t) =>
  t.field({
    type: SteamSyncResultRef,
    nullable: false,
    description: `Imports 1 to ${MAX_APPS_PER_SYNC} apps from the latest steamSyncPreview as Steam copies and runs, with their unlocks ticked.`,
    args: { appIds: t.arg.intList({ required: true }) },
    resolve: async (_root, { appIds }, ctx) => {
      if (!ctx.user) {
        return { success: false, error: createMutationError(ErrorCode.UNAUTHORIZED, "You must be logged in to sync Steam"), games: [] };
      }
      const deps = steamSyncDeps();
      if (!deps) {
        return { success: false, error: createMutationError(ErrorCode.INTERNAL_ERROR, "Steam sync isn't available right now"), games: [] };
      }
      const result = await syncSteamApps(ctx.prisma, deps, ctx.user, appIds);
      return "error" in result ? { success: false, error: result.error, games: [] } : { success: true, error: null, games: result.games };
    },
  })
);
