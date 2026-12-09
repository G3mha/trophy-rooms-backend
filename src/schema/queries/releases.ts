import { builder } from "../builder.js";

builder.queryField("release", (t) =>
  t.prismaField({
    type: "Release",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.prisma.release.findUnique({ ...query, where: { id: String(args.id) } }),
  })
);
