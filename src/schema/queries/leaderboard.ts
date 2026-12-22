import { Prisma, type PrismaClient } from "@prisma/client";
import { builder } from "../builder.js";
import { hiddenUserIds } from "../../lib/moderation.js";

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

// Leaves out the people the viewer can't see. In the SQL, before the LIMIT, so
// a top 10 still has 10 rows; ranks number what's left.
const notHiddenSql = (column: string, hidden: string[]) =>
  hidden.length ? Prisma.sql`AND ${Prisma.raw(column)} NOT IN (${Prisma.join(hidden)})` : Prisma.empty;

// Ties break on user id so a page never reshuffles between requests
const TROPHIES = (limit: number, hidden: string[]) => Prisma.sql`
  SELECT "userId", count(*)::int AS value
  FROM "Trophy" WHERE true ${notHiddenSql(`"userId"`, hidden)}
  GROUP BY "userId" ORDER BY value DESC, "userId" LIMIT ${limit}`;

// Distinct achievements, so replaying a game doesn't count its ticks twice.
// Private custom lists stay out: the board is public. So does the derived
// Platinum, as in User.achievementCount.
const ACHIEVEMENTS = (limit: number, hidden: string[], userIds?: string[]) => Prisma.sql`
  SELECT r."userId", count(DISTINCT ra."achievementId")::int AS value
  FROM "RunAchievement" ra
  JOIN "Run" r ON r.id = ra."runId"
  JOIN "Achievement" a ON a.id = ra."achievementId"
  JOIN "AchievementSet" s ON s.id = a."achievementSetId"
  WHERE (s.type <> 'CUSTOM' OR s.visibility = 'PUBLIC') AND a.tier <> 'PLATINUM'
    ${userIds ? Prisma.sql`AND r."userId" IN (${Prisma.join(userIds)})` : Prisma.empty}
    ${notHiddenSql(`r."userId"`, hidden)}
  GROUP BY r."userId" ORDER BY value DESC, r."userId" LIMIT ${limit}`;

// Games with at least one run past the backlog
const GAMES_PLAYED = (limit: number, hidden: string[]) => Prisma.sql`
  SELECT r."userId", count(DISTINCT e."gameId")::int AS value
  FROM "Run" r
  JOIN "Release" rel ON rel.id = r."releaseId"
  JOIN "Edition" e ON e.id = rel."editionId"
  WHERE r.status <> 'BACKLOG' ${notHiddenSql(`r."userId"`, hidden)}
  GROUP BY r."userId" ORDER BY value DESC, r."userId" LIMIT ${limit}`;

async function board(
  prisma: Db,
  rows: Row[],
  secondary: (userIds: string[]) => Promise<Map<string, number>>
) {
  const userIds = rows.map((row) => row.userId);
  const [users, extra] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, profile: { select: { name: true } } } }),
    secondary(userIds),
  ]);
  const names = new Map(users.map((user) => [user.id, user.profile.name]));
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
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(TROPHIES(cleanLimit(a.limit), await hiddenUserIds(ctx))), async (ids) => {
        if (ids.length === 0) return new Map();
        const rows = await ctx.prisma.$queryRaw<Row[]>(ACHIEVEMENTS(ids.length, [], ids));
        return new Map(rows.map((row) => [row.userId, row.value]));
      }),
  })
);

builder.queryField("leaderboardByAchievements", (t) =>
  t.field({
    type: [LeaderboardEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, a, ctx) =>
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(ACHIEVEMENTS(cleanLimit(a.limit), await hiddenUserIds(ctx))), trophyCounts(ctx.prisma)),
  })
);

builder.queryField("leaderboardByGamesPlayed", (t) =>
  t.field({
    type: [LeaderboardEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, a, ctx) =>
      board(ctx.prisma, await ctx.prisma.$queryRaw<Row[]>(GAMES_PLAYED(cleanLimit(a.limit), await hiddenUserIds(ctx))), trophyCounts(ctx.prisma)),
  })
);

const FastestCompletionEntry = builder.objectRef<{
  rank: number;
  userId: string;
  userName: string | null;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  releaseId: string;
  platformName: string;
  platformSlug: string;
  completionTimeHours: number;
  completedAt: Date;
}>("FastestCompletionEntry");

FastestCompletionEntry.implement({
  fields: (t) => ({
    rank: t.exposeInt("rank"),
    userId: t.exposeString("userId"),
    userName: t.exposeString("userName", { nullable: true }),
    gameId: t.exposeString("gameId"),
    gameSlug: t.exposeString("gameSlug"),
    gameTitle: t.exposeString("gameTitle"),
    releaseId: t.exposeString("releaseId"),
    platformName: t.exposeString("platformName"),
    platformSlug: t.exposeString("platformSlug"),
    completionTimeHours: t.exposeFloat("completionTimeHours"),
    completedAt: t.expose("completedAt", { type: "DateTime" }),
  }),
});

// Hours from the first tick in the earning run to the Trophy. Trophies whose
// run has no ticks are skipped, and so is anything under a minute, which is a
// bulk write rather than play.
builder.queryField("fastestCompletions", (t) =>
  t.field({
    type: [FastestCompletionEntry],
    args: { limit: t.arg.int({ defaultValue: 10 }) },
    resolve: async (_root, args, ctx) => {
      const limit = cleanLimit(args.limit);
      const hidden = await hiddenUserIds(ctx);
      const rows = await ctx.prisma.$queryRaw<{ id: string; hours: number }[]>`
        SELECT t.id, EXTRACT(EPOCH FROM (t."earnedAt" - min(ra."earnedAt"))) / 3600 AS hours
        FROM "Trophy" t
        JOIN "RunAchievement" ra ON ra."runId" = t."runId"
        WHERE true ${notHiddenSql(`t."userId"`, hidden)}
        GROUP BY t.id
        HAVING t."earnedAt" - min(ra."earnedAt") >= interval '1 minute'
        ORDER BY hours, t.id
        LIMIT ${limit}`;
      const trophies = await ctx.prisma.trophy.findMany({
        where: { id: { in: rows.map((row) => row.id) } },
        select: {
          id: true,
          earnedAt: true,
          user: { select: { id: true, profile: { select: { name: true } } } },
          release: {
            select: {
              id: true,
              platform: { select: { name: true, slug: true } },
              edition: { select: { game: { select: { id: true, slug: true, title: true } } } },
            },
          },
        },
      });
      const byId = new Map(trophies.map((trophy) => [trophy.id, trophy]));
      return rows.flatMap((row, index) => {
        const trophy = byId.get(row.id);
        if (!trophy) return [];
        return {
          rank: index + 1,
          userId: trophy.user.id,
          userName: trophy.user.profile.name,
          gameId: trophy.release.edition.game.id,
          gameSlug: trophy.release.edition.game.slug,
          gameTitle: trophy.release.edition.game.title,
          releaseId: trophy.release.id,
          platformName: trophy.release.platform.name,
          platformSlug: trophy.release.platform.slug,
          completionTimeHours: Math.round(Number(row.hours) * 10) / 10,
          completedAt: trophy.earnedAt,
        };
      });
    },
  })
);
