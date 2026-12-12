import { BuylistPriority, type Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { hiddenUserIds } from "../../lib/moderation.js";
import { idOrNull } from "../mutations/catalog.js";
import { BuylistFilterInput, BuylistOrderBy, BuylistStats } from "../types/buylist.js";

type Order = typeof BuylistOrderBy.$inferType;
type Filter = typeof BuylistFilterInput.$inferInput;

// BuylistPriority is declared HIGH, MEDIUM, LOW, so ascending puts HIGH first
const orderBy = (order: Order | null | undefined): Prisma.BuylistItemOrderByWithRelationInput[] => {
  switch (order) {
    case "ADDED_AT_ASC":
      return [{ addedAt: "asc" }, { id: "asc" }];
    case "ADDED_AT_DESC":
      return [{ addedAt: "desc" }, { id: "asc" }];
    case "PRIORITY_ASC":
      return [{ priority: "desc" }, { addedAt: "desc" }, { id: "asc" }];
    case "PRICE_ASC":
      return [{ targetPrice: { sort: "asc", nulls: "last" } }, { id: "asc" }];
    case "PRICE_DESC":
      return [{ targetPrice: { sort: "desc", nulls: "last" } }, { id: "asc" }];
    default:
      return [{ priority: "asc" }, { addedAt: "desc" }, { id: "asc" }];
  }
};

const where = (userId: string, filter: Filter | null | undefined): Prisma.BuylistItemWhereInput => ({
  userId,
  priority: filter?.priority ?? undefined,
  ...(filter?.kind === "PRODUCT" ? { productId: { not: null } } : {}),
  ...(filter?.kind === "RELEASE" ? { releaseId: { not: null } } : {}),
});

builder.queryField("myBuylist", (t) =>
  t.prismaField({
    type: ["BuylistItem"],
    args: { filter: t.arg({ type: BuylistFilterInput }), orderBy: t.arg({ type: BuylistOrderBy }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user ? ctx.prisma.buylistItem.findMany({ ...query, where: where(ctx.user.id, args.filter), orderBy: orderBy(args.orderBy) }) : [],
  })
);

// Public, for sharing. Notes stay hidden from everyone but the owner (BuylistItem.notes).
builder.queryField("userBuylist", (t) =>
  t.prismaField({
    type: ["BuylistItem"],
    args: { userId: t.arg.id({ required: true }), filter: t.arg({ type: BuylistFilterInput }), orderBy: t.arg({ type: BuylistOrderBy }) },
    resolve: async (query, _root, args, ctx) =>
      (await hiddenUserIds(ctx)).includes(String(args.userId))
        ? []
        : ctx.prisma.buylistItem.findMany({ ...query, where: where(String(args.userId), args.filter), orderBy: orderBy(args.orderBy) }),
  })
);

builder.queryField("buylistStats", (t) =>
  t.field({
    type: BuylistStats,
    resolve: async (_root, _args, ctx) => {
      const items = ctx.user
        ? await ctx.prisma.buylistItem.findMany({
            where: { userId: ctx.user.id },
            select: { priority: true, targetPrice: true, productId: true },
          })
        : [];
      const priority = (level: BuylistPriority) => items.filter((item) => item.priority === level).length;
      const products = items.filter((item) => item.productId).length;
      return {
        totalItems: items.length,
        totalTargetCost: items.reduce((sum, item) => sum + (item.targetPrice ?? 0), 0),
        highPriorityCount: priority(BuylistPriority.HIGH),
        mediumPriorityCount: priority(BuylistPriority.MEDIUM),
        lowPriorityCount: priority(BuylistPriority.LOW),
        productCount: products,
        releaseCount: items.length - products,
      };
    },
  })
);

// Is this product (or release) on my buylist? Pass exactly one.
builder.queryField("isInBuylist", (t) =>
  t.boolean({
    args: { productId: t.arg.id(), releaseId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      const productId = idOrNull(args.productId);
      const releaseId = idOrNull(args.releaseId);
      if (!ctx.user || Boolean(productId) === Boolean(releaseId)) return false;
      return (await ctx.prisma.buylistItem.count({ where: { userId: ctx.user.id, ...(productId ? { productId } : { releaseId }) } })) > 0;
    },
  })
);

// Mine only; anyone else's id reads as missing
builder.queryField("buylistItem", (t) =>
  t.prismaField({
    type: "BuylistItem",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user ? ctx.prisma.buylistItem.findFirst({ ...query, where: { id: String(args.id), userId: ctx.user.id } }) : null,
  })
);
