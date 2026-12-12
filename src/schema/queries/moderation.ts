import { builder } from "../builder.js";
import { PublicUserObject } from "../types/user.js";

// Everyone the signed-in user blocked, newest block first; empty when signed out
builder.queryField("myBlockedUsers", (t) =>
  t.prismaField({
    type: [PublicUserObject],
    nullable: false,
    resolve: async (query, _root, _args, ctx) =>
      ctx.user
        ? (
            await ctx.prisma.block.findMany({
              where: { blockerId: ctx.user.id },
              orderBy: [{ createdAt: "desc" }, { blockedId: "asc" }],
              select: { blocked: query },
            })
          ).map((block) => block.blocked)
        : [],
  })
);
