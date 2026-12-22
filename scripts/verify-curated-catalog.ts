/**
 * Check apply-curated-catalog.ts offline: a small catalog written into
 * trophy_test, a fixture curated catalog with an entry of each kind, a Switch
 * 2 plan CSV like import-platform-games.ts writes, and IGDB answered by a fake
 * transport. Also checks that the real scripts/data/curated-catalog.ts is
 * valid and that every one of its entries gets a status against a catalog
 * with only platforms.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-curated-catalog.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DLCType, GameRelationKind, Region, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";
import { fakeClock } from "./lib/igdb-fake.js";
import { normalizeForSearch } from "../src/lib/normalize-search.js";

const { setIgdbClock, setIgdbTransport } = await import("../src/lib/igdb.js");
const { seedPlatforms } = await import("./seed-platforms.js");
const { applyCuratedCatalog, validateCatalog } = await import("./apply-curated-catalog.js");
const { foldInto } = await import("./import-game-relations.js");
const real = await import("./data/curated-catalog.js");
type Catalog = import("./data/curated-catalog.js").CuratedCatalog;

const cover = (id: string) => `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg`;
const day = (date: Date) => date.toISOString().slice(0, 10);

// IGDB games by slug, as apply-curated-catalog.ts asks for them
const IGDB_GAMES = [
  {
    id: 9300,
    slug: "star-drift",
    summary: "Drift between stars.",
    cover: { image_id: "costar" },
    involved_companies: [
      { company: { id: 1, name: "Drift Works" }, developer: true },
      { company: { id: 2, name: "Star Pub" }, publisher: true },
    ],
    genres: [{ name: "Racing" }, { name: "Arcade" }],
  },
  { id: 9301, slug: "hero-quest-complete", cover: { image_id: "cocomplete" } },
  // Compilations' own IGDB entries
  { id: 9910, slug: "trio-collection", cover: { image_id: "cotrio" } },
  { id: 9930, slug: "retro-pack", first_release_date: 1580601600 },
  { id: 9920, slug: "kept-pack" },
  { id: 9940, slug: "lost-original-pack" },
];
const igdbCalls: string[] = [];
setIgdbClock(fakeClock());
setIgdbTransport({
  fetchToken: async () => ({ access_token: "t", expires_in: 5_000_000 }),
  post: async (endpoint, body) => {
    igdbCalls.push(endpoint);
    const slugs = new Set([...(/where slug = \(([^)]*)\)/.exec(body)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((match) => match[1]));
    const ids = new Set((/where id = \(([^)]*)\)/.exec(body)?.[1] ?? "").split(",").filter(Boolean).map(Number));
    const rows = endpoint === "games" ? IGDB_GAMES.filter((game) => slugs.has(game.slug) || ids.has(game.id)) : [];
    return { status: 200, text: JSON.stringify(rows) };
  },
});

const platform = async (slug: string) => (await prisma.platform.findUniqueOrThrow({ where: { slug } })).id;
const release = async (editionId: string, slug: string, igdbId: number | null, dates: Array<[Region, string]> = []) =>
  prisma.release.create({
    data: {
      editionId,
      platformId: await platform(slug),
      igdbId,
      releaseDates: { create: dates.map(([region, date]) => ({ region, date: new Date(`${date}T00:00:00Z`) })) },
    },
  });
const game = (slug: string, title: string, igdbId: number, first?: string) =>
  prisma.game.create({
    data: {
      slug,
      title,
      igdbId,
      firstReleaseDate: first ? new Date(`${first}T00:00:00Z`) : null,
      editions: { create: { name: "Standard", slug: "standard", isDefault: true } },
    },
    include: { editions: true },
  });

// What the platform import and import-game-relations.ts would have left
async function seedCatalog() {
  await resetDatabase();
  await seedPlatforms(prisma, true);
  const user = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-curated" } } } });

  const hero = await game("hero-quest", "Hero Quest", 9001);
  const standard = hero.editions[0]!.id;
  await release(standard, "ps4", 9001, [[Region.NORTH_AMERICA, "2019-01-01"], [Region.EUROPE, "2019-01-04"]]);
  await release(standard, "switch", 9001, [[Region.NORTH_AMERICA, "2019-03-01"]]);
  await release(standard, "ps5", 9001);
  const played = await release(standard, "xbox-series", 9001);
  await prisma.run.create({ data: { userId: user.id, releaseId: played.id, status: RunStatus.PLAYING } });
  // Editions named by IGDB's version titles
  const goty = await prisma.edition.create({ data: { gameId: hero.id, name: "GOTY", slug: "goty" } });
  await release(goty.id, "pc", 9002);
  const remaster = await prisma.edition.create({ data: { gameId: hero.id, name: "Remaster", slug: "remaster" } });
  await release(remaster.id, "xbox-one", 9003);
  await prisma.dLC.create({ data: { gameId: hero.id, name: "Dragon Pack", slug: "dragon-pack", type: DLCType.EXPANSION } });

  const moon = await game("moon-fall", "Moon Fall", 9200);
  await release(moon.editions[0]!.id, "ps5", 9200, [[Region.NORTH_AMERICA, "2023-05-30"]]);
  for (const [slug, title, igdbId] of [
    ["sky-saga", "Sky Saga", 9100],
    ["cave-x", "Cave X", 9400],
    ["rail-rider", "Rail Rider", 9500],
  ] as const) {
    const switchGame = await game(slug, title, igdbId);
    await release(switchGame.editions[0]!.id, "switch", igdbId);
  }
  // import-game-relations.ts made its Switch 2 Release from an IGDB version child
  const dust = await game("star-dust", "Star Dust", 9700);
  await release(dust.editions[0]!.id, "switch", 9700);
  const dustS2 = await prisma.edition.create({ data: { gameId: dust.id, name: "Switch 2 Edition", slug: "switch-2-edition" } });
  await release(dustS2.id, "switch-2", 9701);
  // The import joined Duo on Switch 2 under Standard and made the Ultimate Edition's Switch 2 Release too
  const duo = await game("duo", "Duo", 9800);
  await release(duo.editions[0]!.id, "switch-2", 9800);
  const ultimate = await prisma.edition.create({ data: { gameId: duo.id, name: "Ultimate Edition", slug: "ultimate-edition" } });
  await release(ultimate.id, "switch-2", 9801);
  // The import kept a Deluxe port apart from its game
  const deluxe = await game("hero-quest-deluxe", "Hero Quest: Deluxe", 9010);
  await release(deluxe.editions[0]!.id, "switch", 9010);

  // An old family slug with a collision suffix that names another game in this catalog
  const twinOld = await game("twin-1", "Twin (1990)", 9600);
  await release(twinOld.editions[0]!.id, "nes", 9600);
  const twin = await game("twin-2", "Twin", 9601);
  await release(twin.editions[0]!.id, "ps4", 9601);
  // A store-evidence move whose game the import has on neither platform
  const kukoo = await game("kukoo", "Kukoo", 9650);
  await release(kukoo.editions[0]!.id, "switch", 9650);
  // One game IGDB lists as three, and a source older than its target
  const accident = await game("accident", "Accident", 9960, "2022-09-16");
  await release(accident.editions[0]!.id, "switch", 9960);
  const accidentPorts = await game("accident-1", "Accident", 9961, "2022-12-09");
  await release(accidentPorts.editions[0]!.id, "ps4", 9961);
  await release(accidentPorts.editions[0]!.id, "xbox-one", 9961);
  const remix = await game("accident-remix", "Accident: Remix", 9962, "2023-01-01");
  await release(remix.editions[0]!.id, "pc", 9962);
  await game("old-timer", "Old Timer", 9970, "2010-01-01");
  await game("old-timer-1", "Old Timer", 9971, "2005-01-01");
  // A remake import-game-relations.ts linked REMAKE_OF its original
  const dreamIsle = await game("dream-isle", "Dream Isle", 9720, "1993-06-06");
  const dreamRemake = await game("dream-isle-1", "Dream Isle", 9721, "2019-09-20");
  await prisma.gameRelation.create({ data: { fromGameId: dreamRemake.id, toGameId: dreamIsle.id, kind: GameRelationKind.REMAKE_OF } });
  // A remake pair import-game-relations.ts didn't link
  await game("lost-tale", "Lost Tale", 9740, "1994-01-01");
  await game("lost-tale-1", "Lost Tale", 9741, "2022-01-01");
  // The import kept an IGDB entry as its own Game under another title
  const legends = await game("quest-legends", "Quest Legends", 9020);
  await release(legends.editions[0]!.id, "pc", 9020);
  // The import already made the Switch 2 Release of a reviewed row the plan doesn't name
  const kart = await game("kart", "Kart", 9730);
  await release(kart.editions[0]!.id, "switch-2", 9730);
  // IGDB's regional dates on two Releases
  const regio = await game("regio", "Regio", 9680);
  await release(regio.editions[0]!.id, "switch", 9680, [[Region.JAPAN, "2020-01-01"], [Region.EUROPE, "2020-02-02"]]);
  await release(regio.editions[0]!.id, "ps4", 9680, [[Region.NORTH_AMERICA, "2020-03-03"], [Region.EUROPE, "2020-03-10"]]);

  // Compilation members: one with its Switch Release, one whose Switch Release the import kept as its own Game (a
  // piece), one with no Switch Release; the compilation itself imported as a Game; emulated originals
  const trioA = await game("trio-a", "Trio A", 9900);
  await release(trioA.editions[0]!.id, "switch", 9900, [[Region.NORTH_AMERICA, "2019-03-01"]]);
  const trioB = await game("trio-b", "Trio B", 9901, "2001-01-01");
  await release(trioB.editions[0]!.id, "nes", 9901);
  const trioPiece = await game("trio-b-1", "Trio B", 9905, "2021-05-05");
  await release(trioPiece.editions[0]!.id, "switch", 9905, [[Region.WORLDWIDE, "2021-05-05"]]);
  const trioC = await game("trio-c", "Trio C", 9902);
  await release(trioC.editions[0]!.id, "ps4", 9902);
  const trio = await game("trio-collection", "Trio Collection", 9910);
  await release(trio.editions[0]!.id, "switch", 9910);
  const retroHero = await game("retro-hero", "Retro Hero", 9931);
  await release(retroHero.editions[0]!.id, "nes", 9931);
  const retroHero2 = await game("retro-hero-2", "Retro Hero 2", 9932);
  await release(retroHero2.editions[0]!.id, "snes", 9932);
  // A compilation imported as a Game that someone has played
  const kept = await game("kept-pack", "Kept Pack", 9920);
  const keptRelease = await release(kept.editions[0]!.id, "switch", 9920);
  await prisma.run.create({ data: { userId: user.id, releaseId: keptRelease.id, status: RunStatus.PLAYING } });
  // A compilation imported as a Game whose Product can't be built
  await game("lost-original-pack", "Lost Original Pack", 9940);
}

const fixtureCatalog: Catalog = {
  games: [
    { game: "star-drift", title: "Star Drift", igdbSlug: "star-drift", releases: [{ platform: "steam", date: "2020-02-02" }, { platform: "switch", date: "2021-03-03" }] },
    { game: "ghost-game", igdbId: 9999, note: "no title or release to create it from" },
    // pc is under the Game of the Year Edition: no Standard Release is added
    { game: "hero-quest", firstReleaseDate: "2018-12-31", releases: [{ platform: "pc" }] },
    // twin-1 is another game now; the IGDB id finds twin-2
    { game: "twin-1", igdbId: 9601, firstReleaseDate: "2001-01-01" },
  ],
  merges: [
    { game: "accident", title: "Accident", target: 9960, sources: [9961, 9962, 9963], note: "Switch, PS4 and Xbox One, PC" },
    { game: "old-timer", title: "Old Timer", target: 9970, sources: [9971], note: "older source" },
    { game: "missing", title: "Missing", target: 9990, sources: [9991], note: "no target" },
    { game: "dream-isle", title: "Dream Isle", target: 9720, sources: [9721], note: "the 2019 remake" },
  ],
  relations: [
    { game: "lost-tale-1", igdbId: 9741, kind: "REMAKE_OF", of: { game: "lost-tale", igdbId: 9740 }, note: "the 2022 remake" },
    { game: "dream-isle-1", igdbId: 9721, kind: "REMAKE_OF", of: { game: "dream-isle" }, note: "linked by the import already" },
    { game: "no-remake", kind: "REMAKE_OF", of: { game: "lost-tale" }, note: "no such game" },
    // The accident merge folded accident-1 into accident
    { game: "accident-1", igdbId: 9961, kind: "REMAKE_OF", of: { game: "accident", igdbId: 9960 }, note: "folded" },
  ],
  dlcs: [{ game: "hero-quest", name: "Hero Quest: Lost Lands", type: DLCType.EXPANSION }],
  editions: [
    { game: "hero-quest", name: "Game of the Year Edition", aliases: ["GOTY"], includedDlcs: ["Dragon Pack", "Lost Lands", "Sky Pack"], releases: [{ platform: "pc" }] },
    { game: "hero-quest", name: "Remastered", releases: [{ platform: "xbox-one", igdbId: 9003, date: "2020-06-01" }] },
    {
      game: "hero-quest",
      name: "Complete Edition",
      cover: { igdbSlugs: ["hero-quest-missing", "hero-quest-complete"] },
      releases: [{ platform: "switch", moveFrom: "Standard", date: "2019-03-01" }, { platform: "ps4", date: "2020-01-01" }],
    },
    { game: "hero-quest", name: "Standard", releases: [{ platform: "ps4", date: "2019-01-15" }] },
    { game: "no-such-game", name: "Deluxe", releases: [{ platform: "switch" }] },
    { game: "duo", name: "Ultimate Edition", releases: [{ platform: "switch-2", moveFrom: "Standard" }] },
    { game: "hero-quest", name: "Deluxe", releases: [{ platform: "switch" }] },
    { game: "hero-quest", name: "Legends Edition", releases: [{ platform: "pc", igdbId: 9020 }] },
    {
      game: "regio",
      name: "Standard",
      releases: [
        { platform: "switch", dates: { NORTH_AMERICA: "2020-01-15", EUROPE: "2020-02-03" } },
        { platform: "ps4", date: "2020-03-12", region: Region.EUROPE },
      ],
    },
  ],
  releaseFixes: [
    { kind: "move", game: "moon-fall", from: "ps5", to: "ps4", date: "2024-03-14", note: "store sells the PS4 version only" },
    { kind: "remove", game: "hero-quest", platform: "ps5", note: "backward compatibility" },
    { kind: "remove", game: "hero-quest", platform: "xbox-series", note: "backward compatibility" },
    { kind: "remove", game: "hero-quest", platform: "gamecube", note: "never there" },
    { kind: "remove", game: "twin-1", igdbId: 9699, platform: "nes", note: "twin-1 is another game now" },
    { kind: "move", game: "kukoo", igdbId: 9650, from: "ps5", to: "ps4", date: "2022-12-06", note: "PS4 only" },
    { kind: "move", game: "astro", igdbId: 9660, igdbSlug: "astro--2", title: "Astro", from: "ps5", to: "ps4", date: "2024-03-14", note: "PS4 only" },
    { kind: "move", game: "nothing-here", from: "ps5", to: "ps4", note: "no title to make it from" },
  ],
  switch2Editions: [
    // Another game's row under the plan row's slug: the IGDB id picks the next one
    { game: "sky-saga", igdbId: 9199, decision: "skip", note: "another game" },
    { game: "sky-saga-old", igdbId: 9101, decision: "added", name: "Nintendo Switch 2 Edition", date: "2025-06-05", cover: cover("cosky2"), note: "eShop" },
    { game: "cave-x", igdbId: 9400, decision: "skip", note: "Switch game played on Switch 2" },
    { game: "star-dust", igdbId: 9700, decision: "added", name: "Nintendo Switch 2 Edition", date: "2025-07-01", note: "eShop" },
    { game: "moon-fall", igdbId: 9200, decision: "added", name: "Nintendo Switch 2 Edition", date: "2026-01-01", note: "not in the plan" },
    { game: "kart", igdbId: 9730, decision: "added", name: "Standard", note: "not in the plan, already on Switch 2" },
  ],
  compilations: [
    {
      name: "Trio Collection",
      igdbSlugs: ["trio-collection"],
      date: "2021-05-05",
      members: [
        { game: "trio-a", igdbId: 9900, only: ["switch"] },
        { game: "trio-b", igdbId: 9901, edition: "Remastered", pieces: [9905] },
        { game: "trio-c", igdbId: 9902 },
      ],
      products: [
        { platform: "switch", format: "CARTRIDGE", region: Region.NORTH_AMERICA },
        { platform: "switch", format: "CARTRIDGE", region: Region.EUROPE, date: "2021-06-01" },
      ],
      note: "sold in two regions",
    },
    {
      name: "Retro Pack",
      igdbSlugs: ["retro-pack"],
      members: [
        { game: "retro-hero", platform: "nes" },
        { game: "retro-hero-2", platform: "snes" },
      ],
      products: [
        { platform: "ps4", format: "DISC" },
        { platform: "steam", format: "DIGITAL", storefront: "Steam" },
      ],
      note: "emulated originals; dated by IGDB",
    },
    { name: "Broken Pack", date: "2020-01-01", members: [{ game: "no-such-member" }, { game: "retro-hero", platform: "nes" }], products: [{ platform: "ps4", format: "DISC" }], note: "a missing member" },
    { name: "Lost Original Pack", igdbSlugs: ["lost-original-pack"], members: [{ game: "retro-hero", platform: "snes" }], products: [{ platform: "ps4", format: "DISC" }], note: "no such original" },
    // A guessed slug IGDB doesn't know: nothing needs its cover, so only the slug check catches it
    { name: "Ghost Slug Pack", igdbSlugs: ["ghost-slug-pack"], date: "2020-01-01", members: [{ game: "retro-hero", platform: "nes" }], products: [{ platform: "ps4", format: "DISC" }], note: "unknown IGDB slug" },
    // hero-quest's pc Release is under its Game of the Year Edition
    { name: "Hero Pack", date: "2022-02-02", members: [{ game: "hero-quest" }], products: [{ platform: "steam", format: "DIGITAL", storefront: "Steam" }], note: "another Edition's Release" },
    { name: "Kept Pack", igdbSlugs: ["kept-pack"], members: [{ game: "retro-hero", platform: "nes" }], products: [{ platform: "switch", format: "CARTRIDGE" }], note: "its Game has a run" },
  ],
};

const planPath = join(mkdtempSync(join(tmpdir(), "curated-")), "plan.csv");
writeFileSync(
  planPath,
  [
    "platform,action,reason,decision,game,family_slug,family_date,switch_2_release,igdb_game,edition_name,switch_2_cover,notes",
    "switch-2,needs-edition-name,needs-edition-name,,Sky Saga,sky-saga,2020-01-01,2025-06-05,sky-saga-s2 #9101,,,",
    "switch-2,needs-edition-name,needs-edition-name,,Cave X,cave-x,2020-01-01,2025-06-05,cave-x #9400,,,",
    "switch-2,needs-edition-name,needs-edition-name,,Rail Rider,rail-rider,2020-01-01,2025-06-05,rail-rider #9500,,,",
    "switch-2,needs-edition-name,needs-edition-name,,Star Dust,star-dust,2020-01-01,2025-07-01,star-dust #9700,,,",
    "switch-2,create,new-game,,Other Game,other-game,2025-06-05,2025-06-05,other-game #9600,,,",
  ].join("\n") + "\n"
);

// The catalog as rows that don't depend on generated ids
async function snapshot() {
  const releases = await prisma.release.findMany({
    include: { platform: true, edition: { include: { game: true, includedDlcs: true } }, releaseDates: { orderBy: { region: "asc" } } },
  });
  const games = await prisma.game.findMany({ orderBy: { slug: "asc" } });
  const dlcs = await prisma.dLC.findMany({ include: { game: true } });
  const relations = await prisma.gameRelation.findMany({ include: { fromGame: true, toGame: true } });
  const products = await prisma.product.findMany({ select: { name: true } });
  return [
    ...(await Promise.all([...new Set(products.map((row) => row.name))].map(productsNamed))).flat(),
    ...games.map((row) => [row.slug, row.title, row.searchTitle, row.igdbId, row.description, row.coverUrl, row.firstReleaseDate && day(row.firstReleaseDate)].join(" | ")),
    ...releases.map((row) =>
      [
        row.edition.game.slug,
        `${row.edition.name}${row.edition.isDefault ? " (default)" : ""}`,
        row.edition.includedDlcs.map((dlc) => dlc.slug).sort().join(" "),
        row.platform.slug,
        row.igdbId,
        row.coverUrl,
        row.releaseDates.map((date) => `${date.region} ${day(date.date)}`).join(", "),
      ].join(" | ")
    ),
    ...dlcs.map((dlc) => [dlc.game.slug, dlc.name, dlc.slug, dlc.type].join(" | ")),
    ...relations.map((relation) => [relation.fromGame.slug, relation.kind, relation.toGame.slug].join(" | ")),
  ].sort();
}

// A Product as a row: platform, region, format, storefront, variant, date, creator, and its Releases (game/Edition/platform)
async function productsNamed(name: string) {
  const rows = await prisma.product.findMany({
    where: { name },
    include: { platform: true, releases: { include: { platform: true, edition: { include: { game: true } } } } },
  });
  return rows
    .map((row) =>
      [
        row.name,
        row.platform.slug,
        row.region,
        row.format,
        row.storefront ?? "",
        row.variant ?? "",
        row.releaseDate ? day(row.releaseDate) : "",
        row.createdByUserId ?? "",
        row.releases.map((release) => `${release.edition.game.slug}/${release.edition.name}/${release.platform.slug}`).sort().join(" "),
      ].join(" | ")
    )
    .sort();
}

const statuses = (result: Awaited<ReturnType<typeof applyCuratedCatalog>>) =>
  Object.fromEntries(result.entries.map((entry) => [entry.label, entry.status]));
const releasesOf = async (slug: string) =>
  (
    await prisma.release.findMany({
      where: { edition: { game: { slug } } },
      include: { platform: true, edition: true, releaseDates: { orderBy: { region: "asc" } } },
    })
  )
    .map((row) =>
      [
        `${row.edition.name}${row.edition.isDefault ? " (default)" : ""}`,
        row.platform.slug,
        row.coverUrl ?? "",
        row.releaseDates.map((date) => `${date.region} ${day(date.date)}`).join(", "),
      ].join(" | ")
    )
    .sort();

console.log("data");
const platformSlugs = new Set((await import("./seed-platforms.js")).PLATFORMS.map((row) => row.slug));
check("the real curated data is valid (platforms, dates, names, no duplicate entries)", validateCatalog(real, platformSlugs), []);
check(
  "invalid data is refused before anything is written",
  validateCatalog(
    {
      ...fixtureCatalog,
      editions: [{ game: "hero-quest", name: "Deluxe", releases: [{ platform: "dreamcast-2", date: "2020-13-01" }] }],
      releaseFixes: [{ kind: "remove", game: "a", platform: "ps5", note: "x" }, { kind: "remove", game: "a", platform: "ps5", note: "y" }],
    },
    platformSlugs
  ),
  ["edition hero-quest / Deluxe: unknown platform dreamcast-2", "edition hero-quest / Deluxe: date 2020-13-01 isn't YYYY-MM-DD", "remove a / ps5: listed twice"]
);

console.log("dry run");
await seedCatalog();
const before = await snapshot();
const dryRun = await applyCuratedCatalog(prisma, fixtureCatalog, { switch2Plan: planPath });
check("a dry run writes nothing", await snapshot(), before);

console.log("apply");
const first = await applyCuratedCatalog(prisma, fixtureCatalog, { apply: true, switch2Plan: planPath });
check("a dry run reports what the apply does", statuses(dryRun), statuses(first));
check("every entry and plan row gets a status", statuses(first), {
  "game star-drift": "created",
  "game ghost-game": "unmatched",
  "game hero-quest": "updated",
  "dlc hero-quest / Hero Quest: Lost Lands": "created",
  // renamed, and Sky Pack created for it
  "edition hero-quest / Game of the Year Edition": "created",
  "edition hero-quest / Remastered": "updated",
  "edition hero-quest / Complete Edition": "created",
  "edition hero-quest / Standard": "updated",
  "edition no-such-game / Deluxe": "unmatched",
  "edition duo / Ultimate Edition": "updated",
  "edition hero-quest / Deluxe": "unmatched",
  "move moon-fall ps5 -> ps4": "updated",
  "remove hero-quest / ps5": "removed",
  "remove hero-quest / xbox-series": "unmatched",
  "remove hero-quest / gamecube": "absent",
  "switch-2 sky-saga": "created",
  "switch-2 cave-x": "unchanged",
  "switch-2 rail-rider": "needs review",
  "switch-2 star-dust": "updated",
  "switch-2 moon-fall": "unmatched",
  "switch-2 kart": "unchanged",
  "merge dream-isle": "unchanged",
  "game twin-1": "updated",
  "merge accident": "updated",
  "merge old-timer": "unmatched",
  "merge missing": "unmatched",
  "remove twin-1 / nes": "absent",
  "move kukoo ps5 -> ps4": "created",
  "move astro ps5 -> ps4": "created",
  "move nothing-here ps5 -> ps4": "unmatched",
  "edition regio / Standard": "updated",
  "relation lost-tale-1 REMAKE_OF lost-tale": "created",
  "relation dream-isle-1 REMAKE_OF dream-isle": "unchanged",
  "relation no-remake REMAKE_OF lost-tale": "unmatched",
  "relation accident-1 REMAKE_OF accident": "unmatched",
  "edition hero-quest / Legends Edition": "unmatched",
  "pieces Trio Collection": "updated",
  "compilation Trio Collection": "created",
  "compilation Retro Pack": "created",
  "compilation Broken Pack": "unmatched",
  "compilation Lost Original Pack": "unmatched",
  "compilation Hero Pack": "created",
  "compilation Ghost Slug Pack": "unmatched",
  "compilation Kept Pack": "unmatched",
});
check("unmatched entries fail the run", first.failed, true);

const starDrift = await prisma.game.findUniqueOrThrow({ where: { slug: "star-drift" } });
check(
  "a game the catalog lacks is created from a full entry, with IGDB's id, summary and cover, dated by its first release",
  [starDrift.title, starDrift.searchTitle, starDrift.igdbId, starDrift.description, starDrift.coverUrl, day(starDrift.firstReleaseDate!)],
  ["Star Drift", "stardrift", 9300, "Drift between stars.", cover("costar"), "2020-02-02"]
);
check("a steam release lands on pc", await releasesOf("star-drift"), [
  "Standard (default) | pc |  | WORLDWIDE 2020-02-02",
  "Standard (default) | switch |  | WORLDWIDE 2021-03-03",
]);
check(
  "an entry without enough data to create its game is reported",
  first.entries.find((entry) => entry.label === "game ghost-game")?.detail,
  "not in the catalog, and a title and a release are needed to create it"
);
check("a game fix sets firstReleaseDate", day((await prisma.game.findUniqueOrThrow({ where: { slug: "hero-quest" } })).firstReleaseDate!), "2018-12-31");

check("editions: renamed by alias and by IGDB id, a Release moved out of Standard, dates replaced only where they disagree", await releasesOf("hero-quest"), [
  "Complete Edition | ps4 | " + cover("cocomplete") + " | WORLDWIDE 2020-01-01",
  "Complete Edition | switch | " + cover("cocomplete") + " | NORTH_AMERICA 2019-03-01",
  "Game of the Year Edition | pc |  | ",
  "Remastered | xbox-one |  | WORLDWIDE 2020-06-01",
  "Standard (default) | ps4 |  | WORLDWIDE 2019-01-15",
  "Standard (default) | xbox-series |  | ",
]);
check(
  "a renamed Edition takes the curated name and slug; no second Edition is made",
  (await prisma.edition.findMany({ where: { game: { slug: "hero-quest" } }, orderBy: { slug: "asc" } })).map((edition) => `${edition.slug} ${edition.name}`),
  ["complete-edition Complete Edition", "game-of-the-year-edition Game of the Year Edition", "remastered Remastered", "standard Standard"]
);
const goty = await prisma.edition.findFirstOrThrow({ where: { slug: "game-of-the-year-edition" }, include: { includedDlcs: { orderBy: { slug: "asc" } } } });
check(
  "includedDlcs link the Edition to the game's DLC, made through findOrCreateDlc when missing",
  goty.includedDlcs.map((dlc) => `${dlc.name} ${dlc.type}`),
  ["Dragon Pack EXPANSION", "Lost Lands EXPANSION", "Sky Pack DLC"]
);
check("moveFrom with the Release already made under the Edition removes the one under Standard", await releasesOf("duo"), ["Ultimate Edition | switch-2 |  | "]);
check(
  "an Edition the import kept as its own Game is reported, not duplicated",
  [first.entries.find((entry) => entry.label === "edition hero-quest / Deluxe")?.detail, await prisma.edition.count({ where: { slug: "deluxe" } })],
  ["the import made hero-quest-deluxe its own Game with a switch Release; fold it into hero-quest first", 0]
);
check("a move puts the Release on its platform with the curated date", await releasesOf("moon-fall"), ["Standard (default) | ps4 |  | WORLDWIDE 2024-03-14"]);
check(
  "a backward-compatibility removal deletes only the Release with no runs, copies or products",
  [await prisma.release.count({ where: { platform: { slug: "ps5" }, edition: { game: { slug: "hero-quest" } } } }), await prisma.run.count({ where: { release: { edition: { game: { slug: "hero-quest" } } } } })],
  [0, 1]
);
check("the Switch 2 plan names a reviewed row: its Edition, Release, date and cover; the Switch Release keeps its cover", await releasesOf("sky-saga"), [
  "Nintendo Switch 2 Edition | switch-2 | " + cover("cosky2") + " | WORLDWIDE 2025-06-05",
  "Standard (default) | switch |  | ",
]);
check(
  "a Switch 2 Release the import already made is named, not duplicated",
  await releasesOf("star-dust"),
  ["Nintendo Switch 2 Edition | switch-2 |  | WORLDWIDE 2025-07-01", "Standard (default) | switch |  | "]
);
check("a plan row reviewed as skip adds nothing", await releasesOf("cave-x"), ["Standard (default) | switch |  | "]);
const reviewSheet = `decision,game,family_slug,family_date,switch_2_release,igdb_game,edition_name,switch_2_cover,notes
,Rail Rider,rail-rider,2020-01-01,2025-06-05,rail-rider #9500,,,
`;
check(
  "a plan row nobody reviewed lands in the review CSV next to the plan, in the reviewed sheet's columns, and nothing is made for it",
  [first.switch2ReviewOut, readFileSync(join(dirname(planPath), "switch-2-editions-to-review.csv"), "utf8"), await releasesOf("rail-rider")],
  [join(dirname(planPath), "switch-2-editions-to-review.csv"), reviewSheet, ["Standard (default) | switch |  | "]]
);
const reviewOut = join(dirname(planPath), "elsewhere.csv");
const planOnly = await applyCuratedCatalog(
  prisma,
  { compilations: [], games: [], relations: [], dlcs: [], editions: [], releaseFixes: [], merges: [], switch2Editions: fixtureCatalog.switch2Editions.filter((row) => row.game !== "moon-fall") },
  { apply: true, switch2Plan: planPath, switch2ReviewOut: reviewOut }
);
check(
  "an unreviewed plan row doesn't fail the run; --switch2-review-out picks the file",
  [planOnly.failed, planOnly.counts["needs review"], readFileSync(reviewOut, "utf8"), await releasesOf("rail-rider")],
  [false, 1, reviewSheet, ["Standard (default) | switch |  | "]]
);

console.log("fix round 1");
check(
  "an old slug that names another game now isn't trusted when the entry's IGDB id is elsewhere",
  [
    (await prisma.game.findUniqueOrThrow({ where: { slug: "twin-2" } })).firstReleaseDate?.toISOString().slice(0, 10),
    (await prisma.game.findUniqueOrThrow({ where: { slug: "twin-1" } })).firstReleaseDate,
    await releasesOf("twin-1"),
    first.entries.find((entry) => entry.label === "remove twin-1 / nes")?.detail,
  ],
  ["2001-01-01", null, ["Standard (default) | nes |  | "], "no such game"]
);
check(
  "a reviewed Switch 2 row the plan doesn't name is unmatched",
  first.entries.find((entry) => entry.label === "switch-2 moon-fall")?.detail,
  "not in the Switch 2 plan"
);
const noPlan = await applyCuratedCatalog(prisma, { compilations: [], games: [], relations: [], dlcs: [], editions: [], releaseFixes: [], merges: [], switch2Editions: fixtureCatalog.switch2Editions }, {});
check(
  "without --switch2-plan an added row with no Switch 2 Release is unmatched, one named earlier is unchanged (R42), and skip rows aren't reported",
  [noPlan.failed, noPlan.entries.map((entry) => `${entry.label} ${entry.status}${entry.detail ? ` ${entry.detail}` : ""}`)],
  [
    true,
    [
      // Its Switch 2 Release (IGDB #9101) exists since the first apply
      "switch-2 sky-saga-old unchanged",
      "switch-2 star-dust unchanged",
      "switch-2 moon-fall unmatched no --switch2-plan given",
      "switch-2 kart unchanged",
    ],
  ]
);

console.log("fix round 2");
check(
  "a reviewed added row whose Switch 2 Release exists is unchanged, though the plan doesn't name it",
  first.entries.find((entry) => entry.label === "switch-2 kart"),
  { label: "switch-2 kart", status: "unchanged" }
);
const remakeOnly = await applyCuratedCatalog(
  prisma,
  { compilations: [], games: [], relations: [], dlcs: [], editions: [], releaseFixes: [], switch2Editions: [], merges: fixtureCatalog.merges.filter((merge) => merge.game === "dream-isle") },
  { apply: true }
);
check(
  "a merge of Games linked REMAKE_OF is kept apart, and that doesn't fail the run",
  [remakeOnly.failed, remakeOnly.entries, await prisma.game.count({ where: { igdbId: { in: [9720, 9721] } } })],
  [false, [{ label: "merge dream-isle", status: "unchanged", detail: "IGDB #9721 (dream-isle-1): remake, kept apart" }], 2]
);
check("a move with neither Release makes the target one under Standard", await releasesOf("kukoo"), [
  "Standard (default) | ps4 |  | WORLDWIDE 2022-12-06",
  "Standard (default) | switch |  | ",
]);
const astro = await prisma.game.findFirst({ where: { igdbId: 9660 } });
check(
  "a move whose game the import left out creates it from its title, slugged by the IGDB slug",
  [astro?.slug, astro?.title, await releasesOf(astro?.slug ?? "")],
  ["astro-2", "Astro", ["Standard (default) | ps4 |  | WORLDWIDE 2024-03-14"]]
);
check(
  "a merge folds the other IGDB games into the earliest: same titles under Standard, others under an Edition named by Task 5's rule",
  [await releasesOf("accident"), await prisma.game.count({ where: { slug: { in: ["accident-1", "accident-remix"] } } })],
  [["Remix | pc |  | ", "Standard (default) | ps4 |  | ", "Standard (default) | switch |  | ", "Standard (default) | xbox-one |  | "], 0]
);
check(
  "a merge never folds an older Game into a newer one, and a missing target is unmatched",
  [first.entries.find((entry) => entry.label === "merge old-timer")?.detail, first.entries.find((entry) => entry.label === "merge missing")?.detail],
  ["IGDB #9971 (old-timer-1): older-than-original", "no Game for IGDB #9990"]
);
check("a regional date replaces only its own region's row", await releasesOf("regio"), [
  "Standard (default) | ps4 |  | NORTH_AMERICA 2020-03-03, EUROPE 2020-03-12",
  "Standard (default) | switch |  | NORTH_AMERICA 2020-01-15, EUROPE 2020-02-03, JAPAN 2020-01-01",
]);

console.log("task 6b");
check(
  "a relation links two Games once; one already there is unchanged",
  (await prisma.gameRelation.findMany({ include: { fromGame: true, toGame: true } })).map((row) => `${row.fromGame.slug} ${row.kind} ${row.toGame.slug}`).sort(),
  ["dream-isle-1 REMAKE_OF dream-isle", "lost-tale-1 REMAKE_OF lost-tale"]
);
check(
  "a relation naming a missing Game, or two Games a merge folded into one, is reported",
  ["relation no-remake REMAKE_OF lost-tale", "relation accident-1 REMAKE_OF accident"].map((label) => first.entries.find((entry) => entry.label === label)?.detail),
  ["no such game: no-remake", "accident-1 and accident are one Game"]
);
check(
  "an Edition Release whose IGDB entry another Game holds is reported, not duplicated",
  [first.entries.find((entry) => entry.label === "edition hero-quest / Legends Edition")?.detail, await prisma.edition.count({ where: { slug: "legends-edition" } })],
  ["IGDB #9020 on pc is a Release of quest-legends; fold it into hero-quest first", 0]
);

console.log("task 7");
const trioRow = (region: string, date: string) =>
  `Trio Collection | switch | ${region} | CARTRIDGE |  |  | ${date} |  | trio-a/Standard/switch trio-b/Remastered/switch trio-c/Standard/switch`;
check("a compilation is a Product per region holding its members' Releases", await productsNamed("Trio Collection"), [
  trioRow("EUROPE", "2021-06-01"),
  trioRow("NORTH_AMERICA", "2021-05-05"),
]);
check(
  "a member with no Release on the platform gets one inside the compilation, with its cover and date (R24)",
  (await releasesOf("trio-c")).filter((row) => row.includes("switch")),
  ["Standard (default) | switch | " + cover("cotrio") + " | NORTH_AMERICA 2021-05-05"]
);
check(
  "a Release only the compilation holds takes its cover and each Product's date",
  (await releasesOf("trio-a")).filter((row) => row.includes("switch")),
  ["Standard (default) | switch | " + cover("cotrio") + " | NORTH_AMERICA 2021-05-05, EUROPE 2021-06-01"]
);
const piece = await prisma.release.findFirstOrThrow({ where: { igdbId: 9905 }, include: { edition: { include: { game: true } }, products: { select: { region: true } } } });
check(
  "a piece the import kept as its own Game is folded under the member's Edition, and that Release is the one the Products hold",
  [
    `${piece.edition.game.slug}/${piece.edition.name}`,
    piece.products.map((product) => product.region).sort(),
    await prisma.release.count({ where: { platform: { slug: "switch" }, edition: { game: { slug: "trio-b" } } } }),
    await prisma.game.count({ where: { igdbId: 9905 } }),
  ],
  ["trio-b/Remastered", ["EUROPE", "NORTH_AMERICA"], 1, 0]
);
check(
  "a compilation the import made a Game is removed once its Product is built (R25)",
  [await prisma.game.count({ where: { igdbId: 9910 } }), first.entries.find((entry) => entry.label === "compilation Trio Collection")?.detail?.includes("compilation game trio-collection removed")],
  [0, true]
);
check(
  "a compilation Game with a run stays and is reported",
  [await prisma.game.count({ where: { igdbId: 9920 } }), first.entries.find((entry) => entry.label === "compilation Kept Pack")?.detail],
  [1, "the import made kept-pack of this compilation, and it has user or catalog data"]
);
check("emulated originals: the Product on newer hardware holds the original Releases, dated by IGDB, Steam a storefront", await productsNamed("Retro Pack"), [
  "Retro Pack | pc | WORLDWIDE | DIGITAL | Steam |  | 2020-02-02 |  | retro-hero-2/Standard/snes retro-hero/Standard/nes",
  "Retro Pack | ps4 | WORLDWIDE | DISC |  |  | 2020-02-02 |  | retro-hero-2/Standard/snes retro-hero/Standard/nes",
]);
check(
  "an IGDB slug IGDB doesn't know fails the entry, though nothing needs its cover",
  first.entries.find((entry) => entry.label === "compilation Ghost Slug Pack")?.detail,
  "no IGDB game for ghost-slug-pack"
);
check(
  "a member naming no Edition takes the one Release another Edition has on the platform; none is made",
  [await productsNamed("Hero Pack"), await prisma.release.count({ where: { platform: { slug: "pc" }, edition: { game: { slug: "hero-quest" } } } })],
  [["Hero Pack | pc | WORLDWIDE | DIGITAL | Steam |  | 2022-02-02 |  | hero-quest/Game of the Year Edition/pc"], 1]
);
check(
  "a missing member Game, or a missing original, fails the entry and makes no Product or Release",
  [
    first.entries.find((entry) => entry.label === "compilation Broken Pack")?.detail,
    first.entries.find((entry) => entry.label === "compilation Lost Original Pack")?.detail,
    await prisma.product.count({ where: { name: { in: ["Broken Pack", "Lost Original Pack"] } } }),
    await releasesOf("retro-hero"),
    // Its Game stays until the Product can be built
    await prisma.game.count({ where: { igdbId: 9940 } }),
  ],
  ["no such game: no-such-member", "no snes Release of retro-hero", 0, ["Standard (default) | nes |  | "], 1]
);

console.log("rerun");
const complete = await snapshot();
const rerun = await applyCuratedCatalog(prisma, fixtureCatalog, { apply: true, switch2Plan: planPath });
check("a second apply creates, updates and removes nothing", [rerun.counts.created, rerun.counts.updated, rerun.counts.removed], [0, 0, 0]);
check("a second apply leaves the catalog as it was", await snapshot(), complete);
check("a removal whose Release is gone reports absent", statuses(rerun)["remove hero-quest / ps5"], "absent");
check("a merge whose sources are folded reports absent", statuses(rerun)["merge accident"], "absent");
check(
  "a removal whose Game isn't found reports absent and says so",
  (await applyCuratedCatalog(prisma, { ...fixtureCatalog, releaseFixes: [{ kind: "remove", game: "gone-game", platform: "ps5", note: "x" }] }, {})).entries.find(
    (entry) => entry.label === "remove gone-game / ps5"
  ),
  { label: "remove gone-game / ps5", status: "absent", detail: "no such game" }
);

// Someone plays trio-c's Switch Release from a copy of the North American Product
const trioNa = await prisma.product.findFirstOrThrow({ where: { name: "Trio Collection", region: Region.NORTH_AMERICA } });
const owner = await prisma.user.findFirstOrThrow({ where: { supabaseId: "verify-curated" } });
const copy = await prisma.copy.create({ data: { userId: owner.id, productId: trioNa.id } });
const trioCSwitch = await prisma.release.findFirstOrThrow({ where: { platform: { slug: "switch" }, edition: { game: { slug: "trio-c" } } } });
await prisma.run.create({ data: { userId: owner.id, releaseId: trioCSwitch.id, copyId: copy.id, status: RunStatus.PLAYING } });
const trimmed = await applyCuratedCatalog(
  prisma,
  { ...fixtureCatalog, compilations: fixtureCatalog.compilations.map((entry) => (entry.name === "Trio Collection" ? { ...entry, members: entry.members.filter((member) => member.game !== "trio-c") } : entry)) },
  { apply: true, switch2Plan: planPath }
);
check(
  "a member the entry no longer names leaves its Products, unless a run plays it from a copy of that Product; no Product is added",
  [
    trimmed.entries.find((entry) => entry.label === "compilation Trio Collection"),
    (await productsNamed("Trio Collection")).map((row) => row.split(" | ").slice(2).join(" | ")),
  ],
  [
    {
      label: "compilation Trio Collection",
      status: "unmatched",
      detail: "switch NORTH_AMERICA Product: 1 Release it no longer names has runs from its copies; not unlinked",
    },
    [
      "EUROPE | CARTRIDGE |  |  | 2021-06-01 |  | trio-a/Standard/switch trio-b/Remastered/switch",
      "NORTH_AMERICA | CARTRIDGE |  |  | 2021-05-05 |  | trio-a/Standard/switch trio-b/Remastered/switch trio-c/Standard/switch",
    ],
  ]
);

console.log("task 11a");
const drift = await prisma.game.findUniqueOrThrow({ where: { slug: "star-drift" } });
check(
  "a Game created from an IGDB entry gets its developer, publisher and genre the way the platform import fills them",
  [drift.developer, drift.publisher, drift.genre],
  ["Drift Works", "Star Pub", "Racing, Arcade"]
);

const empty = { compilations: [], games: [], relations: [], dlcs: [], editions: [], releaseFixes: [], merges: [], switch2Editions: [] };
await resetDatabase();
await seedPlatforms(prisma, true);
// The import made Metro; a curated entry makes its GBA port, which import-game-relations.ts then folds in as a port
const metro = await game("metro", "Metro", 9851, "1986-08-06");
await release(metro.editions[0]!.id, "nes", 9851);
const portCatalog: Catalog = { ...empty, games: [{ game: "classic-metro", igdbId: 9852, title: "Classic Series: Metro", releases: [{ platform: "gba", date: "2004-10-25" }] }] };
const made = await applyCuratedCatalog(prisma, portCatalog, { apply: true });
const port = await prisma.game.findUniqueOrThrow({ where: { slug: "classic-metro" }, include: { editions: { include: { releases: true } } } });
check("a Release made with a Game from an IGDB entry carries that IGDB id", [statuses(made), port.editions[0]!.releases.map((row) => row.igdbId)], [{ "game classic-metro": "created" }, [9852]]);
await prisma.$transaction((tx) =>
  foldInto(tx, {
    source: { ...port, first: port.firstReleaseDate },
    original: { ...metro, first: metro.firstReleaseDate },
    name: "Classic Series: Metro",
    target: undefined,
    moving: port.editions[0]!.releases,
    hasData: false,
  })
);
const folded = await snapshot();
const afterFold = await applyCuratedCatalog(prisma, portCatalog, { apply: true });
check(
  "after the fold, the entry finds the Game holding its Release and creates nothing",
  [statuses(afterFold), await prisma.game.count({ where: { slug: "classic-metro" } }), await snapshot()],
  [{ "game classic-metro": "unchanged" }, 0, folded]
);

// The only PS3 Release is the Game of the Year Edition's: the games entry's date is the Standard one's, not that Edition's
const city = await game("city", "City", 9860);
await release(city.editions[0]!.id, "pc", 9860);
const cityGoty = await prisma.edition.create({ data: { gameId: city.id, name: "Game of the Year Edition", slug: "game-of-the-year-edition" } });
await release(cityGoty.id, "ps3", null);
const cityCatalog: Catalog = {
  ...empty,
  games: [{ game: "city", releases: [{ platform: "ps3", date: "2011-10-18" }] }],
  editions: [{ game: "city", name: "Game of the Year Edition", releases: [{ platform: "ps3", date: "2012-05-29" }] }],
};
await applyCuratedCatalog(prisma, cityCatalog, { apply: true });
const cityAgain = await applyCuratedCatalog(prisma, cityCatalog, { apply: true });
check(
  "a games entry never dates another Edition's Release, so its entry and that Edition's agree on a rerun",
  [cityAgain.counts.updated, await releasesOf("city")],
  [0, ["Game of the Year Edition | ps3 |  | WORLDWIDE 2012-05-29", "Standard (default) | pc |  | "]]
);
check(
  "so the games entry's date doesn't land, and it needs review instead of passing as unchanged",
  statuses(cityAgain),
  { "game city": "needs review", "edition city / Game of the Year Edition": "unchanged" }
);

console.log("task 11b");
// import-game-relations.ts made the GBA port an Edition of Arc with an undated Release; the port's games entry dates it
const arc = await game("arc", "Arc", 9880, "1986-08-06");
await release(arc.editions[0]!.id, "nes", 9880);
const arcPort = await prisma.edition.create({ data: { gameId: arc.id, name: "Classic Series: Arc", slug: "classic-series-arc" } });
await release(arcPort.id, "gba", 9881);
const arcCatalog: Catalog = { ...empty, games: [{ game: "classic-arc", igdbId: 9881, title: "Classic Series: Arc", releases: [{ platform: "gba", date: "2004-10-25" }] }] };
const arcRun = await applyCuratedCatalog(prisma, arcCatalog, { apply: true });
check(
  "a games entry found through another Edition's Release dates that Release when it carries the entry's IGDB id",
  [statuses(arcRun), await releasesOf("arc")],
  [{ "game classic-arc": "updated" }, ["Classic Series: Arc | gba |  | WORLDWIDE 2004-10-25", "Standard (default) | nes |  | "]]
);
// A remaster on the original's platform, folded in as an Edition: its entry dates the remaster's Release, not Standard's
const orb = await game("orb", "Orb", 9890);
await release(orb.editions[0]!.id, "ps4", 9890, [[Region.WORLDWIDE, "2014-01-01"]]);
const orbRemaster = await prisma.edition.create({ data: { gameId: orb.id, name: "Remastered", slug: "remastered" } });
await release(orbRemaster.id, "ps4", 9891);
await applyCuratedCatalog(prisma, { ...empty, games: [{ game: "orb-remastered", igdbId: 9891, title: "Orb Remastered", releases: [{ platform: "ps4", date: "2020-02-02" }] }] }, { apply: true });
check("a remaster's games entry dates the remaster's Release on the platform, and leaves the original's", await releasesOf("orb"), [
  "Remastered | ps4 |  | WORLDWIDE 2020-02-02",
  "Standard (default) | ps4 |  | WORLDWIDE 2014-01-01",
]);

console.log("pre-review fixes");
// R35: the import folded the SNES game (#9902) into the NES one (#9901) as a port; a merge of both into the Genesis game
// folds the same whichever source it lists first
const mergeOrders: unknown[] = [];
for (const sources of [
  [9902, 9901],
  [9901, 9902],
]) {
  await resetDatabase();
  await seedPlatforms(prisma, true);
  const genesis = await game("returns", "Returns", 9900, "1992-02-19");
  await release(genesis.editions[0]!.id, "genesis", 9900);
  const nes = await game("returns-nes", "Returns", 9901, "1993-01-01");
  await release(nes.editions[0]!.id, "nes", 9901);
  await release(nes.editions[0]!.id, "snes", 9902);
  const merged = await applyCuratedCatalog(prisma, { ...empty, merges: [{ game: "returns", title: "Returns", target: 9900, sources, note: "" }] }, { apply: true });
  mergeOrders.push([merged.entries, await releasesOf("returns"), await prisma.game.count()]);
}
const mergedOnce = [
  [{ label: "merge returns", status: "updated", detail: "folded returns-nes (Standard)" }],
  ["Standard (default) | genesis |  | ", "Standard (default) | nes |  | ", "Standard (default) | snes |  | "],
  1,
];
check("a merge folds a source held by another source with it, whichever the merge lists first", mergeOrders, [mergedOnce, mergedOnce]);

console.log("fix round 1");
// R33a: a remove entry scoped to Standard leaves the Remastered Edition's Release on the platform
await resetDatabase();
await seedPlatforms(prisma, true);
const dawn = await game("dawn", "Dawn", 9910);
await release(dawn.editions[0]!.id, "ps4", 9910);
await release(dawn.editions[0]!.id, "ps5", 9910);
const dawnRemaster = await prisma.edition.create({ data: { gameId: dawn.id, name: "Remastered", slug: "remastered" } });
await release(dawnRemaster.id, "ps5", 9911);
const scoped = await applyCuratedCatalog(
  prisma,
  { ...empty, releaseFixes: [{ kind: "remove", game: "dawn", igdbId: 9910, platform: "ps5", editions: ["Standard"], note: "backward compatibility" }] },
  { apply: true }
);
check(
  "a remove entry scoped to Editions deletes only their Releases on the platform",
  [scoped.entries, await releasesOf("dawn")],
  [[{ label: "remove dawn / ps5", status: "removed", detail: "1 Release" }], ["Remastered | ps5 |  | ", "Standard (default) | ps4 |  | "]]
);

// R36: a games entry with retitle gives its Game the entry's title and search title, and the entry's key as its slug
// when no other Game has it; an entry without it changes neither
await resetDatabase();
await seedPlatforms(prisma, true);
await game("final-fantasy-iii-7", "Final Fantasy III", 9920);
await game("quiet", "Quiet", 9921);
await game("taken", "Taken", 9922);
await game("other-slug", "Other", 9923);
const retitled = await applyCuratedCatalog(
  prisma,
  {
    ...empty,
    games: [
      { game: "final-fantasy-vi", igdbId: 9920, title: "Final Fantasy VI", retitle: true },
      { game: "quiet-ii", igdbId: 9921, title: "Quiet II" },
      { game: "taken", igdbId: 9923, title: "Other Two", retitle: true },
    ],
  },
  { apply: true }
);
check(
  "retitle renames the Game, its search title, and its slug unless another Game has it; no retitle, no rename",
  [
    statuses(retitled),
    (await prisma.game.findMany({ where: { igdbId: { in: [9920, 9921, 9923] } }, orderBy: { igdbId: "asc" } })).map((row) => [row.slug, row.title, row.searchTitle]),
  ],
  [
    { "game final-fantasy-vi": "updated", "game quiet-ii": "unchanged", "game taken": "updated" },
    [
      ["final-fantasy-vi", "Final Fantasy VI", normalizeForSearch("Final Fantasy VI")],
      ["quiet", "Quiet", null],
      ["other-slug", "Other Two", normalizeForSearch("Other Two")],
    ],
  ]
);

// A merge naming a platform where IGDB lists the target's Release under the source too: the source's copy goes, then the
// rest folds (Gem Smashers: the Switch release under both entries, Xbox One only under the newer one)
await resetDatabase();
await seedPlatforms(prisma, true);
const gems = await game("gems", "Gems", 9930, "2003-07-01");
await release(gems.editions[0]!.id, "ps4", 9930);
await release(gems.editions[0]!.id, "switch", 9930, [[Region.NORTH_AMERICA, "2018-03-15"]]);
const gemsSku = await game("gems-1", "Gems", 9931, "2017-03-06");
await release(gemsSku.editions[0]!.id, "switch", 9931, [[Region.NORTH_AMERICA, "2018-03-15"]]);
await release(gemsSku.editions[0]!.id, "xbox-one", 9931);
const gemsMerge = (sameReleases?: string[]): Catalog => ({ ...empty, merges: [{ game: "gems", title: "Gems", target: 9930, sources: [9931], sameReleases, note: "" }] });
const blocked = await applyCuratedCatalog(prisma, gemsMerge(), {});
const gemsFolded = await applyCuratedCatalog(prisma, gemsMerge(["switch"]), { apply: true });
check(
  "a merge drops the source's copy of a Release IGDB lists under both entries, then folds; without it the fold is blocked",
  [blocked.entries[0]?.status, gemsFolded.entries, await releasesOf("gems"), await prisma.game.count()],
  [
    "unmatched",
    [{ label: "merge gems", status: "updated", detail: "duplicate switch Release of gems-1 removed; folded gems-1 (Standard)" }],
    ["Standard (default) | ps4 |  | ", "Standard (default) | switch |  | NORTH_AMERICA 2018-03-15", "Standard (default) | xbox-one |  | "],
    1,
  ]
);

console.log("task 11c");
// An editions entry made Kart's Deluxe Switch Release without an IGDB id (an IGDB expanded game no import makes); naming the
// id later sets it on that Release, so a cached copy of it is found
await resetDatabase();
await seedPlatforms(prisma, true);
const kart = await game("kart", "Kart", 9950);
await release(kart.editions[0]!.id, "wii-u", 9950);
const deluxe = (igdbId?: number): Catalog => ({ ...empty, editions: [{ game: "kart", name: "Deluxe", releases: [{ platform: "switch", igdbId, date: "2017-04-28" }] }] });
const deluxeRuns = [await applyCuratedCatalog(prisma, deluxe(), { apply: true })];
deluxeRuns.push(await applyCuratedCatalog(prisma, deluxe(9951), { apply: true }), await applyCuratedCatalog(prisma, deluxe(9951), { apply: true }));
check(
  "a curated Release's IGDB id is set on the Release that lacks one, once",
  [deluxeRuns.map(statuses), (await prisma.release.findMany({ where: { edition: { gameId: kart.id } }, orderBy: { igdbId: "asc" } })).map((row) => row.igdbId)],
  [[{ "edition kart / Deluxe": "created" }, { "edition kart / Deluxe": "updated" }, { "edition kart / Deluxe": "unchanged" }], [9950, 9951]]
);

// RetroRealms Double Feature: a compilation of one game and two of its add-ons, made once whether the DLC exist or not
const arcade = await game("arcade", "Arcade", 9960);
await release(arcade.editions[0]!.id, "switch", 9960);
await prisma.dLC.create({ data: { gameId: arcade.id, name: "Night", slug: "night", type: DLCType.DLC } });
const double: Catalog = {
  ...empty,
  compilations: [
    {
      name: "Double Feature",
      date: "2024-10-18",
      members: [{ game: "arcade", dlcs: ["Arcade: Night", "Day"] }],
      products: [{ platform: "switch", format: "CARTRIDGE" }],
      note: "",
    },
  ],
};
const doubleRuns = [await applyCuratedCatalog(prisma, double, { apply: true }), await applyCuratedCatalog(prisma, double, { apply: true })];
const doubleProduct = await prisma.product.findFirst({ where: { name: "Double Feature" }, include: { includedDlcs: { orderBy: { name: "asc" } }, releases: true } });
check(
  "a compilation member's DLC are included in its Product, made when missing, once",
  [doubleRuns.map(statuses), doubleProduct?.releases.length, doubleProduct?.includedDlcs.map((dlc) => dlc.name), await prisma.dLC.count({ where: { gameId: arcade.id } })],
  [[{ "compilation Double Feature": "created" }, { "compilation Double Feature": "unchanged" }], 1, ["Day", "Night"], 2]
);

console.log("pre-review fixes (11c)");
// R42: on a second build the platform import's plan no longer lists a Switch 2 game that has its Switch 2 Release, so the
// reviewed row finds that Release itself, whether it carries the row's IGDB id or a version child's
await resetDatabase();
await seedPlatforms(prisma, true);
const resist = await game("resist", "Resist", 9970);
await release(resist.editions[0]!.id, "switch", 9970);
const resistS2 = await prisma.edition.create({ data: { gameId: resist.id, name: "Nintendo Switch 2 Edition", slug: "nintendo-switch-2-edition" } });
await release(resistS2.id, "switch-2", 9971);
const akiba = await game("akiba", "Akiba", 9972);
await release(akiba.editions[0]!.id, "switch-2", 9973);
await game("bare", "Bare", 9974);
const emptyPlan = join(mkdtempSync(join(tmpdir(), "curated-")), "plan.csv");
writeFileSync(emptyPlan, "platform,action,reason,decision,game,family_slug,family_date,switch_2_release,igdb_game,edition_name,switch_2_cover,notes\n");
const rows = ([["resist", "Nintendo Switch 2 Edition", 9970], ["akiba", "Standard", 9972], ["bare", "Standard", 9974]] as const).map(
  ([slug, name, igdbId]) => ({ game: slug, igdbId, title: slug, decision: "added" as const, name, date: "2026-01-01", note: "" })
);
const secondBuild = await applyCuratedCatalog(prisma, { ...empty, switch2Editions: rows }, { switch2Plan: emptyPlan, apply: true });
check(
  "a reviewed Switch 2 row the plan no longer lists finds its Release under its Edition, whatever IGDB id it carries; a missing one stays unmatched",
  statuses(secondBuild),
  { "switch-2 resist": "unchanged", "switch-2 akiba": "unchanged", "switch-2 bare": "unmatched" }
);

console.log("real data against an empty catalog");
await resetDatabase();
await seedPlatforms(prisma, true);
const callsBefore = igdbCalls.length;
const realRun = await applyCuratedCatalog(prisma, real, {});
// No plan: every reviewed "added" row is reported unmatched
const entryCount =
  real.merges.length +
  real.games.length +
  real.relations.length +
  real.dlcs.length +
  real.editions.length +
  real.releaseFixes.length +
  real.switch2Editions.filter((row) => row.decision === "added").length +
  real.compilations.filter((entry) => entry.members.some((member) => member.pieces?.length)).length +
  real.compilations.length;
check(
  "the real data runs to the end, every entry reported, nothing written",
  [realRun.entries.length, await prisma.game.count() === 0, igdbCalls.length > callsBefore],
  [entryCount, true, true]
);

setIgdbTransport(null);
setIgdbClock(null);
await finish();
