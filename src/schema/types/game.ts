import { GameRelationKind, GameType, Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { hiddenUserIds } from "../../lib/moderation.js";
import { notPlatinum, trophyEligibleSetWhere, trophySetsFirstOrderBy } from "../../lib/trophies.js";
import { holdersTake, trophiesNewestFirst } from "./trophy.js";

export const GameTypeEnum = builder.enumType(GameType, { name: "GameType" });
export const GameRelationKindEnum = builder.enumType(GameRelationKind, { name: "GameRelationKind" });

// fromGame is a remake of, or based on, toGame
builder.prismaObject("GameRelation", {
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: GameRelationKindEnum }),
    fromGame: t.relation("fromGame"),
    toGame: t.relation("toGame"),
  }),
});

builder.prismaObject("Game", {
  fields: (t) => ({
    id: t.exposeID("id"),
    slug: t.exposeString("slug"),
    title: t.exposeString("title"),
    description: t.exposeString("description", { nullable: true }),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
    developer: t.exposeString("developer", { nullable: true }),
    publisher: t.exposeString("publisher", { nullable: true }),
    genre: t.exposeString("genre", { nullable: true }),
    firstReleaseDate: t.expose("firstReleaseDate", { type: "DateTime", nullable: true }),
    type: t.expose("type", { type: GameTypeEnum }),
    editions: t.relation("editions", { query: { orderBy: [{ isDefault: "desc" }, { name: "asc" }] } }),
    // Releases of every edition, which Prisma has no direct relation for
    releases: t.prismaField({
      type: ["Release"],
      resolve: (query, game, _args, ctx) =>
        ctx.prisma.release.findMany({
          ...query,
          where: { edition: { gameId: game.id } },
          orderBy: [{ platform: { name: "asc" } }, { edition: { name: "asc" } }],
        }),
    }),
    dlcs: t.relation("dlcs", { query: { orderBy: { name: "asc" } } }),
    // Remakes and fan games point at what they rebuild, in both directions
    relations: t.prismaField({
      type: ["GameRelation"],
      resolve: (query, game, _args, ctx) =>
        ctx.prisma.gameRelation.findMany({
          ...query,
          where: { OR: [{ fromGameId: game.id }, { toGameId: game.id }] },
          orderBy: { createdAt: "asc" },
        }),
    }),
    achievementSets: t.relation("achievementSets", {
      query: (_args, ctx) => ({ where: visibleSetWhere(ctx.user), orderBy: trophySetsFirstOrderBy }),
    }),
    // Who holds a trophy for any of the game's releases, each by their newest
    // one, newest first, less the people the viewer can't see
    trophyHolders: t.prismaField({
      type: ["Trophy"],
      nullable: { list: false, items: false },
      args: { first: t.arg.int({ defaultValue: 20, description: "At most 50" }) },
      resolve: async (query, game, args, ctx) => {
        const hidden = await hiddenUserIds(ctx);
        const newest = await ctx.prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM (
            SELECT DISTINCT ON (t."userId") t.id, t."earnedAt"
            FROM "Trophy" t JOIN "Release" r ON r.id = t."releaseId" JOIN "Edition" e ON e.id = r."editionId"
            WHERE e."gameId" = ${game.id}
              ${hidden.length ? Prisma.sql`AND t."userId" NOT IN (${Prisma.join(hidden)})` : Prisma.empty}
            ORDER BY t."userId", t."earnedAt" DESC, t.id
          ) newest
          ORDER BY "earnedAt" DESC, id
          LIMIT ${holdersTake(args.first)}`;
        return ctx.prisma.trophy.findMany({ ...query, where: { id: { in: newest.map((row) => row.id) } }, orderBy: trophiesNewestFirst });
      },
    }),
    // The same for every viewer: lists that count toward a trophy, so never a
    // private one, less the Platinum. Selected with the game, so a page of
    // games costs no query per game.
    achievementCount: t.int({
      nullable: false,
      select: {
        achievementSets: {
          where: trophyEligibleSetWhere,
          select: { _count: { select: { achievements: { where: notPlatinum } } } },
        },
      },
      resolve: (game) => game.achievementSets.reduce((sum, set) => sum + set._count.achievements, 0),
    }),
    trophyCount: t.int({
      nullable: false,
      select: { editions: { select: { releases: { select: { _count: { select: { trophies: true } } } } } } },
      resolve: (game) =>
        game.editions.reduce((sum, edition) => sum + edition.releases.reduce((n, release) => n + release._count.trophies, 0), 0),
    }),
  }),
});

export const GameOrderBy = builder.enumType("GameOrderBy", {
  values: [
    "TITLE_ASC",
    "TITLE_DESC",
    "CREATED_AT_DESC",
    "CREATED_AT_ASC",
    "ACHIEVEMENT_COUNT_DESC",
    "TROPHY_COUNT_DESC",
    "RANDOM",
  ] as const,
});
