import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import type { Context } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateAchievementCaches } from "../../lib/cache.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { DLCTypeEnum } from "../types/dlc.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, refuseOnEmptyProducts, refuseOnUserData, slugFrom } from "./catalog.js";

const CreateDlcInput = builder.inputType("CreateDlcInput", {
  fields: (t) => ({
    gameId: t.id({ required: true }),
    name: t.string({ required: true }),
    slug: t.string(),
    type: t.field({ type: DLCTypeEnum }),
    description: t.string(),
    coverUrl: t.string(),
    // The releases this DLC is sold or shipped for
    releaseIds: t.idList(),
  }),
});

const UpdateDlcInput = builder.inputType("UpdateDlcInput", {
  fields: (t) => ({
    name: t.string(),
    type: t.field({ type: DLCTypeEnum }),
    description: t.string(),
    coverUrl: t.string(),
    releaseIds: t.idList(),
  }),
});

const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);

const releasesOfGame = async (ctx: Context, gameId: string, ids: string[]) =>
  ids.length === 0 || (await ctx.prisma.release.count({ where: { id: { in: ids }, edition: { gameId } } })) === ids.length;

builder.mutationField("createDlc", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateDlcInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "create DLC");
      if (denied) return denied;

      const gameId = String(input.gameId);
      if (!(await ctx.prisma.game.findUnique({ where: { id: gameId }, select: { id: true } }))) return notFound("Game", "gameId");
      const name = input.name.trim();
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required.", "name");
      const slug = slugFrom(input.slug, name);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers.", "slug");
      const releaseIds = [...new Set((input.releaseIds ?? []).map(String))];
      if (!(await releasesOfGame(ctx, gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "Releases must belong to this game.", "releaseIds");
      }

      try {
        const dlc = await ctx.prisma.dLC.create({
          data: {
            gameId,
            name,
            slug,
            type: input.type ?? undefined,
            description: clean(input.description),
            coverUrl: clean(input.coverUrl),
            releases: { connect: releaseIds.map((id) => ({ id })) },
          },
        });
        return ok(dlc.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `This game already has DLC with the slug "${slug}".`, "slug");
        }
        throw error;
      }
    },
  })
);

builder.mutationField("updateDlc", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateDlcInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "edit DLC");
      if (denied) return denied;
      const dlc = await ctx.prisma.dLC.findUnique({ where: { id } });
      if (!dlc) return notFound("DLC");

      const name = input.name?.trim();
      if (input.name != null && !name) return fail(ErrorCode.VALIDATION_ERROR, "Name can’t be empty.", "name");
      const releaseIds = input.releaseIds ? [...new Set(input.releaseIds.map(String))] : null;
      if (releaseIds && !(await releasesOfGame(ctx, dlc.gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "Releases must belong to this game.", "releaseIds");
      }

      // Which releases a DLC is for doesn't gate a trophy; the edition's
      // included DLC does (see updateEdition)
      await ctx.prisma.dLC.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          type: input.type ?? undefined,
          description: clean(input.description),
          coverUrl: clean(input.coverUrl),
          ...(releaseIds ? { releases: { set: releaseIds.map((releaseId) => ({ id: releaseId })) } } : {}),
        },
      });
      return ok(id);
    },
  })
);

// Takes its lists too (a list's DLC is Restrict), which lowers the bar on the
// releases they gated, so those settle
builder.mutationField("deleteDlc", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete DLC");
      if (denied || !ctx.user) return denied!;
      const dlc = await ctx.prisma.dLC.findUnique({
        where: { id },
        select: { id: true, achievementSets: { select: { id: true, releases: { select: { id: true } } } } },
      });
      if (!dlc) return notFound("DLC");
      const setIds = dlc.achievementSets.map((set) => set.id);
      const refused =
        (await refuseOnUserData(ctx.prisma, ctx.user, "DLC", { dlcIds: [id], setIds })) ??
        (await refuseOnEmptyProducts(ctx.prisma, "DLC", { dlcIds: [id] }));
      if (refused) return refused;

      await ctx.prisma.$transaction(async (tx) => {
        await tx.achievementSet.deleteMany({ where: { id: { in: setIds } } });
        await tx.dLC.delete({ where: { id } });
        const releaseIds = new Set(dlc.achievementSets.flatMap((set) => set.releases.map((release) => release.id)));
        for (const releaseId of releaseIds) await settleReleaseTrophies(tx, releaseId);
      });
      // Achievement searches cache their ids for minutes
      if (setIds.length) await invalidateAchievementCaches().catch(() => {});
      return ok(id);
    },
  })
);
