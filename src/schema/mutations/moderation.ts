import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { done, ModerationResult, refuse } from "../../lib/moderation.js";

const signedOut = () => refuse(ErrorCode.UNAUTHORIZED, "You must be logged in to block people");

// Hides the two people from each other. Blocking twice is fine.
builder.mutationField("blockUser", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { userId: t.arg.id({ required: true }) },
    resolve: async (_root, args, ctx) => {
      if (!ctx.user) return signedOut();
      const blockedId = String(args.userId);
      if (blockedId === ctx.user.id) return refuse(ErrorCode.VALIDATION_ERROR, "You can't block yourself", "userId");
      if (!(await ctx.prisma.user.count({ where: { id: blockedId } }))) return refuse(ErrorCode.NOT_FOUND, "User not found", "userId");
      await ctx.prisma.block.upsert({
        where: { blockerId_blockedId: { blockerId: ctx.user.id, blockedId } },
        create: { blockerId: ctx.user.id, blockedId },
        update: {},
      });
      return done();
    },
  })
);

// Removes only the viewer's own block: if the other person blocked them too,
// they stay hidden from each other
builder.mutationField("unblockUser", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { userId: t.arg.id({ required: true }) },
    resolve: async (_root, args, ctx) => {
      if (!ctx.user) return signedOut();
      await ctx.prisma.block.deleteMany({ where: { blockerId: ctx.user.id, blockedId: String(args.userId) } });
      return done();
    },
  })
);
