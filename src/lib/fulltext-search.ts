import { Prisma, PrismaClient } from "@prisma/client";
import {
  CachePrefix,
  CacheTTL,
  cacheKey,
  getCachedOrCompute,
} from "./cache.js";
import { normalizeForSearch } from "./normalize-search.js";

function extractPrismaRawError(error: unknown): { message: string; postgresCode: string | null } {
  if (!error || typeof error !== "object") {
    return { message: String(error), postgresCode: null };
  }

  const record = error as {
    message?: unknown;
    code?: unknown;
    meta?: { code?: unknown; message?: unknown } | null;
  };

  const message =
    typeof record.message === "string"
      ? record.message
      : typeof record.meta?.message === "string"
        ? record.meta.message
        : String(error);

  const postgresCode =
    typeof record.meta?.code === "string"
      ? record.meta.code
      : typeof record.code === "string" && /^\d{5}$/.test(record.code)
        ? record.code
        : null;

  return { message, postgresCode };
}

function isMissingTrigramExtensionError(error: unknown): boolean {
  const { message, postgresCode } = extractPrismaRawError(error);
  return (
    (postgresCode === "42883" && message.includes("similarity")) ||
    message.includes("similarity(") ||
    message.includes("function similarity")
  );
}

function likePattern(search: string): string {
  return `%${search.toLowerCase()}%`;
}

type TitleMatchMode = "trigram" | "like" | "fuzzy";

/**
 * WHERE and ORDER BY for matching a Game title (aliased g).
 * trigram: similarity, LIKE, or the normalized searchTitle ("Leaf Green" → "LeafGreen").
 * like: the same without pg_trgm. fuzzy: the typo fallback when nothing else matched.
 */
function titleMatch(search: string, mode: TitleMatchMode, minSimilarity: number) {
  const normalizedMatch = Prisma.sql`g."searchTitle" LIKE ${"%" + normalizeForSearch(search) + "%"}`;
  const titleLike = Prisma.sql`LOWER(g.title) LIKE ${likePattern(search)}`;
  const similarity = Prisma.sql`similarity(g.title, ${search})`;

  switch (mode) {
    case "fuzzy":
      return {
        where: Prisma.sql`${similarity} > 0.1`,
        orderBy: Prisma.sql`${similarity} DESC, g.title ASC`,
      };
    case "like":
      return {
        where: Prisma.sql`${titleLike} OR ${normalizedMatch}`,
        orderBy: Prisma.sql`CASE WHEN ${normalizedMatch} THEN 0 ELSE 1 END, g.title ASC`,
      };
    case "trigram":
      return {
        where: Prisma.sql`${similarity} > ${minSimilarity} OR ${titleLike} OR ${normalizedMatch}`,
        orderBy: Prisma.sql`CASE WHEN ${normalizedMatch} THEN 0 ELSE 1 END, ${similarity} DESC, g.title ASC`,
      };
  }
}

/**
 * Count every title match and pick the match mode the ranked pages use, so
 * the fuzzy fallback is chosen once per search rather than once per page.
 */
async function countTitleMatches(
  prisma: PrismaClient,
  search: string,
  minSimilarity: number
): Promise<{ mode: TitleMatchMode; count: number }> {
  const key = cacheKey(CachePrefix.GAME_SEARCH, {
    count: true,
    search: search.toLowerCase(),
    minSimilarity,
  });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const count = async (mode: TitleMatchMode) => {
      const rows = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count
        FROM "Game" g
        WHERE ${titleMatch(search, mode, minSimilarity).where}
      `;
      return rows[0]?.count ?? 0;
    };

    try {
      const matches = await count("trigram");
      // At 0.1 the fuzzy pass matches a subset of trigram, so it can't add anything
      if (matches > 0 || minSimilarity <= 0.1) {
        return { mode: "trigram" as const, count: matches };
      }
      return { mode: "fuzzy" as const, count: await count("fuzzy") };
    } catch (error) {
      if (!isMissingTrigramExtensionError(error)) {
        throw error;
      }
      return { mode: "like" as const, count: await count("like") };
    }
  });
}

/**
 * Search games by title, ranked by relevance.
 * Returns at most `limit` ids starting at `offset`; countGames has the full total.
 */
export function searchGames(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000,
  // 0.1 forgives typos but matches over a thousand games on a two-word title
  minSimilarity: number = 0.1,
  offset: number = 0
): Promise<string[]> {
  const key = cacheKey(CachePrefix.GAME_SEARCH, {
    search: search.toLowerCase(),
    limit,
    offset,
    minSimilarity,
  });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const { mode, count } = await countTitleMatches(prisma, search, minSimilarity);
    if (offset >= count) return [];

    const match = titleMatch(search, mode, minSimilarity);
    // The id tiebreaker keeps OFFSET pages from repeating or skipping equal-rank rows
    const results = await prisma.$queryRaw<{ id: string }[]>`
      SELECT g.id
      FROM "Game" g
      WHERE ${match.where}
      ORDER BY ${match.orderBy}, g.id
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return results.map((r) => r.id);
  });
}

/** Number of games searchGames matches, past its limit. */
export async function countGames(
  prisma: PrismaClient,
  search: string,
  minSimilarity: number = 0.1
): Promise<number> {
  return (await countTitleMatches(prisma, search, minSimilarity)).count;
}

/** "wind waker" becomes "wind:* & waker:*": every word, as a prefix. */
export function toTsQuery(search: string): string {
  return search
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word}:*`)
    .join(" & ");
}

/**
 * Search achievements by title and description, ranked by relevance. The ids
 * are cached and shared by every viewer, so they only cover lists anyone can
 * see, never a private custom list. Callers still filter by the viewer's own
 * visibility when they load the rows, since a list can turn private inside the
 * cache window.
 */
export function searchAchievementsFullText(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000
): Promise<string[]> {
  const key = cacheKey(CachePrefix.ACHIEVEMENT_SEARCH, { search: search.toLowerCase(), limit });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const tsquery = toTsQuery(search);
    if (!tsquery) return [];

    const results = await prisma.$queryRaw<{ id: string }[]>`
      SELECT a.id
      FROM "Achievement" a
      JOIN "AchievementSet" s ON s.id = a."achievementSetId"
      WHERE a.search_vector @@ to_tsquery('english', ${tsquery})
        AND (s.type <> 'CUSTOM' OR s.visibility = 'PUBLIC')
      ORDER BY ts_rank(a.search_vector, to_tsquery('english', ${tsquery})) DESC, a.id
      LIMIT ${limit}
    `;
    return results.map((r) => r.id);
  });
}
