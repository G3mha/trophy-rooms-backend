import {
  AchievementSetType,
  AchievementSetVisibility,
  UserRole,
  type AchievementSet,
  type User,
} from "@prisma/client";
import { builder } from "../builder.js";
import type { Context } from "../../context.js";
import { hasRequiredRole } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { invalidateAchievementCaches } from "../../lib/cache.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { OFFENSIVE_MESSAGE, offensiveField } from "../../lib/word-filter.js";
import { AchievementSetTypeEnum, AchievementSetVisibilityEnum } from "../types/achievement-set.js";
import { CatalogMutationResult, fail, needRole, notFound, ok, type CatalogResult } from "./catalog.js";

const CreateAchievementSetInput = builder.inputType("CreateAchievementSetInput", {
  fields: (t) => ({
    gameId: t.id({ required: true }),
    title: t.string({ required: true }),
    type: t.field({ type: AchievementSetTypeEnum, required: true }),
    // Only a CUSTOM list can be PRIVATE; other types are always PUBLIC
    visibility: t.field({ type: AchievementSetVisibilityEnum }),
    dlcId: t.id(),
    releaseIds: t.idList({ required: true }),
  }),
});

// countsTowardTrophy is not here on purpose: curation scripts own it
const UpdateAchievementSetInput = builder.inputType("UpdateAchievementSetInput", {
  fields: (t) => ({
    title: t.string(),
    // ADMIN only. Any type but CUSTOM is always PUBLIC.
    type: t.field({ type: AchievementSetTypeEnum }),
    visibility: t.field({ type: AchievementSetVisibilityEnum }),
    // Replaces the releases the list is linked to
    releaseIds: t.idList(),
  }),
});

/** A CUSTOM list belongs to its creator; every other type to TRUSTED+. */
export const canEditSet = (user: User, set: Pick<AchievementSet, "type" | "createdByUserId">) =>
  hasRequiredRole(user, UserRole.TRUSTED) || (set.type === AchievementSetType.CUSTOM && set.createdByUserId === user.id);

/** The set, if the user may see it and change it; another user's private list reads as missing. */
export async function editableSet(
  ctx: Context,
  id: string,
  what: string
): Promise<{ set: AchievementSet; releaseIds: string[] } | CatalogResult> {
  if (!ctx.user) return fail(ErrorCode.UNAUTHORIZED, `You must be logged in to ${what}`);
  const found = await ctx.prisma.achievementSet.findFirst({
    where: { id, AND: [visibleSetWhere(ctx.user)] },
    include: { releases: { select: { id: true } } },
  });
  if (!found) return notFound("Trophy list");
  if (!canEditSet(ctx.user, found)) return fail(ErrorCode.FORBIDDEN, `You do not have permission to ${what}`);
  const { releases, ...set } = found;
  return { set, releaseIds: releases.map((release) => release.id) };
}

export const isDenied = (value: unknown): value is CatalogResult =>
  typeof value === "object" && value !== null && "success" in value;

const releasesOfGame = async (ctx: Context, gameId: string, ids: string[]) =>
  ids.length === 0 || (await ctx.prisma.release.count({ where: { id: { in: ids }, edition: { gameId } } })) === ids.length;

builder.mutationField("createAchievementSet", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateAchievementSetInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      // Anyone signed in can keep a CUSTOM list; OFFICIAL and COMPLETIONIST are curated
      const denied =
        input.type === AchievementSetType.CUSTOM
          ? needRole(ctx.user, UserRole.USER, "create trophy lists")
          : needRole(ctx.user, UserRole.TRUSTED, "create official lists");
      if (denied || !ctx.user) return denied!;

      const title = input.title.trim();
      if (!title) return fail(ErrorCode.VALIDATION_ERROR, "Title is required", "title");
      if (offensiveField(ctx.user, { title })) return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, "title");
      const gameId = String(input.gameId);
      if (!(await ctx.prisma.game.findUnique({ where: { id: gameId }, select: { id: true } }))) {
        return notFound("Game", "gameId");
      }
      const releaseIds = [...new Set(input.releaseIds.map(String))];
      if (!(await releasesOfGame(ctx, gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "A list's releases must all belong to its game", "releaseIds");
      }
      if (input.dlcId && !(await ctx.prisma.dLC.findFirst({ where: { id: String(input.dlcId), gameId } }))) {
        return fail(ErrorCode.VALIDATION_ERROR, "DLC does not belong to this game", "dlcId");
      }

      // Customs are per creator; the others are shared, so their duplicates ignore who made them
      const duplicate = await ctx.prisma.achievementSet.findFirst({
        where: {
          gameId,
          title,
          type: input.type,
          ...(input.type === AchievementSetType.CUSTOM ? { createdByUserId: ctx.user.id } : {}),
        },
      });
      if (duplicate) {
        return fail(ErrorCode.ALREADY_EXISTS, `A trophy list named "${title}" already exists for this game`, "title");
      }

      // A new list raises the bar, so no run is settled
      const set = await ctx.prisma.achievementSet.create({
        data: {
          title,
          type: input.type,
          visibility:
            input.type === AchievementSetType.CUSTOM
              ? (input.visibility ?? AchievementSetVisibility.PRIVATE)
              : AchievementSetVisibility.PUBLIC,
          gameId,
          dlcId: input.dlcId ? String(input.dlcId) : null,
          createdByUserId: ctx.user.id,
          releases: { connect: releaseIds.map((id) => ({ id })) },
        },
      });
      // Achievement searches cache their ids for minutes
      await invalidateAchievementCaches().catch(() => {});
      return ok(set.id);
    },
  })
);

builder.mutationField("updateAchievementSet", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateAchievementSetInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const found = await editableSet(ctx, String(id), "update this list");
      if (isDenied(found)) return found;
      const { set, releaseIds: before } = found;

      const type = input.type ?? set.type;
      const typeChanged = type !== set.type;
      if (typeChanged && !hasRequiredRole(ctx.user, UserRole.ADMIN)) {
        return fail(ErrorCode.FORBIDDEN, "You do not have permission to change a list's type", "type");
      }
      // Every type but CUSTOM is public, so a new type would publish someone's draft
      if (typeChanged && set.visibility === AchievementSetVisibility.PRIVATE) {
        return fail(ErrorCode.VALIDATION_ERROR, "A private list's type can't change. Its owner has to publish it first", "type");
      }
      const title = input.title?.trim();
      if (input.title != null && !title) return fail(ErrorCode.VALIDATION_ERROR, "Title cannot be empty", "title");
      if (ctx.user && offensiveField(ctx.user, { title }, { title: set.title })) {
        return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, "title");
      }
      if ((title && title !== set.title) || typeChanged) {
        const duplicate = await ctx.prisma.achievementSet.findFirst({
          where: {
            gameId: set.gameId,
            title: title || set.title,
            type,
            ...(type === AchievementSetType.CUSTOM ? { createdByUserId: set.createdByUserId } : {}),
            NOT: { id: set.id },
          },
        });
        if (duplicate) {
          return fail(ErrorCode.ALREADY_EXISTS, `A trophy list named "${title || set.title}" already exists for this game`, "title");
        }
      }
      if (input.visibility != null && type !== AchievementSetType.CUSTOM) {
        return fail(ErrorCode.VALIDATION_ERROR, "Only custom lists can change visibility", "visibility");
      }
      const releaseIds = input.releaseIds ? [...new Set(input.releaseIds.map(String))] : null;
      if (releaseIds && !(await releasesOfGame(ctx, set.gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "A list's releases must all belong to its game", "releaseIds");
      }

      await ctx.prisma.$transaction(async (tx) => {
        await tx.achievementSet.update({
          where: { id: set.id },
          data: {
            ...(title ? { title } : {}),
            type,
            visibility: type === AchievementSetType.CUSTOM ? (input.visibility ?? undefined) : AchievementSetVisibility.PUBLIC,
            ...(releaseIds ? { releases: { set: releaseIds.map((releaseId) => ({ id: releaseId })) } } : {}),
          },
        });
        // Going private or leaving a release stops the list gating it, which
        // lowers the bar there; joining a release only raises it. A new type
        // can do either, and settling a raised bar takes no trophy away.
        if (releaseIds || typeChanged || (input.visibility != null && input.visibility !== set.visibility)) {
          for (const releaseId of new Set([...before, ...(releaseIds ?? [])])) await settleReleaseTrophies(tx, releaseId);
        }
      });
      // Achievement searches cache their ids for minutes
      await invalidateAchievementCaches().catch(() => {});
      return ok(set.id);
    },
  })
);

builder.mutationField("deleteAchievementSet", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const found = await editableSet(ctx, String(id), "delete this list");
      if (isDenied(found)) return found;

      // The cascade takes the list's achievements and every tick on them
      await ctx.prisma.$transaction(async (tx) => {
        await tx.achievementSet.delete({ where: { id: found.set.id } });
        for (const releaseId of found.releaseIds) await settleReleaseTrophies(tx, releaseId);
      });
      // Achievement searches cache their ids for minutes
      await invalidateAchievementCaches().catch(() => {});
      return ok(found.set.id);
    },
  })
);
