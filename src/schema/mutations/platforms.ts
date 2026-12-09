import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { PlatformKindEnum, PlayMethodEnum } from "../types/platform.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, slugFrom } from "./catalog.js";

const CreatePlatformInput = builder.inputType("CreatePlatformInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    slug: t.string(),
    kind: t.field({ type: PlatformKindEnum }),
    hasReleases: t.boolean(),
    description: t.string(),
    consolePictureUrl: t.string(),
  }),
});

builder.mutationField("createPlatform", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreatePlatformInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "create platforms");
      if (denied) return denied;

      const name = input.name.trim();
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required", "name");
      const slug = slugFrom(input.slug, name);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers", "slug");

      try {
        const platform = await ctx.prisma.platform.create({
          data: {
            name,
            slug,
            kind: input.kind ?? undefined,
            hasReleases: input.hasReleases ?? undefined,
            description: input.description?.trim() || null,
            consolePictureUrl: input.consolePictureUrl?.trim() || null,
          },
        });
        return ok(platform.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `A platform named "${name}" or with the slug "${slug}" already exists`, "name");
        }
        throw error;
      }
    },
  })
);

// `device` can play `plays`' releases this way; asking again updates the note
builder.mutationField("setCompatibility", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: {
      deviceId: t.arg.id({ required: true }),
      playsId: t.arg.id({ required: true }),
      method: t.arg({ type: PlayMethodEnum, required: true }),
      note: t.arg.string(),
    },
    resolve: async (_root, { deviceId, playsId, method, note }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "change platform compatibility");
      if (denied) return denied;
      if (deviceId === playsId) return fail(ErrorCode.VALIDATION_ERROR, "A platform can't play itself", "playsId");
      const found = await ctx.prisma.platform.count({ where: { id: { in: [String(deviceId), String(playsId)] } } });
      if (found !== 2) return notFound("Platform", "deviceId");

      const row = await ctx.prisma.platformCompatibility.upsert({
        where: { deviceId_playsId_method: { deviceId: String(deviceId), playsId: String(playsId), method } },
        create: { deviceId: String(deviceId), playsId: String(playsId), method, note: note?.trim() || null },
        update: { note: note?.trim() || null },
      });
      return ok(row.id);
    },
  })
);
