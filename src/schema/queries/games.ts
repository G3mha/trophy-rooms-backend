import type { Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { ValidationError } from "../../lib/errors.js";
import { countGames, searchGames } from "../../lib/fulltext-search.js";

// By slug for pages, by id for search hits and feeds; pass exactly one
builder.queryField("game", (t) =>
  t.prismaField({
    type: "Game",
    nullable: true,
    args: { id: t.arg.id(), slug: t.arg.string() },
    resolve: (query, _root, args, ctx) => {
      if ((args.id == null) === (args.slug == null)) throw new ValidationError("Pass exactly one of id and slug", "id");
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

// A game is on a platform when any of its editions has a release there
const onPlatform = (platformSlug: string): Prisma.GameWhereInput => ({
  editions: { some: { releases: { some: { platform: { slug: platformSlug } } } } },
});

builder.queryField("games", (t) =>
  t.prismaConnection({
    type: "Game",
    cursor: "id",
    args: {
      search: t.arg.string(),
      platformSlug: t.arg.string(),
    },
    totalCount: async (_connection, args, ctx) => {
      // The ranked search is capped at its 1,000 best, but the total counts every match
      if (args.search && !args.platformSlug) return countGames(ctx.prisma, args.search);
      const where: Prisma.GameWhereInput = args.platformSlug ? onPlatform(args.platformSlug) : {};
      if (args.search) where.id = { in: await searchGames(ctx.prisma, args.search) };
      return ctx.prisma.game.count({ where });
    },
    resolve: async (query, _root, args, ctx) => {
      const where: Prisma.GameWhereInput = args.platformSlug ? onPlatform(args.platformSlug) : {};
      if (args.search) where.id = { in: await searchGames(ctx.prisma, args.search) };
      return ctx.prisma.game.findMany({ ...query, where, orderBy: [{ title: "asc" }, { id: "asc" }] });
    },
  })
);
