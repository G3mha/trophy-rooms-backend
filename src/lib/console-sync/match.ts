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

/**
 * Title ID → release ID. `platforms` are candidate slugs in order: the
 * first one the Game has a release on wins, the default Edition's release
 * first, then the oldest.
 */
export async function matchTitles(
  db: PrismaClient,
  titles: Array<{ id: string; name: string; platforms: string[] }>
): Promise<Map<string, string>> {
  const keys = [...new Set(titles.map((title) => normalizeForSearch(title.name)).filter(Boolean))];
  const slugs = [...new Set(titles.flatMap((title) => title.platforms))];
  const games = await db.game.findMany({
    where: { searchTitle: { in: keys } },
    select: {
      searchTitle: true,
      editions: {
        select: {
          releases: {
            where: { platform: { slug: { in: slugs } } },
            select: { id: true, createdAt: true, platform: { select: { slug: true } } },
          },
          isDefault: true,
        },
      },
    },
  });
  const byKey = new Map<string, typeof games>();
  for (const game of games) byKey.set(game.searchTitle!, [...(byKey.get(game.searchTitle!) ?? []), game]);

  const matched = new Map<string, string>();
  for (const title of titles) {
    const candidates = byKey.get(normalizeForSearch(title.name)) ?? [];
    const releases = candidates.flatMap((game) =>
      game.editions.flatMap((edition) => edition.releases.map((release) => ({ ...release, game, isDefault: edition.isDefault })))
    );
    const onPlatforms = releases.filter((release) => title.platforms.includes(release.platform.slug));
    if (new Set(onPlatforms.map((release) => release.game)).size !== 1) continue;
    const rank = (slug: string) => title.platforms.indexOf(slug);
    const [best] = onPlatforms.sort(
      (a, b) =>
        rank(a.platform.slug) - rank(b.platform.slug) ||
        Number(b.isDefault) - Number(a.isDefault) ||
        a.createdAt.getTime() - b.createdAt.getTime()
    );
    if (best) matched.set(title.id, best.id);
  }
  return matched;
}
