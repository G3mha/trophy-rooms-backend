import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateGameCaches } from "../../lib/cache.js";
import { PlatformKindEnum, PlayMethodEnum } from "../types/platform.js";
import { CatalogMutationResult, countsText, fail, isUniqueViolation, needRole, notFound, ok, slugFrom } from "./catalog.js";

const CreatePlatformInput = builder.inputType("CreatePlatformInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    slug: t.string(),
    kind: t.field({ type: PlatformKindEnum }),
    hasReleases: t.boolean(),
    description: t.string(),
    consolePictureUrl: t.string(),
    promotionalPictures: t.stringList(),
  }),
});

// A field left out stays as it is; null clears the optional ones. The slug
// stays, so links keep working.
const UpdatePlatformInput = builder.inputType("UpdatePlatformInput", {
  fields: (t) => ({
    name: t.string(),
    kind: t.field({ type: PlatformKindEnum }),
    hasReleases: t.boolean(),
    description: t.string(),
    consolePictureUrl: t.string(),
    promotionalPictures: t.stringList(),
  }),
});

// Pictures are shown as links in clients, so only web URLs of a sane size get in
const MAX_PICTURES = 10;
const MAX_URL_LENGTH = 2048;
function badPictures(input: { consolePictureUrl?: string | null; promotionalPictures?: string[] | null }) {
  const isWebUrl = (value: string) => {
    if (value.length > MAX_URL_LENGTH) return false;
    try {
      return ["http:", "https:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  };
  const console = input.consolePictureUrl?.trim();
  if (console && !isWebUrl(console)) return fail(ErrorCode.VALIDATION_ERROR, `The console picture must be an http(s) URL of at most ${MAX_URL_LENGTH} characters.`, "consolePictureUrl");
  const pictures = input.promotionalPictures?.map((url) => url.trim()).filter(Boolean);
  if (pictures && pictures.length > MAX_PICTURES) return fail(ErrorCode.VALIDATION_ERROR, `Add at most ${MAX_PICTURES} promotional pictures.`, "promotionalPictures");
  if (pictures?.some((url) => !isWebUrl(url))) return fail(ErrorCode.VALIDATION_ERROR, `Promotional pictures must be http(s) URLs of at most ${MAX_URL_LENGTH} characters.`, "promotionalPictures");
  return null;
}

// The regions PlatformRelease.region holds
const LAUNCH_REGIONS = ["NA", "EU", "JP", "AU", "WW", "OTHER"];

const CreatePlatformReleaseInput = builder.inputType("CreatePlatformReleaseInput", {
  fields: (t) => ({
    platformId: t.id({ required: true }),
    // NA, EU, JP, AU, WW (one date everywhere) or OTHER
    region: t.string({ required: true }),
    date: t.field({ type: "DateTime", required: true }),
  }),
});

const UpdatePlatformReleaseInput = builder.inputType("UpdatePlatformReleaseInput", {
  fields: (t) => ({
    region: t.string(),
    date: t.field({ type: "DateTime" }),
  }),
});

const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);

const badRegion = (region: string | null | undefined) =>
  region != null && !LAUNCH_REGIONS.includes(region)
    ? fail(ErrorCode.VALIDATION_ERROR, `Region must be one of ${LAUNCH_REGIONS.join(", ")}.`, "region")
    : null;

const regionTaken = () => fail(ErrorCode.ALREADY_EXISTS, "This platform already has a launch date in that region.", "region");

builder.mutationField("createPlatform", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreatePlatformInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "create platforms");
      if (denied) return denied;

      const name = input.name.trim();
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required.", "name");
      const slug = slugFrom(input.slug, name);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers.", "slug");
      const badPicture = badPictures(input);
      if (badPicture) return badPicture;

      try {
        const platform = await ctx.prisma.platform.create({
          data: {
            name,
            slug,
            kind: input.kind ?? undefined,
            hasReleases: input.hasReleases ?? undefined,
            description: input.description?.trim() || null,
            consolePictureUrl: input.consolePictureUrl?.trim() || null,
            promotionalPictures: input.promotionalPictures?.map((url) => url.trim()).filter(Boolean),
          },
        });
        return ok(platform.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `A platform named "${name}" or with the slug "${slug}" already exists.`, "name");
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
      if (deviceId === playsId) return fail(ErrorCode.VALIDATION_ERROR, "A platform can’t play itself.", "playsId");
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

builder.mutationField("updatePlatform", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdatePlatformInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "edit platforms");
      if (denied) return denied;
      const platform = await ctx.prisma.platform.findUnique({ where: { id }, select: { name: true, _count: { select: { releases: true } } } });
      if (!platform) return notFound("Platform");

      const name = input.name?.trim();
      if (input.name != null && !name) return fail(ErrorCode.VALIDATION_ERROR, "Name can’t be empty.", "name");
      const badPicture = badPictures(input);
      if (badPicture) return badPicture;
      // createRelease refuses device-only platforms, so one can't keep releases
      if (input.hasReleases === false && platform._count.releases > 0) {
        const releases = countsText([[platform._count.releases, "release", "releases"]]);
        return fail(ErrorCode.VALIDATION_ERROR, `This platform still has ${releases}.`, "hasReleases");
      }

      try {
        await ctx.prisma.platform.update({
          where: { id },
          data: {
            ...(name ? { name } : {}),
            kind: input.kind ?? undefined,
            hasReleases: input.hasReleases ?? undefined,
            description: clean(input.description),
            consolePictureUrl: clean(input.consolePictureUrl),
            promotionalPictures: input.promotionalPictures?.map((url) => url.trim()).filter(Boolean),
          },
        });
        // Autocomplete caches each game's platform names
        if (name && name !== platform.name) await invalidateGameCaches().catch(() => {});
        return ok(id);
      } catch (error) {
        if (isUniqueViolation(error)) return fail(ErrorCode.ALREADY_EXISTS, `A platform named "${name}" already exists.`, "name");
        throw error;
      }
    },
  })
);

// Takes its launch dates and compatibility. Releases and products on it are
// Restrict, and so is a run played on it.
builder.mutationField("deletePlatform", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete platforms");
      if (denied) return denied;
      const platform = await ctx.prisma.platform.findUnique({
        where: { id },
        select: { _count: { select: { releases: true, products: true, runs: true } } },
      });
      if (!platform) return notFound("Platform");
      const { releases, products, runs } = platform._count;
      const text = countsText([
        [releases, "release", "releases"],
        [products, "product", "products"],
        [runs, "run played on it", "runs played on it"],
      ]);
      if (text) return fail(ErrorCode.VALIDATION_ERROR, `This platform still has ${text}.`);

      await ctx.prisma.platform.delete({ where: { id } });
      return ok(id);
    },
  })
);

builder.mutationField("createPlatformRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreatePlatformReleaseInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "set platform launch dates");
      if (denied) return denied;
      const invalid = badRegion(input.region);
      if (invalid) return invalid;
      const platformId = String(input.platformId);
      if (!(await ctx.prisma.platform.findUnique({ where: { id: platformId }, select: { id: true } }))) {
        return notFound("Platform", "platformId");
      }

      try {
        const row = await ctx.prisma.platformRelease.create({ data: { platformId, region: input.region, releaseDate: input.date } });
        return ok(row.id);
      } catch (error) {
        if (isUniqueViolation(error)) return regionTaken();
        throw error;
      }
    },
  })
);

builder.mutationField("updatePlatformRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdatePlatformReleaseInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "set platform launch dates");
      if (denied) return denied;
      const invalid = badRegion(input.region);
      if (invalid) return invalid;
      if (!(await ctx.prisma.platformRelease.findUnique({ where: { id }, select: { id: true } }))) return notFound("Launch date");

      try {
        await ctx.prisma.platformRelease.update({
          where: { id },
          data: { region: input.region ?? undefined, releaseDate: input.date ?? undefined },
        });
        return ok(id);
      } catch (error) {
        if (isUniqueViolation(error)) return regionTaken();
        throw error;
      }
    },
  })
);

builder.mutationField("deletePlatformRelease", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "set platform launch dates");
      if (denied) return denied;
      if (!(await ctx.prisma.platformRelease.findUnique({ where: { id }, select: { id: true } }))) return notFound("Launch date");

      await ctx.prisma.platformRelease.delete({ where: { id } });
      return ok(id);
    },
  })
);
