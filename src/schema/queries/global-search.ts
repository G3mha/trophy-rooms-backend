import type { Prisma } from "@prisma/client";
import { builder } from "../builder.js";
import { searchGames } from "../../lib/fulltext-search.js";

const SearchResultType = builder.enumType("SearchResultType", {
  values: ["GAME", "RELEASE", "DLC", "PRODUCT"] as const,
});

type SearchItem = {
  id: string;
  type: "GAME" | "RELEASE" | "DLC" | "PRODUCT";
  title: string;
  coverUrl: string | null;
  subtitle: string | null;
  // The game a GAME, RELEASE or DLC hit belongs to, for routing by slug
  gameSlug: string | null;
  // Filled for GAME and RELEASE hits: the game's first release year and the platforms it's on (the release's own for RELEASE)
  releaseYear?: number | null;
  platformSlugs?: string[];
};

const GlobalSearchItem = builder.objectRef<SearchItem>("GlobalSearchItem");
GlobalSearchItem.implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    type: t.expose("type", { type: SearchResultType }),
    title: t.exposeString("title"),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
    subtitle: t.exposeString("subtitle", { nullable: true }),
    gameSlug: t.exposeString("gameSlug", { nullable: true }),
    releaseYear: t.int({ nullable: true, resolve: (item) => item.releaseYear ?? null }),
    platformSlugs: t.stringList({ resolve: (item) => item.platformSlugs ?? [] }),
  }),
});

const GlobalSearchResults = builder.objectRef<{ items: SearchItem[]; totalCount: number }>("GlobalSearchResults");
GlobalSearchResults.implement({
  fields: (t) => ({
    items: t.field({ type: [GlobalSearchItem], resolve: (parent) => parent.items }),
    totalCount: t.exposeInt("totalCount"),
  }),
});

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ") || null;

// findMany({ id: { in } }) returns rows in any order; restore the ranking
function inOrder<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

// Exact serial or barcode hits first, then games, releases of named editions,
// DLC and products. Each type gets a fair share of the limit, because the game
// search is fuzzy and could fill the whole page, and a type that falls short
// hands its unused share on.
const productSelect = {
  id: true,
  name: true,
  variant: true,
  platform: { select: { name: true } },
  releases: { take: 1, select: { coverUrl: true, edition: { select: { game: { select: { coverUrl: true } } } } } },
} satisfies Prisma.ProductSelect;

// Takes up to `quota` from each group in turn, then fills what's left of the
// limit from whatever the groups still hold
function shareOut<T>(groups: T[][], limit: number): T[] {
  const quota = Math.ceil(limit / groups.length);
  let room = limit - groups.reduce((sum, group) => sum + Math.min(group.length, quota), 0);
  return groups.flatMap((group) => {
    const extra = group.slice(quota, quota + Math.max(room, 0));
    room -= extra.length;
    return [...group.slice(0, quota), ...extra];
  });
}

builder.queryField("globalSearch", (t) =>
  t.field({
    type: GlobalSearchResults,
    args: {
      query: t.arg.string({ required: true }),
      limit: t.arg.int({ defaultValue: 20 }),
    },
    resolve: async (_root, args, ctx) => {
      const q = args.query.trim();
      if (q.length < 2) return { items: [], totalCount: 0 };
      const limit = Math.min(Math.max(args.limit ?? 20, 1), 50);
      const contains = { contains: q, mode: "insensitive" as const };

      const gameIds = await searchGames(ctx.prisma, q, limit);
      const [games, releases, dlcs, products, exactProducts] = await Promise.all([
        ctx.prisma.game.findMany({
          where: { id: { in: gameIds } },
          select: { id: true, slug: true, title: true, coverUrl: true, firstReleaseDate: true, type: true },
        }),
        // A default edition is the game itself, so only named editions match
        ctx.prisma.release.findMany({
          where: { edition: { isDefault: false, name: contains } },
          take: limit,
          orderBy: [{ edition: { game: { title: "asc" } } }, { id: "asc" }],
          select: {
            id: true,
            coverUrl: true,
            platform: { select: { name: true, slug: true } },
            edition: { select: { name: true, game: { select: { slug: true, title: true, coverUrl: true, firstReleaseDate: true } } } },
          },
        }),
        ctx.prisma.dLC.findMany({
          where: { name: contains },
          take: limit,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true, coverUrl: true, game: { select: { slug: true, title: true } } },
        }),
        ctx.prisma.product.findMany({
          where: { OR: [{ name: contains }, { serial: contains }, { barcode: contains }] },
          take: limit,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: productSelect,
        }),
        ctx.prisma.product.findMany({
          where: { OR: [{ serial: { equals: q, mode: "insensitive" } }, { barcode: { equals: q, mode: "insensitive" } }] },
          take: limit,
          orderBy: { id: "asc" },
          select: productSelect,
        }),
      ]);

      const gamePlatforms = await ctx.prisma.release.findMany({
        where: { edition: { gameId: { in: gameIds } } },
        distinct: ["editionId", "platformId"],
        select: { platform: { select: { slug: true } }, edition: { select: { gameId: true } } },
      });
      const platformsOf = (gameId: string) => [...new Set(gamePlatforms.filter((r) => r.edition.gameId === gameId).map((r) => r.platform.slug))].sort();

      const gameItems = inOrder(games, gameIds).map((game) => ({
        id: game.id,
        type: "GAME" as const,
        title: game.title,
        coverUrl: game.coverUrl,
        subtitle: join(game.firstReleaseDate?.getFullYear().toString()),
        gameSlug: game.slug,
        releaseYear: game.firstReleaseDate?.getFullYear() ?? null,
        platformSlugs: platformsOf(game.id),
      }));
      const releaseItems = releases.map((release) => ({
        id: release.id,
        type: "RELEASE" as const,
        title: `${release.edition.game.title} (${release.edition.name})`,
        coverUrl: release.coverUrl ?? release.edition.game.coverUrl,
        subtitle: release.platform.name,
        gameSlug: release.edition.game.slug,
        releaseYear: release.edition.game.firstReleaseDate?.getFullYear() ?? null,
        platformSlugs: [release.platform.slug],
      }));
      const dlcItems = dlcs.map((dlc) => ({
        id: dlc.id,
        type: "DLC" as const,
        title: dlc.name,
        coverUrl: dlc.coverUrl,
        subtitle: `DLC for ${dlc.game.title}`,
        gameSlug: dlc.game.slug,
      }));
      const productItem = (product: (typeof products)[number]) => ({
        id: product.id,
        type: "PRODUCT" as const,
        title: product.name,
        coverUrl: product.releases[0]?.coverUrl ?? product.releases[0]?.edition.game.coverUrl ?? null,
        subtitle: join(product.variant, product.platform.name),
        gameSlug: null,
      });
      const exactIds = new Set(exactProducts.map((product) => product.id));
      const exact = exactProducts.slice(0, limit).map(productItem);
      const otherProducts = products.filter((product) => !exactIds.has(product.id)).map(productItem);

      // Each group's quota rounds up, so the shares can add up past the limit
      const items: SearchItem[] = [
        ...exact,
        ...shareOut<SearchItem>([gameItems, releaseItems, dlcItems, otherProducts], limit - exact.length),
      ].slice(0, limit);
      return { items, totalCount: items.length };
    },
  })
);
