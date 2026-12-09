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
};

const GlobalSearchItem = builder.objectRef<SearchItem>("GlobalSearchItem");
GlobalSearchItem.implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    type: t.expose("type", { type: SearchResultType }),
    title: t.exposeString("title"),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
    subtitle: t.exposeString("subtitle", { nullable: true }),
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

// Games, then releases of named editions, DLC and products, each type with the
// full budget so a franchise search isn't starved by the others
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
      const [games, releases, dlcs, products] = await Promise.all([
        ctx.prisma.game.findMany({
          where: { id: { in: gameIds } },
          select: { id: true, title: true, coverUrl: true, firstReleaseDate: true, type: true },
        }),
        // A default edition is the game itself, so only named editions match
        ctx.prisma.release.findMany({
          where: { edition: { isDefault: false, name: contains } },
          take: limit,
          orderBy: [{ edition: { game: { title: "asc" } } }, { id: "asc" }],
          select: {
            id: true,
            coverUrl: true,
            platform: { select: { name: true } },
            edition: { select: { name: true, game: { select: { title: true, coverUrl: true } } } },
          },
        }),
        ctx.prisma.dLC.findMany({
          where: { name: contains },
          take: limit,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true, coverUrl: true, game: { select: { title: true } } },
        }),
        ctx.prisma.product.findMany({
          where: { OR: [{ name: contains }, { serial: contains }, { barcode: contains }] },
          take: limit,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: {
            id: true,
            name: true,
            variant: true,
            platform: { select: { name: true } },
            releases: { take: 1, select: { coverUrl: true, edition: { select: { game: { select: { coverUrl: true } } } } } },
          },
        }),
      ]);

      const items: SearchItem[] = [
        ...inOrder(games, gameIds).map((game) => ({
          id: game.id,
          type: "GAME" as const,
          title: game.title,
          coverUrl: game.coverUrl,
          subtitle: join(game.firstReleaseDate?.getFullYear().toString()),
        })),
        ...releases.map((release) => ({
          id: release.id,
          type: "RELEASE" as const,
          title: `${release.edition.game.title} (${release.edition.name})`,
          coverUrl: release.coverUrl ?? release.edition.game.coverUrl,
          subtitle: release.platform.name,
        })),
        ...dlcs.map((dlc) => ({
          id: dlc.id,
          type: "DLC" as const,
          title: dlc.name,
          coverUrl: dlc.coverUrl,
          subtitle: `DLC for ${dlc.game.title}`,
        })),
        ...products.map((product) => ({
          id: product.id,
          type: "PRODUCT" as const,
          title: product.name,
          coverUrl: product.releases[0]?.coverUrl ?? product.releases[0]?.edition.game.coverUrl ?? null,
          subtitle: join(product.variant, product.platform.name),
        })),
      ];

      return { items: items.slice(0, limit), totalCount: items.length };
    },
  })
);
