import { AchievementTier, RunStatus, type PlayMethod } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import type { Context } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { gatingSetsWhere, notPlatinum, settleAfterRunDeleted, settleRun } from "../../lib/trophies.js";
import { PlayMethodEnum } from "../types/platform.js";
import { RunObject, RunStatusEnum, SubscriptionEnum } from "../types/run.js";
import { TrophyObject } from "../types/trophy.js";
import { checkNotes, cleanNotes, fail, idOrNull, notFound, type CatalogResult } from "./catalog.js";

// Run mutations answer with the run as it now is (null once deleted) and the
// user's trophy for its release, which ticking and deleting can place, move or take
type RunResult = CatalogResult & { releaseId?: string };

const RunMutationResult = builder.objectRef<RunResult>("RunMutationResult");

RunMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    // Not prismaFields: failures return null, which would leave their query unused
    run: t.field({
      type: RunObject,
      nullable: true,
      resolve: (result, _args, ctx) => (result.id ? ctx.prisma.run.findUnique({ where: { id: result.id } }) : null),
    }),
    trophy: t.field({
      type: TrophyObject,
      nullable: true,
      resolve: (result, _args, ctx) =>
        result.releaseId && ctx.user
          ? ctx.prisma.trophy.findUnique({
              where: { userId_releaseId: { userId: ctx.user.id, releaseId: result.releaseId } },
            })
          : null,
    }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

const done = (id: string | null, releaseId: string): RunResult => ({ success: true, id, error: null, releaseId });

const CreateRunInput = builder.inputType("CreateRunInput", {
  fields: (t) => ({
    releaseId: t.id({ required: true }),
    status: t.field({ type: RunStatusEnum, required: true }),
    deviceId: t.id(),
    method: t.field({ type: PlayMethodEnum }),
    copyId: t.id(),
    subscription: t.field({ type: SubscriptionEnum }),
    startedAt: t.field({ type: "DateTime" }),
    finishedAt: t.field({ type: "DateTime" }),
    notes: t.string(),
  }),
});

// The release stays: its ticks and trophy belong to it. null clears a field.
const UpdateRunInput = builder.inputType("UpdateRunInput", {
  fields: (t) => ({
    status: t.field({ type: RunStatusEnum }),
    deviceId: t.id(),
    method: t.field({ type: PlayMethodEnum }),
    copyId: t.id(),
    subscription: t.field({ type: SubscriptionEnum }),
    startedAt: t.field({ type: "DateTime" }),
    finishedAt: t.field({ type: "DateTime" }),
    notes: t.string(),
  }),
});

const signedOut = () => fail(ErrorCode.UNAUTHORIZED, "You must be logged in to manage your runs");

/**
 * Null when a run as it would be saved is valid, else the failure. Notes are
 * capped like profile text (lib/profile.ts). A run can't finish before it
 * starts. Only a planned run may leave out
 * how it's played. Any platform can be the device:
 * compatibility only suggests. The copy must be the user's own copy of a
 * product holding the run's release.
 */
async function checkRun(
  ctx: Context,
  userId: string,
  run: {
    releaseId: string;
    status: RunStatus;
    deviceId: string | null;
    method: PlayMethod | null;
    copyId: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    notes: string | null;
  }
): Promise<CatalogResult | null> {
  const badNotes = checkNotes(run.notes);
  if (badNotes) return badNotes;
  if (run.startedAt && run.finishedAt && run.startedAt > run.finishedAt) {
    return fail(ErrorCode.VALIDATION_ERROR, "A run can't finish before it starts", "finishedAt");
  }
  if (run.status !== RunStatus.BACKLOG && !run.deviceId) {
    return fail(ErrorCode.VALIDATION_ERROR, "Pick the device you play on", "deviceId");
  }
  if (run.status !== RunStatus.BACKLOG && !run.method) {
    return fail(ErrorCode.VALIDATION_ERROR, "Pick how you play it", "method");
  }
  if (run.deviceId && !(await ctx.prisma.platform.findUnique({ where: { id: run.deviceId }, select: { id: true } }))) {
    return notFound("Device", "deviceId");
  }
  if (run.copyId) {
    const copy = await ctx.prisma.copy.findFirst({
      where: { id: run.copyId, userId },
      select: { product: { select: { releases: { where: { id: run.releaseId }, select: { id: true } } } } },
    });
    if (!copy) return notFound("Copy", "copyId");
    if (copy.product.releases.length === 0) {
      return fail(ErrorCode.VALIDATION_ERROR, "That copy's product doesn't hold this release", "copyId");
    }
  }
  return null;
}

// Statuses never create or remove trophies, so creating and updating don't settle
builder.mutationField("createRun", (t) =>
  t.field({
    type: RunMutationResult,
    args: { input: t.arg({ type: CreateRunInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return signedOut();
      const releaseId = String(input.releaseId);
      if (!(await ctx.prisma.release.findUnique({ where: { id: releaseId }, select: { id: true } }))) {
        return notFound("Release", "releaseId");
      }
      const data = {
        releaseId,
        status: input.status,
        deviceId: idOrNull(input.deviceId),
        method: input.method ?? null,
        copyId: idOrNull(input.copyId),
        subscription: input.subscription ?? null,
        startedAt: input.startedAt ?? null,
        finishedAt: input.finishedAt ?? null,
        notes: cleanNotes(input.notes),
      };
      const invalid = await checkRun(ctx, ctx.user.id, data);
      if (invalid) return invalid;
      const run = await ctx.prisma.run.create({ data: { ...data, userId: ctx.user.id } });
      return done(run.id, releaseId);
    },
  })
);

// Another user's run reads as missing
builder.mutationField("updateRun", (t) =>
  t.field({
    type: RunMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateRunInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const run = await ctx.prisma.run.findFirst({ where: { id, userId: ctx.user.id } });
      if (!run) return notFound("Run");
      const data = {
        status: input.status ?? run.status,
        deviceId: input.deviceId === undefined ? run.deviceId : idOrNull(input.deviceId),
        method: input.method === undefined ? run.method : input.method,
        copyId: input.copyId === undefined ? run.copyId : idOrNull(input.copyId),
        subscription: input.subscription === undefined ? run.subscription : input.subscription,
        startedAt: input.startedAt === undefined ? run.startedAt : input.startedAt,
        finishedAt: input.finishedAt === undefined ? run.finishedAt : input.finishedAt,
        notes: input.notes === undefined ? run.notes : cleanNotes(input.notes),
      };
      const invalid = await checkRun(ctx, ctx.user.id, { ...data, releaseId: run.releaseId });
      if (invalid) return invalid;
      await ctx.prisma.run.update({ where: { id: run.id }, data });
      return done(run.id, run.releaseId);
    },
  })
);

// The trophy cascades with its run; settling puts it on the earliest other complete run
builder.mutationField("deleteRun", (t) =>
  t.field({
    type: RunMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const user = ctx.user;
      if (!user) return signedOut();
      const run = await ctx.prisma.run.findFirst({ where: { id, userId: user.id }, select: { id: true, releaseId: true } });
      if (!run) return notFound("Run");
      await ctx.prisma.$transaction(async (tx) => {
        await tx.run.delete({ where: { id: run.id } });
        await settleAfterRunDeleted(tx, user.id, run.releaseId);
      });
      return done(null, run.releaseId);
    },
  })
);

builder.mutationField("setRunAchievement", (t) =>
  t.field({
    type: RunMutationResult,
    args: {
      runId: t.arg.id({ required: true }),
      achievementId: t.arg.id({ required: true }),
      earned: t.arg.boolean({ required: true }),
    },
    resolve: async (_root, { runId, achievementId, earned }, ctx) => {
      if (!ctx.user) return signedOut();
      const run = await ctx.prisma.run.findFirst({ where: { id: runId, userId: ctx.user.id }, select: { id: true, releaseId: true } });
      if (!run) return notFound("Run", "runId");
      // An achievement in another user's private list reads as missing
      const achievement = await ctx.prisma.achievement.findFirst({
        where: { id: achievementId, achievementSet: visibleSetWhere(ctx.user) },
        select: { id: true, tier: true, achievementSet: { select: { releases: { where: { id: run.releaseId }, select: { id: true } } } } },
      });
      if (!achievement) return notFound("Achievement", "achievementId");
      if (achievement.achievementSet.releases.length === 0) {
        return fail(ErrorCode.VALIDATION_ERROR, "That achievement's list isn't linked to this run's release", "achievementId");
      }
      // The Platinum stands for finishing the list, so it's derived, never ticked
      if (earned && achievement.tier === AchievementTier.PLATINUM) {
        return fail(ErrorCode.VALIDATION_ERROR, "Tick everything else in the list to earn the Platinum", "achievementId");
      }

      await ctx.prisma.$transaction(async (tx) => {
        if (earned) {
          await tx.runAchievement.createMany({ data: { runId: run.id, achievementId: achievement.id }, skipDuplicates: true });
          await settleRun(tx, run.id);
        } else {
          // Only removing a tick the trophy asks for clears completedAt and can
          // take the trophy. A no-op, or an item of a private, non-counting or
          // excluded-DLC list, would otherwise revoke a trophy held under a
          // raised bar.
          const { count } = await tx.runAchievement.deleteMany({ where: { runId: run.id, achievementId: achievement.id } });
          const gating =
            count > 0 &&
            (await tx.achievement.count({
              where: { id: achievement.id, achievementSet: gatingSetsWhere(run.releaseId), ...notPlatinum },
            })) > 0;
          await settleRun(tx, run.id, { unticked: gating });
        }
      });
      return done(run.id, run.releaseId);
    },
  })
);
