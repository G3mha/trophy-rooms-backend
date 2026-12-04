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

function isMissingSearchVectorError(error: unknown): boolean {
  const { message, postgresCode } = extractPrismaRawError(error);
  return (
    (postgresCode === "42703" && message.includes("search_vector")) ||
    message.includes('column "search_vector" does not exist')
  );
}

function isSearchFeatureUnavailableError(error: unknown): boolean {
  return isMissingTrigramExtensionError(error) || isMissingSearchVectorError(error);
}

function likePattern(search: string): string {
  return `%${search.toLowerCase()}%`;
}

/**
 * Convert a search string to a PostgreSQL tsquery format.
 * Handles multiple words by joining with & (AND) and adds prefix matching with :*.
 */
export function toTsQuery(search: string): string {
  // Sanitize and split into words
  const words = search
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/g, " ") // Remove special characters
    .split(/\s+/)
    .filter((word) => word.length > 0);

  if (words.length === 0) return "";

  // Join with & for AND matching, add :* for prefix matching
  return words.map((word) => `${word}:*`).join(" & ");
}

type TitleSearchTarget = "games" | "families";
type TitleMatchMode = "trigram" | "like" | "fuzzy";

const titleSearchFrom: Record<TitleSearchTarget, Prisma.Sql> = {
  games: Prisma.sql`"Game" g JOIN "GameFamily" gf ON g."gameFamilyId" = gf.id`,
  families: Prisma.sql`"GameFamily" gf`,
};

const titleSearchId: Record<TitleSearchTarget, Prisma.Sql> = {
  games: Prisma.sql`g.id`,
  families: Prisma.sql`gf.id`,
};

const titleSearchPrefix: Record<TitleSearchTarget, string> = {
  games: CachePrefix.GAME_SEARCH,
  families: CachePrefix.GAME_FAMILY_SEARCH,
};

/**
 * WHERE and ORDER BY for matching a GameFamily title (aliased gf).
 * trigram: similarity, LIKE, or the normalized searchTitle ("Leaf Green" → "LeafGreen").
 * like: the same without pg_trgm. fuzzy: the typo fallback when nothing else matched.
 */
function titleMatch(search: string, mode: TitleMatchMode, minSimilarity: number) {
  const normalizedMatch = Prisma.sql`gf."searchTitle" LIKE ${"%" + normalizeForSearch(search) + "%"}`;
  const titleLike = Prisma.sql`LOWER(gf.title) LIKE ${likePattern(search)}`;
  const similarity = Prisma.sql`similarity(gf.title, ${search})`;

  switch (mode) {
    case "fuzzy":
      return {
        where: Prisma.sql`${similarity} > 0.1`,
        orderBy: Prisma.sql`${similarity} DESC, gf.title ASC`,
      };
    case "like":
      return {
        where: Prisma.sql`${titleLike} OR ${normalizedMatch}`,
        orderBy: Prisma.sql`CASE WHEN ${normalizedMatch} THEN 0 ELSE 1 END, gf.title ASC`,
      };
    case "trigram":
      return {
        where: Prisma.sql`${similarity} > ${minSimilarity} OR ${titleLike} OR ${normalizedMatch}`,
        orderBy: Prisma.sql`CASE WHEN ${normalizedMatch} THEN 0 ELSE 1 END, ${similarity} DESC, gf.title ASC`,
      };
  }
}

/**
 * Count every title match and pick the match mode the ranked pages use, so
 * the fuzzy fallback is chosen once per search rather than once per page.
 */
async function countTitleMatches(
  prisma: PrismaClient,
  target: TitleSearchTarget,
  search: string,
  minSimilarity: number
): Promise<{ mode: TitleMatchMode; count: number }> {
  const key = cacheKey(titleSearchPrefix[target], {
    count: true,
    search: search.toLowerCase(),
    minSimilarity,
  });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const count = async (mode: TitleMatchMode) => {
      const rows = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count
        FROM ${titleSearchFrom[target]}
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

/** One page of title matches in rank order. Cached per page. */
async function searchTitleMatches(
  prisma: PrismaClient,
  target: TitleSearchTarget,
  search: string,
  limit: number,
  offset: number,
  minSimilarity: number
): Promise<string[]> {
  const key = cacheKey(titleSearchPrefix[target], {
    search: search.toLowerCase(),
    limit,
    offset,
    minSimilarity,
  });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const { mode, count } = await countTitleMatches(prisma, target, search, minSimilarity);
    if (offset >= count) return [];

    const match = titleMatch(search, mode, minSimilarity);
    const id = titleSearchId[target];
    // The id tiebreaker keeps OFFSET pages from repeating or skipping equal-rank rows
    const results = await prisma.$queryRaw<{ id: string }[]>`
      SELECT ${id} AS id
      FROM ${titleSearchFrom[target]}
      WHERE ${match.where}
      ORDER BY ${match.orderBy}, ${id}
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return results.map((r) => r.id);
  });
}

/**
 * Search games by their family's title, ranked by relevance.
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
  return searchTitleMatches(prisma, "games", search, limit, offset, minSimilarity);
}

/** Number of games searchGames matches, past its limit. */
export async function countGames(
  prisma: PrismaClient,
  search: string,
  minSimilarity: number = 0.1
): Promise<number> {
  return (await countTitleMatches(prisma, "games", search, minSimilarity)).count;
}

/**
 * Search achievements using PostgreSQL full-text search.
 * Results are cached for performance, shared by every viewer, so they only
 * include achievements anyone can see: none from private custom sets.
 */
export async function searchAchievementsFullText(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000
): Promise<string[]> {
  const key = cacheKey(CachePrefix.ACHIEVEMENT_SEARCH, { search: search.toLowerCase(), limit });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const tsquery = toTsQuery(search);
    if (!tsquery) return [];

    try {
      const results = await prisma.$queryRaw<{ id: string }[]>`
        SELECT a.id
        FROM "Achievement" a
        JOIN "AchievementSet" s ON s.id = a."achievementSetId"
        WHERE a.search_vector @@ to_tsquery('english', ${tsquery})
          AND (s.type <> 'CUSTOM' OR s.visibility = 'PUBLIC')
        ORDER BY ts_rank(a.search_vector, to_tsquery('english', ${tsquery})) DESC
        LIMIT ${limit}
      `;

      return results.map((r) => r.id);
    } catch (error) {
      if (!isMissingSearchVectorError(error)) {
        throw error;
      }

      const fallbackResults = await prisma.$queryRaw<{ id: string }[]>`
        SELECT a.id
        FROM "Achievement" a
        JOIN "AchievementSet" s ON s.id = a."achievementSetId"
        WHERE (LOWER(a.title) LIKE ${likePattern(search)}
           OR LOWER(COALESCE(a.description, '')) LIKE ${likePattern(search)})
          AND (s.type <> 'CUSTOM' OR s.visibility = 'PUBLIC')
        ORDER BY a.title ASC
        LIMIT ${limit}
      `;

      return fallbackResults.map((r) => r.id);
    }
  });
}

/**
 * Search game versions using PostgreSQL full-text search.
 * Results are cached for performance.
 */
export async function searchGameVersionsFullText(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000
): Promise<string[]> {
  const key = cacheKey(CachePrefix.GAME_VERSION_SEARCH, { search: search.toLowerCase(), limit });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const tsquery = toTsQuery(search);
    if (!tsquery) return [];

    try {
      const results = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "GameVersion"
        WHERE search_vector @@ to_tsquery('english', ${tsquery})
        ORDER BY ts_rank(search_vector, to_tsquery('english', ${tsquery})) DESC
        LIMIT ${limit}
      `;

      return results.map((r) => r.id);
    } catch (error) {
      if (!isMissingSearchVectorError(error)) {
        throw error;
      }

      const fallbackResults = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "GameVersion"
        WHERE LOWER(name) LIKE ${likePattern(search)}
           OR LOWER(COALESCE(description, '')) LIKE ${likePattern(search)}
        ORDER BY name ASC
        LIMIT ${limit}
      `;

      return fallbackResults.map((r) => r.id);
    }
  });
}

/**
 * Search DLCs using PostgreSQL full-text search.
 * Results are cached for performance.
 */
export async function searchDLCsFullText(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000
): Promise<string[]> {
  const key = cacheKey(CachePrefix.DLC_SEARCH, { search: search.toLowerCase(), limit });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    const tsquery = toTsQuery(search);
    if (!tsquery) return [];

    try {
      const results = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "DLC"
        WHERE search_vector @@ to_tsquery('english', ${tsquery})
        ORDER BY ts_rank(search_vector, to_tsquery('english', ${tsquery})) DESC
        LIMIT ${limit}
      `;

      return results.map((r) => r.id);
    } catch (error) {
      if (!isMissingSearchVectorError(error)) {
        throw error;
      }

      const fallbackResults = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "DLC"
        WHERE LOWER(name) LIKE ${likePattern(search)}
           OR LOWER(COALESCE(description, '')) LIKE ${likePattern(search)}
        ORDER BY name ASC
        LIMIT ${limit}
      `;

      return fallbackResults.map((r) => r.id);
    }
  });
}

/**
 * Search game families by title, ranked by relevance.
 * Returns at most `limit` ids starting at `offset`; countGameFamilies has the full total.
 */
export function searchGameFamilies(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000,
  offset: number = 0
): Promise<string[]> {
  return searchTitleMatches(prisma, "families", search, limit, offset, 0.1);
}

/** Number of game families searchGameFamilies matches, past its limit. */
export async function countGameFamilies(prisma: PrismaClient, search: string): Promise<number> {
  return (await countTitleMatches(prisma, "families", search, 0.1)).count;
}

/**
 * Search bundles using case-insensitive name matching with trigram similarity.
 * Results are cached for performance.
 */
export async function searchBundles(
  prisma: PrismaClient,
  search: string,
  limit: number = 1000
): Promise<string[]> {
  const key = cacheKey(CachePrefix.BUNDLE_SEARCH, { search: search.toLowerCase(), limit });

  return getCachedOrCompute(key, CacheTTL.SEARCH_RESULTS, async () => {
    try {
      // Use trigram similarity for fuzzy matching on name when available
      const results = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "Bundle"
        WHERE similarity(name, ${search}) > 0.1
           OR LOWER(name) LIKE ${likePattern(search)}
        ORDER BY similarity(name, ${search}) DESC, name ASC
        LIMIT ${limit}
      `;

      return results.map((r) => r.id);
    } catch (error) {
      if (!isSearchFeatureUnavailableError(error)) {
        throw error;
      }

      const fallbackResults = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "Bundle"
        WHERE LOWER(name) LIKE ${likePattern(search)}
        ORDER BY name ASC
        LIMIT ${limit}
      `;

      return fallbackResults.map((r) => r.id);
    }
  });
}
