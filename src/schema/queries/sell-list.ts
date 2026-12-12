import { SellListItemStatus, type Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { idOrNull } from "../mutations/catalog.js";
import { SellListFilterInput, SellListOrderBy, SellListStats } from "../types/sell-list.js";

const orderBy = (order: typeof SellListOrderBy.$inferType | null | undefined): Prisma.SellListItemOrderByWithRelationInput[] => {
  switch (order) {
    case "ADDED_AT_ASC":
      return [{ addedAt: "asc" }, { id: "asc" }];
    case "PRICE_ASC":
      return [{ price: { sort: "asc", nulls: "last" } }, { id: "asc" }];
    case "PRICE_DESC":
      return [{ price: { sort: "desc", nulls: "last" } }, { id: "asc" }];
    default:
      return [{ addedAt: "desc" }, { id: "asc" }];
  }
};

// The sell list is private: every query is scoped to the signed-in user.
// Withdrawn (REMOVED) items only show when asked for by status.
builder.queryField("mySellList", (t) =>
  t.prismaField({
    type: ["SellListItem"],
    args: { filter: t.arg({ type: SellListFilterInput }), orderBy: t.arg({ type: SellListOrderBy }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user
        ? ctx.prisma.sellListItem.findMany({
            ...query,
            where: { userId: ctx.user.id, status: args.filter?.status ?? { not: SellListItemStatus.REMOVED } },
            orderBy: orderBy(args.orderBy),
          })
        : [],
  })
);

builder.queryField("mySellHistory", (t) =>
  t.prismaField({
    type: ["SellListItem"],
    args: { limit: t.arg.int() },
    resolve: (query, _root, args, ctx) =>
      ctx.user
        ? ctx.prisma.sellListItem.findMany({
            ...query,
            where: { userId: ctx.user.id, status: SellListItemStatus.SOLD },
            orderBy: [{ soldAt: "desc" }, { id: "asc" }],
            take: Math.min(Math.max(args.limit ?? 100, 1), 500),
          })
        : [],
  })
);

builder.queryField("sellListStats", (t) =>
  t.field({
    type: SellListStats,
    resolve: async (_root, _args, ctx) => {
      const items = ctx.user
        ? await ctx.prisma.sellListItem.findMany({ where: { userId: ctx.user.id }, select: { status: true, price: true, salePrice: true } })
        : [];
      const active = items.filter((item) => item.status === SellListItemStatus.ACTIVE);
      const sold = items.filter((item) => item.status === SellListItemStatus.SOLD);
      return {
        activeCount: active.length,
        soldCount: sold.length,
        totalAskingValue: active.reduce((sum, item) => sum + (item.price ?? 0), 0),
        totalSoldValue: sold.reduce((sum, item) => sum + (item.salePrice ?? 0), 0),
      };
    },
  })
);

// Is this copy listed for sale right now?
builder.queryField("isInSellList", (t) =>
  t.boolean({
    args: { copyId: t.arg.id({ required: true }) },
    resolve: async (_root, args, ctx) => {
      const copyId = idOrNull(args.copyId);
      if (!ctx.user || !copyId) return false;
      return (await ctx.prisma.sellListItem.count({ where: { userId: ctx.user.id, copyId, status: SellListItemStatus.ACTIVE } })) > 0;
    },
  })
);

builder.queryField("sellListItem", (t) =>
  t.prismaField({
    type: "SellListItem",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user ? ctx.prisma.sellListItem.findFirst({ ...query, where: { id: String(args.id), userId: ctx.user.id } }) : null,
  })
);
