import { builder } from "../builder.js";
import { RunStatusEnum } from "../types/run.js";

// The signed-in user's runs, optionally of one status; empty when signed out
builder.queryField("myRuns", (t) =>
  t.prismaField({
    type: ["Run"],
    args: { status: t.arg({ type: RunStatusEnum }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user
        ? ctx.prisma.run.findMany({
            ...query,
            where: { userId: ctx.user.id, status: args.status ?? undefined },
            orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          })
        : [],
  })
);

// Mine only; anyone else's id reads as missing, like an unknown one
builder.queryField("run", (t) =>
  t.prismaField({
    type: "Run",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user ? ctx.prisma.run.findFirst({ ...query, where: { id: String(args.id), userId: ctx.user.id } }) : null,
  })
);
