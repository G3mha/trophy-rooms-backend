import { builder } from "../builder.js";
import { createMutationError, ErrorCode } from "../../lib/errors.js";
import { MAX_TITLES_PER_SYNC } from "../../lib/console-sync/import.js";
import { psnDeps } from "../../lib/psn/deps.js";
import { startPlayStationLink, unlinkPlayStation, verifyPlayStationLink } from "../../lib/psn/link.js";
import { syncPlayStation } from "../../lib/psn/sync.js";
import { PlayStationLinkResultRef, PlayStationLinkStartRef, SyncResultRef } from "../types/console-sync.js";

const signedOut = () => createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to link PlayStation.");
const unavailable = () => createMutationError(ErrorCode.INTERNAL_ERROR, "PlayStation sync isn’t available right now.");

// Step 1 of linking: a code for the user's About Me
builder.mutationField("startPlayStationLink", (t) =>
  t.field({
    type: PlayStationLinkStartRef,
    nullable: false,
    args: { onlineId: t.arg.string({ required: true }) },
    resolve: async (_root, { onlineId }, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut(), code: null, onlineId: null };
      const deps = psnDeps();
      if (!deps) return { success: false, error: unavailable(), code: null, onlineId: null };
      const result = await startPlayStationLink(ctx.prisma, deps, ctx.user, onlineId);
      return "error" in result ? { success: false, error: result.error, code: null, onlineId: null } : { success: true, error: null, ...result };
    },
  })
);

// Step 2: links the account once its About Me holds the code
builder.mutationField("verifyPlayStationLink", (t) =>
  t.field({
    type: PlayStationLinkResultRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut() };
      const deps = psnDeps();
      if (!deps) return { success: false, error: unavailable() };
      const result = await verifyPlayStationLink(ctx.prisma, deps, ctx.user);
      return "error" in result ? { success: false, error: result.error } : { success: true, error: null };
    },
  })
);

// Imported runs and ticks stay
builder.mutationField("unlinkPlayStation", (t) =>
  t.field({
    type: PlayStationLinkResultRef,
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) return { success: false, error: signedOut() };
      await unlinkPlayStation(ctx.prisma, ctx.user);
      return { success: true, error: null };
    },
  })
);

// Imports picked titles from the user's latest playStationSyncPreview, up to 10 per call
builder.mutationField("syncPlayStationGames", (t) =>
  t.field({
    type: SyncResultRef,
    nullable: false,
    description: `Imports 1 to ${MAX_TITLES_PER_SYNC} titles from the latest playStationSyncPreview as runs, with their trophies ticked.`,
    args: { ids: t.arg.stringList({ required: true }) },
    resolve: async (_root, { ids }, ctx) => {
      if (!ctx.user) return { success: false, error: createMutationError(ErrorCode.UNAUTHORIZED, "Sign in to sync PlayStation."), games: [] };
      const deps = psnDeps();
      if (!deps) return { success: false, error: unavailable(), games: [] };
      const result = await syncPlayStation(ctx.prisma, deps, ctx.user, ids);
      return "error" in result ? { success: false, error: result.error, games: [] } : { success: true, error: null, games: result.games };
    },
  })
);
