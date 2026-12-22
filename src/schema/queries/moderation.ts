import { ReportStatus, UserRole, type Prisma, type ReportReason } from "@prisma/client";
import type { Context } from "../../context.js";
import { hasRequiredRole } from "../../context.js";
import { ForbiddenError } from "../../lib/errors.js";
import { reportTargetWhere, type ReportTarget } from "../../lib/moderation.js";
import { PRODUCT_IMAGE_BUCKET, signAvatarUrl, signStorageUrl } from "../../lib/supabase.js";
import { builder } from "../builder.js";
import { ReportReasonEnum, ReportTargetEnum } from "../mutations/moderation.js";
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

const isAdmin = (ctx: Context) => hasRequiredRole(ctx.user, UserRole.ADMIN);

builder.prismaObject("Report", {
  fields: (t) => ({
    id: t.exposeID("id"),
    reason: t.field({ type: ReportReasonEnum, nullable: false, resolve: (report) => report.reason }),
    details: t.exposeString("details", { nullable: true }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    reporter: t.relation("reporter", { type: PublicUserObject, nullable: true }),
  }),
});

type Group = {
  target: ReportTarget;
  targetId: string;
  title: string;
  imageUrl: string | null;
  count: number;
  reasons: ReportReason[];
  latestAt: Date;
  ownerId: string | null;
  ownerSuspended: boolean;
  gameSlug: string | null;
};

const ReportGroupRef = builder.objectRef<Group>("ReportGroup");
ReportGroupRef.implement({
  fields: (t) => ({
    target: t.field({ type: ReportTargetEnum, nullable: false, resolve: (group) => group.target }),
    targetId: t.exposeID("targetId", { nullable: false }),
    title: t.exposeString("title", { nullable: false }),
    imageUrl: t.exposeString("imageUrl", { nullable: true }),
    count: t.exposeInt("count", { nullable: false }),
    reasons: t.field({ type: [ReportReasonEnum], nullable: false, resolve: (group) => group.reasons }),
    latestAt: t.expose("latestAt", { type: "DateTime", nullable: false }),
    ownerId: t.exposeID("ownerId", { nullable: true }),
    ownerSuspended: t.exposeBoolean("ownerSuspended", { nullable: false }),
    gameSlug: t.exposeString("gameSlug", { nullable: true }),
  }),
});

const OPEN = { status: ReportStatus.OPEN } as const;
const QUEUE_MAX = 200;

// Open reports, not items
builder.queryField("openReportCount", (t) =>
  t.int({
    nullable: false,
    resolve: (_root, _args, ctx) => (isAdmin(ctx) ? ctx.prisma.report.count({ where: OPEN }) : 0),
  })
);

// One group per reported item, the one reported most recently first.
// shortcut: groups in memory from every open report's id columns, move to SQL if the queue passes a few thousand.
builder.queryField("reportQueue", (t) =>
  t.field({
    type: [ReportGroupRef],
    nullable: false,
    resolve: async (_root, _args, ctx) => {
      if (!isAdmin(ctx)) return [];
      const open = await ctx.prisma.report.findMany({
        where: OPEN,
        orderBy: { createdAt: "desc" },
        select: { reason: true, createdAt: true, userId: true, productId: true, achievementSetId: true },
      });
      const groups = new Map<string, { target: ReportTarget; targetId: string; count: number; reasons: Set<ReportReason>; latestAt: Date }>();
      for (const report of open) {
        const target: ReportTarget = report.userId ? "USER" : report.productId ? "PRODUCT" : "LIST";
        const targetId = (report.userId ?? report.productId ?? report.achievementSetId)!;
        const key = `${target}:${targetId}`;
        const group = groups.get(key) ?? { target, targetId, count: 0, reasons: new Set<ReportReason>(), latestAt: report.createdAt };
        group.count++;
        group.reasons.add(report.reason);
        groups.set(key, group);
      }
      const newest = [...groups.values()].slice(0, QUEUE_MAX);
      const ids = (target: ReportTarget) => newest.filter((group) => group.target === target).map((group) => group.targetId);
      const [users, products, lists] = await Promise.all([
        ctx.prisma.user.findMany({ where: { id: { in: ids("USER") } }, select: { id: true, suspendedAt: true, profile: { select: { name: true, avatarPath: true } } } }),
        ctx.prisma.product.findMany({
          where: { id: { in: ids("PRODUCT") } },
          select: { id: true, name: true, frontImagePath: true, createdBy: { select: { id: true, suspendedAt: true } } },
        }),
        ctx.prisma.achievementSet.findMany({
          where: { id: { in: ids("LIST") } },
          select: { id: true, title: true, game: { select: { slug: true } }, createdBy: { select: { id: true, suspendedAt: true } } },
        }),
      ]);
      const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));
      const [userRows, productRows, listRows] = [byId(users), byId(products), byId(lists)];

      const rows = await Promise.all(
        newest.map(async (group): Promise<Group | null> => {
          const base = { target: group.target, targetId: group.targetId, count: group.count, reasons: [...group.reasons], latestAt: group.latestAt };
          if (group.target === "USER") {
            const user = userRows.get(group.targetId);
            if (!user) return null;
            return {
              ...base,
              title: user.profile.name ?? "Unnamed",
              imageUrl: user.profile.avatarPath ? await signAvatarUrl(user.profile.avatarPath) : null,
              ownerId: user.id,
              ownerSuspended: !!user.suspendedAt,
              gameSlug: null,
            };
          }
          if (group.target === "PRODUCT") {
            const product = productRows.get(group.targetId);
            if (!product) return null;
            return {
              ...base,
              title: product.name,
              imageUrl: product.frontImagePath ? await signStorageUrl(PRODUCT_IMAGE_BUCKET, product.frontImagePath) : null,
              ownerId: product.createdBy?.id ?? null,
              ownerSuspended: !!product.createdBy?.suspendedAt,
              gameSlug: null,
            };
          }
          const list = listRows.get(group.targetId);
          if (!list) return null;
          return {
            ...base,
            title: list.title,
            imageUrl: null,
            ownerId: list.createdBy?.id ?? null,
            ownerSuspended: !!list.createdBy?.suspendedAt,
            gameSlug: list.game.slug,
          };
        })
      );
      return rows.filter((row): row is Group => row !== null);
    },
  })
);

builder.queryField("reportsFor", (t) =>
  t.prismaField({
    type: ["Report"],
    nullable: false,
    args: { target: t.arg({ type: ReportTargetEnum, required: true }), targetId: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) => {
      if (!isAdmin(ctx)) throw new ForbiddenError("Only admins can do this.");
      const where: Prisma.ReportWhereInput = { ...reportTargetWhere(args.target as ReportTarget, String(args.targetId)), ...OPEN };
      return ctx.prisma.report.findMany({ ...query, where, orderBy: { createdAt: "desc" } });
    },
  })
);
