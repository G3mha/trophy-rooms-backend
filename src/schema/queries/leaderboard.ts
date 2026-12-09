import { Prisma, type PrismaClient } from "@prisma/client";
import { builder } from "../builder.js";

const LeaderboardEntry = builder.objectRef<{
  rank: number;
  userId: string;
  userName: string | null;
  value: number;
  secondaryValue: number;
}>("LeaderboardEntry");

LeaderboardEntry.implement({
  fields: (t) => ({
    rank: t.exposeInt("rank"),
    userId: t.exposeString("userId"),
    userName: t.exposeString("userName", { nullable: true }),
    value: t.exposeInt("value"),
    secondaryValue: t.exposeInt("secondaryValue"),
  }),
});

type Db = PrismaClient;
type Row = { userId: string; value: number };

const cleanLimit = (limit: number | null | undefined) => Math.min(Math.max(limit ?? 10, 1), 100);

// Ties break on user id so a page never reshuffles between requests
const TROPHIES = (limit: number) => Prisma.sql`
  SELECT "userId", count(*)::int AS value
  FROM "Trophy" GROUP BY "userId" ORDER BY value DESC, "userId" LIMIT ${limit}`;

// Distinct achievements, so replaying a game doesn't count its ticks twice.
// Private custom lists stay out: the board is public.
const ACHIEVEMENTS = (limit: number, userIds?: string[]) => Prisma.sql`
  SELECT r."userId", count(DISTINCT ra."achievementId")::int AS value
  FROM "RunAchievement" ra
  JOIN "Run" r ON r.id = ra."runId"
  JOIN "Achievement" a ON a.id = ra."achievementId"
  JOIN "AchievementSet" s ON s.id = a."achievementSetId"
  WHERE (s.type <> 'CUSTOM' OR s.visibility = 'PUBLIC')
    ${userIds ? Prisma.sql`AND r."userId" IN (${Prisma.join(userIds)})` : Prisma.empty}
  GROUP BY r."userId" ORDER BY value DESC, r."userId" LIMIT ${limit}`;

// Games with at least one run past the backlog
const GAMES_PLAYED = (limit: number) => Prisma.sql`
  SELECT r."userId", count(DISTINCT e."gameId")::int AS value
  FROM "Run" r
  JOIN "Release" rel ON rel.id = r."releaseId"
  JOIN "Edition" e ON e.id = rel."editionId"
  WHERE r.status <> 'BACKLOG'
  GROUP BY r."userId" ORDER BY value DESC, r."userId" LIMIT ${limit}`;

async function board(
  prisma: Db,
  rows: Row[],
  secondary: (userIds: string[]) => Promise<Map<string, number>>
) {
  const userIds = rows.map((row) => row.userId);
  const [users, extra] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    secondary(userIds),
  ]);
  const names = new Map(users.map((user) => [user.id, user.name]));
  return rows.map((row, index) => ({
    rank: index + 1,
    userId: row.userId,
    userName: names.get(row.userId) ?? null,
    value: row.value,
    secondaryValue: extra.get(row.userId) ?? 0,
  }));
}

const trophyCounts = (prisma: Db) => async (userIds: string[]) =>
  new Map(
    (await prisma.trophy.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _count: { _all: true } })).map(
      (row) => [row.userId, row._count._all]
    )
  );

// Top users by Trophies; the second value is the achievements they ticked
builder.queryField("leaderboardByTrophies", (t) =>
  t.field({
    type: [LeaderboardEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, a, ctx) =>
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(TROPHIES(cleanLimit(a.limit))), async (ids) => {
        if (ids.length === 0) return new Map();
        const rows = await ctx.prisma.$queryRaw<Row[]>(ACHIEVEMENTS(ids.length, ids));
        return new Map(rows.map((row) => [row.userId, row.value]));
      }),
  })
);

builder.queryField("leaderboardByAchievements", (t) =>
  t.field({
    type: [LeaderboardEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, a, ctx) =>
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(ACHIEVEMENTS(cleanLimit(a.limit))), trophyCounts(ctx.prisma)),
  })
);

builder.queryField("leaderboardByGamesPlayed", (t) =>
  t.field({
    type: [LeaderboardEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, a, ctx) =>
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(GAMES_PLAYED(cleanLimit(a.limit))), trophyCounts(ctx.prisma)),
  })
);
