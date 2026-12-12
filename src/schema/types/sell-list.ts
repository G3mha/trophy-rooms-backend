import { SellListItemStatus } from "@prisma/client";
import { builder } from "../builder.js";

export const SellListItemStatusEnum = builder.enumType(SellListItemStatus, { name: "SellListItemStatus" });

// The seller's own list: only reached through the owner's queries
export const SellListItemObject = builder.prismaObject("SellListItem", {
  fields: (t) => ({
    id: t.exposeID("id"),
    copy: t.relation("copy"),
    price: t.exposeFloat("price", { nullable: true }),
    status: t.expose("status", { type: SellListItemStatusEnum }),
    listingUrl: t.exposeString("listingUrl", { nullable: true }),
    notes: t.exposeString("notes", { nullable: true }),
    salePrice: t.exposeFloat("salePrice", { nullable: true }),
    soldAt: t.expose("soldAt", { type: "DateTime", nullable: true }),
    addedAt: t.expose("addedAt", { type: "DateTime" }),
  }),
});

export const SellListOrderBy = builder.enumType("SellListOrderBy", {
  values: ["ADDED_AT_ASC", "ADDED_AT_DESC", "PRICE_ASC", "PRICE_DESC"] as const,
});

export const SellListFilterInput = builder.inputType("SellListFilterInput", {
  fields: (t) => ({ status: t.field({ type: SellListItemStatusEnum }) }),
});

export const SellListStats = builder.objectRef<Record<string, number>>("SellListStats");

SellListStats.implement({
  fields: (t) => ({
    activeCount: t.exposeInt("activeCount"),
    soldCount: t.exposeInt("soldCount"),
    totalAskingValue: t.exposeFloat("totalAskingValue"),
    totalSoldValue: t.exposeFloat("totalSoldValue"),
  }),
});
