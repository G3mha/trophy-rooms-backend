import { builder } from "../builder.js";
import { AppError, ErrorCode, UnauthorizedError } from "../../lib/errors.js";
import { previewXbox, xboxSyncDeps } from "../../lib/xbox/sync.js";
import { withReleases, XboxSyncPreviewRef } from "../types/console-sync.js";

// The signed-in user's Xbox title history matched against the catalog.
// Writes nothing; syncXboxGames only accepts titles from the latest preview.
builder.queryField("xboxSyncPreview", (t) =>
  t.field({
    type: XboxSyncPreviewRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) throw new UnauthorizedError();
      const deps = xboxSyncDeps();
      if (!deps) throw new AppError("Xbox sync isn’t available right now.", ErrorCode.INTERNAL_ERROR);
      return withReleases(ctx.prisma, await previewXbox(ctx.prisma, deps, ctx.user));
    },
  })
);
