import { builder } from "../builder.js";
import { AppError, ErrorCode, UnauthorizedError } from "../../lib/errors.js";
import { previewSteamLibrary, steamSyncDeps } from "../../lib/steam/sync.js";
import { SteamSyncPreviewRef, steamReleaseInclude } from "../types/steam.js";

// The signed-in user's Steam library matched against the catalog. Writes
// nothing; syncSteamGames only accepts apps from the latest preview.
builder.queryField("steamSyncPreview", (t) =>
  t.field({
    type: SteamSyncPreviewRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) throw new UnauthorizedError();
      const deps = steamSyncDeps();
      if (!deps) throw new AppError("Steam sync isn’t available right now.", ErrorCode.INTERNAL_ERROR);
      const preview = await previewSteamLibrary(ctx.prisma, deps, ctx.user);
      const releases = await ctx.prisma.release.findMany({
        where: { id: { in: preview.games.map((game) => game.releaseId) } },
        include: steamReleaseInclude,
      });
      const byId = new Map(releases.map((release) => [release.id, release]));
      return { ...preview, games: preview.games.map((game) => ({ ...game, release: byId.get(game.releaseId)! })) };
    },
  })
);
