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

type Candidate = { game: unknown; releases: Array<{ id: string; slug: string; isDefault: boolean; createdAt: Date }> };

/**
 * Walks the title's platforms in order. On the first one any candidate Game
 * has a release on, exactly one Game must be there, or it's ambiguous. Its
 * default Edition's release wins, then the oldest.
 */
function pick(candidates: Candidate[], platforms: string[]): string | "AMBIGUOUS" | null {
  for (const slug of platforms) {
    const here = candidates.filter((candidate) => candidate.releases.some((release) => release.slug === slug));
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

/**
 * Title ID → release ID. `platforms` are candidate slugs in order. The name
 * is tried as it is, then without a platform tag; a name that's ambiguous as
 * it is stays unmatched.
 */
export async function matchTitles(
  db: PrismaClient,
  titles: Array<{ id: string; name: string; platforms: string[] }>
): Promise<Map<string, string>> {
  const keys = [...new Set(titles.flatMap((title) => titleKeys(title.name)).filter(Boolean))];
  const slugs = [...new Set(titles.flatMap((title) => title.platforms))];
  const games = await db.game.findMany({
    where: { searchTitle: { in: keys } },
    select: {
      id: true,
      searchTitle: true,
      editions: {
        select: {
          isDefault: true,
          releases: {
            where: { platform: { slug: { in: slugs } } },
            select: { id: true, createdAt: true, platform: { select: { slug: true } } },
          },
        },
      },
    },
  });
  const byKey = new Map<string, Candidate[]>();
  for (const game of games) {
    const candidate: Candidate = {
      game: game.id,
      releases: game.editions.flatMap((edition) =>
        edition.releases.map((release) => ({ id: release.id, slug: release.platform.slug, isDefault: edition.isDefault, createdAt: release.createdAt }))
      ),
    };
    byKey.set(game.searchTitle!, [...(byKey.get(game.searchTitle!) ?? []), candidate]);
  }

  const matched = new Map<string, string>();
  for (const title of titles) {
    for (const key of titleKeys(title.name)) {
      const found = pick(byKey.get(key) ?? [], title.platforms);
      if (found === "AMBIGUOUS") break;
      if (found) {
        matched.set(title.id, found);
        break;
      }
    }
  }
  return matched;
}
