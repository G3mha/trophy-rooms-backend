import { UserRole } from "@prisma/client";
import { builder } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { invalidateAchievementCaches, invalidateGameCaches } from "../../lib/cache.js";
import { normalizeForSearch } from "../../lib/normalize-search.js";
import { GameRelationKindEnum, GameTypeEnum } from "../types/game.js";
import { CatalogMutationResult, fail, isUniqueViolation, needRole, notFound, ok, refuseOnEmptyProducts, refuseOnUserData, slugFrom } from "./catalog.js";

const CreateGameInput = builder.inputType("CreateGameInput", {
  fields: (t) => ({
    title: t.string({ required: true }),
    slug: t.string(),
    description: t.string(),
    coverUrl: t.string(),
    developer: t.string(),
    publisher: t.string(),
    genre: t.string(),
    firstReleaseDate: t.field({ type: "DateTime" }),
    type: t.field({ type: GameTypeEnum }),
  }),
});

// A field left out stays as it is; null clears the optional ones
const UpdateGameInput = builder.inputType("UpdateGameInput", {
  fields: (t) => ({
    title: t.string(),
    description: t.string(),
    coverUrl: t.string(),
    developer: t.string(),
    publisher: t.string(),
    genre: t.string(),
    firstReleaseDate: t.field({ type: "DateTime" }),
    type: t.field({ type: GameTypeEnum }),
  }),
});

const clean = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() || null);

builder.mutationField("createGame", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { input: t.arg({ type: CreateGameInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "create games");
      if (denied) return denied;

      const title = input.title.trim();
      if (!title) return fail(ErrorCode.VALIDATION_ERROR, "Title is required.", "title");
      const slug = slugFrom(input.slug, title);
      if (!slug) return fail(ErrorCode.VALIDATION_ERROR, "Slug needs letters or numbers.", "slug");

      try {
        // Every game has a default Edition, so releases always have a home
        const game = await ctx.prisma.game.create({
          data: {
            title,
            slug,
            searchTitle: normalizeForSearch(title),
            description: clean(input.description),
            coverUrl: clean(input.coverUrl),
            developer: clean(input.developer),
            publisher: clean(input.publisher),
            genre: clean(input.genre),
            firstReleaseDate: input.firstReleaseDate,
            type: input.type ?? undefined,
            editions: { create: { name: "Standard", slug: "standard", isDefault: true } },
          },
        });
        // Searches cache the matching ids and counts for minutes
        await invalidateGameCaches().catch(() => {});
        return ok(game.id);
      } catch (error) {
        if (isUniqueViolation(error)) {
          return fail(ErrorCode.ALREADY_EXISTS, `A game with the slug "${slug}" already exists.`, "slug");
        }
        throw error;
      }
    },
  })
);

builder.mutationField("updateGame", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdateGameInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "edit games");
      if (denied) return denied;
      const existing = await ctx.prisma.game.findUnique({ where: { id }, select: { title: true } });
      if (!existing) return notFound("Game");

      const title = input.title?.trim();
      if (input.title != null && !title) return fail(ErrorCode.VALIDATION_ERROR, "Title can’t be empty.", "title");

      await ctx.prisma.game.update({
        where: { id },
        data: {
          ...(title ? { title, searchTitle: normalizeForSearch(title) } : {}),
          description: clean(input.description),
          coverUrl: clean(input.coverUrl),
          developer: clean(input.developer),
          publisher: clean(input.publisher),
          genre: clean(input.genre),
          firstReleaseDate: input.firstReleaseDate,
          type: input.type ?? undefined,
        },
      });
      // Searches cache ids by title, and autocomplete caches titles and covers
      if ((title && title !== existing.title) || input.coverUrl !== undefined) await invalidateGameCaches().catch(() => {});
      return ok(id);
    },
  })
);

// `from` is a remake of, or based on, `to`
builder.mutationField("relateGames", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: {
      from: t.arg.id({ required: true }),
      to: t.arg.id({ required: true }),
      kind: t.arg({ type: GameRelationKindEnum, required: true }),
    },
    resolve: async (_root, { from, to, kind }, ctx) => {
      const denied = needRole(ctx.user, UserRole.TRUSTED, "relate games");
      if (denied) return denied;
      if (from === to) return fail(ErrorCode.VALIDATION_ERROR, "A game can’t be related to itself.", "to");
      const found = await ctx.prisma.game.count({ where: { id: { in: [String(from), String(to)] } } });
      if (found !== 2) return notFound("Game", "from");

      const relation = await ctx.prisma.gameRelation.upsert({
        where: { fromGameId_toGameId_kind: { fromGameId: String(from), toGameId: String(to), kind } },
        create: { fromGameId: String(from), toGameId: String(to), kind },
        update: {},
      });
      return ok(relation.id);
    },
  })
);

// Takes its editions, releases and their dates, DLC, lists and relations.
// No run can be on its releases, so no trophy needs settling.
builder.mutationField("deleteGame", (t) =>
  t.field({
    type: CatalogMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      const denied = needRole(ctx.user, UserRole.ADMIN, "delete games");
      if (denied || !ctx.user) return denied!;
      const game = await ctx.prisma.game.findUnique({
        where: { id },
        select: {
          id: true,
          editions: { select: { releases: { select: { id: true } } } },
          dlcs: { select: { id: true } },
          achievementSets: { select: { id: true } },
        },
      });
      if (!game) return notFound("Game");
      const rows = {
        releaseIds: game.editions.flatMap((edition) => edition.releases.map((release) => release.id)),
        dlcIds: game.dlcs.map((dlc) => dlc.id),
        setIds: game.achievementSets.map((set) => set.id),
        gameId: game.id,
      };
      const refused =
        (await refuseOnUserData(ctx.prisma, ctx.user, "game", rows)) ?? (await refuseOnEmptyProducts(ctx.prisma, "game", rows));
      if (refused) return refused;

      // Lists first: a list's DLC is Restrict, and whether the game's cascade
      // reaches a list before its DLC depends on the order its constraints were made
      await ctx.prisma.$transaction([
        ctx.prisma.achievementSet.deleteMany({ where: { gameId: game.id } }),
        ctx.prisma.game.delete({ where: { id: game.id } }),
      ]);
      // Searches cache game and achievement ids for minutes
      await invalidateGameCaches().catch(() => {});
      await invalidateAchievementCaches().catch(() => {});
      return ok(game.id);
    },
  })
);
