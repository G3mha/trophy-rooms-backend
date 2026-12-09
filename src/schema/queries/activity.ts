import { RunStatus, type Prisma, type PrismaClient } from "@prisma/client";
import { builder } from "../builder.js";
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
    releaseId: t.exposeString("releaseId"),
    platformName: t.exposeString("platformName"),
    platformSlug: t.exposeString("platformSlug"),
    runStatus: t.expose("runStatus", { type: RunStatusEnum, nullable: true }),
    happenedAt: t.expose("happenedAt", { type: "DateTime" }),
  }),
});

const releaseSelect = {
  id: true,
  platform: { select: { name: true, slug: true } },
  edition: { select: { game: { select: { id: true, slug: true, title: true } } } },
} satisfies Prisma.ReleaseSelect;

const cleanLimit = (limit: number | null | undefined, fallback: number, max: number) =>
  Math.min(Math.max(limit ?? fallback, 1), max);

async function trophyEntries(prisma: PrismaClient, limit: number): Promise<Entry[]> {
  const rows = await prisma.trophy.findMany({
    take: limit,
    orderBy: [{ earnedAt: "desc" }, { id: "asc" }],
    select: { id: true, earnedAt: true, user: { select: { id: true, name: true } }, release: { select: releaseSelect } },
  });
  return rows.map((row) => ({
    id: `trophy-${row.id}`,
    type: "TROPHY",
    userId: row.user.id,
    userName: row.user.name,
    gameId: row.release.edition.game.id,
    gameSlug: row.release.edition.game.slug,
    gameTitle: row.release.edition.game.title,
    releaseId: row.release.id,
    platformName: row.release.platform.name,
    platformSlug: row.release.platform.slug,
    runStatus: null,
    happenedAt: row.earnedAt,
  }));
}

// A run's status changes bump updatedAt, so this lists runs by their latest
// change. Planned runs (the backlog) aren't activity yet.
async function runEntries(prisma: PrismaClient, limit: number): Promise<Entry[]> {
  const rows = await prisma.run.findMany({
    where: { status: { not: RunStatus.BACKLOG } },
    take: limit,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      updatedAt: true,
      user: { select: { id: true, name: true } },
      release: { select: releaseSelect },
    },
  });
  return rows.map((row) => ({
    id: `run-${row.id}`,
    type: "RUN",
    userId: row.user.id,
    userName: row.user.name,
    gameId: row.release.edition.game.id,
    gameSlug: row.release.edition.game.slug,
    gameTitle: row.release.edition.game.title,
    releaseId: row.release.id,
    platformName: row.release.platform.name,
    platformSlug: row.release.platform.slug,
    runStatus: row.status,
    happenedAt: row.updatedAt,
  }));
}

builder.queryField("recentTrophyActivity", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: (_root, args, ctx) => trophyEntries(ctx.prisma, cleanLimit(args.limit, 10, 50)),
  })
);

builder.queryField("recentRunActivity", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 20 }) },
    resolve: (_root, args, ctx) => runEntries(ctx.prisma, cleanLimit(args.limit, 20, 50)),
  })
);

// Trophies and runs merged, newest first
builder.queryField("activityFeed", (t) =>
  t.field({
    type: [ActivityEntry],
    args: { limit: t.arg.int({ defaultValue: 30 }) },
    resolve: async (_root, args, ctx) => {
      const limit = cleanLimit(args.limit, 30, 100);
      const [trophies, runs] = await Promise.all([trophyEntries(ctx.prisma, limit), runEntries(ctx.prisma, limit)]);
      return [...trophies, ...runs].sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime()).slice(0, limit);
    },
  })
);
