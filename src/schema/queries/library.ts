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
