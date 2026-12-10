/**
 * Check the platform games importer offline: an IGDB world from
 * scripts/fixtures/igdb/import/ answered by a fake transport, written into
 * trophy_test. Every filter drops its fixture game with its reason, the dedupe
 * rules join or keep apart their fixtures, slugs, the default Edition,
 * ReleaseDates per region, the Switch 2 plan CSV, region mode, and reruns
 * after a crash (IGDB failing between platforms, the database failing halfway
 * through a platform) end where an uninterrupted run does.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-catalog-import.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Region } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";
import { fakeClock, fixture } from "./lib/igdb-fake.js";
import { readReviewSheet } from "./lib/review-sheet.js";

const { setIgdbClock, setIgdbTransport } = await import("../src/lib/igdb.js");
const { seedPlatforms } = await import("./seed-platforms.js");
const { importPlatformGames } = await import("./import-platform-games.js");
const { regionOf } = await import("./lib/catalog-import.js");

type Row = { game: number; [key: string]: unknown };
const games = fixture<Array<{ id: number; name: string; platforms: number[] }>>("import/games");
const releaseDates = fixture<Row[]>("import/release-dates");

// Answers the importer's three queries from the fixture world, like IGDB:
// platform pages sorted by name, games and release dates by id.
function useFakeIgdb(failOn?: (endpoint: string, body: string) => boolean) {
  setIgdbClock(fakeClock());
  setIgdbTransport({
    fetchToken: async () => ({ access_token: "t", expires_in: 5_000_000 }),
    post: async (endpoint, body) => {
      if (failOn?.(endpoint, body)) throw new Error("fetch failed");
      const offset = Number(/offset (\d+)/.exec(body)?.[1] ?? 0);
      const ids = new Set((/where (?:id|game) = \(([\d,\s]+)\)/.exec(body)?.[1] ?? "").split(",").map(Number));
      const platform = Number(/where platforms = \((\d+)\)/.exec(body)?.[1]);
      let rows: unknown[] = [];
      if (endpoint === "games" && platform) {
        rows = games.filter((game) => game.platforms.includes(platform)).sort((a, b) => a.name.localeCompare(b.name));
      } else if (endpoint === "games") {
        rows = games.filter((game) => ids.has(game.id));
      } else if (endpoint === "release_dates") {
        rows = releaseDates.filter((row) => ids.has(row.game));
      }
      return { status: 200, text: JSON.stringify(rows.slice(offset, offset + 500)) };
    },
  });
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

// Platforms, their launch order, and three games the catalog has with no IGDB
// id (as curated data would add them)
async function seedCatalog() {
  await resetDatabase();
  await seedPlatforms(prisma, true);
  const platform = async (slug: string) => (await prisma.platform.findUniqueOrThrow({ where: { slug } })).id;
  for (const [slug, date] of [["pc", "1985-11-20"], ["ps4", "2013-11-15"], ["switch", "2017-03-03"], ["switch-2", "2025-06-05"]] as const) {
    await prisma.platformRelease.create({ data: { platformId: await platform(slug), region: "NA", releaseDate: day(date) } });
  }
  const unidentified = async (title: string, slug: string, first: string, onSwitch?: string) =>
    prisma.game.create({
      data: {
        title,
        slug,
        firstReleaseDate: day(first),
        editions: {
          create: {
            name: "Standard",
            slug: "standard",
            isDefault: true,
            ...(onSwitch && {
              releases: {
                create: { platformId: await platform("switch"), releaseDates: { create: { region: Region.NORTH_AMERICA, date: day(onSwitch) } } },
              },
            }),
          },
        },
      },
    });
  await unidentified("Classic Quest", "classic-quest", "1995-06-01");
  await unidentified("Remade Tale", "remade-tale", "1990-01-01");
  await unidentified("Hand Made", "hand-made", "2020-01-01", "2020-01-01");
}

// The catalog as rows that don't depend on generated ids
async function snapshot() {
  const releases = await prisma.release.findMany({
    include: { platform: true, edition: { include: { game: true } }, releaseDates: { orderBy: { region: "asc" } } },
  });
  return releases
    .map((release) =>
      [
        release.edition.game.slug,
        release.edition.game.igdbId,
        release.edition.game.firstReleaseDate?.toISOString().slice(0, 10),
        release.edition.slug,
        release.platform.slug,
        release.igdbId,
        release.coverUrl,
        release.releaseDates.map((row) => `${row.region} ${row.date.toISOString().slice(0, 10)}`).join(", "),
      ].join(" | ")
    )
    .sort();
}

type Result = Awaited<ReturnType<typeof importPlatformGames>>;
const outcome = (result: Result, slug: string) =>
  Object.fromEntries(
    (result.platforms.find((platform) => platform.slug === slug)?.decisions ?? []).map((row) => [row.igdbId, `${row.action} ${row.reason}`])
  );
const tally = (result: Result) => {
  const counts: Record<string, number> = {};
  for (const platform of result.platforms) for (const row of platform.decisions) counts[row.action] = (counts[row.action] ?? 0) + 1;
  return counts;
};

console.log("full import, no --platform");
useFakeIgdb();
await seedCatalog();
const planOut = join(mkdtempSync(join(tmpdir(), "catalog-import-")), "plan.csv");
const dryRun = await importPlatformGames(prisma, {});
check("a dry run writes nothing", [await prisma.game.count(), await prisma.release.count()], [3, 1]);
const full = await importPlatformGames(prisma, { apply: true, planOut });
check("a dry run plans what the apply does", tally(dryRun), tally(full));
const order = full.platforms.map((platform) => platform.slug);
check(
  "platforms run oldest launch first, Switch before Switch 2, undated ones after",
  [order.slice(0, 4), order.length, order.includes("steam-deck")],
  [["pc", "ps4", "switch", "switch-2"], 38, false]
);

check("PC: the quality bar for high-shovelware platforms", outcome(full, "pc"), { 3004: "skip below-quality-bar" });
check("PS4: every game is new", outcome(full, "ps4"), {
  3031: "create new-game",
  3032: "create new-game",
  3050: "create new-game",
  3052: "create new-game",
});
check("Switch: each filter and dedupe rule with its reason", outcome(full, "switch"), {
  3001: "skip non-retail",
  3002: "skip non-retail",
  3003: "skip below-quality-bar",
  3005: "skip japanese-title",
  3006: "skip weird-title",
  3007: "create new-game",
  3008: "skip no-shipped-release",
  3009: "skip no-shipped-release",
  3010: "skip no-shipped-release",
  3020: "join same-title",
  3021: "create new-game",
  3022: "skip unidentified-title-on-platform",
  3030: "join igdb-port",
  3032: "join same-igdb-id",
  3040: "create new-game",
  3041: "skip title-on-platform",
  3042: "create new-game",
  3043: "create new-game",
  3051: "join same-developer",
  3053: "create new-game",
  3060: "create new-game",
  3061: "skip game-on-platform",
  3070: "create new-game",
  3080: "create new-game",
});
check("Switch 2: a game already on Switch needs an edition name", outcome(full, "switch-2"), {
  3070: "skip needs-edition-name",
  3071: "create new-game",
});

const releasesOf = async (slug: string) =>
  (await prisma.release.findMany({ where: { edition: { game: { slug } } }, include: { platform: true } }))
    .map((release) => `${release.platform.slug} #${release.igdbId} ${release.coverUrl ?? "-"}`)
    .sort();
check(
  "ported games become one Game with a Release per platform; a second IGDB entry keeps its own cover",
  [await releasesOf("port-hero"), await releasesOf("twin-platforms")],
  [
    ["ps4 #3031 -", "switch #3030 https://images.igdb.com/igdb/image/upload/t_cover_big/co3030.jpg"],
    ["ps4 #3032 -", "switch #3032 -"],
  ]
);
check(
  "same title: joins within 5 years without an IGDB id, or by a shared developer within a year",
  [await releasesOf("classic-quest"), await releasesOf("dev-twin")],
  [["switch #3020 https://images.igdb.com/igdb/image/upload/t_cover_big/co3020.jpg"], ["ps4 #3050 -", "switch #3051 https://images.igdb.com/igdb/image/upload/t_cover_big/co3051.jpg"]]
);
const gamesTitled = async (title: string) =>
  (await prisma.game.findMany({ where: { title }, orderBy: { slug: "asc" } })).map((game) => `${game.slug} #${game.igdbId}`);
check(
  "same title kept apart: decades apart, other developers, a re-release with an old first release",
  [await gamesTitled("Remade Tale"), await gamesTitled("Dev Stranger"), await gamesTitled("Sonic Same"), await gamesTitled("Double Entry")],
  [
    ["remade-tale #null", "remade-tale-1 #3021"],
    ["dev-stranger #3052", "dev-stranger-1 #3053"],
    ["sonic-same #3042", "sonic-same-1 #3043"],
    ["double-entry #3040"],
  ]
);
check(
  "IGDB's UUID slug suffix is stripped",
  (await prisma.game.findUnique({ where: { igdbId: 3080 } }))?.slug,
  "uuid-solo"
);
const portHero = await prisma.game.findUniqueOrThrow({ where: { slug: "port-hero" } });
check(
  "a new Game carries IGDB's metadata and its first Western release",
  [portHero.title, portHero.searchTitle, portHero.igdbId, portHero.description, portHero.coverUrl, portHero.developer, portHero.publisher, portHero.genre, portHero.firstReleaseDate?.toISOString().slice(0, 10), portHero.type],
  ["Port Hero", "porthero", 3031, "Run and jump.", "https://images.igdb.com/igdb/image/upload/t_cover_big/co3031.jpg", "Hero Studio", "Big Pub", "Platform, Adventure", "2018-05-10", "BASE_GAME"]
);
const editions = await prisma.edition.findMany();
check(
  "every Game has exactly one Edition, the default Standard",
  [editions.length, await prisma.game.count(), editions.every((edition) => edition.isDefault && edition.slug === "standard" && edition.name === "Standard")],
  [await prisma.game.count(), await prisma.game.count(), true]
);
const portHeroSwitch = await prisma.release.findFirstOrThrow({ where: { igdbId: 3030 }, include: { releaseDates: { orderBy: { region: "asc" } } } });
check(
  "one ReleaseDate per region from shipped dates on the platform, earliest kept, NZ as Australia, China as Asia",
  portHeroSwitch.releaseDates.map((row) => `${row.region} ${row.date.toISOString().slice(0, 10)}`),
  ["NORTH_AMERICA 2018-05-10", "EUROPE 2018-05-18", "JAPAN 2018-04-01", "ASIA 2019-01-01", "AUSTRALIA 2018-05-24"]
);
check(
  "IGDB regions map to the Region enum",
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(regionOf),
  ["EUROPE", "NORTH_AMERICA", "AUSTRALIA", "AUSTRALIA", "JAPAN", "ASIA", "ASIA", "WORLDWIDE", "KOREA", "BRAZIL", "OTHER"]
);
check("Switch 2 Edition rows create no Release", await releasesOf("switch-star"), ["switch #3070 -"]);
const sheet = readReviewSheet(planOut, ["platform", "action", "family_slug", "switch_2_release", "igdb_game", "edition_name"], []);
check(
  "the plan CSV lists the Switch 2 game in the reviewed sheet's columns",
  sheet.filter((row) => row.values.action === "needs-edition-name").map((row) => row.values),
  [{ platform: "switch-2", action: "needs-edition-name", family_slug: "switch-star", switch_2_release: "2025-06-05", igdb_game: "switch-star #3070", edition_name: "" }]
);
const complete = await snapshot();

console.log("rerun");
const again = await importPlatformGames(prisma, { apply: true });
check("a second apply creates and joins nothing", [tally(again).create ?? 0, tally(again).join ?? 0], [0, 0]);
check("a second apply leaves the catalog as it was", await snapshot(), complete);
check("games already on the platform are skipped by IGDB id", outcome(again, "ps4")[3031], "skip already-imported");

console.log("crash and rerun");
await seedCatalog();
useFakeIgdb((endpoint, body) => endpoint === "games" && body.includes("platforms = (130)"));
const crashed = await importPlatformGames(prisma, { apply: true }).then(
  () => "finished",
  (error: Error) => error.message
);
check("IGDB failing on the Switch platform stops the run", [/failed after \d+ tries/.test(crashed), await prisma.release.count()], [true, 5]);
useFakeIgdb();
await importPlatformGames(prisma, { apply: true });
check("rerun after IGDB failed between platforms ends like an uninterrupted run", await snapshot(), complete);

await seedCatalog();
let writes = 0;
// The importer's writes are game.create, release.create and edition.create; the 11th fails
const tripping = <T extends object>(delegate: T): T =>
  new Proxy(delegate, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== "create" || typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (++writes > 10) throw new Error("simulated crash");
        return value.apply(target, args);
      };
    },
  });
const crashingDb = new Proxy(prisma, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (key === "game" || key === "release" || key === "edition") return tripping(value as object);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
const midCrash = await importPlatformGames(crashingDb, { apply: true }).then(
  () => "finished",
  (error: Error) => error.message
);
check("the database failing halfway through Switch stops the run", [midCrash, (await snapshot()).length < complete.length], ["simulated crash", true]);
await importPlatformGames(prisma, { apply: true });
check("rerun after a crash halfway through a platform ends like an uninterrupted run", await snapshot(), complete);

console.log("options");
await seedCatalog();
const japanese = await importPlatformGames(prisma, { platforms: ["switch"], includeJapaneseTitles: true });
check("--include-japanese-titles keeps a Japanese-script title", outcome(japanese, "switch")[3005], "create new-game");
const jp = await importPlatformGames(prisma, { platforms: ["switch"], region: "JP", apply: true });
const japanOnly = await prisma.game.findUnique({ where: { igdbId: 3009 } });
check(
  "--region JP imports by Japanese releases and dates the Game by them",
  [outcome(jp, "switch")[3009], japanOnly?.firstReleaseDate?.toISOString().slice(0, 10), outcome(jp, "switch")[3040]],
  ["create new-game", "2020-02-02", "skip no-shipped-release"]
);
check(
  "an unknown platform is refused",
  await importPlatformGames(prisma, { platforms: ["steam"] }).then(() => "ran", (error: Error) => error.message),
  "Unknown platform or platform without releases: steam"
);

console.log("platform order (R45)");
// Two Mind Gates on PS4 days apart: PS4 runs first and skips the second as a title already there, then Switch makes it a
// Game. One run ends where the next one would, with it on PS4 too: its IGDB identity beats the title collision
const first = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
games.push(
  { id: 3901, name: "Mind Gate", platforms: [48], cover: { id: 3901, image_id: "co3901" }, rating_count: 5 } as (typeof games)[number],
  { id: 3902, name: "Mind Gate", platforms: [48, 130], cover: { id: 3902, image_id: "co3902" }, rating_count: 5 } as (typeof games)[number]
);
releaseDates.push(
  { game: 3901, platform: 48, release_region: 2, date: first("2021-07-19") },
  { game: 3902, platform: 48, release_region: 2, date: first("2021-07-20") },
  { game: 3902, platform: 130, release_region: 2, date: first("2021-07-20") }
);
await seedCatalog();
const ordered = await importPlatformGames(prisma, { platforms: ["ps4", "switch"], apply: true });
const mindGate = async () =>
  (await prisma.release.findMany({ where: { edition: { game: { igdbId: 3902 } } }, include: { platform: true } })).map((release) => `${release.platform.slug} #${release.igdbId}`).sort();
const afterOne = [outcome(ordered, "ps4")[3902], outcome(ordered, "switch")[3902], await mindGate()];
const orderedAgain = await importPlatformGames(prisma, { platforms: ["ps4", "switch"], apply: true });
check(
  "a game skipped for another's title on an earlier platform joins its own Game made later in the same run",
  [afterOne, tally(orderedAgain).create ?? 0, tally(orderedAgain).join ?? 0],
  [["join same-igdb-id", "create new-game", ["ps4 #3902", "switch #3902"]], 0, 0]
);

setIgdbTransport(null);
setIgdbClock(null);
await finish();
