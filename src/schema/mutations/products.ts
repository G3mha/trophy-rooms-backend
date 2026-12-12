import { ProductFormat, UserRole, type User } from "@prisma/client";
import { builder } from "../builder.js";
import type { Context } from "../../context.js";
import { hasRequiredRole } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { normalizeBarcode } from "../../lib/products.js";
import { OFFENSIVE_MESSAGE, offensiveField } from "../../lib/word-filter.js";
import { logger } from "../../lib/logger.js";
import { PRODUCT_IMAGE_BUCKET, pruneStorageFolder } from "../../lib/supabase.js";
import { ProductFormatEnum } from "../types/product.js";
import { RegionEnum } from "../types/release.js";
import { CatalogMutationResult, fail, needRole, notFound, ok, type CatalogResult } from "./catalog.js";

const CreateProductInput = builder.inputType("CreateProductInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    platformId: t.id({ required: true }),
    format: t.field({ type: ProductFormatEnum, required: true }),
    region: t.field({ type: RegionEnum, required: true }),
    storefront: t.string(),
    variant: t.string(),
    serial: t.string(),
    barcode: t.string(),
    releaseDate: t.field({ type: "DateTime" }),
    mediaCount: t.int(),
    contents: t.stringList(),
    releaseIds: t.idList({ required: true }),
    includedDlcIds: t.idList(),
  }),
});

const UpdateProductInput = builder.inputType("UpdateProductInput", {
  fields: (t) => ({
    name: t.string(),
    platformId: t.id(),
    format: t.field({ type: ProductFormatEnum }),
    region: t.field({ type: RegionEnum }),
    storefront: t.string(),
    variant: t.string(),
    serial: t.string(),
    barcode: t.string(),
    releaseDate: t.field({ type: "DateTime" }),
    mediaCount: t.int(),
    contents: t.stringList(),
    releaseIds: t.idList(),
    includedDlcIds: t.idList(),
  }),
});

const ProductImageSide = builder.enumType("ProductImageSide", { values: ["FRONT", "BACK"] as const });

// undefined leaves a text field alone, null or blank clears it
const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);
const unique = (ids: readonly (string | number)[]) => [...new Set(ids.map(String))];

/** Null unless a storefront is set on a format that isn't DIGITAL. */
const checkStorefront = (format: ProductFormat, storefront: string | null) =>
  storefront && format !== ProductFormat.DIGITAL
    ? fail(ErrorCode.VALIDATION_ERROR, "Only digital products have a storefront.", "storefront")
    : null;

const canEditProduct = (user: User | null, product: { createdByUserId: string | null }) =>
  !!user && (product.createdByUserId === user.id || hasRequiredRole(user, UserRole.TRUSTED));

/** Null when every release exists and every DLC belongs to a game of one of them. */
async function checkContents(ctx: Context, releaseIds: string[], dlcIds: string[]): Promise<CatalogResult | null> {
  if (releaseIds.length === 0) return fail(ErrorCode.VALIDATION_ERROR, "A product holds at least one release.", "releaseIds");
  if ((await ctx.prisma.release.count({ where: { id: { in: releaseIds } } })) !== releaseIds.length) {
    return notFound("Release", "releaseIds");
  }
  const matching = await ctx.prisma.dLC.count({
    where: { id: { in: dlcIds }, game: { editions: { some: { releases: { some: { id: { in: releaseIds } } } } } } },
  });
  if (matching !== dlcIds.length) {
    return fail(ErrorCode.VALIDATION_ERROR, "Included DLC must belong to a game of one of the releases.", "includedDlcIds");
  }
  return null;
}

builder.mutationField("createProduct", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateProductInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.USER, "add products");
      if (denied) return denied;

      const name = input.name.trim();
      if (!name) return fail(ErrorCode.VALIDATION_ERROR, "Name is required.", "name");
      const offensive = offensiveField(ctx.user!, { name, variant: input.variant, storefront: input.storefront, contents: input.contents });
      if (offensive) return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, offensive);
      const mediaCount = input.mediaCount ?? 1;
      if (mediaCount < 1) return fail(ErrorCode.VALIDATION_ERROR, "Media count must be at least 1.", "mediaCount");
      const storefront = clean(input.storefront) ?? null;
      const badStorefront = checkStorefront(input.format, storefront);
      if (badStorefront) return badStorefront;
      const platformId = String(input.platformId);
      if (!(await ctx.prisma.platform.findUnique({ where: { id: platformId }, select: { id: true } }))) {
        return notFound("Platform", "platformId");
      }
      const releaseIds = unique(input.releaseIds);
      const dlcIds = unique(input.includedDlcIds ?? []);
      const invalid = await checkContents(ctx, releaseIds, dlcIds);
      if (invalid) return invalid;

      const product = await ctx.prisma.product.create({
        data: {
          name,
          platformId,
          format: input.format,
          region: input.region,
          storefront,
          variant: clean(input.variant),
          serial: clean(input.serial),
          barcode: normalizeBarcode(input.barcode),
          releaseDate: input.releaseDate,
          mediaCount,
          contents: (input.contents ?? []).map((item) => item.trim()).filter(Boolean),
          createdByUserId: ctx.user!.id,
          releases: { connect: releaseIds.map((id) => ({ id })) },
          includedDlcs: { connect: dlcIds.map((id) => ({ id })) },
        },
      });
      return ok(product.id);
    },
  })
);

builder.mutationField("updateProduct", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateProductInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return needRole(ctx.user, UserRole.USER, "edit products")!;
      const product = await ctx.prisma.product.findUnique({
        where: { id },
        include: { releases: { select: { id: true } }, includedDlcs: { select: { id: true } } },
      });
      if (!product) return notFound("Product");
      if (!canEditProduct(ctx.user, product)) {
        return fail(ErrorCode.FORBIDDEN, "Only the person who added a product, or a trusted user, can edit it.");
      }

      const name = input.name?.trim();
      if (input.name != null && !name) return fail(ErrorCode.VALIDATION_ERROR, "Name can’t be empty.", "name");
      const offensive = offensiveField(
        ctx.user,
        { name, variant: input.variant, storefront: input.storefront, contents: input.contents },
        { name: product.name, variant: product.variant, storefront: product.storefront, contents: product.contents }
      );
      if (offensive) return fail(ErrorCode.VALIDATION_ERROR, OFFENSIVE_MESSAGE, offensive);
      if (input.mediaCount != null && input.mediaCount < 1) {
        return fail(ErrorCode.VALIDATION_ERROR, "Media count must be at least 1.", "mediaCount");
      }
      // Checked on what the product ends up with, so a format change needs the storefront cleared
      const badStorefront = checkStorefront(
        input.format ?? product.format,
        input.storefront === undefined ? product.storefront : (clean(input.storefront) ?? null)
      );
      if (badStorefront) return badStorefront;
      if (input.platformId != null) {
        if (!(await ctx.prisma.platform.findUnique({ where: { id: String(input.platformId) }, select: { id: true } }))) {
          return notFound("Platform", "platformId");
        }
      }
      // The DLC has to fit the releases the product ends up with
      const releaseIds = input.releaseIds ? unique(input.releaseIds) : product.releases.map((release) => release.id);
      const dlcIds = input.includedDlcIds ? unique(input.includedDlcIds) : product.includedDlcs.map((dlc) => dlc.id);
      if (input.releaseIds || input.includedDlcIds) {
        const invalid = await checkContents(ctx, releaseIds, dlcIds);
        if (invalid) return invalid;
      }
      // A run's copy must be a copy of a product holding the run's release
      const dropped = product.releases.map((release) => release.id).filter((releaseId) => !releaseIds.includes(releaseId));
      if (dropped.length && (await ctx.prisma.run.count({ where: { releaseId: { in: dropped }, copy: { productId: id } } }))) {
        return fail(ErrorCode.VALIDATION_ERROR, "Runs played from copies of this product use a release you’re removing.", "releaseIds");
      }

      await ctx.prisma.product.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          platformId: input.platformId == null ? undefined : String(input.platformId),
          format: input.format ?? undefined,
          region: input.region ?? undefined,
          storefront: clean(input.storefront),
          variant: clean(input.variant),
          serial: clean(input.serial),
          barcode: input.barcode === undefined ? undefined : normalizeBarcode(input.barcode),
          releaseDate: input.releaseDate,
          mediaCount: input.mediaCount ?? undefined,
          contents: input.contents ? input.contents.map((item) => item.trim()).filter(Boolean) : undefined,
          ...(input.releaseIds ? { releases: { set: releaseIds.map((releaseId) => ({ id: releaseId })) } } : {}),
          ...(input.includedDlcIds ? { includedDlcs: { set: dlcIds.map((dlcId) => ({ id: dlcId })) } } : {}),
        },
      });
      return ok(id);
    },
  })
);

// A path saves an uploaded image as that side; null removes the side's image
builder.mutationField("setProductImage", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: {
      productId: t.arg.id({ required: true }),
      side: t.arg({ type: ProductImageSide, required: true }),
      path: t.arg.string(),
    },
    resolve: async (_root, { productId, side, path: given }, ctx) => {
      if (!ctx.user) return needRole(ctx.user, UserRole.USER, "set box art")!;
      const product = await ctx.prisma.product.findUnique({ where: { id: productId } });
      if (!product) return notFound("Product");
      // Storage policies can't see our tables, so this is the real gate
      if (!canEditProduct(ctx.user, product)) {
        return fail(ErrorCode.FORBIDDEN, "Only the person who added a product, or a trusted user, can set its box art.");
      }
      const path = given ?? null;
      const file = path?.startsWith(`${product.id}/`) ? path.slice(product.id.length + 1) : "";
      if (path !== null && (!file || file.includes("/") || file.includes(".."))) {
        return fail(ErrorCode.VALIDATION_ERROR, "That image isn’t in this product’s folder.", "path");
      }

      const front = side === "FRONT" ? path : product.frontImagePath;
      const back = side === "BACK" ? path : product.backImagePath;
      // Old and stray files go before the reference changes, so a failed
      // delete leaves the product as it was instead of orphaning a file
      if (!(await pruneStorageFolder(PRODUCT_IMAGE_BUCKET, product.id, [front, back]))) {
        return fail(ErrorCode.INTERNAL_ERROR, "Couldn’t update the box art. Try again in a moment.", "path");
      }
      await ctx.prisma.product.update({
        where: { id: product.id },
        data: side === "FRONT" ? { frontImagePath: path } : { backImagePath: path },
      });
      return ok(product.id);
    },
  })
);

/** Removes every file the product's folder holds. The row is already gone, so a failure only leaves files to sweep. */
async function removeProductFiles(productId: string) {
  if (!(await pruneStorageFolder(PRODUCT_IMAGE_BUCKET, productId, []))) {
    logger.error({ productId }, "Could not delete box art of a removed product");
  }
}

builder.mutationField("mergeProducts", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { keepId: t.arg.id({ required: true }), mergeId: t.arg.id({ required: true }) },
    resolve: async (_root, { keepId, mergeId }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "merge products");
      if (denied) return denied;
      if (keepId === mergeId) return fail(ErrorCode.VALIDATION_ERROR, "Pick two different products.", "mergeId");
      const [keep, merge] = await Promise.all([
        ctx.prisma.product.findUnique({ where: { id: keepId }, select: { id: true } }),
        ctx.prisma.product.findUnique({
          where: { id: mergeId },
          include: { releases: { select: { id: true } }, includedDlcs: { select: { id: true } } },
        }),
      ]);
      if (!keep) return notFound("Product", "keepId");
      if (!merge) return notFound("Product", "mergeId");

      await ctx.prisma.$transaction(async (tx) => {
        await tx.copy.updateMany({ where: { productId: mergeId }, data: { productId: keepId } });
        // A user can want a product once, so a second row for the survivor goes
        const alreadyWanted = await tx.buylistItem.findMany({ where: { productId: keepId }, select: { userId: true } });
        await tx.buylistItem.deleteMany({
          where: { productId: mergeId, userId: { in: alreadyWanted.map((item) => item.userId) } },
        });
        await tx.buylistItem.updateMany({ where: { productId: mergeId }, data: { productId: keepId } });
        await tx.product.update({
          where: { id: keepId },
          data: {
            releases: { connect: merge.releases },
            includedDlcs: { connect: merge.includedDlcs },
          },
        });
        await tx.product.delete({ where: { id: mergeId } });
      });
      await removeProductFiles(mergeId);
      return ok(keepId);
    },
  })
);

builder.mutationField("deleteProduct", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete products");
      if (denied) return denied;
      const product = await ctx.prisma.product.findUnique({
        where: { id },
        select: { id: true, _count: { select: { copies: true, buylistItems: true } } },
      });
      if (!product) return notFound("Product");
      if (product._count.copies > 0 || product._count.buylistItems > 0) {
        return fail(
          ErrorCode.VALIDATION_ERROR,
          `Copies or buylist items still use this product (${product._count.copies} copies, ${product._count.buylistItems} buylist items). Merge it into another product instead.`
        );
      }

      await ctx.prisma.product.delete({ where: { id } });
      await removeProductFiles(id);
      return ok(id);
    },
  })
);
