/**
 * Check restore-from-app-cache.ts offline: trimmed copies of the app's cached
 * GraphQL payloads (scripts/fixtures/restore/, no personal values) written as
 * two devices' APICache folders, a small catalog in trophy_test, and IGDB's
 * cover lookups answered by a fake transport.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-restore.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AchievementSetType, AchievementTier, BuylistPriority, PlayMethod, ProductFormat, Region, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase } from "./lib/verify.js";
import { fakeClock } from "./lib/igdb-fake.js";

const { setIgdbClock, setIgdbTransport } = await import("../src/lib/igdb.js");
const { seedPlatforms } = await import("./seed-platforms.js");
const { parseArgs, restoreFromAppCache } = await import("./restore-from-app-cache.js");
const { runProgress } = await import("../src/lib/trophies.js");

const OWNER = "00000000-0000-4000-8000-000000000001";
const FIXTURES = new URL("./fixtures/restore/", import.meta.url);
const fixture = (name: string) => JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8"));

// IGDB game ids by cover image id; cosky is shared by two titles, so it's never asked
const COVERS: Record<string, number> = {
  costar: 9001,
  cohero: 9002,
  cotrio: 9003,
  cokart: 9004,
  coboulder: 9005,
  cosifu: 9006,
  cowild: 9007,
  costorm: 9008,
  cotwin: 9009,
  coghost: 9999,
  coold: 9001,
  cotale: 9020,
  cotale2: 9021,
  cothing: 9041,
  cocosmo: 9050,
  // Compilations' own IGDB games, not Games in the catalog
  coretro: 9061,
  cotripack: 9071,
};
const asked: string[] = [];
// Set to make every IGDB call fail this way
let failure: "network" | 500 | 401 | null = null;
setIgdbClock(fakeClock());
setIgdbTransport({
  fetchToken: async () => ({ access_token: "t", expires_in: 5_000_000 }),
  post: async (endpoint, body) => {
    if (failure === "network") throw new Error("fetch failed");
    if (failure) return { status: failure, text: "failure" };
    const imageId = /image_id = "([^"]+)"/.exec(body)?.[1] ?? "";
    if (endpoint === "covers") asked.push(imageId);
    const rows = endpoint === "covers" && COVERS[imageId] ? [{ image_id: imageId, game: COVERS[imageId] }] : [];
    return { status: 200, text: JSON.stringify(rows) };
  },
});

// Two devices' caches as the app writes them; the newer one holds every file
const recoveryDir = mkdtempSync(join(tmpdir(), "verify-restore-"));
const write = (device: string, name: string, payload: unknown, timestamp: number) => {
  mkdirSync(join(recoveryDir, device, "APICache"), { recursive: true });
  const data = Buffer.from(JSON.stringify(payload)).toString("base64");
  writeFileSync(join(recoveryDir, device, "APICache", name), JSON.stringify({ timestamp, data }));
};
write("simulator-old", "library.json", fixture("library-older.json"), 800_000_000);
for (const name of ["library.json", "collection.json", "buylist.json", "game_old-kart.json", "game_old-boulder.json"]) {
  write("simulator-new", name, fixture(name), 816_000_000);
}

// What the catalog import, the curated compilations and the list imports would have left
await resetDatabase();
await seedPlatforms(prisma, true);
const platformId = async (slug: string) => (await prisma.platform.findUniqueOrThrow({ where: { slug } })).id;
async function game(title: string, igdbId: number, platforms: string[], slug = title.toLowerCase().replace(/\W+/g, "-")) {
  const created = await prisma.game.create({
    data: { title, slug, igdbId, editions: { create: { name: "Standard", slug: "standard", isDefault: true } } },
    include: { editions: true },
  });
  const releases = new Map<string, string>();
  for (const slug of platforms) {
    releases.set(slug, (await prisma.release.create({ data: { editionId: created.editions[0]!.id, platformId: await platformId(slug) } })).id);
  }
  return { id: created.id, releases };
}
const star = await game("Star Drift", 9001, ["nds", "pc"]);
const hero = await game("Hero Quest", 9002, ["switch"]);
const skyGalaxy = await game("Sky Galaxy", 9010, ["switch"]);
const skyGalaxy2 = await game("Sky Galaxy 2", 9011, ["switch"]);
const trio = await game("Trio One", 9003, ["switch", "pc"]);
const trioTwo = await game("Trio Two", 9070, ["switch"]);
const kart = await game("Kart Rush", 9004, ["gba"]);
const boulder = await game("Boulder Dash", 9005, ["gba"]);
const sifu = await game("Sifu", 9006, ["switch"]);
// Wild Breath has a Switch 2 Edition too
const wild = await game("Wild Breath", 9007, ["switch"]);
const wildEdition = await prisma.edition.create({ data: { gameId: wild.id, name: "Nintendo Switch 2 Edition", slug: "nintendo-switch-2-edition" } });
const wildSwitch2 = await prisma.release.create({ data: { editionId: wildEdition.id, platformId: await platformId("switch-2") } });
// So has Storm Run, which the owner has no copy of
const storm = await game("Storm Run", 9008, ["switch"]);
const stormEdition = await prisma.edition.create({ data: { gameId: storm.id, name: "Nintendo Switch 2 Edition", slug: "nintendo-switch-2-edition" } });
const stormSwitch2 = await prisma.release.create({ data: { editionId: stormEdition.id, platformId: await platformId("switch-2") } });
// And Twin Edge, whose Switch copy names a version it lacks
const twin = await game("Twin Edge", 9009, ["switch"]);
const twinEdition = await prisma.edition.create({ data: { gameId: twin.id, name: "Nintendo Switch 2 Edition", slug: "nintendo-switch-2-edition" } });
await prisma.release.create({ data: { editionId: twinEdition.id, platformId: await platformId("switch-2") } });
// Old Tale's DS remake is its own Game, with a second Edition on the DS
const oldTale = await game("Old Tale", 9020, ["nes"]);
const taleRemake = await game("Old Tale", 9021, ["nds"], "old-tale-ds");
const taleDeluxe = await prisma.edition.create({ data: { gameId: taleRemake.id, name: "Deluxe", slug: "deluxe" } });
await prisma.release.create({ data: { editionId: taleDeluxe.id, platformId: await platformId("nds") } });
await prisma.gameRelation.create({ data: { fromGameId: taleRemake.id, toGameId: oldTale.id, kind: "REMAKE_OF" } });
// Thing's Switch Releases are its Remastered Edition's (IGDB #9041, the cached cover's game) and that Edition's Deluxe Edition's
const thing = await game("Thing", 9040, ["ps2"]);
const thingSwitch = new Map<string, string>();
for (const [name, igdbId] of [["Remastered", 9041], ["Deluxe Edition", 9042]] as const) {
  const edition = await prisma.edition.create({ data: { gameId: thing.id, name, slug: name.toLowerCase().replace(/\W+/g, "-") } });
  thingSwitch.set(name, (await prisma.release.create({ data: { editionId: edition.id, platformId: await platformId("switch"), igdbId } })).id);
}
// Cosmo Brawl's only Switch 2 Release is its Deluxe Edition's
const cosmo = await game("Cosmo Brawl", 9050, ["switch"]);
const cosmoDeluxe = await prisma.edition.create({ data: { gameId: cosmo.id, name: "Deluxe Edition", slug: "deluxe-edition" } });
const cosmoSwitch2 = await prisma.release.create({ data: { editionId: cosmoDeluxe.id, platformId: await platformId("switch-2"), igdbId: 9051 } });
const trioSwitch = await prisma.product.create({
  data: {
    name: "Trio Pack",
    platformId: await platformId("switch"),
    format: ProductFormat.CARTRIDGE,
    region: Region.WORLDWIDE,
    releases: { connect: [{ id: trio.releases.get("switch")! }, { id: trioTwo.releases.get("switch")! }] },
  },
});
// Retro Double is a compilation holding Retro Arcade, sold only in it with the compilation's cover, and a bonus game
// (Super Mario Advance: Super Mario Bros. 2 and Mario Bros.)
const retroArcade = await game("Retro Arcade", 9060, ["switch"]);
await prisma.release.update({ where: { id: retroArcade.releases.get("switch")! }, data: { coverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/coretro.jpg" } });
const retroBonus = await game("Retro Bonus", 9062, ["switch"]);
const retroDouble = await prisma.product.create({
  data: {
    name: "Retro Double",
    platformId: await platformId("switch"),
    format: ProductFormat.CARTRIDGE,
    region: Region.WORLDWIDE,
    releases: { connect: [{ id: retroArcade.releases.get("switch")! }, { id: retroBonus.releases.get("switch")! }] },
  },
});
const trioSteam = await prisma.product.create({
  data: { name: "Trio Pack", platformId: await platformId("pc"), format: ProductFormat.DIGITAL, storefront: "Steam", region: Region.WORLDWIDE, releases: { connect: { id: trio.releases.get("pc")! } } },
});
// The Sky Pack compilation holds both Sky Galaxies, which share its cover in the cache
const skyPack = await prisma.product.create({
  data: {
    name: "Sky Pack",
    platformId: await platformId("switch"),
    format: ProductFormat.CARTRIDGE,
    region: Region.WORLDWIDE,
    releases: { connect: [{ id: skyGalaxy.releases.get("switch")! }, { id: skyGalaxy2.releases.get("switch")! }] },
  },
});
// Kart Rush's list grew from three to four since the cache, and was renamed
await prisma.achievementSet.create({
  data: {
    title: "RetroAchievements list",
    type: AchievementSetType.OFFICIAL,
    visibility: "PUBLIC",
    gameId: kart.id,
    releases: { connect: { id: kart.releases.get("gba")! } },
    achievements: {
      create: [
        { title: "Lap One" },
        { title: "Lap Two" },
        { title: "Lap Three" },
        { title: "Lap Four" },
        { title: "Kart Master", tier: AchievementTier.PLATINUM },
      ],
    },
  },
});
await prisma.achievementSet.create({
  data: {
    title: "Official list",
    type: AchievementSetType.OFFICIAL,
    visibility: "PUBLIC",
    gameId: boulder.id,
    releases: { connect: { id: boulder.releases.get("gba")! } },
    achievements: { create: [{ title: "Rock One" }, { title: "Rock Two" }] },
  },
});

const tables = async () => ({
  users: await prisma.user.count(),
  products: await prisma.product.count({ where: { createdByUserId: { not: null } } }),
  copies: await prisma.copy.count(),
  runs: await prisma.run.count(),
  ticks: await prisma.runAchievement.count(),
  trophies: await prisma.trophy.count(),
  buylistItems: await prisma.buylistItem.count(),
});
const reviewRows = () => readFileSync(join(recoveryDir, "review.csv"), "utf8").trim().split("\n").slice(1);
const reasonFor = (title: string) => reviewRows().filter((row) => row.includes(title));
const expected = { users: 1, products: 10, copies: 13, runs: 14, ticks: 4, trophies: 1, buylistItems: 3 };

console.log("\nArguments");
// The owner id comes from a file, so it's never in argv, ps or a traced shell's output
const ownerFile = join(mkdtempSync(join(tmpdir(), "verify-restore-owner-")), "owner-id.txt");
writeFileSync(ownerFile, `${OWNER}\n`);
const refused = (args: string[]) => {
  try {
    parseArgs(args);
    return "accepted";
  } catch (error) {
    return (error as Error).message;
  }
};
check("--owner-file reads the owner id from the file, trimmed", parseArgs(["--owner-file", ownerFile, "--apply"]).owner, OWNER);
writeFileSync(`${ownerFile}.empty`, "\n");
check("an empty owner file is refused", refused(["--owner-file", `${ownerFile}.empty`]), "--owner-file is empty");
check("--owner and --owner-file together are refused", refused(["--owner", OWNER, "--owner-file", ownerFile]), "give --owner or --owner-file, not both");

console.log("\nDry run");
const dry = await restoreFromAppCache(prisma, { owner: OWNER, recoveryDir });
check("a dry run writes nothing", await tables(), { users: 0, products: 0, copies: 0, runs: 0, ticks: 0, trophies: 0, buylistItems: 0 });
check("a dry run reports what --apply creates", dry.counts, expected);
check(
  "IGDB is asked once per cover, never for a shared one",
  [...asked].sort(),
  ["coboulder", "cohero", "cokart", "conone", "cosifu", "costar", "costorm", "cotrio", "cotwin", "cowild", "coghost", "cotale", "cotale2", "cothing", "cocosmo", "coretro", "cotripack"].sort()
);
check("the lookups are kept in cover-ids.json", JSON.parse(readFileSync(join(recoveryDir, "cover-ids.json"), "utf8")).conone, null);

console.log("\nApply");
asked.length = 0;
const applied = await restoreFromAppCache(prisma, { owner: OWNER, recoveryDir, apply: true });
check("cover-ids.json answers the second run", asked, []);
check("--apply creates what the dry run said", applied.counts, expected);
check("the tables hold it", await tables(), expected);
const owner = await prisma.user.findUniqueOrThrow({ where: { supabaseId: OWNER }, include: { profile: true } });
check("the owner's User row is made with only the Supabase id", [owner.email, owner.profile.name, owner.role], [null, null, "USER"]);
check("the newest device's library wins", reasonFor("Old Only").length + (await prisma.run.count({ where: { createdAt: new Date("2025-12-01T10:00:00.000Z") } })), 0);

console.log("\nA plain entry");
const starRun = await prisma.run.findFirstOrThrow({ where: { releaseId: star.releases.get("nds")! }, include: { copy: { include: { product: { include: { releases: true } } } } } });
check("restores a Run as cached", [starRun.status, starRun.method, starRun.deviceId, starRun.createdAt.toISOString()], [
  RunStatus.BACKLOG,
  PlayMethod.NATIVE,
  await platformId("nds"),
  "2026-01-02T10:00:00.000Z",
]);
const starProduct = starRun.copy?.product;
check("with a Copy of a Product made for its Release", [starProduct?.name, starProduct?.format, starProduct?.region, starProduct?.variant, starProduct?.createdByUserId, starProduct?.releases.map((r) => r.id)], [
  "Star Drift",
  ProductFormat.CARTRIDGE,
  Region.NORTH_AMERICA,
  null,
  owner.id,
  [star.releases.get("nds")!],
]);
check("the Copy keeps its flags and note", [starRun.copy?.hasDisc, starRun.copy?.hasBox, starRun.copy?.hasManual, starRun.copy?.notes], [true, true, false, "fixture note"]);

console.log("\nA Switch copy played on Switch 2");
const heroRun = await prisma.run.findFirstOrThrow({ where: { userId: owner.id, release: { edition: { gameId: hero.id } } }, include: { copy: { include: { product: true } } } });
check("is a Run on the Switch Release, on a Switch 2, backward compatible", [heroRun.releaseId, heroRun.deviceId, heroRun.method, heroRun.copy?.product.region], [
  hero.releases.get("switch")!,
  await platformId("switch-2"),
  PlayMethod.BACKWARD_COMPATIBLE,
  Region.EUROPE,
]);
check("and is listed for a look", reasonFor("Hero Quest").some((row) => row.includes("backward compatible")), true);
const wildRun = await prisma.run.findFirstOrThrow({ where: { userId: owner.id, release: { edition: { gameId: wild.id } } } });
check("is on the Switch Release with its copy even when the Game has a Switch 2 Release", [wildRun.releaseId === wild.releases.get("switch"), wildRun.releaseId === wildSwitch2.id, wildRun.method, !!wildRun.copyId], [
  true,
  false,
  PlayMethod.BACKWARD_COMPATIBLE,
  true,
]);
check("which is listed as maybe the Switch 2 Edition", reasonFor("Wild Breath").map((row) => row.split(",").pop()), ["may have been the Switch 2 Edition via upgrade pack"]);

console.log("\nShared covers and unmatched entries");
const skyRuns = await prisma.run.findMany({ where: { release: { edition: { game: { title: { startsWith: "Sky Galaxy" } } } } }, include: { copy: true }, orderBy: { createdAt: "asc" } });
check("a shared cover's entries are told apart by the cached title, and play the owner's Switch copy holding them on Switch 2", skyRuns.map((row) => [row.releaseId, row.method, row.copy?.productId]), [
  [skyGalaxy.releases.get("switch")!, PlayMethod.BACKWARD_COMPATIBLE, skyPack.id],
  [skyGalaxy2.releases.get("switch")!, PlayMethod.BACKWARD_COMPATIBLE, skyPack.id],
]);
check("both are listed as Switch copies played on Switch 2", ["run,Sky Galaxy,", "run,Sky Galaxy 2,"].map((title) => reasonFor(title).map((row) => row.split(",").slice(4).join(","))), [
  ['"Switch copy played on Switch 2: on the Switch Release, backward compatible"'],
  ['"Switch copy played on Switch 2: on the Switch Release, backward compatible"'],
]);
check("a shared cover whose title no one Game has goes to the review file", reasonFor("run,Sky Galaxy 3,").map((row) => row.split(",").slice(4).join(",")), ["cover shared by Sky Galaxy and Sky Galaxy 2 and Sky Galaxy 3"]);
check("a cover IGDB places outside the catalog goes to the review file", reasonFor("Ghost Title").some((row) => row.includes("isn't in the catalog")), true);
check("a cover IGDB doesn't know goes to the review file", reasonFor("Nowhere").some((row) => row.includes("no IGDB game")), true);
check("no Release is made for them", await prisma.release.count(), 27);

console.log("\nGuessed Releases");
const runReasons = (title: string) => reviewRows().filter((row) => row.startsWith(`run,${title},`)).map((row) => row.split(",").slice(4).join(",").replace(/^"|"$/g, "").replace(/""/g, '"'));
check("a run on the Game's only Edition, for a version name it lacks, is listed", runReasons("Boulder Dash"), ["no Edition by that name; on the Game's only Edition, Standard"]);
const stormRun = await prisma.run.findFirstOrThrow({ where: { userId: owner.id, release: { edition: { gameId: storm.id } } } });
check("a run with no version on the only Release off the default Edition is restored", [stormRun.releaseId === stormSwitch2.id, stormRun.method], [true, PlayMethod.NATIVE]);
check("and listed", runReasons("Storm Run"), ["no version cached; on the Game's only switch-2 Release, Nintendo Switch 2 Edition"]);
check("a Switch 2 entry whose Switch copy didn't restore goes to review, not to the Switch 2 Release", [
  await prisma.run.count({ where: { release: { edition: { gameId: twin.id } } } }),
  runReasons("Twin Edge"),
], [0, ["Switch copy played on Switch 2, but the copy wasn't restored on a Switch Release of this Game"]]);

const copyOf = (createdAt: string) => prisma.copy.findFirst({ where: { createdAt: new Date(createdAt) }, include: { product: { include: { releases: true } } } });
const reasons = (prefix: string) => reviewRows().filter((row) => row.startsWith(prefix)).map((row) => row.split(",").slice(4).join(",").replace(/^"|"$/g, ""));
check(
  "a copy cached as Standard, with no default Release on its platform, is the Release there the cover's IGDB game names, and is listed",
  [(await copyOf("2026-01-25T09:00:00.000Z"))?.product.releases.map((r) => r.id), reasons("copy,Thing: Remastered,")],
  [[thingSwitch.get("Remastered")!], ["no Standard Release on switch; on the switch Release of the cover's IGDB game, Remastered"]]
);
const thingRun = await prisma.run.findFirst({ where: { createdAt: new Date("2026-01-25T10:00:00.000Z") } });
check("and its Switch 2 run follows it", [thingRun?.releaseId, thingRun?.method], [thingSwitch.get("Remastered")!, PlayMethod.BACKWARD_COMPATIBLE]);
check(
  "or the Game's only Release there, and is listed",
  [(await copyOf("2026-01-26T09:00:00.000Z"))?.product.releases.map((r) => r.id), reasons("copy,Cosmo Brawl,")],
  [[cosmoSwitch2.id], ["no Standard Release on switch-2; on the Game's only switch-2 Release, Deluxe Edition"]]
);

console.log("\nRemakes");
const taleCopies = await prisma.copy.findMany({ where: { product: { name: "Old Tale" } }, include: { product: { include: { releases: true } } }, orderBy: { createdAt: "asc" } });
check(
  "a cached Remake of the original, and of the remake itself, is the remake Game's default Release on the platform",
  taleCopies.map((copy) => copy.product.releases.map((r) => r.id)),
  [[taleRemake.releases.get("nds")!], [taleRemake.releases.get("nds")!]]
);
const taleRun = await prisma.run.findFirst({ where: { createdAt: new Date("2026-01-23T10:00:00.000Z") } });
check("its run with no version cached plays that Release with that copy", [taleRun?.releaseId, taleRun?.copyId], [taleRemake.releases.get("nds")!, taleCopies[0]?.id]);
check("neither is listed for review", reasonFor("Old Tale"), []);

console.log("\nBundles");
const trioRun = await prisma.run.findFirstOrThrow({ where: { releaseId: trio.releases.get("switch")! }, include: { copy: true } });
check("a bundle item is a Copy of its compilation Product, which the member's Run plays", trioRun.copy?.productId, trioSwitch.id);
const rockRun = await prisma.run.findFirstOrThrow({ where: { releaseId: kart.releases.get("gba")! }, include: { copy: { include: { product: { include: { releases: true } } } } } });
const rock = rockRun.copy?.product;
check("a bundle with no compilation Product is the owner's Product holding its members' Releases", [rock?.name, rock?.platformId, rock?.region, rock?.format, rock?.variant, rock?.createdByUserId, rock?.releases.map((r) => r.id).sort()], [
  "Rock Pack",
  await platformId("gba"),
  Region.EUROPE,
  ProductFormat.CARTRIDGE,
  null,
  owner.id,
  [boulder.releases.get("gba")!, kart.releases.get("gba")!].sort(),
]);
const boulderCopy = await prisma.copy.findFirstOrThrow({ where: { createdAt: new Date("2026-01-20T09:00:00.000Z") }, include: { product: { include: { releases: true } } } });
check("a member's own copy beside the bundle is on its own Product, not the bundle's", [boulderCopy.product.name, boulderCopy.product.releases.map((r) => r.id)], ["Boulder Dash", [boulder.releases.get("gba")!]]);
check("a bundle with an unmatched member goes to the review file, with no Product", [reasonFor("Half Pack").some((row) => row.includes("member Ghost Title")), await prisma.product.count({ where: { name: "Half Pack" } })], [true, 0]);
const buylist = await prisma.buylistItem.findMany({ orderBy: { addedAt: "asc" } });
check("buylist items land on the Release (steam is pc) and the compilation Product, priority kept", buylist.map((item) => [item.releaseId, item.productId, item.priority, item.addedAt.toISOString()]), [
  [star.releases.get("pc")!, null, BuylistPriority.HIGH, "2026-01-15T10:00:00.000Z"],
  [null, trioSteam.id, BuylistPriority.LOW, "2026-01-16T10:00:00.000Z"],
  [null, retroDouble.id, BuylistPriority.MEDIUM, "2026-01-17T10:00:00.000Z"],
]);
const retroCopy = await copyOf("2026-01-27T09:00:00.000Z");
const retroRun = await prisma.run.findFirst({ where: { createdAt: new Date("2026-01-27T10:00:00.000Z") } });
check(
  "a game whose cover is a compilation's own IGDB game is that compilation's Product, by its cached title; its run plays the member carrying that cover",
  [retroCopy?.productId, retroRun?.releaseId, retroRun?.method, retroRun?.copyId === retroCopy?.id, reasons("run,Retro Double,"), reasons("copy,Retro Double,"), reasons("buylist,Retro Double,")],
  [retroDouble.id, retroArcade.releases.get("switch")!, PlayMethod.BACKWARD_COMPATIBLE, true, ["Switch copy played on Switch 2: on the Switch Release, backward compatible"], [], []]
);
const trioTwoRun = await prisma.run.findFirst({ where: { createdAt: new Date("2026-01-08T11:00:00.000Z") }, include: { copy: true } });
check(
  "a bundle entry whose cover is the compilation's plays the member of its cached title, with the bundle's copy",
  [trioTwoRun?.releaseId, trioTwoRun?.copy?.productId, reasons("run,Trio Two,")],
  [trioTwo.releases.get("switch")!, trioSwitch.id, []]
);

console.log("\nCompletion");
const kartRun = await prisma.run.findFirstOrThrow({ where: { releaseId: kart.releases.get("gba")! }, include: { achievements: { include: { achievement: true } }, trophies: true } });
check("ticks are matched by achievement title, across a renamed list", kartRun.achievements.map((tick) => tick.achievement.title).sort(), ["Lap One", "Lap Three", "Lap Two"]);
check("a run the cache shows complete stays complete on a grown list", [kartRun.completedAt?.toISOString(), await runProgress(prisma, kartRun.id)], ["2026-02-01T12:00:00.000Z", { ticked: 3, total: 4 }]);
check("and holds the trophy", kartRun.trophies.map((trophy) => trophy.earnedAt.toISOString()), ["2026-02-01T12:00:00.000Z"]);
check("the report names it", applied.fromCache, ["Kart Rush"]);
const boulderRun = await prisma.run.findFirstOrThrow({ where: { releaseId: boulder.releases.get("gba")! }, include: { achievements: true, trophies: true } });
check("a partly ticked run keeps its ticks and no trophy", [boulderRun.achievements.length, boulderRun.completedAt, boulderRun.trophies.length], [1, null, 0]);

console.log("\nPhysical extras");
const sifuRun = await prisma.run.findFirstOrThrow({ where: { release: { edition: { gameId: sifu.id } } }, include: { copy: { include: { product: { include: { releases: true } } } } } });
const sifuProduct = sifuRun.copy?.product;
check("a physical-extras edition is the base Release, the Copy's Product carries it as its variant", [sifuProduct?.name, sifuProduct?.variant, sifuProduct?.releases.map((r) => r.id)], [
  "Sifu",
  "Vengeance Edition",
  [sifu.releases.get("switch")!],
]);
check("its Switch 2 Run plays that Release", [sifuRun.releaseId, sifuRun.method], [sifu.releases.get("switch")!, PlayMethod.BACKWARD_COMPATIBLE]);

console.log("\nRerun");
const again = await restoreFromAppCache(prisma, { owner: OWNER, recoveryDir, apply: true });
check("a second --apply creates nothing", again.counts, { users: 0, products: 0, copies: 0, runs: 0, ticks: 0, trophies: 0, buylistItems: 0 });
check("and leaves the tables as they were", await tables(), expected);

console.log("\nA member's own copy restored before its bundle");
// Same items, the member's copy first, for another owner (Products are per owner)
const reversedDir = mkdtempSync(join(tmpdir(), "verify-restore-order-"));
const items = fixture("collection.json").myCollection as Array<{ id: string }>;
const reversed = ["col-boulder", "col-rock"].map((id) => items.find((item) => item.id === id));
mkdirSync(join(reversedDir, "device", "APICache"), { recursive: true });
writeFileSync(join(reversedDir, "device", "APICache", "collection.json"), JSON.stringify({ timestamp: 1, data: Buffer.from(JSON.stringify({ myCollection: reversed })).toString("base64") }));
const SECOND = "00000000-0000-4000-8000-000000000002";
const first = await restoreFromAppCache(prisma, { owner: SECOND, recoveryDir: reversedDir, apply: true });
const second = await restoreFromAppCache(prisma, { owner: SECOND, recoveryDir: reversedDir, apply: true });
const secondCopies = await prisma.copy.findMany({ where: { user: { supabaseId: SECOND } }, include: { product: true }, orderBy: { createdAt: "asc" } });
check("each copy is on its own Product, in either order", secondCopies.map((copy) => copy.product.name).sort(), ["Boulder Dash", "Rock Pack"]);
check("and a rerun creates nothing", [first.counts.copies, first.counts.products, second.counts.copies, second.counts.products], [2, 2, 0, 0]);

console.log("\nIGDB failures");
// A cover not yet looked up, and a cover-ids.json from an earlier run
const failingDir = mkdtempSync(join(tmpdir(), "verify-restore-fail-"));
const failingEntry = { ...fixture("library.json").myGamesByStatus[0], gameCoverUrl: "https://images.igdb.com/igdb/image/upload/t_cover_big/cofail.jpg" };
mkdirSync(join(failingDir, "device", "APICache"), { recursive: true });
writeFileSync(join(failingDir, "device", "APICache", "library.json"), JSON.stringify({ timestamp: 1, data: Buffer.from(JSON.stringify({ myGamesByStatus: [failingEntry] })).toString("base64") }));
const earlier = `${JSON.stringify({ costar: 9001 }, null, 2)}\n`;
writeFileSync(join(failingDir, "cover-ids.json"), earlier);
for (const mode of ["network", 500, 401] as const) {
  failure = mode;
  const outcome = await restoreFromAppCache(prisma, { owner: OWNER, recoveryDir: failingDir }).then(
    () => "finished",
    (error: Error) => (/failed after \d+ tries/.test(error.message) ? "threw" : error.message)
  );
  check(`a ${mode} failure throws and caches nothing`, [outcome, readFileSync(join(failingDir, "cover-ids.json"), "utf8") === earlier], ["threw", true]);
}
failure = null;

await finish();
