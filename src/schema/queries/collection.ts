import { builder } from "../builder.js";

// The signed-in user's copies; empty when signed out
builder.queryField("myCollection", (t) =>
  t.prismaField({
    type: ["Copy"],
    resolve: (query, _root, _args, ctx) =>
      ctx.user
        ? ctx.prisma.copy.findMany({ ...query, where: { userId: ctx.user.id }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] })
        : [],
  })
);
