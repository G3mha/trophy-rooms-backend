/**
 * Check the editions, remakes and DLC importer offline: an IGDB world from
 * scripts/fixtures/igdb/relations/ answered by a fake transport. The platform
 * games importer builds the catalog from it in trophy_test, then
 * import-game-relations.ts adds version children as Editions (physical-extras
 * ones listed instead), remakes as Games linked REMAKE_OF, remasters and ports
 * as Releases of the original (folding a remaster imported as its own Game),
 * and DLC on the Releases of its platforms. A rerun, and a rerun after a
 * crash, change nothing more.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-game-relations.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DLCType, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";
import { fakeClock, fixture } from "./lib/igdb-fake.js";
import { readReviewSheet } from "./lib/review-sheet.js";

const { setIgdbClock, setIgdbTransport } = await import("../src/lib/igdb.js");
const { seedPlatforms } = await import("./seed-platforms.js");
const { importPlatformGames } = await import("./import-platform-games.js");
const { importGameRelations } = await import("./import-game-relations.js");
const { editionName, isEmulatedReRelease, isPhysicalExtrasEdition } = await import("./lib/catalog-import.js");
const { findOrCreateDlc } = await import("./lib/dlc.js");

type FixtureGame = { id: number; name: string; platforms: number[]; game_type?: number; version_parent?: number };
const games = fixture<FixtureGame[]>("relations/games");
const releaseDates = fixture<Array<{ game: number }>>("relations/release-dates");

// Answers like IGDB: main games per platform (game_type 0, no version_parent),
// version children by parent, games and release dates by id.
function useFakeIgdb() {
  setIgdbClock(fakeClock());
  setIgdbTransport({
    fetchToken: async () => ({ access_token: "t", expires_in: 5_000_000 }),
    post: async (endpoint, body) => {
      const offset = Number(/offset (\d+)/.exec(body)?.[1] ?? 0);
      const idsIn = (field: string) =>
        new Set((new RegExp(`where ${field} = \\(([\\d,\\s]+)\\)`).exec(body)?.[1] ?? "").split(",").map(Number));
      const platform = Number(/where platforms = \((\d+)\)/.exec(body)?.[1]);
      let rows: unknown[] = [];
      if (endpoint === "games" && platform) {
        rows = games
          .filter((game) => game.platforms.includes(platform) && !game.version_parent && (game.game_type ?? 0) === 0)
          .sort((a, b) => a.name.localeCompare(b.name));
      } else if (endpoint === "games" && body.includes("version_parent = (")) {
        const parents = idsIn("version_parent");
        rows = games.filter((game) => game.version_parent !== undefined && parents.has(game.version_parent));
      } else if (endpoint === "games") {
        const ids = idsIn("id");
        rows = games.filter((game) => ids.has(game.id));
      } else if (endpoint === "release_dates") {
        const ids = idsIn("game");
        rows = releaseDates.filter((row) => ids.has(row.game));
      }
      return { status: 200, text: JSON.stringify(rows.slice(offset, offset + 500)) };
    },
  });
}

// The catalog Task 4 builds from the fixture world, plus a run on the Star
// Drift HD release
async function seedCatalog() {
  await resetDatabase();
  await seedPlatforms(prisma, true);
  await importPlatformGames(prisma, { platforms: ["ps4", "switch", "pc", "ps5", "xbox-one"], apply: true });
  const user = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-relations" } } } });
  const release = await prisma.release.findFirstOrThrow({ where: { igdbId: 5031 } });
  await prisma.run.create({ data: { userId: user.id, releaseId: release.id, status: RunStatus.PLAYING } });
}

const day = (date: Date) => date.toISOString().slice(0, 10);
const cover = (id: string) => `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg`;

// The catalog as rows that don't depend on generated ids
async function snapshot() {
  const releases = await prisma.release.findMany({
    include: { platform: true, edition: { include: { game: true } }, releaseDates: { orderBy: { region: "asc" } } },
  });
  const dlcs = await prisma.dLC.findMany({ include: { game: true, releases: { include: { platform: true, edition: true } } } });
  const relations = await prisma.gameRelation.findMany({ include: { fromGame: true, toGame: true } });
  return [
    ...releases.map((release) =>
      [
        release.edition.game.slug,
        release.edition.slug,
        release.edition.isDefault,
        release.platform.slug,
        release.igdbId,
        release.coverUrl,
        release.releaseDates.map((row) => `${row.region} ${day(row.date)}`).join(", "),
      ].join(" | ")
    ),
    ...dlcs.map((dlc) =>
      [dlc.game.slug, dlc.slug, dlc.type, dlc.releases.map((release) => `${release.edition.slug}/${release.platform.slug}`).sort().join(" ")].join(" | ")
    ),
    ...relations.map((relation) => `${relation.fromGame.slug} ${relation.kind} ${relation.toGame.slug}`),
  ].sort();
}

const editionsOf = async (slug: string) =>
  (
    await prisma.edition.findMany({
      where: { game: { slug } },
      include: { releases: { include: { platform: true } } },
      orderBy: [{ isDefault: "desc" }, { slug: "asc" }],
    })
  ).map((edition) => ({
    edition: `${edition.name}${edition.isDefault ? " (default)" : ""}`,
    releases: edition.releases.map((release) => `${release.platform.slug} #${release.igdbId}`).sort(),
  }));
const skipsOf = (result: Awaited<ReturnType<typeof importGameRelations>>, igdbId: number) =>
  result.skipped.filter((skip) => skip.igdbId === igdbId).map((skip) => skip.reason);

console.log("names");
check(
  "an edition is named by IGDB's version title, else the name past the parent's, trimmed of separators",
  [
    editionName("Hero Quest: Game of the Year Edition", "Hero Quest", "GOTY"),
    editionName("Hero Quest: Game of the Year Edition", "Hero Quest"),
    editionName("hero quest - Deluxe Edition", "Hero Quest"),
    editionName("Hero Quest (Director's Cut)", "Hero Quest"),
    editionName("Quest of Heroes", "Hero Quest"),
    editionName("Hero Questing", "Hero Quest"),
    editionName("Hero Quest", "Hero Quest"),
  ],
  ["GOTY", "Game of the Year Edition", "Deluxe Edition", "Director's Cut", "Quest of Heroes", "Hero Questing", ""]
);
const extras = (versionTitle: string) => isPhysicalExtrasEdition("Hero Quest", "Hero Quest", versionTitle);
check(
  "physical-extras editions are told from content variants",
  [
    ["Collector's Edition", "Collectors Edition", "Limited Edition", "Steelbook Edition", "Steel Book Edition", "Signature Edition", "Day One Edition", "Launch Edition"].map(extras),
    ["Game of the Year Edition", "Complete Edition", "Definitive Edition", "Deluxe Edition", "Director's Cut", "Special Edition", "Gold Edition", "Ultimate Edition"].map(extras),
    isPhysicalExtrasEdition("Limited Run Hero: Deluxe Edition", "Limited Run Hero"),
  ],
  [Array(8).fill(true), Array(8).fill(false), false]
);

console.log("import");
useFakeIgdb();
await seedCatalog();
const before = await snapshot();
const dryRun = await importGameRelations(prisma, {});
check("a dry run writes nothing", await snapshot(), before);
check("a dry run plans editions, releases and DLC", [dryRun.counts.edition, dryRun.counts.release, dryRun.counts.dlc], [3, 5, 2]);

const extrasOut = join(mkdtempSync(join(tmpdir(), "game-relations-")), "extras.csv");
const first = await importGameRelations(prisma, { apply: true, extrasOut });
check(
  "Hero Quest: one Game, Standard and Game of the Year Editions, the same-titled child under Standard, no Release where a child was cancelled or Japan-only",
  [await prisma.game.count({ where: { title: { startsWith: "Hero Quest" } } }), await editionsOf("hero-quest")],
  [
    1,
    [
      { edition: "Standard (default)", releases: ["ps4 #5001", "switch #5004"] },
      { edition: "Game of the Year Edition", releases: ["pc #5002", "ps4 #5002"] },
    ],
  ]
);
const goty = await prisma.release.findFirstOrThrow({
  where: { igdbId: 5002, platform: { slug: "ps4" } },
  include: { releaseDates: { orderBy: { region: "asc" } }, edition: true },
});
check(
  "an edition Release carries the child's cover and its ReleaseDates in every shipped region",
  [goty.edition.slug, goty.coverUrl, goty.releaseDates.map((row) => `${row.region} ${day(row.date)}`)],
  ["game-of-the-year-edition", cover("co5002"), ["NORTH_AMERICA 2019-09-01", "JAPAN 2019-10-01"]]
);
const extrasOf = (result: typeof first) => result.extras.filter((row) => row.kind === "physical-extras");
check(
  "a Collector's Edition child is no Edition; it's listed with its parent",
  [await prisma.release.count({ where: { igdbId: 5003 } }), extrasOf(first)],
  [0, [{ kind: "physical-extras", parentSlug: "hero-quest", parentIgdbId: 5001, name: "Hero Quest: Collector's Edition", igdbId: 5003 }]]
);
check(
  "an emulated re-release, a version child or a port, is no Edition and no Release; it's listed with its parent (R32)",
  [
    await prisma.release.count({ where: { igdbId: { in: [5005, 5044] } } }),
    await prisma.edition.count({ where: { slug: { in: ["arcade-archives", "aca-neo-geo-rail-rider"] } } }),
    first.extras.filter((row) => row.kind === "emulated-re-release"),
  ],
  [
    0,
    0,
    [
      { kind: "emulated-re-release", parentSlug: "rail-rider", parentIgdbId: 5040, name: "ACA Neo Geo: Rail Rider", igdbId: 5044 },
      { kind: "emulated-re-release", parentSlug: "hero-quest", parentIgdbId: 5001, name: "Hero Quest: Arcade Archives", igdbId: 5005 },
    ],
  ]
);
check(
  "the extras CSV lists both kinds for the curated data",
  readReviewSheet(extrasOut, ["kind", "parent_slug", "parent_igdb_id", "child_name", "child_igdb_id"], []).map((row) => row.values),
  [
    { kind: "emulated-re-release", parent_slug: "rail-rider", parent_igdb_id: "5040", child_name: "ACA Neo Geo: Rail Rider", child_igdb_id: "5044" },
    { kind: "physical-extras", parent_slug: "hero-quest", parent_igdb_id: "5001", child_name: "Hero Quest: Collector's Edition", child_igdb_id: "5003" },
    { kind: "emulated-re-release", parent_slug: "hero-quest", parent_igdb_id: "5001", child_name: "Hero Quest: Arcade Archives", child_igdb_id: "5005" },
  ]
);
const emulated = (name: string, versionTitle?: string) => isEmulatedReRelease(name, "Rail Rider", versionTitle);
check(
  "emulated re-releases are told by their marker, in any case, spacing or place, never by the parent's own name",
  [
    ["ACA NeoGeo: Rail Rider", "ACA Neo Geo: Rail Rider", "Rail Rider: aca neogeo", "Arcade Archives: Rail Rider", "SEGA AGES Rail Rider", "Capcom Arcade Stadium: Rail Rider"].map((name) => emulated(name)),
    emulated("Rail Rider", "Virtual Console"),
    [emulated("Rail Rider: Arcade Edition"), emulated("Rail Rider: Neo Edition"), isEmulatedReRelease("Arcade Archives Heroes: Deluxe", "Arcade Archives Heroes")],
  ],
  [Array(6).fill(true), true, [false, false, false]]
);

const castles = await prisma.game.findMany({ where: { title: "Castle Night" }, orderBy: { slug: "asc" } });
const relations = await prisma.gameRelation.findMany({ include: { fromGame: true, toGame: true } });
check(
  "a remake becomes its own Game, linked REMAKE_OF the original",
  [castles.map((game) => `${game.slug} #${game.igdbId}`), relations.map((row) => `${row.fromGame.slug} ${row.kind} ${row.toGame.slug}`)],
  [["castle-night #5010", "castle-night-1 #5011"], ["castle-night-1 REMAKE_OF castle-night"]]
);
check("a remake below the quality bar is reported, not created", skipsOf(first, 5012), ["below-quality-bar"]);
check("a remake created here gets its own editions in the same run", await editionsOf("castle-night-1"), [
  { edition: "Standard (default)", releases: ["ps5 #5011"] },
  { edition: "Deluxe Edition", releases: ["ps5 #5014"] },
]);

const remastered = await prisma.release.findFirstOrThrow({
  where: { igdbId: 5021 },
  include: { releaseDates: { orderBy: { region: "asc" } } },
});
check(
  "a remaster imported as its own Game is folded in: its Releases move under a Remastered Edition, its Game goes",
  [await editionsOf("sky-saga"), await prisma.game.count({ where: { slug: "sky-saga-remastered" } })],
  [
    [
      { edition: "Standard (default)", releases: ["ps4 #5020"] },
      { edition: "Remastered", releases: ["switch #5021"] },
    ],
    0,
  ]
);
check(
  "a folded Release keeps its dates and its own cover",
  [remastered.coverUrl, remastered.releaseDates.map((row) => `${row.region} ${day(row.date)}`)],
  [cover("co5021"), ["NORTH_AMERICA 2020-06-01", "EUROPE 2020-06-05"]]
);
check(
  "a remaster Game with a run is reported and left alone",
  [
    skipsOf(first, 5031),
    await editionsOf("star-drift"),
    await editionsOf("star-drift-hd"),
  ],
  [["has-user-or-catalog-data"], [{ edition: "Standard (default)", releases: ["ps4 #5030"] }], [{ edition: "Standard (default)", releases: ["switch #5031"] }]]
);

check(
  "an older Game IGDB lists only under a newer entry's ports is reported and stays the Game",
  [skipsOf(first, 5060), await editionsOf("moon-fall"), await editionsOf("moon-fall-ultimate")],
  [["older-than-original"], [{ edition: "Standard (default)", releases: ["ps4 #5060"] }], [{ edition: "Standard (default)", releases: ["switch #5061"] }]]
);

check(
  "ports the platform import skipped: a same-titled one under Standard, a renamed one under its own Edition",
  await editionsOf("rail-rider"),
  [
    { edition: "Standard (default)", releases: ["ps4 #5040", "switch #5041"] },
    { edition: "Express", releases: ["xbox-one #5043"] },
  ]
);
check("a port that fails the platform import's gate is reported", skipsOf(first, 5042), ["below-quality-bar"]);

const dlcs = await prisma.dLC.findMany({
  where: { game: { slug: "hero-quest" } },
  include: { releases: { include: { platform: true } } },
  orderBy: { slug: "asc" },
});
check(
  "DLC and expansions, named past the game's title, land on the Game's Releases on their platforms; standalone expansions aren't DLC",
  dlcs.map((dlc) => [dlc.name, dlc.slug, dlc.type, dlc.description, dlc.coverUrl, dlc.releases.map((release) => `${release.platform.slug} #${release.igdbId}`).sort()]),
  [
    ["Dragon Pack", "dragon-pack", "DLC", "Dragons.", cover("co5050"), ["ps4 #5001", "ps4 #5002"]],
    ["Lost Lands", "lost-lands", "EXPANSION", null, null, ["pc #5002", "ps4 #5001", "ps4 #5002"]],
  ]
);
check("no Edition includes DLC here", await prisma.edition.count({ where: { includedDlcs: { some: {} } } }), 0);

const heroQuest = await prisma.game.findUniqueOrThrow({ where: { slug: "hero-quest" } });
const again = await findOrCreateDlc(prisma, { gameId: heroQuest.id, name: "Hero Quest: Dragon Pack", type: DLCType.EXPANSION, description: "Other" });
const short = await findOrCreateDlc(prisma, { gameId: heroQuest.id, gameTitle: "Hero Quest", name: "Dragon Pack", type: DLCType.DLC });
check(
  "findOrCreateDlc returns the existing row on a second call, named with or without the game's title",
  [again.id, again.type, again.description, short.id, await prisma.dLC.count()],
  [dlcs[0]!.id, "DLC", "Dragons.", dlcs[0]!.id, 2]
);
const complete = await snapshot();

console.log("rerun");
const rerun = await importGameRelations(prisma, { apply: true });
check("a second apply creates and updates nothing", rerun.counts, {});
check("a second apply leaves the catalog as it was", await snapshot(), complete);
await prisma.edition.updateMany({ where: { slug: "game-of-the-year-edition" }, data: { name: "GOTY", slug: "goty" } });
const editionCount = await prisma.edition.count();
const renamed = await importGameRelations(prisma, { apply: true });
check(
  "after an Edition is renamed (as the curated data does), a rerun creates nothing",
  [renamed.counts, await prisma.edition.count(), await prisma.release.count({ where: { igdbId: 5002 } })],
  [{}, editionCount, 2]
);

console.log("crash and rerun");
await seedCatalog();
let transactions = 0;
const crashingDb = new Proxy(prisma, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (key === "$transaction") {
      return (...args: unknown[]) => {
        if (++transactions > 2) throw new Error("simulated crash");
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    }
    return typeof value === "function" ? value.bind(target) : value;
  },
});
const crashed = await importGameRelations(crashingDb, { apply: true }).then(
  () => "finished",
  (error: Error) => error.message
);
check("the database failing partway stops the run", [crashed, (await snapshot()).length < complete.length], ["simulated crash", true]);
await importGameRelations(prisma, { apply: true });
check("rerun after a crash ends like an uninterrupted run", await snapshot(), complete);

console.log("\ncurated removals (R33)");
// Two of the real curated data's remove entries: Assassin's Creed Odyssey on PS5 and Splinter Cell #90689 on Xbox One
const { releaseFixes } = await import("./data/curated-catalog.js");
const removal = (game: string, platform: string) => releaseFixes.find((fix) => fix.kind === "remove" && fix.game === game && fix.platform === platform)!;
const odyssey = removal("assassins-creed-odyssey", "ps5").igdbId!;
// Scoped to Standard: Days Gone runs on PS5 through backward compatibility, Days Gone Remastered is a PS5 release
const daysGone = removal("days-gone", "ps5").igdbId!;
const daysGoneRemastered = 9_000_002;
const splinter = removal("tom-clancy-s-splinter-cell", "xbox-one").igdbId!;
const ultimate = 9_000_001;
games.push(
  { id: odyssey, name: "Assassin's Creed Odyssey", slug: "assassins-creed-odyssey", game_type: 0, platforms: [48, 167], cover: { id: 2, image_id: "coodyssey" }, rating_count: 10 } as FixtureGame,
  { id: ultimate, name: "Assassin's Creed Odyssey: Ultimate Edition", game_type: 0, version_parent: odyssey, version_title: "Ultimate Edition", platforms: [48, 167] } as FixtureGame,
  { id: splinter, name: "Tom Clancy's Splinter Cell", slug: "tom-clancys-splinter-cell", game_type: 0, platforms: [49], cover: { id: 3, image_id: "cosplinter" }, rating_count: 10 } as FixtureGame,
  { id: daysGone, name: "Days Gone", slug: "days-gone", game_type: 0, platforms: [48, 167], remasters: [daysGoneRemastered], cover: { id: 4, image_id: "codaysgone" }, rating_count: 10 } as FixtureGame,
  { id: daysGoneRemastered, name: "Days Gone Remastered", slug: "days-gone-remastered", game_type: 9, platforms: [167], cover: { id: 5, image_id: "codgremaster" }, rating_count: 10 } as FixtureGame,
);
releaseDates.push(
  ...[
    [odyssey, 48],
    [odyssey, 167],
    [ultimate, 48],
    [ultimate, 167],
    [splinter, 49],
    [daysGone, 48],
    [daysGone, 167],
    [daysGoneRemastered, 167],
  ].map(([game, platform]) => ({ game: game!, platform, release_region: 2, date: 1538697600 }))
);
await resetDatabase();
await seedPlatforms(prisma, true);
await importPlatformGames(prisma, { platforms: ["ps4", "ps5", "xbox-one"], apply: true });
await importGameRelations(prisma, { apply: true });
check(
  "no import makes a Release a full remove entry names: not the platform import's create or join, nor a version child's",
  [await editionsOf("assassins-creed-odyssey"), await prisma.game.count({ where: { igdbId: splinter } })],
  [
    [
      { edition: "Standard (default)", releases: [`ps4 #${odyssey}`] },
      { edition: "Ultimate Edition", releases: [`ps4 #${ultimate}`] },
    ],
    0,
  ]
);
check("a remove entry scoped to Standard blocks only Standard's Release there, so a remaster's PS5 Release is made", await editionsOf("days-gone"), [
  { edition: "Standard (default)", releases: [`ps4 #${daysGone}`] },
  { edition: "Remastered", releases: [`ps5 #${daysGoneRemastered}`] },
]);

console.log("\ncurated physical extras (R43)");
// The curated list's Marvel Deluxe Edition is a version child, The Thing's a remaster; names the rule doesn't catch
const { physicalExtras } = await import("./data/curated-catalog.js");
const listed = (game: string) => physicalExtras.find((row) => row.game === game)!.igdbId;
const [cosmic, thing, thingRemaster] = [9_000_010, 9_000_020, 9_000_021];
games.push(
  { id: cosmic, name: "Cosmic", slug: "cosmic", game_type: 0, platforms: [167], cover: { id: 6, image_id: "cocosmic" }, rating_count: 10 } as FixtureGame,
  { id: listed("marvel-cosmic-invasion"), name: "Cosmic: Deluxe Edition", slug: "cosmic-deluxe-edition", game_type: 0, version_parent: cosmic, version_title: "Deluxe Edition", platforms: [167] } as FixtureGame,
  { id: thing, name: "Thing", slug: "thing", game_type: 0, platforms: [48], remasters: [thingRemaster, listed("the-thing-2002")], cover: { id: 7, image_id: "cothing" }, rating_count: 10 } as FixtureGame,
  { id: thingRemaster, name: "Thing: Remastered", slug: "thing-remastered", game_type: 9, platforms: [167], cover: { id: 8, image_id: "cothingr" }, rating_count: 10 } as FixtureGame,
  { id: listed("the-thing-2002"), name: "Thing: Remastered - Deluxe Edition", slug: "thing-remastered-deluxe-edition", game_type: 9, version_title: "Deluxe Edition", platforms: [167], rating_count: 10 } as FixtureGame
);
releaseDates.push(
  ...[
    [cosmic, 167],
    [listed("marvel-cosmic-invasion"), 167],
    [thingRemaster, 167],
    [listed("the-thing-2002"), 167],
    [thing, 48],
  ].map(([game, platform]) => ({ game: game!, platform, release_region: 2, date: 1538697600 }))
);
await resetDatabase();
await seedPlatforms(prisma, true);
await importPlatformGames(prisma, { platforms: ["ps4", "ps5"], apply: true });
const curatedExtras = await importGameRelations(prisma, { apply: true });
check(
  "a version child or remaster the curated data lists as physical extras is listed for a Product, never made an Edition",
  [
    await editionsOf("cosmic"),
    await editionsOf("thing"),
    curatedExtras.extras.filter((row) => row.kind === "physical-extras" && [cosmic, thing].includes(row.parentIgdbId)).map((row) => row.igdbId),
  ],
  [
    [{ edition: "Standard (default)", releases: [`ps5 #${cosmic}`] }],
    [
      { edition: "Standard (default)", releases: [`ps4 #${thing}`] },
      { edition: "Remastered", releases: [`ps5 #${thingRemaster}`] },
    ],
    [listed("marvel-cosmic-invasion"), listed("the-thing-2002")],
  ]
);

console.log("\nexpanded games and PlayStation VR");
const [mvc3, umvc3, fifa14, fifa14NextGen, arkhamVr, beatSaber, mvc3Own, mvc3Collector] = [9_000_030, 9_000_031, 9_000_032, 9_000_033, 9_000_034, 9_000_035, 9_000_036, 9_000_037];
// Real IGDB ids: the curated data makes Pokémon Crystal a Game of its own
const [silver, crystal] = [1513, 1514];
const art = (id: number) => ({ id, image_id: `co${id}` });
games.push(
  { id: silver, name: "Pokémon Silver Version", slug: "pokemon-silver-version", game_type: 0, platforms: [22], expanded_games: [crystal], cover: art(silver), rating_count: 10 } as FixtureGame,
  { id: crystal, name: "Pokémon Crystal Version", slug: "pokemon-crystal-version", game_type: 10, platforms: [22], cover: art(crystal), rating_count: 10 } as FixtureGame,
  { id: mvc3, name: "Marvel vs. Capcom 3: Fate of Two Worlds", slug: "marvel-vs-capcom-3", game_type: 0, platforms: [9], expanded_games: [umvc3, mvc3Own, mvc3Collector], cover: art(mvc3), rating_count: 10 } as FixtureGame,
  { id: mvc3Collector, name: "Marvel vs. Capcom 3: Fate of Two Worlds - Collector's Edition", game_type: 10, platforms: [9], cover: art(mvc3Collector), rating_count: 10 } as FixtureGame,
  // IGDB calls it a main game too, so the platform import makes it a Game of its own
  { id: mvc3Own, name: "Marvel vs. Capcom 3: Heroes Edition", slug: "mvc3-heroes-edition", game_type: 0, platforms: [9], cover: art(mvc3Own), rating_count: 10 } as FixtureGame,
  { id: umvc3, name: "Ultimate Marvel vs. Capcom 3", slug: "ultimate-marvel-vs-capcom-3", game_type: 10, platforms: [9, 48], cover: art(umvc3), rating_count: 10 } as FixtureGame,
  { id: fifa14, name: "FIFA 14", slug: "fifa-14", game_type: 0, platforms: [9], expanded_games: [fifa14NextGen], cover: art(fifa14), rating_count: 10 } as FixtureGame,
  { id: fifa14NextGen, name: "FIFA 14", slug: "fifa-14--1", game_type: 10, platforms: [48], cover: art(fifa14NextGen), rating_count: 10 } as FixtureGame,
  { id: arkhamVr, name: "Batman: Arkham VR", slug: "batman-arkham-vr", game_type: 0, platforms: [165, 6], cover: art(arkhamVr), rating_count: 30 } as FixtureGame,
  { id: beatSaber, name: "Beat Saber", slug: "beat-saber", game_type: 0, platforms: [165, 390], cover: art(beatSaber), rating_count: 10 } as FixtureGame
);
releaseDates.push(
  ...[
    [silver, 22],
    [crystal, 22],
    [mvc3, 9],
    [mvc3Own, 9],
    [mvc3Collector, 9],
    [umvc3, 9],
    [umvc3, 48],
    [fifa14, 9],
    [fifa14NextGen, 48],
    [arkhamVr, 165],
    [arkhamVr, 6],
    [beatSaber, 165],
    [beatSaber, 390],
  ].map(([game, platform]) => ({ game: game!, platform, release_region: 2, date: 1538697600 }))
);
await resetDatabase();
await seedPlatforms(prisma, true);
await importPlatformGames(prisma, { platforms: ["game-boy-color", "ps3", "ps4", "ps5", "pc"], apply: true });
const expanded = await importGameRelations(prisma, { apply: true });
check("an expanded game named like physical extras is listed for a Product, never made an Edition", expanded.extras.filter((row) => row.kind === "physical-extras" && row.parentIgdbId === mvc3).map((row) => row.igdbId), [mvc3Collector]);
check("an expanded game is an Edition of its Game, named past the original's, with a Release where it shipped", await editionsOf("marvel-vs-capcom-3"), [
  { edition: "Standard (default)", releases: [`ps3 #${mvc3}`] },
  { edition: "Ultimate Marvel vs. Capcom 3", releases: [`ps3 #${umvc3}`, `ps4 #${umvc3}`] },
]);
check("an expanded game the catalog has as its own Game stays its own Game", await editionsOf("mvc3-heroes-edition"), [
  { edition: "Standard (default)", releases: [`ps3 #${mvc3Own}`] },
]);
check("an expanded game the curated data makes a Game of its own is left to it, never made an Edition first", await editionsOf("pokemon-silver-version"), [
  { edition: "Standard (default)", releases: [`game-boy-color #${silver}`] },
]);
check("an expanded game with the original's name is a Release of the default Edition", await editionsOf("fifa-14"), [
  { edition: "Standard (default)", releases: [`ps3 #${fifa14}`, `ps4 #${fifa14NextGen}`] },
]);
check("a PlayStation VR game is a PS4 game and a PlayStation VR2 game a PS5 game", [await editionsOf("batman-arkham-vr"), await editionsOf("beat-saber")], [
  [{ edition: "Standard (default)", releases: [`pc #${arkhamVr}`, `ps4 #${arkhamVr}`] }],
  [{ edition: "Standard (default)", releases: [`ps4 #${beatSaber}`, `ps5 #${beatSaber}`] }],
]);

setIgdbTransport(null);
setIgdbClock(null);
await finish();
