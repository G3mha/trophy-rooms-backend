import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import type { Context } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { DLCTypeEnum } from "../types/dlc.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, slugFrom } from "./catalog.js";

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
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required", "name");
      const slug = slugFrom(input.slug, name);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers", "slug");
      const releaseIds = [...new Set((input.releaseIds ?? []).map(String))];
      if (!(await releasesOfGame(ctx, gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "Releases must belong to this game", "releaseIds");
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
          return fail(ErrorCode.ALREADY_EXISTS, `This game already has DLC with the slug "${slug}"`, "slug");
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
      if (input.name != null && !name) return fail(ErrorCode.VALIDATION_ERROR, "Name cannot be empty", "name");
      const releaseIds = input.releaseIds ? [...new Set(input.releaseIds.map(String))] : null;
      if (releaseIds && !(await releasesOfGame(ctx, dlc.gameId, releaseIds))) {
        return fail(ErrorCode.VALIDATION_ERROR, "Releases must belong to this game", "releaseIds");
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
