import { builder } from "../builder.js";
import { createMutationError, ErrorCode } from "../../lib/errors.js";
import { MAX_TITLES_PER_SYNC } from "../../lib/console-sync/import.js";
import { raDeps } from "../../lib/retroachievements/deps.js";
import { linkRetroAchievements, unlinkRetroAchievements } from "../../lib/retroachievements/link.js";
import { syncRetroAchievements } from "../../lib/retroachievements/sync.js";
import { RetroAchievementsLinkResultRef, SyncResultRef } from "../types/console-sync.js";

const signedOut = () => createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to link RetroAchievements.");
const unavailable = () => createMutationError(ErrorCode.INTERNAL_ERROR, "RetroAchievements sync isn’t available right now.");

// Checks the username and the user's own web API key with RetroAchievements, then keeps them
builder.mutationField("linkRetroAchievements", (t) =>
  t.field({
    type: RetroAchievementsLinkResultRef,
    nullable: false,
    args: { username: t.arg.string({ required: true }), apiKey: t.arg.string({ required: true }) },
    resolve: async (_root, { username, apiKey }, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut() };
      const deps = raDeps();
      if (!deps) return { success: false, error: unavailable() };
      const result = await linkRetroAchievements(ctx.prisma, deps, ctx.user, username, apiKey);
      return "error" in result ? { success: false, error: result.error } : { success: true, error: null, username: result.username };
    },
  })
);

// Imported runs and ticks stay
builder.mutationField("unlinkRetroAchievements", (t) =>
  t.field({
    type: RetroAchievementsLinkResultRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut() };
      await unlinkRetroAchievements(ctx.prisma, ctx.user);
      return { success: true, error: null };
    },
  })
);

// Imports picked games from the user's latest retroAchievementsSyncPreview, up to 10 per call
builder.mutationField("syncRetroAchievementsGames", (t) =>
  t.field({
    type: SyncResultRef,
    nullable: false,
    description: `Imports 1 to ${MAX_TITLES_PER_SYNC} games from the latest retroAchievementsSyncPreview as runs, with their unlocks ticked.`,
    args: { ids: t.arg.stringList({ required: true }) },
    resolve: async (_root, { ids }, ctx) => {
      if (!ctx.user) return { success: false, error: createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to sync RetroAchievements."), games: [] };
      const deps = raDeps();
      if (!deps) return { success: false, error: unavailable(), games: [] };
      const result = await syncRetroAchievements(ctx.prisma, deps, ctx.user, ids);
      return "error" in result ? { success: false, error: result.error, games: [] } : { success: true, error: null, games: result.games };
    },
  })
);
