import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateGameCaches } from "../../lib/cache.js";
import { RegionEnum } from "../types/release.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, refuseOnEmptyProducts, refuseOnUserData } from "./catalog.js";

const CreateReleaseInput = builder.inputType("CreateReleaseInput", {
  fields: (t) => ({
    editionId: t.id({ required: true }),
    platformId: t.id({ required: true }),
    igdbId: t.int(),
    coverUrl: t.string(),
    description: t.string(),
  }),
});

const UpdateReleaseInput = builder.inputType("UpdateReleaseInput", {
  fields: (t) => ({
    igdbId: t.int(),
    coverUrl: t.string(),
    description: t.string(),
  }),
});

const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);

builder.mutationField("createRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateReleaseInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "create releases");
      if (denied) return denied;

      const editionId = String(input.editionId);
      const platformId = String(input.platformId);
      if (!(await ctx.prisma.edition.findUnique({ where: { id: editionId }, select: { id: true } }))) {
        return notFound("Edition", "editionId");
      }
      const platform = await ctx.prisma.platform.findUnique({ where: { id: platformId } });
      if (!platform) return notFound("Platform", "platformId");
      if (!platform.hasReleases) {
        return fail(ErrorCode.VALIDATION_ERROR, `${platform.name} only plays other platforms’ releases.`, "platformId");
      }

      try {
        const release = await ctx.prisma.release.create({
          data: {
            editionId,
            platformId,
            igdbId: input.igdbId,
            coverUrl: clean(input.coverUrl),
            description: clean(input.description),
          },
        });
        // Autocomplete caches each game's platforms
        await invalidateGameCaches().catch(() => {});
        return ok(release.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, "This edition already has a release on that platform.", "platformId");
        }
        throw error;
      }
    },
  })
);

builder.mutationField("updateRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateReleaseInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "edit releases");
      if (denied) return denied;
      if (!(await ctx.prisma.release.findUnique({ where: { id }, select: { id: true } }))) return notFound("Release");

      await ctx.prisma.release.update({
        where: { id },
        data: { igdbId: input.igdbId, coverUrl: clean(input.coverUrl), description: clean(input.description) },
      });
      if (input.coverUrl !== undefined) await invalidateGameCaches().catch(() => {});
      return ok(id);
    },
  })
);

builder.mutationField("setReleaseDate", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: {
      releaseId: t.arg.id({ required: true }),
      region: t.arg({ type: RegionEnum, required: true }),
      date: t.arg({ type: "DateTime", required: true }),
    },
    resolve: async (_root, { releaseId, region, date }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "set release dates");
      if (denied) return denied;
      if (!(await ctx.prisma.release.findUnique({ where: { id: releaseId }, select: { id: true } }))) {
        return notFound("Release", "releaseId");
      }

      const row = await ctx.prisma.releaseDate.upsert({
        where: { releaseId_region: { releaseId: String(releaseId), region } },
        create: { releaseId: String(releaseId), region, date },
        update: { date },
      });
      return ok(row.id);
    },
  })
);

// Takes its dates and unlinks it from products, lists and DLC. No run can be
// on it, and a list's gating is per release, so no trophy needs settling.
builder.mutationField("deleteRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete releases");
      if (denied || !ctx.user) return denied!;
      if (!(await ctx.prisma.release.findUnique({ where: { id }, select: { id: true } }))) return notFound("Release");
      const refused =
        (await refuseOnUserData(ctx.prisma, ctx.user, "release", { releaseIds: [id] })) ??
        (await refuseOnEmptyProducts(ctx.prisma, "release", { releaseIds: [id] }));
      if (refused) return refused;

      await ctx.prisma.release.delete({ where: { id } });
      // Autocomplete caches each game's platforms
      await invalidateGameCaches().catch(() => {});
      return ok(id);
    },
  })
);
