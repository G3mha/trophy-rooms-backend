import { builder } from "../builder.js";
import { AppError, ErrorCode, UnauthorizedError } from "../../lib/errors.js";
import { raDeps } from "../../lib/retroachievements/deps.js";
import { previewRetroAchievements } from "../../lib/retroachievements/sync.js";
import { RetroAchievementsSyncPreviewRef, withReleases } from "../types/console-sync.js";

// The signed-in user's started RetroAchievements games matched against the catalog.
// Writes nothing; syncRetroAchievementsGames only accepts games from the latest preview.
builder.queryField("retroAchievementsSyncPreview", (t) =>
  t.field({
    type: RetroAchievementsSyncPreviewRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) throw new UnauthorizedError();
      const deps = raDeps();
      if (!deps) throw new AppError("RetroAchievements sync isn’t available right now.", ErrorCode.INTERNAL_ERROR);
      return withReleases(ctx.prisma, await previewRetroAchievements(ctx.prisma, deps, ctx.user));
    },
  })
);
