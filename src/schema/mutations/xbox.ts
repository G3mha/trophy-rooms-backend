import { builder } from "../builder.js";
import { MAX_TITLES_PER_SYNC } from "../../lib/console-sync/import.js";
import { createMutationError, ErrorCode } from "../../lib/errors.js";
import { syncXbox, xboxSyncDeps } from "../../lib/xbox/sync.js";
import { SyncResultRef } from "../types/console-sync.js";

// Imports picked titles from the user's latest xboxSyncPreview, up to 10 per call
builder.mutationField("syncXboxGames", (t) =>
  t.field({
    type: SyncResultRef,
    nullable: false,
    description: `Imports 1 to ${MAX_TITLES_PER_SYNC} titles from the latest xboxSyncPreview as runs, with their achievements ticked.`,
    args: { ids: t.arg.stringList({ required: true }) },
    resolve: async (_root, { ids }, ctx) => {
      if (!ctx.user) {
        return { success: false, error: createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to sync Xbox."), games: [] };
      }
      const deps = xboxSyncDeps();
      if (!deps) {
        return { success: false, error: createMutationError(ErrorCode.INTERNAL_ERROR, "Xbox sync isn’t available right now."), games: [] };
      }
      const result = await syncXbox(ctx.prisma, deps, ctx.user, ids);
      return "error" in result ? { success: false, error: result.error, games: [] } : { success: true, error: null, games: result.games };
    },
  })
);
