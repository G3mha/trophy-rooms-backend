import { RunStatus, Subscription } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { loadRunProgress } from "../../lib/trophies.js";
import { PlatformObject, PlayMethodEnum } from "./platform.js";

export const RunStatusEnum = builder.enumType(RunStatus, { name: "RunStatus" });
// "Subscription" is GraphQL's root operation type name
export const SubscriptionEnum = builder.enumType(Subscription, { name: "RunSubscription" });

const RunProgress = builder.objectRef<{ ticked: number; total: number }>("RunProgress");

RunProgress.implement({
  fields: (t) => ({
    ticked: t.exposeInt("ticked"),
    total: t.exposeInt("total"),
  }),
});

builder.prismaObject("RunAchievement", {
  fields: (t) => ({
    id: t.exposeID("id"),
    achievement: t.relation("achievement"),
    earnedAt: t.expose("earnedAt", { type: "DateTime" }),
  }),
});

// Runs are public (userRuns, trophies on profiles), so the copy (price, notes),
// the run's notes, and how it was played (subscription, device, method) are the
// owner's only
const OWNER_ONLY = "The run's owner only: null for other viewers";

export const RunObject = builder.prismaObject("Run", {
  fields: (t) => ({
    id: t.exposeID("id"),
    release: t.relation("release"),
    // Selected with the run, so a list of runs costs no query per device
    device: t.field({
      type: PlatformObject,
      nullable: true,
      description: OWNER_ONLY,
      select: (_args, _ctx, nestedSelection) => ({ device: nestedSelection(true) }),
      resolve: (run, _args, ctx) => (run.userId === ctx.user?.id ? run.device : null),
    }),
    method: t.field({
      type: PlayMethodEnum,
      nullable: true,
      description: OWNER_ONLY,
      resolve: (run, _args, ctx) => (run.userId === ctx.user?.id ? run.method : null),
    }),
    copy: t.prismaField({
      type: "Copy",
      nullable: true,
      description: OWNER_ONLY,
      resolve: (query, run, _args, ctx) =>
        run.copyId && run.userId === ctx.user?.id ? ctx.prisma.copy.findUnique({ ...query, where: { id: run.copyId } }) : null,
    }),
    subscription: t.field({
      type: SubscriptionEnum,
      nullable: true,
      description: OWNER_ONLY,
      resolve: (run, _args, ctx) => (run.userId === ctx.user?.id ? run.subscription : null),
    }),
    status: t.expose("status", { type: RunStatusEnum }),
    startedAt: t.expose("startedAt", { type: "DateTime", nullable: true }),
    finishedAt: t.expose("finishedAt", { type: "DateTime", nullable: true }),
    // Set when every gating list is ticked; independent of status
    completedAt: t.expose("completedAt", { type: "DateTime", nullable: true }),
    // Editing a run's notes bumps it, so it stays private like the activity feed's dates
    updatedAt: t.field({
      type: "DateTime",
      nullable: true,
      description: OWNER_ONLY,
      resolve: (run, _args, ctx) => (run.userId === ctx.user?.id ? run.updatedAt : null),
    }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    notes: t.string({ nullable: true, description: OWNER_ONLY, resolve: (run, _args, ctx) => (run.userId === ctx.user?.id ? run.notes : null) }),
    // Batched per request: a list of runs costs a fixed number of queries
    progress: t.field({ type: RunProgress, resolve: (run, _args, ctx) => loadRunProgress(ctx, run) }),
    // Ticks in lists the viewer can't see (someone's private list) stay hidden
    achievements: t.relation("achievements", {
      query: (_args, ctx) => ({
        where: { achievement: { achievementSet: visibleSetWhere(ctx.user) } },
        orderBy: { earnedAt: "asc" },
      }),
    }),
  }),
});
