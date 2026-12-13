import { builder } from "../builder.js";
import { AppError, ErrorCode, UnauthorizedError } from "../../lib/errors.js";
import { psnDeps } from "../../lib/psn/deps.js";
import { previewPlayStation } from "../../lib/psn/sync.js";
import { PlayStationSyncPreviewRef, withReleases } from "../types/console-sync.js";

// The signed-in user's linked PlayStation titles matched against the catalog.
// Writes nothing; syncPlayStationGames only accepts titles from the latest preview.
builder.queryField("playStationSyncPreview", (t) =>
  t.field({
    type: PlayStationSyncPreviewRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) throw new UnauthorizedError();
      const deps = psnDeps();
      if (!deps) throw new AppError("PlayStation sync isn’t available right now.", ErrorCode.INTERNAL_ERROR);
      return withReleases(ctx.prisma, await previewPlayStation(ctx.prisma, deps, ctx.user));
    },
  })
);
