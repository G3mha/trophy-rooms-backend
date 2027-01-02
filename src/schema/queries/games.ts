import { Prisma, type GameType, type PrismaClient } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { ValidationError } from "../../lib/errors.js";
import { countGames, searchGames } from "../../lib/fulltext-search.js";
import { trophyEligibleAchievementSql } from "../../lib/trophies.js";
import { WELL_KNOWN_IGDB_IDS } from "../../lib/well-known-games.js";
import { GameOrderBy, GameTypeEnum } from "../types/game.js";

type Db = Pick<PrismaClient, "$queryRaw">;

// By slug for pages, by id for search hits and feeds; pass exactly one
builder.queryField("game", (t) =>
  t.prismaField({
    type: "Game",
    nullable: true,
    args: { id: t.arg.id(), slug: t.arg.string() },
    resolve: (query, _root, args, ctx) => {
      if ((args.id == null) === (args.slug == null)) throw new ValidationError("Pass exactly one of id and slug.", "id");
      return ctx.prisma.game.findUnique({ ...query, where: args.id != null ? { id: String(args.id) } : { slug: args.slug! } });
    },
  })
);

builder.queryField("dlc", (t) =>
  t.prismaField({
    type: "DLC",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) => ctx.prisma.dLC.findUnique({ ...query, where: { id: String(args.id) } }),
  })
);

// Lists the viewer can see, of one game or matching part of a title, by title
builder.queryField("achievementSets", (t) =>
  t.prismaField({
    type: ["AchievementSet"],
    nullable: { list: false, items: false },
    args: {
      gameId: t.arg.id(),
      search: t.arg.string(),
      first: t.arg.int({ defaultValue: 50, description: "At most 100" }),
      after: t.arg.id(),
    },
    resolve: (query, _root, args, ctx) => {
      const search = args.search?.trim();
      return ctx.prisma.achievementSet.findMany({
        ...query,
        where: {
          gameId: args.gameId == null ? undefined : String(args.gameId),
          title: search ? { contains: search, mode: "insensitive" } : undefined,
          AND: [visibleSetWhere(ctx.user)],
        },
        orderBy: [{ title: "asc" }, { id: "asc" }],
        take: Math.min(Math.max(args.first ?? 50, 1), 100),
        ...(args.after == null ? {} : { cursor: { id: String(args.after) }, skip: 1 }),
      });
    },
  })
);

// Every game with the counts Game.achievementCount and Game.trophyCount
// report. The count sorts need them in SQL, so a cursor's place is found in
// the same order the page was sorted in.
const GAME_ROWS = Prisma.sql`
  SELECT g.id, g.title, g.type, g."createdAt", g."igdbId", g."coverUrl",
    coalesce(ac.n, 0) AS "achievementCount", coalesce(tc.n, 0) AS "trophyCount"
  FROM "Game" g
  LEFT JOIN (
    SELECT s."gameId", count(*) AS n
    FROM "Achievement" a JOIN "AchievementSet" s ON s.id = a."achievementSetId"
    WHERE ${trophyEligibleAchievementSql}
    GROUP BY s."gameId"
  ) ac ON ac."gameId" = g.id
  LEFT JOIN (
    SELECT e."gameId", count(*) AS n
    FROM "Trophy" t JOIN "Release" r ON r.id = t."releaseId" JOIN "Edition" e ON e.id = r."editionId"
    GROUP BY e."gameId"
  ) tc ON tc."gameId" = g.id`;

// Each order's columns over GAME_ROWS, all sorted the same way so one row
// comparison finds a cursor's place. id comes last so no two games tie.
type Order = { columns: Prisma.Sql[]; desc?: true };
const sqlColumns = (...columns: string[]) => columns.map((column) => Prisma.raw(column));
const ORDERS: Record<Exclude<typeof GameOrderBy.$inferType, "RANDOM">, Order> = {
  TITLE_ASC: { columns: sqlColumns("title", "id") },
  TITLE_DESC: { columns: sqlColumns("title", "id"), desc: true },
  CREATED_AT_DESC: { columns: sqlColumns('"createdAt"', "id"), desc: true },
  CREATED_AT_ASC: { columns: sqlColumns('"createdAt"', "id") },
  // Most first, ties by title: negated, so every column sorts ascending
  ACHIEVEMENT_COUNT_DESC: { columns: sqlColumns('-"achievementCount"', "title", "id") },
  TROPHY_COUNT_DESC: { columns: sqlColumns('-"trophyCount"', "title", "id") },
};

// The well-known games with a cover, then the rest, each part shuffled by the
// seed. Most of the catalog is titles nobody would recognize, and some is adult.
const shuffled = (seed: number): Order => ({
  columns: [
    Prisma.sql`("igdbId" = ANY(${WELL_KNOWN_IGDB_IDS}::int[]) AND "coverUrl" IS NOT NULL) IS NOT TRUE`,
    Prisma.sql`md5(id || ${String(seed)}::text)`,
    ...sqlColumns("id"),
  ],
});

type GamesArgs = { platformSlug?: string | null; hasAchievements?: boolean | null; type?: GameType | null };

// ranked: a search's matching ids, best first
function gamesWhere(args: GamesArgs, ranked: string[] | null): Prisma.Sql {
  const where = [Prisma.sql`TRUE`];
  if (ranked) where.push(Prisma.sql`games.id = ANY(${ranked}::text[])`);
  // A game is on a platform when any of its editions has a release there
  if (args.platformSlug) {
    where.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "Edition" e JOIN "Release" r ON r."editionId" = e.id JOIN "Platform" p ON p.id = r."platformId"
      WHERE e."gameId" = games.id AND p.slug = ${args.platformSlug})`);
  }
  if (args.type) where.push(Prisma.sql`games.type = ${args.type}::"GameType"`);
  if (args.hasAchievements != null) {
    where.push(args.hasAchievements ? Prisma.sql`games."achievementCount" > 0` : Prisma.sql`games."achievementCount" = 0`);
  }
  return Prisma.join(where, " AND ");
}

/**
 * One page of game ids, in order. take and cursor are the connection's Prisma
 * paging: a cursor's own row is skipped, which the strict comparison does, and
 * a negative take pages back from it.
 */
async function pageIds(db: Db, where: Prisma.Sql, order: Order, take: number, cursor?: string) {
  const back = take < 0;
  const desc = Boolean(order.desc) !== back;
  const columns = Prisma.join(order.columns);
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH games AS (${GAME_ROWS})
    SELECT id FROM games
    WHERE ${where}
      ${cursor ? Prisma.sql`AND (${columns}) ${Prisma.raw(desc ? "<" : ">")} (SELECT ${columns} FROM games WHERE id = ${cursor})` : Prisma.empty}
    ORDER BY ${Prisma.join(order.columns.map((column) => Prisma.sql`${column} ${Prisma.raw(desc ? "DESC" : "ASC")}`))}
    LIMIT ${Math.abs(take)}`;
  const ids = rows.map((row) => row.id);
  return back ? ids.reverse() : ids;
}

// findMany by id loses the order the ids came in
function inOrder<T extends { id: string }>(ids: string[], rows: T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

builder.queryField("games", (t) =>
  t.prismaConnection({
    type: "Game",
    cursor: "id",
    args: {
      search: t.arg.string(),
      platformSlug: t.arg.string(),
      // Omitted: a search ranks by relevance, browsing by title
      orderBy: t.arg({ type: GameOrderBy, description: "Omit with `search` to sort by relevance" }),
      seed: t.arg.int({ defaultValue: 0, description: "Picks the RANDOM order; send the same one for every page of a list" }),
      // Whether the game has an achievement that counts toward a trophy (achievementCount > 0)
      hasAchievements: t.arg.boolean(),
      type: t.arg({ type: GameTypeEnum, description: "Only games of this type (base game, fan game, ROM hack, mod)" }),
    },
    totalCount: async (_connection, args, ctx) => {
      // The ranked search is capped at its 1,000 best, but the total counts every match
      if (args.search && !args.platformSlug && args.hasAchievements == null && !args.type) return countGames(ctx.prisma, args.search);
      const ranked = args.search ? await searchGames(ctx.prisma, args.search) : null;
      const rows = await ctx.prisma.$queryRaw<{ count: number }[]>`
        WITH games AS (${GAME_ROWS}) SELECT count(*)::int AS count FROM games WHERE ${gamesWhere(args, ranked)}`;
      return rows[0]?.count ?? 0;
    },
    resolve: async (query, _root, args, ctx) => {
      const ranked = args.search ? await searchGames(ctx.prisma, args.search) : null;
      const order =
        args.orderBy === "RANDOM"
          ? shuffled(args.seed ?? 0)
          : args.orderBy
            ? ORDERS[args.orderBy]
            : ranked
              ? { columns: [Prisma.sql`array_position(${ranked}::text[], id)`] }
              : ORDERS.TITLE_ASC;
      const ids = await pageIds(ctx.prisma, gamesWhere(args, ranked), order, query.take, query.cursor?.id);
      const rows = await ctx.prisma.game.findMany({ ...query, take: undefined, skip: undefined, cursor: undefined, where: { id: { in: ids } } });
      return inOrder(ids, rows);
    },
  })
);

// The home page's games: the most players with a run added in the last 7 days,
// then the most players ever, then trophies, then achievements, then title.
// One ORDER BY over every game, so a quiet week fills up and never lists a
// game twice.
builder.queryField("popularGames", (t) =>
  t.prismaField({
    type: ["Game"],
    nullable: { list: false, items: false },
    args: { limit: t.arg.int({ defaultValue: 6, description: "At most 50" }) },
    resolve: async (query, _root, args, ctx) => {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const rows = await ctx.prisma.$queryRaw<{ id: string }[]>`
        WITH games AS (${GAME_ROWS})
        SELECT games.id FROM games
        LEFT JOIN (
          SELECT e."gameId",
            -- createdAt holds UTC without a zone; Prisma binds a Date with one
            count(DISTINCT r."userId") FILTER (WHERE r."createdAt" >= ${since}::timestamptz AT TIME ZONE 'UTC') AS recent,
            count(DISTINCT r."userId") AS players
          FROM "Run" r JOIN "Release" rel ON rel.id = r."releaseId" JOIN "Edition" e ON e.id = rel."editionId"
          GROUP BY e."gameId"
        ) p ON p."gameId" = games.id
        ORDER BY coalesce(p.recent, 0) DESC, coalesce(p.players, 0) DESC, games."trophyCount" DESC, games."achievementCount" DESC,
          games.title, games.id
        LIMIT ${Math.min(Math.max(args.limit ?? 6, 0), 50)}`;
      const ids = rows.map((row) => row.id);
      return inOrder(ids, await ctx.prisma.game.findMany({ ...query, where: { id: { in: ids } } }));
    },
  })
);

// The app's Search page before anything is typed. Well-known games only: most
// of the catalog is titles nobody would recognize, and some of it is adult.
builder.queryField("randomGames", (t) =>
  t.prismaField({
    type: ["Game"],
    nullable: { list: false, items: false },
    description: "Well-known games with a cover, picked at random on every call",
    args: { limit: t.arg.int({ defaultValue: 30, description: "At most 50" }) },
    resolve: async (query, _root, args, ctx) => {
      const rows = await ctx.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Game"
        WHERE "igdbId" = ANY(${WELL_KNOWN_IGDB_IDS}::int[]) AND "coverUrl" IS NOT NULL
        ORDER BY random()
        LIMIT ${Math.min(Math.max(args.limit ?? 30, 0), 50)}`;
      const ids = rows.map((row) => row.id);
      return inOrder(ids, await ctx.prisma.game.findMany({ ...query, where: { id: { in: ids } } }));
    },
  })
);
