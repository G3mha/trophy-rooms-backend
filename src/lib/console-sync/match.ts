/**
 * Matches a console title to a release by its name: exactly one Game must
 * have that search title and a release on one of the title's platforms, or
 * the title stays unmatched. A wrong match would put one game's achievements
 * on another game's release, so this never guesses.
 */

import type { PrismaClient } from "@prisma/client";
import { normalizeForSearch } from "../normalize-search.js";

/** Xbox title-history `devices` → platform slug, newest console first. */
export const XBOX_PLATFORMS: Array<[device: string, slug: string]> = [
  ["XboxSeries", "xbox-series"],
  ["XboxOne", "xbox-one"],
  ["PC", "pc"],
];

/** PlayStation `trophyTitlePlatform` → platform slug, newest console first. */
export const PSN_PLATFORMS: Array<[platform: string, slug: string]> = [
  ["PS5", "ps5"],
  ["PS4", "ps4"],
  ["PS3", "ps3"],
  ["PSVITA", "vita"],
];

/** The slugs for a title's platform names, in the table's order. */
export function platformSlugs(table: Array<[string, string]>, names: string[]): string[] {
  return table.filter(([name]) => names.includes(name)).map(([, slug]) => slug);
}

// A platform tag some titles carry: "FIFA 21 Xbox One", "RESIDENT EVIL 3 for
// Windows", "Game PS4 & PS5", "Game (PS4)"
const PLATFORM_TAG = /\s*[([]?\s*(?:for\s+)?(?:xbox one|xbox series x\|s|xbox series x|windows(?: 10)?|ps4|ps5)(?:\s*(?:&|and|\/)\s*(?:ps4|ps5|xbox series x\|s))?\s*[)\]]?\s*$/i;

// Sony names some trophy lists "<game> Trophies"
const TROPHIES_TAG = /\s+trophies$/i;

/** The search keys to try for a title: its name, then its name without a "Trophies" or platform tag. */
export function titleKeys(name: string): string[] {
  const exact = normalizeForSearch(name);
  const bare = normalizeForSearch(name.trim().replace(TROPHIES_TAG, "").replace(PLATFORM_TAG, ""));
  return bare && bare !== exact ? [exact, bare] : [exact];
}

/** Release.searchNames for IGDB names: each normalized once, keeping only those with a Latin letter ("巫师3：狂猎" would be just "3"). */
export function searchNamesFor(names: string[]): string[] {
  return [...new Set(names.map(normalizeForSearch).filter((key) => /[a-z]/.test(key)))];
}

type Release = { id: string; slug: string; isDefault: boolean; createdAt: Date; firstDate: Date | null };
type Candidate = { releases: Release[] };

/** Search key → one Candidate per Game with a release under that key. */
function candidatesByKey(rows: Array<{ gameId: string; keys: string[]; release: Release }>): Map<string, Candidate[]> {
  const byKey = new Map<string, Map<string, Candidate>>();
  for (const { gameId, keys, release } of rows) {
    for (const key of keys) {
      const games = byKey.get(key) ?? new Map<string, Candidate>();
      byKey.set(key, games);
      const candidate = games.get(gameId) ?? { releases: [] };
      games.set(gameId, candidate);
      candidate.releases.push(release);
    }
  }
  return new Map([...byKey].map(([key, games]) => [key, [...games.values()]]));
}

/**
 * Walks the title's platforms in order. On the first one any candidate Game
 * has a release on, exactly one Game must be there, or it's ambiguous. When
 * several are, a Game whose releases there all came out after the title was
 * last played is ruled out. The default Edition's release wins, then the oldest.
 */
function pick(candidates: Candidate[], platforms: string[], playedAt?: Date | null): string | "AMBIGUOUS" | null {
  for (const slug of platforms) {
    let here = candidates.filter((candidate) => candidate.releases.some((release) => release.slug === slug));
    if (here.length > 1 && playedAt) {
      here = here.filter((candidate) => candidate.releases.some((release) => release.slug === slug && !(release.firstDate && release.firstDate > playedAt)));
      if (here.length === 0) return "AMBIGUOUS";
    }
    if (here.length > 1) return "AMBIGUOUS";
    const [only] = here;
    if (!only) continue;
    const [best] = only.releases
      .filter((release) => release.slug === slug)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.createdAt.getTime() - b.createdAt.getTime());
    return best?.id ?? null;
  }
  return null;
}

/** The first of the title's keys that picks a release, stopping at an ambiguous one. */
function firstMatch(byKey: Map<string, Candidate[]>, title: { name: string; platforms: string[]; playedAt?: Date | null }): string | "AMBIGUOUS" | null {
  for (const key of titleKeys(title.name)) {
    const found = pick(byKey.get(key) ?? [], title.platforms, title.playedAt);
    if (found) return found;
  }
  return null;
}

/**
 * Title ID → release ID. `platforms` are candidate slugs in order. The name
 * is tried as it is, then without a platform tag; a name that's ambiguous as
 * it is stays unmatched. When no Game has the title on those platforms, the
 * releases' IGDB names (Release.searchNames) get the same tries.
 */
export async function matchTitles(
  db: PrismaClient,
  titles: Array<{ id: string; name: string; platforms: string[]; playedAt?: Date | null }>
): Promise<Map<string, string>> {
  const keys = [...new Set(titles.flatMap((title) => titleKeys(title.name)).filter(Boolean))];
  const slugs = [...new Set(titles.flatMap((title) => title.platforms))];
  const onSlugs = { platform: { slug: { in: slugs } } };
  const releaseFields = {
    id: true,
    createdAt: true,
    platform: { select: { slug: true } },
    releaseDates: { select: { date: true }, orderBy: { date: "asc" }, take: 1 },
  } as const;
  const [games, named] = await Promise.all([
    db.game.findMany({
      where: { searchTitle: { in: keys } },
      select: { id: true, searchTitle: true, editions: { select: { isDefault: true, releases: { where: onSlugs, select: releaseFields } } } },
    }),
    db.release.findMany({
      where: { searchNames: { hasSome: keys }, ...onSlugs },
      select: { ...releaseFields, searchNames: true, edition: { select: { gameId: true, isDefault: true } } },
    }),
  ]);
  const asRelease = (release: { id: string; createdAt: Date; platform: { slug: string }; releaseDates: Array<{ date: Date }> }, isDefault: boolean): Release => ({
    id: release.id, slug: release.platform.slug, isDefault, createdAt: release.createdAt, firstDate: release.releaseDates[0]?.date ?? null,
  });
  const byTitle = candidatesByKey(
    games.flatMap((game) =>
      game.editions.flatMap((edition) => edition.releases.map((release) => ({ gameId: game.id, keys: [game.searchTitle!], release: asRelease(release, edition.isDefault) })))
    )
  );
  const byName = candidatesByKey(
    named.map((release) => ({ gameId: release.edition.gameId, keys: release.searchNames, release: asRelease(release, release.edition.isDefault) }))
  );

  const matched = new Map<string, string>();
  for (const title of titles) {
    const byGame = firstMatch(byTitle, title);
    const found = byGame ?? firstMatch(byName, title);
    if (found && found !== "AMBIGUOUS") matched.set(title.id, found);
  }
  return matched;
}

/**
 * Title ID → release ID for titles a hand-kept table ties to a release: the
 * one with that IGDB id on that platform, the default Edition's first.
 */
export async function aliasedReleases(
  db: PrismaClient,
  aliases: Record<string, { igdbId: number; platform: string }>,
  ids: string[]
): Promise<Map<string, string>> {
  const wanted = ids.filter((id) => aliases[id]);
  if (wanted.length === 0) return new Map();
  const releases = await db.release.findMany({
    where: { OR: wanted.map((id) => ({ igdbId: aliases[id]!.igdbId, platform: { slug: aliases[id]!.platform } })) },
    select: { id: true, igdbId: true, platform: { select: { slug: true } } },
    orderBy: [{ edition: { isDefault: "desc" } }, { createdAt: "asc" }],
  });
  const found = new Map<string, string>();
  for (const id of wanted) {
    const release = releases.find((r) => r.igdbId === aliases[id]!.igdbId && r.platform.slug === aliases[id]!.platform);
    if (release) found.set(id, release.id);
  }
  return found;
}
