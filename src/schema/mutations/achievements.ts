import { AchievementTier } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateAchievementCaches } from "../../lib/cache.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { OFFENSIVE_MESSAGE, offensiveField } from "../../lib/word-filter.js";
import { AchievementTierEnum } from "../types/achievement.js";
import { CatalogMutationResult, fail, isUniqueViolation, notFound, ok } from "./catalog.js";
import { editableSet, isDenied } from "./achievement-sets.js";

const CreateAchievementInput = builder.inputType("CreateAchievementInput", {
  fields: (t) => ({
    achievementSetId: t.id({ required: true }),
    title: t.string({ required: true }),
    description: t.string(),
    iconUrl: t.string(),
    tier: t.field({ type: AchievementTierEnum }),
  }),
});

const UpdateAchievementInput = builder.inputType("UpdateAchievementInput", {
  fields: (t) => ({
    title: t.string(),
    description: t.string(),
    iconUrl: t.string(),
    tier: t.field({ type: AchievementTierEnum }),
  }),
});

const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);

builder.mutationField("createAchievement", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateAchievementInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const found = await editableSet(ctx, String(input.achievementSetId), "add achievements to this list");
      if (isDenied(found)) return found;

      const title = input.title.trim();
      if (!title) return fail(ErrorCode.VALIDATION_ERROR, "Title is required.", "title");
      const offensive = ctx.user && offensiveField(ctx.user, { title, description: input.description });
      if (offensive) return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, offensive);

      // A new achievement raises the bar, so no run is settled
      try {
        const achievement = await ctx.prisma.achievement.create({
          data: {
            achievementSetId: found.set.id,
            title,
            description: clean(input.description),
            iconUrl: clean(input.iconUrl),
            tier: input.tier ?? AchievementTier.BRONZE,
          },
        });
        // Achievement searches cache their ids for minutes
        await invalidateAchievementCaches().catch(() => {});
        return ok(achievement.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `An achievement titled "${title}" already exists in this list.`, "title");
        }
        throw error;
      }
    },
  })
);

builder.mutationField("updateAchievement", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateAchievementInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const achievement = await ctx.prisma.achievement.findUnique({ where: { id }, select: { id: true, achievementSetId: true, title: true, description: true } });
      if (!achievement) return notFound("Achievement");
      const found = await editableSet(ctx, achievement.achievementSetId, "edit achievements in this list");
      if (isDenied(found)) return found;

      const title = input.title?.trim();
      if (input.title != null && !title) return fail(ErrorCode.VALIDATION_ERROR, "Title can’t be empty.", "title");
      const offensive =
        ctx.user && offensiveField(ctx.user, { title, description: input.description }, { title: achievement.title, description: achievement.description });
      if (offensive) return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, offensive);

      try {
        await ctx.prisma.$transaction(async (tx) => {
          await tx.achievement.update({
            where: { id: achievement.id },
            data: {
              ...(title ? { title } : {}),
              description: clean(input.description),
              iconUrl: clean(input.iconUrl),
              tier: input.tier ?? undefined,
            },
          });
          // A Platinum doesn't count towards progress, so a tier change moves the bar
          if (input.tier) for (const releaseId of found.releaseIds) await settleReleaseTrophies(tx, releaseId);
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `An achievement titled "${title}" already exists in this list.`, "title");
        }
        throw error;
      }
      // Achievement searches cache their ids for minutes
      await invalidateAchievementCaches().catch(() => {});
      return ok(achievement.id);
    },
  })
);

builder.mutationField("deleteAchievement", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const achievement = await ctx.prisma.achievement.findUnique({ where: { id }, select: { id: true, achievementSetId: true } });
      if (!achievement) return notFound("Achievement");
      const found = await editableSet(ctx, achievement.achievementSetId, "delete achievements from this list");
      if (isDenied(found)) return found;

      // The cascade takes every tick on it; runs that lacked only this one now complete
      await ctx.prisma.$transaction(async (tx) => {
        await tx.achievement.delete({ where: { id: achievement.id } });
        for (const releaseId of found.releaseIds) await settleReleaseTrophies(tx, releaseId);
      });
      // Achievement searches cache their ids for minutes
      await invalidateAchievementCaches().catch(() => {});
      return ok(achievement.id);
    },
  })
);
