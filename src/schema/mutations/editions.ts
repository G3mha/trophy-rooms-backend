import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateGameCaches } from "../../lib/cache.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, refuseOnEmptyProducts, refuseOnUserData, slugFrom } from "./catalog.js";

const CreateEditionInput = builder.inputType("CreateEditionInput", {
  fields: (t) => ({
    gameId: t.id({ required: true }),
    name: t.string({ required: true }),
    slug: t.string(),
    description: t.string(),
    isDefault: t.boolean(),
    includedDlcIds: t.idList(),
  }),
});

const UpdateEditionInput = builder.inputType("UpdateEditionInput", {
  fields: (t) => ({
    name: t.string(),
    description: t.string(),
    isDefault: t.boolean(),
    // Replaces the whole list of DLC this edition includes
    includedDlcIds: t.idList(),
  }),
});

builder.mutationField("createEdition", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateEditionInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "create editions");
      if (denied) return denied;

      const gameId = String(input.gameId);
      if (!(await ctx.prisma.game.findUnique({ where: { id: gameId }, select: { id: true } }))) {
        return notFound("Game", "gameId");
      }
      const name = input.name.trim();
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required.", "name");
      const slug = slugFrom(input.slug, name);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers.", "slug");

      const dlcIds = [...new Set((input.includedDlcIds ?? []).map(String))];
      if (dlcIds.length && (await ctx.prisma.dLC.count({ where: { id: { in: dlcIds }, gameId } })) !== dlcIds.length) {
        return fail(ErrorCode.VALIDATION_ERROR, "Included DLC must belong to this game.", "includedDlcIds");
      }

      try {
        const edition = await ctx.prisma.$transaction(async (tx) => {
          if (input.isDefault) await tx.edition.updateMany({ where: { gameId }, data: { isDefault: false } });
          return tx.edition.create({
            data: {
              gameId,
              name,
              slug,
              description: input.description?.trim() || null,
              isDefault: input.isDefault ?? false,
              includedDlcs: { connect: dlcIds.map((id) => ({ id })) },
            },
          });
        });
        return ok(edition.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `This game already has an edition with the slug "${slug}".`, "slug");
        }
        throw error;
      }
    },
  })
);

builder.mutationField("updateEdition", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateEditionInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "edit editions");
      if (denied) return denied;

      const edition = await ctx.prisma.edition.findUnique({
        where: { id },
        include: { includedDlcs: { select: { id: true } }, releases: { select: { id: true } } },
      });
      if (!edition) return notFound("Edition");

      const name = input.name?.trim();
      if (input.name != null && !name) return fail(ErrorCode.VALIDATION_ERROR, "Name can’t be empty.", "name");
      // A game always has exactly one default; pick another edition to move it
      if (input.isDefault === false && edition.isDefault) {
        return fail(ErrorCode.VALIDATION_ERROR, "Make another edition the default instead.", "isDefault");
      }

      const dlcIds = input.includedDlcIds ? [...new Set(input.includedDlcIds.map(String))] : null;
      if (dlcIds?.length && (await ctx.prisma.dLC.count({ where: { id: { in: dlcIds }, gameId: edition.gameId } })) !== dlcIds.length) {
        return fail(ErrorCode.VALIDATION_ERROR, "Included DLC must belong to this game.", "includedDlcIds");
      }
      const before = new Set(edition.includedDlcs.map((dlc) => dlc.id));
      const dlcChanged = dlcIds !== null && (dlcIds.length !== before.size || dlcIds.some((dlcId) => !before.has(dlcId)));

      await ctx.prisma.$transaction(async (tx) => {
        if (input.isDefault) await tx.edition.updateMany({ where: { gameId: edition.gameId, id: { not: id } }, data: { isDefault: false } });
        await tx.edition.update({
          where: { id },
          data: {
            ...(name ? { name } : {}),
            description: input.description === undefined ? undefined : input.description?.trim() || null,
            isDefault: input.isDefault ?? undefined,
            ...(dlcIds ? { includedDlcs: { set: dlcIds.map((dlcId) => ({ id: dlcId })) } } : {}),
          },
        });
        // Dropping a DLC lowers the bar and can complete runs; adding one
        // raises it, which settling never uses to take a trophy away
        if (dlcChanged) for (const release of edition.releases) await settleReleaseTrophies(tx, release.id);
      });
      return ok(id);
    },
  })
);

// Takes its releases, as deleteRelease does each. Never the default: a game
// always has one.
builder.mutationField("deleteEdition", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete editions");
      if (denied || !ctx.user) return denied!;
      const edition = await ctx.prisma.edition.findUnique({ where: { id }, include: { releases: { select: { id: true } } } });
      if (!edition) return notFound("Edition");
      if (edition.isDefault) return fail(ErrorCode.VALIDATION_ERROR, "Make another edition the default first.", "id");
      const rows = { releaseIds: edition.releases.map((release) => release.id) };
      const refused =
        (await refuseOnUserData(ctx.prisma, ctx.user, "edition", rows)) ?? (await refuseOnEmptyProducts(ctx.prisma, "edition", rows));
      if (refused) return refused;

      await ctx.prisma.edition.delete({ where: { id } });
      // Autocomplete caches each game's platforms
      if (edition.releases.length) await invalidateGameCaches().catch(() => {});
      return ok(id);
    },
  })
);
