import type { PrismaClient, User } from "@prisma/client";
import { builder } from "../builder.js";
import { CachePrefix, CacheTTL, cacheKey, getCachedOrCompute } from "../../lib/cache.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { searchAchievementsFullText, searchGames } from "../../lib/fulltext-search.js";

function sortByIdOrder<T extends { id: string }>(items: T[], ids: string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

const cleanLimit = (limit: number | null | undefined) => Math.min(Math.max(limit ?? 10, 1), 20);

type GameHit = { id: string; slug: string; title: string; platformNames: string[]; coverUrl: string | null };

// Cached by the id search; the rows are cheap to load per request
async function gameHits(prisma: PrismaClient, query: string, limit: number): Promise<GameHit[]> {
  const ids = await searchGames(prisma, query, limit);
  if (ids.length === 0) return [];
  const games = await prisma.game.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      slug: true,
      title: true,
      coverUrl: true,
      editions: { select: { releases: { select: { platform: { select: { name: true } } } } } },
    },
  });
  return sortByIdOrder(games, ids).map((game) => ({
    id: game.id,
    slug: game.slug,
    title: game.title,
    coverUrl: game.coverUrl,
    platformNames: [...new Set(game.editions.flatMap((e) => e.releases.map((r) => r.platform.name)))].sort(),
  }));
}

// The viewer's own visibility is applied on load: the cached ids only hold
// public lists, but a list can turn private inside the cache window
async function achievementHits(
  ctx: { prisma: PrismaClient; user: User | null },
  query: string,
  limit: number
) {
  const ids = await searchAchievementsFullText(ctx.prisma, query, limit);
  if (ids.length === 0) return [];
  const rows = await ctx.prisma.achievement.findMany({
    where: { id: { in: ids }, achievementSet: visibleSetWhere(ctx.user) },
    select: { id: true, title: true, iconUrl: true, achievementSet: { select: { game: { select: { slug: true, title: true } } } } },
  });
  return sortByIdOrder(rows, ids).map((row) => ({
    id: row.id,
    title: row.title,
    iconUrl: row.iconUrl,
    gameTitle: row.achievementSet.game.title,
    gameSlug: row.achievementSet.game.slug,
  }));
}

const AutocompleteItemType = builder.enumType("AutocompleteItemType", { values: ["GAME", "ACHIEVEMENT"] as const });

const AutocompleteItem = builder.objectRef<{
  id: string;
  title: string;
  subtitle: string | null;
  type: "GAME" | "ACHIEVEMENT";
  // The game itself, or the achievement's game
  gameSlug: string;
}>("AutocompleteItem");

AutocompleteItem.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    title: t.exposeString("title"),
    subtitle: t.exposeString("subtitle", { nullable: true }),
    type: t.expose("type", { type: AutocompleteItemType }),
    gameSlug: t.exposeString("gameSlug"),
  }),
});

const GameAutocompleteItem = builder.objectRef<{
  id: string;
  slug: string;
  title: string;
  platformNames: string[];
  coverUrl: string | null;
}>("GameAutocompleteItem");

GameAutocompleteItem.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    slug: t.exposeString("slug"),
    title: t.exposeString("title"),
    platformNames: t.exposeStringList("platformNames"),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
  }),
});

builder.queryField("autocompleteGames", (t) =>
  t.field({
    type: [GameAutocompleteItem],
    args: {
      query: t.arg.string({ required: true }),
      limit: t.arg.int({ defaultValue: 10 }),
    },
    resolve: (_root, args, ctx) => {
      const query = args.query.trim();
      if (query.length < 2) return [];
      const limit = cleanLimit(args.limit);
      const key = cacheKey(CachePrefix.AUTOCOMPLETE_GAMES, { query: query.toLowerCase(), limit });
      return getCachedOrCompute(key, CacheTTL.AUTOCOMPLETE, () => gameHits(ctx.prisma, query, limit));
    },
  })
);

const AchievementAutocompleteItem = builder.objectRef<{
  id: string;
  title: string;
  gameTitle: string | null;
  gameSlug: string;
  iconUrl: string | null;
}>("AchievementAutocompleteItem");

AchievementAutocompleteItem.implement({
  fields: (t) => ({
    id: t.exposeString("id"),
    title: t.exposeString("title"),
    gameTitle: t.exposeString("gameTitle", { nullable: true }),
    gameSlug: t.exposeString("gameSlug"),
    iconUrl: t.exposeString("iconUrl", { nullable: true }),
  }),
});

builder.queryField("autocompleteAchievements", (t) =>
  t.field({
    type: [AchievementAutocompleteItem],
    args: {
      query: t.arg.string({ required: true }),
      limit: t.arg.int({ defaultValue: 10 }),
    },
    resolve: (_root, args, ctx) => {
      const query = args.query.trim();
      if (query.length < 2) return [];
      return achievementHits(ctx, query, cleanLimit(args.limit));
    },
  })
);

// Games and achievements in one list
builder.queryField("autocomplete", (t) =>
  t.field({
    type: [AutocompleteItem],
    args: {
      query: t.arg.string({ required: true }),
      limit: t.arg.int({ defaultValue: 10 }),
    },
    resolve: async (_root, args, ctx) => {
      const query = args.query.trim();
      if (query.length < 2) return [];
      const limit = cleanLimit(args.limit);
      const half = Math.ceil(limit / 2);

      const [games, achievements] = await Promise.all([
        gameHits(ctx.prisma, query, half),
        achievementHits(ctx, query, half),
      ]);

      return [
        ...games.map((game) => ({
          id: game.id,
          title: game.title,
          subtitle: game.platformNames.join(", ") || null,
          type: "GAME" as const,
          gameSlug: game.slug,
        })),
        ...achievements.map((achievement) => ({
          id: achievement.id,
          title: achievement.title,
          subtitle: achievement.gameTitle,
          type: "ACHIEVEMENT" as const,
          gameSlug: achievement.gameSlug,
        })),
      ].slice(0, limit);
    },
  })
);
