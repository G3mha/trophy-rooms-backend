import { builder } from "../builder.js";

builder.queryField("platforms", (t) =>
  t.prismaField({
    type: ["Platform"],
    resolve: (query, _root, _args, ctx) => ctx.prisma.platform.findMany({ ...query, orderBy: { name: "asc" } }),
  })
);
