/**
 * Check the catalog read API: game(slug) nesting editions and releases,
 * games(search, platformSlug) through trigram, LIKE and the normalized
 * searchTitle, release(id).gatingAchievementSets against gatingSetsWhere,
 * and platforms.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   npx tsx scripts/verify-catalog.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, Region } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

const { gatingSetsWhere } = await import("../src/lib/trophies.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");

await resetDatabase();

const title = "The Legend of Zelda: Ocarina of Time";
const game = await prisma.game.create({
  data: { title, slug: "ocarina-of-time", searchTitle: normalizeForSearch(title), developer: "Nintendo EAD" },
});
await prisma.game.create({
  data: { title: "Super Mario 64", slug: "super-mario-64", searchTitle: normalizeForSearch("Super Mario 64") },
});

const n64 = await prisma.platform.create({ data: { name: "Nintendo 64", slug: "n64" } });
const gc = await prisma.platform.create({ data: { name: "GameCube", slug: "gamecube" } });
const switchP = await prisma.platform.create({ data: { name: "Nintendo Switch", slug: "switch", kind: "HYBRID" } });
const deck = await prisma.platform.create({
  data: { name: "Steam Deck", slug: "steam-deck", kind: "HANDHELD", hasReleases: false },
});
await prisma.platformCompatibility.create({
  data: { deviceId: switchP.id, playsId: n64.id, method: "OFFICIAL_EMULATION", note: "Nintendo Switch Online" },
});

const standard = await prisma.edition.create({
  data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true },
});
const masterQuest = await prisma.edition.create({
  data: { gameId: game.id, name: "Master Quest", slug: "master-quest" },
});
const dlc = await prisma.dLC.create({ data: { gameId: game.id, name: "Bonus Quest", slug: "bonus-quest" } });
await prisma.edition.update({ where: { id: masterQuest.id }, data: { includedDlcs: { connect: { id: dlc.id } } } });

const rN64 = await prisma.release.create({ data: { editionId: standard.id, platformId: n64.id, coverUrl: "https://x/n64.jpg" } });
const rSwitch = await prisma.release.create({ data: { editionId: standard.id, platformId: switchP.id } });
const rGC = await prisma.release.create({ data: { editionId: masterQuest.id, platformId: gc.id } });
await prisma.releaseDate.create({
  data: { releaseId: rN64.id, region: Region.NORTH_AMERICA, date: new Date("1998-11-23T00:00:00Z") },
});

const makeSet = (name: string, data: Record<string, unknown> = {}, releaseIds = [rN64.id, rGC.id]) =>
  prisma.achievementSet.create({
    data: {
      title: name,
      gameId: game.id,
      releases: { connect: releaseIds.map((id) => ({ id })) },
      ...data,
    },
  });
const official = await makeSet("Official");
await makeSet("Restating", { countsTowardTrophy: false });
await makeSet("Private custom", { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE });
const dlcSet = await makeSet("Bonus Quest list", { dlcId: dlc.id });
await prisma.achievement.create({ data: { title: "Beat the game", achievementSetId: official.id } });

console.log("game(slug)");
const g = await run<{
  game: {
    title: string;
    developer: string;
    editions: { slug: string; isDefault: boolean; includedDlcs: { slug: string }[]; releases: { platform: { slug: string } }[] }[];
    releases: { id: string }[];
    dlcs: { slug: string }[];
  };
}>(null, `{ game(slug: "ocarina-of-time") { title developer
  editions { slug isDefault includedDlcs { slug } releases { platform { slug } } }
  releases { id } dlcs { slug } } }`);
check("game fields", [g.game.title, g.game.developer], [title, "Nintendo EAD"]);
check(
  "editions nest their releases, default edition first",
  g.game.editions.map((e) => [e.slug, e.isDefault, e.includedDlcs.map((d) => d.slug), e.releases.map((r) => r.platform.slug).sort()]),
  [
    ["standard", true, [], ["n64", "switch"]],
    ["master-quest", false, ["bonus-quest"], ["gamecube"]],
  ]
);
check("game.releases spans editions", g.game.releases.map((r) => r.id).sort(), [rN64.id, rSwitch.id, rGC.id].sort());
check("game.dlcs", g.game.dlcs, [{ slug: "bonus-quest" }]);
check("unknown slug is null", (await run<{ game: null }>(null, `{ game(slug: "nope") { id } }`)).game, null);

console.log("games(search)");
const found = async (search: string, platformSlug?: string) =>
  (
    await run<{ games: { edges: { node: { slug: string } }[]; totalCount: number } }>(
      null,
      `query($search: String, $platformSlug: String) { games(search: $search, platformSlug: $platformSlug, first: 10) { totalCount edges { node { slug } } } }`,
      { search, platformSlug }
    )
  ).games;
check("trigram or LIKE: ocarina", (await found("ocarina")).edges.map((e) => e.node.slug), ["ocarina-of-time"]);
check("normalized searchTitle: ocarinaoftime", (await found("ocarinaoftime")).edges.map((e) => e.node.slug), ["ocarina-of-time"]);
check("totalCount counts matches", (await found("ocarina")).totalCount, 1);
check("platform filter hits a game with a release there", (await found("ocarina", "gamecube")).edges.length, 1);
check("platform filter excludes others", (await found("ocarina", "steam-deck")).edges.length, 0);
check("platform alone lists the game", (await found(null as unknown as string, "n64")).edges.map((e) => e.node.slug), ["ocarina-of-time"]);
check("no filter lists both", (await found(null as unknown as string)).totalCount, 2);

console.log("release(id)");
const r = await run<{
  release: {
    edition: { name: string };
    platform: { slug: string };
    cover: string | null;
    releaseDates: { region: string; date: string }[];
    achievementSets: { title: string }[];
    gatingAchievementSets: { id: string }[];
  };
}>(null, `query($id: ID!) { release(id: $id) { edition { name } platform { slug } cover releaseDates { region date }
  achievementSets { title } gatingAchievementSets { id } } }`, { id: rN64.id });
check("release edition and platform", [r.release.edition.name, r.release.platform.slug], ["Standard", "n64"]);
check("release cover", r.release.cover, "https://x/n64.jpg");
check("release dates", r.release.releaseDates.map((d) => d.region), ["NORTH_AMERICA"]);
check("private custom sets stay hidden", r.release.achievementSets.map((s) => s.title).sort(), ["Bonus Quest list", "Official", "Restating"]);
const expected = (await prisma.achievementSet.findMany({ where: gatingSetsWhere(rN64.id) })).map((s) => s.id).sort();
check("gating sets match gatingSetsWhere", r.release.gatingAchievementSets.map((s) => s.id).sort(), expected);
check("standard release skips the DLC list", expected, [official.id]);
const mq = await run<{ release: { gatingAchievementSets: { id: string }[] } }>(
  null,
  `query($id: ID!) { release(id: $id) { gatingAchievementSets { id } } }`,
  { id: rGC.id }
);
check("edition with the DLC gates on its list", mq.release.gatingAchievementSets.map((s) => s.id).sort(), [official.id, dlcSet.id].sort());

console.log("platforms");
const p = await run<{ platforms: { slug: string; hasReleases: boolean; compatibleWith: { platform: { slug: string }; method: string; note: string }[] }[] }>(
  null,
  `{ platforms { slug hasReleases compatibleWith { platform { slug } method note } } }`
);
check("platforms sorted by name", p.platforms.map((x) => x.slug), ["gamecube", "n64", "switch", "steam-deck"]);
check(
  "compatibleWith",
  p.platforms.find((x) => x.slug === "switch")?.compatibleWith,
  [{ platform: { slug: "n64" }, method: "OFFICIAL_EMULATION", note: "Nintendo Switch Online" }]
);
check("hasReleases false for a device", p.platforms.find((x) => x.slug === deck.slug)?.hasReleases, false);

await finish();
