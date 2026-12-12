import { AchievementSetType, AchievementSetVisibility, ReportReason, ReportStatus, UserRole, type Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { hasRequiredRole } from "../../context.js";
import { done, ModerationResult, refuse, reportTargetWhere, suspendPerson, type ReportTarget } from "../../lib/moderation.js";

const signedOut = () => refuse(ErrorCode.UNAUTHORIZED, "You must be logged in");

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

const ReportTargetEnum = builder.enumType("ReportTarget", { values: ["USER", "PRODUCT", "LIST"] as const });
builder.enumType(ReportReason, { name: "ReportReason" });

const REPORT_DETAILS_MAX = 500;

const ReportContentInput = builder.inputType("ReportContentInput", {
  fields: (t) => ({
    target: t.field({ type: ReportTargetEnum, required: true }),
    targetId: t.id({ required: true }),
    reason: t.field({ type: ReportReason, required: true }),
    details: t.string(),
  }),
});

// One open report per reporter per item: reporting again updates it
builder.mutationField("reportContent", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { input: t.arg({ type: ReportContentInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return refuse(ErrorCode.UNAUTHORIZED, "You must be logged in to report");
      const me = ctx.user.id;
      const target = input.target as ReportTarget;
      const targetId = String(input.targetId);
      const details = input.details?.trim() || null;
      if (details && details.length > REPORT_DETAILS_MAX) {
        return refuse(ErrorCode.VALIDATION_ERROR, `Details can be up to ${REPORT_DETAILS_MAX} characters`, "details");
      }

      if (target === "USER") {
        if (targetId === me) return refuse(ErrorCode.VALIDATION_ERROR, "You can't report yourself", "targetId");
        if (!(await ctx.prisma.user.count({ where: { id: targetId } }))) return refuse(ErrorCode.NOT_FOUND, "User not found", "targetId");
      } else if (target === "PRODUCT") {
        if (!(await ctx.prisma.product.count({ where: { id: targetId } }))) return refuse(ErrorCode.NOT_FOUND, "Product not found", "targetId");
      } else {
        const list = await ctx.prisma.achievementSet.findUnique({
          where: { id: targetId },
          select: { type: true, visibility: true, createdByUserId: true },
        });
        // A private list is invisible to everyone but its owner, so it reads as missing
        if (!list || (list.createdByUserId !== me && list.type === AchievementSetType.CUSTOM && list.visibility !== AchievementSetVisibility.PUBLIC)) {
          return refuse(ErrorCode.NOT_FOUND, "List not found", "targetId");
        }
        if (list.type !== AchievementSetType.CUSTOM) return refuse(ErrorCode.VALIDATION_ERROR, "Only custom lists can be reported", "targetId");
        if (list.createdByUserId === me) return refuse(ErrorCode.VALIDATION_ERROR, "You can't report your own list", "targetId");
      }

      const where = { ...reportTargetWhere(target, targetId), reporterId: me, status: ReportStatus.OPEN };
      const open = await ctx.prisma.report.findFirst({ where, select: { id: true } });
      if (open) {
        await ctx.prisma.report.update({ where: { id: open.id }, data: { reason: input.reason, details } });
      } else {
        await ctx.prisma.report.create({ data: { ...reportTargetWhere(target, targetId), reporterId: me, reason: input.reason, details } as Prisma.ReportUncheckedCreateInput });
      }
      return done();
    },
  })
);

const notAdmin = () => refuse(ErrorCode.FORBIDDEN, "Only admins can do this");

builder.mutationField("suspendUser", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { userId: t.arg.id({ required: true }), reason: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      if (!ctx.user) return signedOut();
      if (!hasRequiredRole(ctx.user, UserRole.ADMIN)) return notAdmin();
      const error = await suspendPerson(ctx.prisma, ctx.user, String(args.userId), args.reason ?? null);
      return error ? refuse(error.code, error.message, error.field ?? undefined) : done();
    },
  })
);

builder.mutationField("unsuspendUser", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { userId: t.arg.id({ required: true }) },
    resolve: async (_root, args, ctx) => {
      if (!ctx.user) return signedOut();
      if (!hasRequiredRole(ctx.user, UserRole.ADMIN)) return notAdmin();
      await ctx.prisma.user.updateMany({ where: { id: String(args.userId) }, data: { suspendedAt: null, suspensionReason: null } });
      return done();
    },
  })
);
