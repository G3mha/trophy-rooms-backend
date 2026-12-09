import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { BuylistItemObject, BuylistPriorityEnum } from "../types/buylist.js";
import { CopyObject, ItemConditionEnum } from "../types/copy.js";
import {
  checkNotes,
  checkPrice,
  cleanNotes,
  fail,
  idOrNull,
  isUniqueViolation,
  notFound,
  type CatalogResult,
} from "./catalog.js";

// Buylist mutations answer with the item as it now is (null once removed or
// bought) and, for markAsPurchased, the copy it became
type BuylistResult = CatalogResult & { copyId?: string };

const BuylistMutationResult = builder.objectRef<BuylistResult>("BuylistMutationResult");

BuylistMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    // Not prismaFields: failures return null, which would leave their query unused
    item: t.field({
      type: BuylistItemObject,
      nullable: true,
      resolve: (result, _args, ctx) =>
        result.id && ctx.user ? ctx.prisma.buylistItem.findFirst({ where: { id: result.id, userId: ctx.user.id } }) : null,
    }),
    copy: t.field({
      type: CopyObject,
      nullable: true,
      resolve: (result, _args, ctx) =>
        result.copyId && ctx.user ? ctx.prisma.copy.findFirst({ where: { id: result.copyId, userId: ctx.user.id } }) : null,
    }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

// Exactly one of productId and releaseId
const AddToBuylistInput = builder.inputType("AddToBuylistInput", {
  fields: (t) => ({
    productId: t.id(),
    releaseId: t.id(),
    priority: t.field({ type: BuylistPriorityEnum }),
    targetPrice: t.float(),
    notes: t.string(),
  }),
});

// What's wanted stays: a different product is a different item. null clears a field.
const UpdateBuylistItemInput = builder.inputType("UpdateBuylistItemInput", {
  fields: (t) => ({
    priority: t.field({ type: BuylistPriorityEnum }),
    targetPrice: t.float(),
    notes: t.string(),
  }),
});

// A release item needs the product that was bought
const MarkAsPurchasedInput = builder.inputType("MarkAsPurchasedInput", {
  fields: (t) => ({
    productId: t.id(),
    purchasePrice: t.float(),
    condition: t.field({ type: ItemConditionEnum }),
    purchasedAt: t.field({ type: "DateTime" }),
    notes: t.string(),
  }),
});

const signedOut = () => fail(ErrorCode.UNAUTHORIZED, "You must be logged in to manage your buylist");

builder.mutationField("addToBuylist", (t) =>
  t.field({
    type: BuylistMutationResult,
    args: { input: t.arg({ type: AddToBuylistInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return signedOut();
      const productId = idOrNull(input.productId);
      const releaseId = idOrNull(input.releaseId);
      if (Boolean(productId) === Boolean(releaseId)) {
        return fail(ErrorCode.VALIDATION_ERROR, "Pick either a product or a release", productId ? "releaseId" : "productId");
      }
      const invalid = checkPrice(input.targetPrice, "targetPrice") ?? checkNotes(input.notes);
      if (invalid) return invalid;
      if (productId && !(await ctx.prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) {
        return notFound("Product", "productId");
      }
      if (releaseId && !(await ctx.prisma.release.findUnique({ where: { id: releaseId }, select: { id: true } }))) {
        return notFound("Release", "releaseId");
      }
      try {
        const item = await ctx.prisma.buylistItem.create({
          data: {
            userId: ctx.user.id,
            productId,
            releaseId,
            priority: input.priority ?? undefined,
            targetPrice: input.targetPrice ?? null,
            notes: cleanNotes(input.notes),
          },
        });
        return { success: true, id: item.id, error: null };
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, "That's already on your buylist", productId ? "productId" : "releaseId");
        }
        throw error;
      }
    },
  })
);

// Another user's item reads as missing
builder.mutationField("updateBuylistItem", (t) =>
  t.field({
    type: BuylistMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateBuylistItemInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkPrice(input.targetPrice, "targetPrice") ?? checkNotes(input.notes);
      if (invalid) return invalid;
      const { count } = await ctx.prisma.buylistItem.updateMany({
        where: { id: String(id), userId: ctx.user.id },
        data: {
          priority: input.priority ?? undefined,
          targetPrice: input.targetPrice,
          notes: input.notes === undefined ? undefined : cleanNotes(input.notes),
        },
      });
      return count ? { success: true, id: String(id), error: null } : notFound("Buylist item");
    },
  })
);

builder.mutationField("removeFromBuylist", (t) =>
  t.field({
    type: BuylistMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      if (!ctx.user) return signedOut();
      const { count } = await ctx.prisma.buylistItem.deleteMany({ where: { id: String(id), userId: ctx.user.id } });
      return count ? { success: true, id: null, error: null } : notFound("Buylist item");
    },
  })
);

// Bought it: the item becomes a copy, in one transaction
builder.mutationField("markAsPurchased", (t) =>
  t.field({
    type: BuylistMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: MarkAsPurchasedInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const user = ctx.user;
      if (!user) return signedOut();
      const invalid = checkPrice(input.purchasePrice, "purchasePrice") ?? checkNotes(input.notes);
      if (invalid) return invalid;
      const item = await ctx.prisma.buylistItem.findFirst({ where: { id: String(id), userId: user.id } });
      if (!item) return notFound("Buylist item");

      let productId = item.productId;
      const given = idOrNull(input.productId);
      // A product item was this exact variant; buying another is a different item
      if (productId && given && given !== productId) {
        return fail(ErrorCode.VALIDATION_ERROR, "That isn't the product on your buylist", "productId");
      }
      if (!productId) {
        productId = given;
        if (!productId) return fail(ErrorCode.VALIDATION_ERROR, "Pick the product you bought", "productId");
        const holds = await ctx.prisma.product.findFirst({
          where: { id: productId, releases: { some: { id: item.releaseId! } } },
          select: { id: true },
        });
        if (!holds) return fail(ErrorCode.VALIDATION_ERROR, "That product doesn't hold the release you wanted", "productId");
      }
      const bought = productId;

      const copyId = await ctx.prisma.$transaction(async (tx) => {
        // A concurrent remove or purchase leaves nothing to delete, and nothing is created
        const { count } = await tx.buylistItem.deleteMany({ where: { id: item.id, userId: user.id } });
        if (!count) return null;
        const copy = await tx.copy.create({
          data: {
            userId: user.id,
            productId: bought,
            condition: input.condition,
            purchasePrice: input.purchasePrice,
            purchasedAt: input.purchasedAt ?? new Date(),
            notes: cleanNotes(input.notes),
          },
        });
        return copy.id;
      });
      return copyId ? { success: true, id: null, error: null, copyId } : notFound("Buylist item");
    },
  })
);
