import { builder } from "../builder.js";
import { createMutationError, ErrorCode } from "../../lib/errors.js";
import { MAX_TITLES_PER_SYNC } from "../../lib/console-sync/import.js";
import { raDeps } from "../../lib/retroachievements/deps.js";
import { startRetroAchievementsLink, unlinkRetroAchievements, verifyRetroAchievementsLink } from "../../lib/retroachievements/link.js";
import { syncRetroAchievements } from "../../lib/retroachievements/sync.js";
import { RetroAchievementsLinkResultRef, RetroAchievementsLinkStartRef, SyncResultRef } from "../types/console-sync.js";

const signedOut = () => createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to link RetroAchievements.");
const unavailable = () => createMutationError(ErrorCode.INTERNAL_ERROR, "RetroAchievements sync isn’t available right now.");

// Step 1 of linking: a code for the user's Motto
builder.mutationField("startRetroAchievementsLink", (t) =>
  t.field({
    type: RetroAchievementsLinkStartRef,
    nullable: false,
    args: { username: t.arg.string({ required: true }) },
    resolve: async (_root, { username }, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut(), code: null, username: null };
      const deps = raDeps();
      if (!deps) return { success: false, error: unavailable(), code: null, username: null };
      const result = await startRetroAchievementsLink(ctx.prisma, deps, ctx.user, username);
      return "error" in result ? { success: false, error: result.error, code: null, username: null } : { success: true, error: null, ...result };
    },
  })
);

// Step 2: links the account once its Motto holds the code
builder.mutationField("verifyRetroAchievementsLink", (t) =>
  t.field({
    type: RetroAchievementsLinkResultRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut() };
      const deps = raDeps();
      if (!deps) return { success: false, error: unavailable() };
      const result = await verifyRetroAchievementsLink(ctx.prisma, deps, ctx.user);
      return "error" in result ? { success: false, error: result.error } : { success: true, error: null };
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
