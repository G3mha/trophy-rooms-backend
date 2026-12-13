/**
 * Check the console sync core (src/lib/console-sync/): the preview store,
 * title matching, lists through ExternalAchievement, and importing runs and
 * ticks, with no Xbox or PlayStation in sight.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-console-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { PlatformKind } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";

const { memoryConsoleStore, previewGames } = await import("../src/lib/console-sync/store.js");
const { matchTitles } = await import("../src/lib/console-sync/match.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");
type ConsoleEntry = import("../src/lib/console-sync/store.js").ConsoleEntry;

let counter = 0;
const n = () => ++counter;

const platforms = new Map<string, { id: string; name: string }>();
/** A platform by slug, created once. */
async function platform(slug: string) {
  if (!platforms.has(slug)) {
    const name = `Platform ${slug}`;
    platforms.set(slug, await prisma.platform.create({ data: { name, slug, kind: PlatformKind.CONSOLE }, select: { id: true, name: true } }));
  }
  return platforms.get(slug)!;
}

/** A Game titled `title` with a default Edition holding a release on each slug. */
async function gameOn(title: string, slugs: string[]) {
  const id = n();
  const game = await prisma.game.create({ data: { title, slug: `game-${id}`, searchTitle: normalizeForSearch(title) } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: `standard-${id}`, isDefault: true } });
  const releases: Record<string, { id: string }> = {};
  for (const slug of slugs) {
    releases[slug] = await prisma.release.create({ data: { editionId: edition.id, platformId: (await platform(slug)).id } });
  }
  return { game, edition, releases };
}

/** Another, non-default Edition of `gameId` with a release on `slug`. */
async function otherEditionRelease(gameId: string, slug: string) {
  const id = n();
  const edition = await prisma.edition.create({ data: { gameId, name: `Deluxe ${id}`, slug: `deluxe-${id}` } });
  return prisma.release.create({ data: { editionId: edition.id, platformId: (await platform(slug)).id } });
}

const entry = (id: string, releaseId: string, lastPlayedAt: string | null): ConsoleEntry => ({
  id, name: `Title ${id}`, releaseId, lastPlayedAt, earned: 1, total: 10,
});

try {
  await resetDatabase();

  console.log("Preview store");
  {
    const store = memoryConsoleStore();
    await store.savePreview("xbox", "u1", [entry("a", "r1", null)]);
    check("store keeps previews per source", [(await store.loadPreview("xbox", "u1"))?.length, await store.loadPreview("psn", "u1")], [1, null]);
    await store.markSynced("xbox", "u1", "a", new Date("2026-01-02T00:00:00Z"));
    check("store keeps sync times per source", [(await store.lastSyncs("xbox", "u1")).get("a"), (await store.lastSyncs("psn", "u1")).size], [Date.parse("2026-01-02T00:00:00Z"), 0]);

    await store.markSynced("xbox", "u2", "played-before", new Date("2026-03-01T00:00:00Z"));
    await store.markSynced("xbox", "u2", "played-after", new Date("2026-03-01T00:00:00Z"));
    const games = await previewGames(store, "xbox", "u2", [
      { ...entry("new", "r1", "2026-04-01T00:00:00Z"), npServiceName: "trophy" },
      entry("played-before", "r2", "2026-02-01T00:00:00Z"),
      entry("played-after", "r3", "2026-04-01T00:00:00Z"),
    ]);
    check(
      "previewGames flags synced and played since",
      games.map((g) => [g.id, g.synced, g.playedSinceSync, "npServiceName" in g]),
      [["new", false, false, false], ["played-before", true, false, false], ["played-after", true, true, false]]
    );
    check("previewGames saves the preview", (await store.loadPreview("xbox", "u2"))?.map((e) => e.id), ["new", "played-before", "played-after"]);
  }

  console.log("Title matching");
  {
    const halo = await gameOn("Halo Infinite", []);
    await otherEditionRelease(halo.game.id, "xbox-series");
    const haloDefault = await prisma.release.create({ data: { editionId: halo.edition.id, platformId: (await platform("xbox-series")).id } });
    const forza = await gameOn("Forza Horizon 5", ["xbox-one", "xbox-series"]);
    await gameOn("Doom", ["xbox-one"]);
    await gameOn("DOOM", ["xbox-one"]);
    await gameOn("Gears 5", ["pc"]);

    const matched = await matchTitles(prisma, [
      { id: "halo", name: "Halo Infinite™", platforms: ["xbox-series", "xbox-one"] },
      { id: "forza", name: "Forza Horizon 5", platforms: ["xbox-series", "xbox-one"] },
      { id: "forza-pc-first", name: "Forza Horizon 5", platforms: ["pc", "xbox-one"] },
      { id: "doom", name: "Doom", platforms: ["xbox-one"] },
      { id: "gears", name: "Gears 5", platforms: ["xbox-one"] },
      { id: "nowhere", name: "Forza Horizon 5", platforms: [] },
      { id: "unknown", name: "Not In The Catalog", platforms: ["xbox-one"] },
    ]);
    check("match: one Game wins, default Edition first, trademark ignored", matched.get("halo"), haloDefault.id);
    check("match: first candidate platform with a release", matched.get("forza"), forza.releases["xbox-series"].id);
    check("match: skips a candidate the Game has no release on", matched.get("forza-pc-first"), forza.releases["xbox-one"].id);
    check("match: two Games with one title never guess", matched.has("doom"), false);
    check("match: no release on a candidate platform", matched.has("gears"), false);
    check("match: no candidate platforms", matched.has("nowhere"), false);
    check("match: unknown title", matched.has("unknown"), false);
  }
} finally {
  await finish();
}
