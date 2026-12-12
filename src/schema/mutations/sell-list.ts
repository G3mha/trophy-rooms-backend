import { SellListItemStatus } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import { SellListItemObject } from "../types/sell-list.js";
import type { Context } from "../../context.js";
import { ErrorCode } from "../../lib/errors.js";
import { checkNotes, checkPrice, cleanNotes, fail, idOrNull, isUniqueViolation, notFound, ok, type CatalogResult } from "./catalog.js";

// Sell list mutations answer with the item as it now is. Marking one SOLD or
// REMOVED never touches the copy.
const SellListMutationResult = builder.objectRef<CatalogResult>("SellListMutationResult");

SellListMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    // Not a prismaField: failures return null, which would leave its query unused
    item: t.field({
      type: SellListItemObject,
      nullable: true,
      resolve: (result, _args, ctx) =>
        result.id && ctx.user ? ctx.prisma.sellListItem.findFirst({ where: { id: result.id, userId: ctx.user.id } }) : null,
    }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

const AddToSellListInput = builder.inputType("AddToSellListInput", {
  fields: (t) => ({
    copyId: t.id({ required: true }),
    price: t.float(),
    listingUrl: t.string(),
    notes: t.string(),
  }),
});

// The copy stays: another copy is another item. null clears a field.
const UpdateSellListItemInput = builder.inputType("UpdateSellListItemInput", {
  fields: (t) => ({
    price: t.float(),
    listingUrl: t.string(),
    notes: t.string(),
  }),
});

const MarkAsSoldInput = builder.inputType("MarkAsSoldInput", {
  fields: (t) => ({
    salePrice: t.float(),
    soldAt: t.field({ type: "DateTime" }),
  }),
});

const signedOut = () => fail(ErrorCode.UNAUTHORIZED, "You must be logged in to manage your sell list");
const LISTING_URL_MAX_LENGTH = 2000;
const checkUrl = (url: string | null | undefined) =>
  url && url.length > LISTING_URL_MAX_LENGTH ? fail(ErrorCode.VALIDATION_ERROR, "That link is too long", "listingUrl") : null;

/** A write that matched nothing: a sold item is history, a removed one is no longer listed, anything else isn't mine. */
async function missed(ctx: Context, userId: string, id: string): Promise<CatalogResult> {
  const row = await ctx.prisma.sellListItem.findFirst({ where: { id, userId }, select: { status: true } });
  if (!row) return notFound("Sell list item");
  return fail(ErrorCode.VALIDATION_ERROR, row.status === SellListItemStatus.SOLD ? "That item is already sold" : "That item is no longer listed");
}

builder.mutationField("addToSellList", (t) =>
  t.field({
    type: SellListMutationResult,
    args: { input: t.arg({ type: AddToSellListInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const user = ctx.user;
      if (!user) return signedOut();
      const copyId = idOrNull(input.copyId);
      const invalid = checkPrice(input.price, "price") ?? checkNotes(input.notes) ?? checkUrl(input.listingUrl);
      if (invalid) return invalid;
      // Only the user's own copy; another user's reads as missing
      if (!copyId || !(await ctx.prisma.copy.findFirst({ where: { id: copyId, userId: user.id }, select: { id: true } }))) {
        return notFound("Copy", "copyId");
      }
      const details = {
        price: input.price ?? null,
        listingUrl: input.listingUrl?.trim() || null,
        notes: cleanNotes(input.notes),
      };
      const existing = await ctx.prisma.sellListItem.findUnique({ where: { userId_copyId: { userId: user.id, copyId } } });
      if (existing?.status === SellListItemStatus.ACTIVE) return ok(existing.id);
      if (existing?.status === SellListItemStatus.SOLD) {
        return fail(ErrorCode.ALREADY_EXISTS, "That copy is already sold", "copyId");
      }
      try {
        // A removed listing comes back as the same row
        const item = existing
          ? await ctx.prisma.sellListItem.update({ where: { id: existing.id }, data: { ...details, status: SellListItemStatus.ACTIVE } })
          : await ctx.prisma.sellListItem.create({ data: { userId: user.id, copyId, ...details } });
        return ok(item.id);
      } catch (error) {
        if (isUniqueViolation(error)) return fail(ErrorCode.ALREADY_EXISTS, "That copy is already on your sell list", "copyId");
        throw error;
      }
    },
  })
);

builder.mutationField("updateSellListItem", (t) =>
  t.field({
    type: SellListMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateSellListItemInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkPrice(input.price, "price") ?? checkNotes(input.notes) ?? checkUrl(input.listingUrl);
      if (invalid) return invalid;
      const { count } = await ctx.prisma.sellListItem.updateMany({
        where: { id: String(id), userId: ctx.user.id },
        data: {
          price: input.price,
          listingUrl: input.listingUrl === undefined ? undefined : input.listingUrl?.trim() || null,
          notes: input.notes === undefined ? undefined : cleanNotes(input.notes),
        },
      });
      return count ? ok(String(id)) : notFound("Sell list item");
    },
  })
);

builder.mutationField("markAsSold", (t) =>
  t.field({
    type: SellListMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: MarkAsSoldInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkPrice(input.salePrice, "salePrice");
      if (invalid) return invalid;
      const { count } = await ctx.prisma.sellListItem.updateMany({
        where: { id: String(id), userId: ctx.user.id, status: SellListItemStatus.ACTIVE },
        data: { status: SellListItemStatus.SOLD, salePrice: input.salePrice ?? null, soldAt: input.soldAt ?? new Date() },
      });
      return count ? ok(String(id)) : missed(ctx, ctx.user.id, String(id));
    },
  })
);

// Keeps the row as history; sold items stay sold
builder.mutationField("removeFromSellList", (t) =>
  t.field({
    type: SellListMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      if (!ctx.user) return signedOut();
      const { count } = await ctx.prisma.sellListItem.updateMany({
        where: { id: String(id), userId: ctx.user.id, status: { not: SellListItemStatus.SOLD } },
        data: { status: SellListItemStatus.REMOVED },
      });
      return count ? ok(String(id)) : missed(ctx, ctx.user.id, String(id));
    },
  })
);
