import { AchievementSetType, AchievementSetVisibility, ReportReason, ReportStatus, UserRole, type Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { hasRequiredRole } from "../../context.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { invalidateAchievementCaches } from "../../lib/cache.js";
import { PRODUCT_IMAGE_BUCKET, pruneAvatars, pruneStorageFolder } from "../../lib/supabase.js";
import { done, ModerationResult, refuse, reportTargetWhere, suspendPerson, type ReportTarget } from "../../lib/moderation.js";

const signedOut = () => refuse(ErrorCode.UNAUTHORIZED, "Sign in first.");

// Hides the two people from each other. Blocking twice is fine.
builder.mutationField("blockUser", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { userId: t.arg.id({ required: true }) },
    resolve: async (_root, args, ctx) => {
      if (!ctx.user) return signedOut();
      const blockedId = String(args.userId);
      if (blockedId === ctx.user.id) return refuse(ErrorCode.VALIDATION_ERROR, "You can’t block yourself.", "userId");
      if (!(await ctx.prisma.user.count({ where: { id: blockedId } }))) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that user.", "userId");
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

export const ReportTargetEnum = builder.enumType("ReportTarget", { values: ["USER", "PRODUCT", "LIST"] as const });
export const ReportReasonEnum = builder.enumType(ReportReason, { name: "ReportReason" });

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
      if (!ctx.user) return refuse(ErrorCode.UNAUTHORIZED, "Sign in to report.");
      const me = ctx.user.id;
      const target = input.target as ReportTarget;
      const targetId = String(input.targetId);
      const details = input.details?.trim() || null;
      if (details && details.length > REPORT_DETAILS_MAX) {
        return refuse(ErrorCode.VALIDATION_ERROR, `Details can be up to ${REPORT_DETAILS_MAX} characters.`, "details");
      }

      if (target === "USER") {
        if (targetId === me) return refuse(ErrorCode.VALIDATION_ERROR, "You can’t report yourself.", "targetId");
        if (!(await ctx.prisma.user.count({ where: { id: targetId } }))) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that user.", "targetId");
      } else if (target === "PRODUCT") {
        if (!(await ctx.prisma.product.count({ where: { id: targetId } }))) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that product.", "targetId");
      } else {
        const list = await ctx.prisma.achievementSet.findUnique({
          where: { id: targetId },
          select: { type: true, visibility: true, createdByUserId: true },
        });
        // A private list is invisible to everyone but its owner, so it reads as missing
        if (!list || (list.createdByUserId !== me && list.type === AchievementSetType.CUSTOM && list.visibility !== AchievementSetVisibility.PUBLIC)) {
          return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that list.", "targetId");
        }
        if (list.type !== AchievementSetType.CUSTOM) return refuse(ErrorCode.VALIDATION_ERROR, "Only custom lists can be reported.", "targetId");
        if (list.createdByUserId === me) return refuse(ErrorCode.VALIDATION_ERROR, "You can’t report your own list.", "targetId");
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

const notAdmin = () => refuse(ErrorCode.FORBIDDEN, "Only admins can do this.");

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

const ModerationActionEnum = builder.enumType("ModerationAction", {
  values: ["DISMISS", "CLEAR_NAME", "CLEAR_BIO", "REMOVE_AVATAR", "REMOVE_SOCIAL_LINKS", "REMOVE_PRODUCT_PHOTOS", "MAKE_LIST_PRIVATE", "SUSPEND_OWNER"] as const,
});
type ModerationAction = (typeof ModerationActionEnum)["$inferType"];

const ModerateInput = builder.inputType("ModerateInput", {
  fields: (t) => ({
    target: t.field({ type: ReportTargetEnum, required: true }),
    targetId: t.id({ required: true }),
    action: t.field({ type: ModerationActionEnum, required: true }),
    reason: t.string(),
  }),
});

const ALLOWED: Record<ReportTarget, ModerationAction[]> = {
  USER: ["DISMISS", "CLEAR_NAME", "CLEAR_BIO", "REMOVE_AVATAR", "REMOVE_SOCIAL_LINKS", "SUSPEND_OWNER"],
  PRODUCT: ["DISMISS", "REMOVE_PRODUCT_PHOTOS", "SUSPEND_OWNER"],
  LIST: ["DISMISS", "MAKE_LIST_PRIVATE", "SUSPEND_OWNER"],
};

const RESOLUTION: Record<ModerationAction, string> = {
  DISMISS: "Dismissed",
  CLEAR_NAME: "Cleared name",
  CLEAR_BIO: "Cleared bio",
  REMOVE_AVATAR: "Removed avatar",
  REMOVE_SOCIAL_LINKS: "Removed social handles",
  REMOVE_PRODUCT_PHOTOS: "Removed product photos",
  MAKE_LIST_PRIVATE: "Made private",
  SUSPEND_OWNER: "Suspended",
};

builder.mutationField("moderate", (t) =>
  t.field({
    type: ModerationResult,
    nullable: false,
    args: { input: t.arg({ type: ModerateInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return signedOut();
      if (!hasRequiredRole(ctx.user, UserRole.ADMIN)) return notAdmin();
      const { prisma } = ctx;
      const admin = ctx.user;
      const target = input.target as ReportTarget;
      const targetId = String(input.targetId);
      const action = input.action as ModerationAction;
      if (!ALLOWED[target].includes(action)) return refuse(ErrorCode.VALIDATION_ERROR, "That action doesn’t apply here.", "action");

      // The item and its owner; a deleted item took its reports with it
      let ownerId: string | null = null;
      let supabaseId: string | null = null;
      let releaseIds: string[] = [];
      if (target === "USER") {
        const user = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, supabaseId: true } });
        if (!user) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that user.", "targetId");
        ownerId = user.id;
        supabaseId = user.supabaseId;
      } else if (target === "PRODUCT") {
        const product = await prisma.product.findUnique({ where: { id: targetId }, select: { createdByUserId: true } });
        if (!product) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that product.", "targetId");
        ownerId = product.createdByUserId;
      } else {
        const list = await prisma.achievementSet.findUnique({
          where: { id: targetId },
          select: { createdByUserId: true, releases: { select: { id: true } } },
        });
        if (!list) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that list.", "targetId");
        ownerId = list.createdByUserId;
        releaseIds = list.releases.map((release) => release.id);
      }

      if (action === "SUSPEND_OWNER") {
        if (!ownerId) return refuse(ErrorCode.VALIDATION_ERROR, "This item has no owner to suspend.", "action");
        const error = await suspendPerson(prisma, admin, ownerId, input.reason ?? null);
        if (error) return refuse(error.code, error.message, error.field ?? undefined);
      } else if (action === "REMOVE_AVATAR") {
        if (!(await pruneAvatars(supabaseId!, null))) return refuse(ErrorCode.INTERNAL_ERROR, "Couldn’t remove the avatar. Try again in a moment.");
        await prisma.sharedProfile.update({ where: { supabaseId: supabaseId! }, data: { avatarPath: null } });
      } else if (action === "REMOVE_PRODUCT_PHOTOS") {
        if (!(await pruneStorageFolder(PRODUCT_IMAGE_BUCKET, targetId, []))) {
          return refuse(ErrorCode.INTERNAL_ERROR, "Couldn’t remove the photos. Try again in a moment.");
        }
        await prisma.product.update({ where: { id: targetId }, data: { frontImagePath: null, backImagePath: null } });
      } else if (action === "CLEAR_NAME") {
        await prisma.sharedProfile.update({ where: { supabaseId: supabaseId! }, data: { name: null } });
      } else if (action === "CLEAR_BIO") {
        await prisma.sharedProfile.update({ where: { supabaseId: supabaseId! }, data: { bio: null } });
      } else if (action === "REMOVE_SOCIAL_LINKS") {
        await prisma.sharedProfileLink.deleteMany({ where: { supabaseId: supabaseId! } });
      } else if (action === "MAKE_LIST_PRIVATE") {
        // Going private stops the list gating its releases, as updateAchievementSet settles it
        await prisma.$transaction(async (tx) => {
          await tx.achievementSet.update({ where: { id: targetId }, data: { visibility: AchievementSetVisibility.PRIVATE } });
          for (const releaseId of releaseIds) await settleReleaseTrophies(tx, releaseId);
        });
        await invalidateAchievementCaches().catch(() => {});
      }

      await prisma.report.updateMany({
        where: { ...reportTargetWhere(target, targetId), status: ReportStatus.OPEN },
        data: {
          status: action === "DISMISS" ? ReportStatus.DISMISSED : ReportStatus.ACTIONED,
          resolvedAt: new Date(),
          resolvedById: admin.id,
          resolution: RESOLUTION[action],
        },
      });
      return done();
    },
  })
);
