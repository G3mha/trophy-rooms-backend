import { builder } from "../builder.js";

const newestFirst = [{ earnedAt: "desc" as const }, { id: "asc" as const }];

// Trophies are public on profiles
builder.queryField("userTrophies", (t) =>
  t.prismaConnection({
    type: "Trophy",
    cursor: "id",
    args: { userId: t.arg.id({ required: true }) },
    totalCount: (_connection, args, ctx) => ctx.prisma.trophy.count({ where: { userId: String(args.userId) } }),
    resolve: (query, _root, args, ctx) =>
      ctx.prisma.trophy.findMany({ ...query, where: { userId: String(args.userId) }, orderBy: newestFirst }),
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
