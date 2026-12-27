import { RunStatus, type Prisma, type PrismaClient } from "@prisma/client";
import { builder } from "../builder.js";
import { hiddenUserIds, notHidden } from "../../lib/moderation.js";
import { RunStatusEnum } from "../types/run.js";

// One line of the public feed. Deliberately narrow: no run notes, copy or
// device, so nothing owner-only can reach it.
type Entry = {
  id: string;
  type: "RUN" | "TROPHY";
  userId: string;
  userName: string | null;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  coverUrl: string | null;
  releaseId: string;
  platformName: string;
  platformSlug: string;
  runStatus: RunStatus | null;
  happenedAt: Date;
};

const ActivityEntryType = builder.enumType("ActivityEntryType", { values: ["RUN", "TROPHY"] as const });

const ActivityEntry = builder.objectRef<Entry>("ActivityEntry");
ActivityEntry.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    type: t.expose("type", { type: ActivityEntryType }),
    userId: t.exposeString("userId"),
    userName: t.exposeString("userName", { nullable: true }),
    gameId: t.exposeString("gameId"),
    gameSlug: t.exposeString("gameSlug"),
    gameTitle: t.exposeString("gameTitle"),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
    releaseId: t.exposeString("releaseId"),
    platformName: t.exposeString("platformName"),
    platformSlug: t.exposeString("platformSlug"),
    runStatus: t.expose("runStatus", { type: RunStatusEnum, nullable: true }),
    happenedAt: t.expose("happenedAt", { type: "DateTime" }),
  }),
});

const releaseSelect = {
  id: true,
  coverUrl: true,
  platform: { select: { name: true, slug: true } },
  edition: { select: { game: { select: { id: true, slug: true, title: true, coverUrl: true } } } },
} satisfies Prisma.ReleaseSelect;

const cleanLimit = (limit: number | null | undefined, fallback: number, max: number) =>
  Math.min(Math.max(limit ?? fallback, 1), max);

const newestFirst = (a: Entry, b: Entry) => b.happenedAt.getTime() - a.happenedAt.getTime() || (a.id < b.id ? -1 : 1);

// `hidden` are the people the viewer can't see, left out before the limit
async function trophyEntries(prisma: PrismaClient, limit: number, hidden: string[]): Promise<Entry[]> {
  const rows = await prisma.trophy.findMany({
    where: notHidden(hidden),
    take: limit,
    orderBy: [{ earnedAt: "desc" }, { id: "asc" }],
    select: { id: true, earnedAt: true, user: { select: { id: true, profile: { select: { name: true } } } }, release: { select: releaseSelect } },
  });
  return rows.map((row) => ({
    id: `trophy-${row.id}`,
    type: "TROPHY",
    userId: row.user.id,
    userName: row.user.profile.name,
    gameId: row.release.edition.game.id,
    gameSlug: row.release.edition.game.slug,
    gameTitle: row.release.edition.game.title,
    coverUrl: row.release.coverUrl ?? row.release.edition.game.coverUrl,
    releaseId: row.release.id,
    platformName: row.release.platform.name,
    platformSlug: row.release.platform.slug,
    runStatus: null,
    happenedAt: row.earnedAt,
  }));
}

// A run yields up to two events, each dated by when it happened: "started"
// (createdAt, any run past the backlog) and "completed" (completedAt, else
// finishedAt, for COMPLETED runs). Never updatedAt: editing a private field
// like notes bumps it and would resurface an old run with a fresh time.
// PAUSED and DROPPED aren't events. Ids are run-<id>-started / -completed.
async function runEntries(prisma: PrismaClient, limit: number, hidden: string[]): Promise<Entry[]> {
  const select = {
    id: true,
    createdAt: true,
    completedAt: true,
    finishedAt: true,
    user: { select: { id: true, profile: { select: { name: true } } } },
    release: { select: releaseSelect },
  } satisfies Prisma.RunSelect;
  type Row = Prisma.RunGetPayload<{ select: typeof select }>;
  const done = { status: RunStatus.COMPLETED, ...notHidden(hidden) };
  // Runs a sync created (steamAppId, xboxTitleId, psnCommunicationId or raGameId set) have
  // no start worth announcing.
  // The completed time is completedAt or, when that's null, finishedAt, so
  // each source is queried on its own and merged below.
  const [started, byCompletedAt, byFinishedAt] = await Promise.all([
    prisma.run.findMany({ where: { status: { not: RunStatus.BACKLOG }, steamAppId: null, xboxTitleId: null, psnCommunicationId: null, raGameId: null, ...notHidden(hidden) }, take: limit, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select }),
    prisma.run.findMany({ where: { ...done, completedAt: { not: null } }, take: limit, orderBy: [{ completedAt: "desc" }, { id: "asc" }], select }),
    prisma.run.findMany({ where: { ...done, completedAt: null, finishedAt: { not: null } }, take: limit, orderBy: [{ finishedAt: "desc" }, { id: "asc" }], select }),
  ]);
  const entry = (row: Row, suffix: string, runStatus: RunStatus, happenedAt: Date): Entry => ({
    id: `run-${row.id}-${suffix}`,
    type: "RUN",
    userId: row.user.id,
    userName: row.user.profile.name,
    gameId: row.release.edition.game.id,
    gameSlug: row.release.edition.game.slug,
    gameTitle: row.release.edition.game.title,
    coverUrl: row.release.coverUrl ?? row.release.edition.game.coverUrl,
    releaseId: row.release.id,
    platformName: row.release.platform.name,
    platformSlug: row.release.platform.slug,
    runStatus,
    happenedAt,
  });
  return [
    ...started.map((r) => entry(r, "started", RunStatus.PLAYING, r.createdAt)),
    ...byCompletedAt.map((r) => entry(r, "completed", RunStatus.COMPLETED, r.completedAt!)),
    ...byFinishedAt.map((r) => entry(r, "completed", RunStatus.COMPLETED, r.finishedAt!)),
  ]
    .sort(newestFirst)
    .slice(0, limit);
}

builder.queryField("recentTrophyActivity", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, args, ctx) => trophyEntries(ctx.prisma, cleanLimit(args.limit, 10, 50), await hiddenUserIds(ctx)),
  })
);

builder.queryField("recentRunActivity", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 20 }) },
    resolve: async (_root, args, ctx) => runEntries(ctx.prisma, cleanLimit(args.limit, 20, 50), await hiddenUserIds(ctx)),
  })
);

// Trophies and runs merged, newest first
builder.queryField("activityFeed", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 30 }) },
    resolve: async (_root, args, ctx) => {
      const limit = cleanLimit(args.limit, 30, 100);
      const hidden = await hiddenUserIds(ctx);
      const [trophies, runs] = await Promise.all([trophyEntries(ctx.prisma, limit, hidden), runEntries(ctx.prisma, limit, hidden)]);
      return [...trophies, ...runs].sort(newestFirst).slice(0, limit);
    },
  })
);
