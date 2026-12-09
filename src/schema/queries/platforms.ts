import { builder } from "../builder.js";

builder.queryField("platforms", (t) =>
  t.prismaField({
    type: ["Platform"],
    resolve: (query, _root, _args, ctx) => ctx.prisma.platform.findMany({ ...query, orderBy: { name: "asc" } }),
  })
);

builder.queryField("platform", (t) =>
  t.prismaField({
    type: "Platform",
    nullable: true,
    args: { slug: t.arg.string({ required: true }) },
    resolve: (query, _root, args, ctx) => ctx.prisma.platform.findUnique({ ...query, where: { slug: args.slug } }),
  })
);
