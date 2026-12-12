import { BuylistPriority } from "@prisma/client";
import { builder } from "../builder.js";

export const BuylistPriorityEnum = builder.enumType(BuylistPriority, { name: "BuylistPriority" });

// Exactly one of product (this variant) or release (any copy will do) is set.
// Lists are public, so the notes are the owner's only.
export const BuylistItemObject = builder.prismaObject("BuylistItem", {
  fields: (t) => ({
    id: t.exposeID("id"),
    product: t.relation("product", { nullable: true }),
    release: t.relation("release", { nullable: true }),
    priority: t.expose("priority", { type: BuylistPriorityEnum }),
    targetPrice: t.exposeFloat("targetPrice", { nullable: true }),
    notes: t.string({ nullable: true, resolve: (item, _args, ctx) => (item.userId === ctx.user?.id ? item.notes : null) }),
    addedAt: t.expose("addedAt", { type: "DateTime" }),
  }),
});

export const BuylistOrderBy = builder.enumType("BuylistOrderBy", {
  values: ["ADDED_AT_ASC", "ADDED_AT_DESC", "PRIORITY_DESC", "PRIORITY_ASC", "PRICE_ASC", "PRICE_DESC"] as const,
});

const BuylistKind = builder.enumType("BuylistKind", { values: ["PRODUCT", "RELEASE"] as const });

export const BuylistFilterInput = builder.inputType("BuylistFilterInput", {
  fields: (t) => ({
    priority: t.field({ type: BuylistPriorityEnum }),
    // Items hunted as a product or as a release
    kind: t.field({ type: BuylistKind }),
  }),
});

export const BuylistStats = builder.objectRef<Record<string, number>>("BuylistStats");

BuylistStats.implement({
  fields: (t) => ({
    totalItems: t.exposeInt("totalItems"),
    totalTargetCost: t.exposeFloat("totalTargetCost"),
    highPriorityCount: t.exposeInt("highPriorityCount"),
    mediumPriorityCount: t.exposeInt("mediumPriorityCount"),
    lowPriorityCount: t.exposeInt("lowPriorityCount"),
    productCount: t.exposeInt("productCount"),
    releaseCount: t.exposeInt("releaseCount"),
  }),
});
