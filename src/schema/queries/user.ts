import { builder } from "../builder.js";
import { profileAccess } from "../../lib/moderation.js";

// Public user profile by ID; missing when the viewer can't see them
builder.queryField("user", (t) =>
  t.prismaField({
    type: "User",
    nullable: true,
    args: {
      id: t.arg.id({ required: true }),
    },
    resolve: async (query, _root, args, ctx) => {
      if ((await profileAccess(ctx, String(args.id))) === "hidden") return null;
      return ctx.prisma.user.findUnique({
        ...query,
        where: { id: args.id },
      });
    },
  })
);

// Current authenticated user
builder.queryField("me", (t) =>
  t.prismaField({
    type: "User",
    nullable: true,
    resolve: async (query, _root, _args, ctx) => {
      if (!ctx.user) {
        return null;
      }
      return ctx.prisma.user.findUnique({
        ...query,
        where: { id: ctx.user.id },
      });
    },
  })
);
