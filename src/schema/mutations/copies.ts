import type { ItemCondition } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { CopyObject, ItemConditionEnum } from "../types/copy.js";
import { checkNotes, checkPrice, fail, notFound, ok, type CatalogResult } from "./catalog.js";

// Copy mutations answer with the copy as it now is (null once removed)
const CopyMutationResult = builder.objectRef<CatalogResult>("CopyMutationResult");

CopyMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    // Not a prismaField: failures return null, which would leave its query unused
    copy: t.field({
      type: CopyObject,
      nullable: true,
      resolve: (result, _args, ctx) => (result.id ? ctx.prisma.copy.findUnique({ where: { id: result.id } }) : null),
    }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

const AddCopyInput = builder.inputType("AddCopyInput", {
  fields: (t) => ({
    productId: t.id({ required: true }),
    hasDisc: t.boolean(),
    hasBox: t.boolean(),
    hasManual: t.boolean(),
    hasExtras: t.boolean(),
    isSealed: t.boolean(),
    condition: t.field({ type: ItemConditionEnum }),
    purchasePrice: t.float(),
    purchasedAt: t.field({ type: "DateTime" }),
    notes: t.string(),
  }),
});

// The product stays: a different product is a different copy
const UpdateCopyInput = builder.inputType("UpdateCopyInput", {
  fields: (t) => ({
    hasDisc: t.boolean(),
    hasBox: t.boolean(),
    hasManual: t.boolean(),
    hasExtras: t.boolean(),
    isSealed: t.boolean(),
    condition: t.field({ type: ItemConditionEnum }),
    purchasePrice: t.float(),
    purchasedAt: t.field({ type: "DateTime" }),
    notes: t.string(),
  }),
});

type Details = {
  hasDisc?: boolean | null;
  hasBox?: boolean | null;
  hasManual?: boolean | null;
  hasExtras?: boolean | null;
  isSealed?: boolean | null;
  condition?: ItemCondition | null;
  purchasePrice?: number | null;
  purchasedAt?: Date | null;
  notes?: string | null;
};

// undefined leaves a field alone; null clears a nullable one; notes are trimmed
const details = (input: Details) => ({
  hasDisc: input.hasDisc ?? undefined,
  hasBox: input.hasBox ?? undefined,
  hasManual: input.hasManual ?? undefined,
  hasExtras: input.hasExtras ?? undefined,
  isSealed: input.isSealed ?? undefined,
  condition: input.condition,
  purchasePrice: input.purchasePrice,
  purchasedAt: input.purchasedAt,
  notes: input.notes === undefined ? undefined : input.notes?.trim() || null,
});

const signedOut = () => fail(ErrorCode.UNAUTHORIZED, "You must be logged in to manage your collection");
const checkDetails = (input: Details) => checkPrice(input.purchasePrice, "purchasePrice") ?? checkNotes(input.notes);

builder.mutationField("addCopy", (t) =>
  t.field({
    type: CopyMutationResult,
    args: { input: t.arg({ type: AddCopyInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkDetails(input);
      if (invalid) return invalid;
      const productId = String(input.productId);
      if (!(await ctx.prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) {
        return notFound("Product", "productId");
      }
      const copy = await ctx.prisma.copy.create({ data: { userId: ctx.user.id, productId, ...details(input) } });
      return ok(copy.id);
    },
  })
);

// Another user's copy reads as missing
builder.mutationField("updateCopy", (t) =>
  t.field({
    type: CopyMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateCopyInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkDetails(input);
      if (invalid) return invalid;
      const { count } = await ctx.prisma.copy.updateMany({ where: { id, userId: ctx.user.id }, data: details(input) });
      return count ? ok(id) : notFound("Copy");
    },
  })
);

// Runs that used the copy keep going without it (Run.copy is SetNull)
builder.mutationField("removeCopy", (t) =>
  t.field({
    type: CopyMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      if (!ctx.user) return signedOut();
      const { count } = await ctx.prisma.copy.deleteMany({ where: { id, userId: ctx.user.id } });
      return count ? { success: true, id: null, error: null } : notFound("Copy");
    },
  })
);
