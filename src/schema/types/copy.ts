import { ItemCondition } from "@prisma/client";
import { builder } from "../builder.js";

export const ItemConditionEnum = builder.enumType(ItemCondition, { name: "ItemCondition" });

// A product the user owns. Only its owner reaches it (myCollection, Run.copy).
export const CopyObject = builder.prismaObject("Copy", {
  fields: (t) => ({
    id: t.exposeID("id"),
    product: t.relation("product"),
    hasDisc: t.exposeBoolean("hasDisc"),
    hasBox: t.exposeBoolean("hasBox"),
    hasManual: t.exposeBoolean("hasManual"),
    hasExtras: t.exposeBoolean("hasExtras"),
    isSealed: t.exposeBoolean("isSealed"),
    condition: t.expose("condition", { type: ItemConditionEnum, nullable: true }),
    purchasePrice: t.exposeFloat("purchasePrice", { nullable: true }),
    purchasedAt: t.expose("purchasedAt", { type: "DateTime", nullable: true }),
    notes: t.exposeString("notes", { nullable: true }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    updatedAt: t.expose("updatedAt", { type: "DateTime" }),
  }),
});
