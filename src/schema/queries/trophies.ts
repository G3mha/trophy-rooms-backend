import { builder } from "../builder.js";
import { hiddenUserIds } from "../../lib/moderation.js";
import { trophiesNewestFirst as newestFirst } from "../types/trophy.js";

// Trophies are public on profiles, except to people who can't see the owner
builder.queryField("userTrophies", (t) =>
  t.prismaConnection({
    type: "Trophy",
    cursor: "id",
    args: { userId: t.arg.id({ required: true }) },
    totalCount: async (_connection, args, ctx) =>
      (await hiddenUserIds(ctx)).includes(String(args.userId)) ? 0 : ctx.prisma.trophy.count({ where: { userId: String(args.userId) } }),
    resolve: async (query, _root, args, ctx) =>
      (await hiddenUserIds(ctx)).includes(String(args.userId))
        ? []
        : ctx.prisma.trophy.findMany({ ...query, where: { userId: String(args.userId) }, orderBy: newestFirst }),
  })
);

builder.queryField("myTrophies", (t) =>
  t.prismaConnection({
    type: "Trophy",
    cursor: "id",
    totalCount: (_connection, _args, ctx) => (ctx.user ? ctx.prisma.trophy.count({ where: { userId: ctx.user.id } }) : 0),
    resolve: (query, _root, _args, ctx) =>
      ctx.user ? ctx.prisma.trophy.findMany({ ...query, where: { userId: ctx.user.id }, orderBy: newestFirst }) : [],
  })
);
