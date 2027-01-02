/**
 * Check the catalog read API: game(slug or id) nesting editions and releases, dlc(id),
 * games(search, platformSlug) through trigram, LIKE and the normalized
 * searchTitle, release(id).gatingAchievementSets against gatingSetsWhere,
 * platforms and platform(slug), and browsing: games' six orders (cursor paging
 * included) and hasAchievements, Game.achievementCount and trophyCount, and
 * popularGames and randomGames. The admin section checks the catalog deletes,
 * which refuse on user data and otherwise remove exactly their rows.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-catalog.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, Region, UserRole } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

const { gatingSetsWhere, runProgress, settleReleaseTrophies } = await import("../src/lib/trophies.js");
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
check(
  "game(id) finds the game a search hit names",
  (await run<{ game: { slug: string } }>(null, `query($id: ID) { game(id: $id) { slug } }`, { id: game.id })).game.slug,
  "ocarina-of-time"
);
const gameArgsError = (args: string) => run(null, `{ game${args} { id } }`).then(() => "no error", (error: Error) => error.message);
check(
  "game takes exactly one of id and slug",
  [await gameArgsError(`(id: "${game.id}", slug: "ocarina-of-time")`), await gameArgsError("")],
  ["Pass exactly one of id and slug.", "Pass exactly one of id and slug."]
);
check(
  "dlc(id)",
  (await run<{ dlc: { slug: string; game: { slug: string } } }>(null, `query($id: ID!) { dlc(id: $id) { slug game { slug } } }`, { id: dlc.id })).dlc,
  { slug: "bonus-quest", game: { slug: "ocarina-of-time" } }
);
check("unknown dlc is null", (await run<{ dlc: null }>(null, `{ dlc(id: "nope") { id } }`)).dlc, null);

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
    coverUrl: string | null;
    releaseDates: { region: string; date: string }[];
    achievementSets: { title: string }[];
    gatingAchievementSets: { id: string }[];
  };
}>(null, `query($id: ID!) { release(id: $id) { edition { name } platform { slug } coverUrl releaseDates { region date }
  achievementSets { title } gatingAchievementSets { id } } }`, { id: rN64.id });
check("release edition and platform", [r.release.edition.name, r.release.platform.slug], ["Standard", "n64"]);
check("release coverUrl", r.release.coverUrl, "https://x/n64.jpg");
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
await prisma.platform.update({
  where: { id: switchP.id },
  data: {
    consolePictureUrl: "https://x/switch.png",
    promotionalPictures: ["https://x/promo-1.jpg", "https://x/promo-2.jpg"],
    launchDates: {
      create: [
        { region: "JP", releaseDate: new Date("2017-03-03T00:00:00Z") },
        { region: "NA", releaseDate: new Date("2017-03-03T00:00:00Z") },
        { region: "WW", releaseDate: new Date("2017-03-02T00:00:00Z") },
      ],
    },
  },
});
check(
  "platform(slug) with its pictures, launch dates (earliest first) and compatibility",
  (await run<{ platform: Record<string, unknown> }>(
    null,
    `{ platform(slug: "switch") { name consolePictureUrl promotionalPictures launchDates { region date } compatibleWith { platform { slug } } } }`
  )).platform,
  {
    name: "Nintendo Switch",
    consolePictureUrl: "https://x/switch.png",
    promotionalPictures: ["https://x/promo-1.jpg", "https://x/promo-2.jpg"],
    launchDates: [
      { region: "WW", date: "2017-03-02T00:00:00.000Z" },
      { region: "JP", date: "2017-03-03T00:00:00.000Z" },
      { region: "NA", date: "2017-03-03T00:00:00.000Z" },
    ],
    compatibleWith: [{ platform: { slug: "n64" } }],
  }
);
check("unknown platform is null", (await run<{ platform: null }>(null, `{ platform(slug: "nope") { id } }`)).platform, null);

console.log("curation mutations");
type Res = { success: boolean; id: string | null; error: { code: string; field: string | null; message?: string } | null };
const gql = async (user: Awaited<ReturnType<typeof prisma.user.create>> | null, source: string, variables?: Record<string, unknown>) => {
  const data = await run<Record<string, Res>>(user, source, variables);
  return Object.values(data)[0];
};
const plain = await prisma.user.create({ data: { profile: { create: { supabaseId: "cur-user" } } } });
const trusted = await prisma.user.create({ data: { profile: { create: { supabaseId: "cur-trusted" } }, role: UserRole.TRUSTED } });
const admin = await prisma.user.create({ data: { profile: { create: { supabaseId: "cur-admin" } }, role: UserRole.ADMIN } });
const code = (r: Res) => r.error?.code ?? null;

const CREATE_GAME = `mutation($input: CreateGameInput!) { createGame(input: $input) { success id error { code field } } }`;
const denied = await gql(plain, CREATE_GAME, { input: { title: "Hades" } });
check("a USER can't createGame", [denied.success, code(denied)], [false, "FORBIDDEN"]);
check("signed out can't createGame", code(await gql(null, CREATE_GAME, { input: { title: "Hades" } })), "UNAUTHORIZED");
const made = await gql(trusted, CREATE_GAME, { input: { title: "Pokémon Red" } });
check("TRUSTED createGame", made.success, true);
const created = await prisma.game.findUniqueOrThrow({ where: { id: made.id! }, include: { editions: true } });
check("new game: slug and searchTitle", [created.slug, created.searchTitle], ["pokemon-red", "pokemonred"]);
check(
  "new game has exactly one Edition, default Standard",
  created.editions.map((e) => [e.name, e.slug, e.isDefault]),
  [["Standard", "standard", true]]
);
check("duplicate slug is rejected", code(await gql(trusted, CREATE_GAME, { input: { title: "Pokémon Red" } })), "ALREADY_EXISTS");
await gql(trusted, `mutation($id: ID!, $input: UpdateGameInput!) { updateGame(id: $id, input: $input) { success id error { code } } }`, {
  id: made.id,
  input: { title: "Pokémon Blue", developer: "Game Freak" },
});
const renamed = await prisma.game.findUniqueOrThrow({ where: { id: made.id! } });
check("updateGame re-normalizes searchTitle", [renamed.title, renamed.searchTitle, renamed.developer], ["Pokémon Blue", "pokemonblue", "Game Freak"]);
const other = await gql(trusted, CREATE_GAME, { input: { title: "Pokémon Red Remake", type: "BASE_GAME" } });
const rel = await gql(
  trusted,
  `mutation($f: ID!, $t: ID!) { relateGames(from: $f, to: $t, kind: REMAKE_OF) { success id error { code } } }`,
  { f: other.id, t: made.id }
);
check("relateGames", [rel.success, await prisma.gameRelation.count({ where: { fromGameId: other.id!, toGameId: made.id! } })], [true, 1]);
check(
  "relateGames to itself is rejected",
  code(await gql(trusted, `mutation($f: ID!) { relateGames(from: $f, to: $f, kind: BASED_ON) { success id error { code } } }`, { f: made.id })),
  "VALIDATION_ERROR"
);

console.log("editions, releases, DLC, platforms");
const CREATE_EDITION = `mutation($input: CreateEditionInput!) { createEdition(input: $input) { success id error { code } } }`;
const UPDATE_EDITION = `mutation($id: ID!, $input: UpdateEditionInput!) { updateEdition(id: $id, input: $input) { success id error { code } } }`;
const stdEdition = created.editions[0];
const goty = await gql(trusted, CREATE_EDITION, { input: { gameId: made.id, name: "Game of the Year" } });
check("createEdition", [goty.success, (await prisma.edition.findUniqueOrThrow({ where: { id: goty.id! } })).slug], [true, "game-of-the-year"]);
await gql(trusted, UPDATE_EDITION, { id: goty.id, input: { isDefault: true } });
const defaults = async () => (await prisma.edition.findMany({ where: { gameId: made.id! }, orderBy: { name: "asc" } })).filter((e) => e.isDefault).map((e) => e.name);
check("making an Edition the default moves the default", await defaults(), ["Game of the Year"]);
check("the default can't be switched off directly", code(await gql(trusted, UPDATE_EDITION, { id: goty.id, input: { isDefault: false } })), "VALIDATION_ERROR");
await gql(trusted, UPDATE_EDITION, { id: stdEdition.id, input: { isDefault: true } });
check("still exactly one default", await defaults(), ["Standard"]);

const gba = await prisma.platform.create({ data: { name: "Game Boy Advance", slug: "gba" } });
const newPlatform = `mutation($input: CreatePlatformInput!) { createPlatform(input: $input) { success id error { code } } }`;
check("a TRUSTED user can't createPlatform", code(await gql(trusted, newPlatform, { input: { name: "Wii" } })), "FORBIDDEN");
const wii = await gql(admin, newPlatform, { input: { name: "Wii", kind: "CONSOLE" } });
check("ADMIN createPlatform", [wii.success, (await prisma.platform.findUniqueOrThrow({ where: { id: wii.id! } })).slug], [true, "wii"]);
const PICS = ["https://assets.example.test/wii-1.jpg", "https://assets.example.test/wii-2.jpg"];
const picUpdate = await gql(admin, `mutation($id: ID!, $input: UpdatePlatformInput!) { updatePlatform(id: $id, input: $input) { success } }`, { id: wii.id, input: { promotionalPictures: PICS } });
check("updatePlatform sets promotionalPictures", [picUpdate.success, (await prisma.platform.findUniqueOrThrow({ where: { id: wii.id! } })).promotionalPictures], [true, PICS]);
const picCreate = await gql(admin, newPlatform, { input: { name: "Wii U", promotionalPictures: PICS } });
check("createPlatform sets promotionalPictures", (await prisma.platform.findUniqueOrThrow({ where: { id: picCreate.id! } })).promotionalPictures, PICS);
const URL_ERR = (r: { error?: { code: string; field: string | null } | null }) => [r.error?.code, r.error?.field];
const UPD_PIC = `mutation($id: ID!, $input: UpdatePlatformInput!) { updatePlatform(id: $id, input: $input) { success error { code field } } }`;
const NEW_PIC = `mutation($input: CreatePlatformInput!) { createPlatform(input: $input) { success error { code field } } }`;
const longUrl = `https://assets.example.test/${"a".repeat(2048)}`;
check("a javascript: promotional picture is refused", URL_ERR(await gql(admin, UPD_PIC, { id: wii.id, input: { promotionalPictures: ["javascript:alert(1)"] } })), ["VALIDATION_ERROR", "promotionalPictures"]);
check("a non-URL promotional picture is refused", URL_ERR(await gql(admin, UPD_PIC, { id: wii.id, input: { promotionalPictures: ["nope"] } })), ["VALIDATION_ERROR", "promotionalPictures"]);
check("11 promotional pictures are refused", URL_ERR(await gql(admin, UPD_PIC, { id: wii.id, input: { promotionalPictures: Array.from({ length: 11 }, (_, i) => `https://assets.example.test/${i}.jpg`) } })), ["VALIDATION_ERROR", "promotionalPictures"]);
check("a promotional picture over 2048 characters is refused", URL_ERR(await gql(admin, UPD_PIC, { id: wii.id, input: { promotionalPictures: [longUrl] } })), ["VALIDATION_ERROR", "promotionalPictures"]);
check("createPlatform refuses a javascript: promotional picture", URL_ERR(await gql(admin, NEW_PIC, { input: { name: "Bad Pics", promotionalPictures: ["javascript:alert(1)"] } })), ["VALIDATION_ERROR", "promotionalPictures"]);
check("a javascript: console picture is refused", URL_ERR(await gql(admin, UPD_PIC, { id: wii.id, input: { consolePictureUrl: "javascript:alert(1)" } })), ["VALIDATION_ERROR", "consolePictureUrl"]);
check("createPlatform refuses a javascript: console picture", URL_ERR(await gql(admin, NEW_PIC, { input: { name: "Bad Console", consolePictureUrl: "data:text/html,x" } })), ["VALIDATION_ERROR", "consolePictureUrl"]);
check("refused pictures saved nothing", (await prisma.platform.findUniqueOrThrow({ where: { id: wii.id! } })).promotionalPictures, PICS);
check("a valid list of 10 saves", (await gql(admin, UPD_PIC, { id: wii.id, input: { promotionalPictures: Array.from({ length: 10 }, (_, i) => `https://assets.example.test/${i}.jpg`), consolePictureUrl: "http://assets.example.test/c.png" } })).success, true);
check("a TRUSTED user can't updatePlatform's pictures", code(await gql(trusted, UPD_PIC, { id: wii.id, input: { promotionalPictures: PICS } })), "FORBIDDEN");
const SET_COMPAT = `mutation($d: ID!, $p: ID!) { setCompatibility(deviceId: $d, playsId: $p, method: BACKWARD_COMPATIBLE, note: "Wii U") { success id error { code } } }`;
check("TRUSTED can't setCompatibility", code(await gql(trusted, SET_COMPAT, { d: wii.id, p: gba.id })), "FORBIDDEN");
await gql(admin, SET_COMPAT, { d: wii.id, p: gba.id });
await gql(admin, SET_COMPAT, { d: wii.id, p: gba.id });
check("ADMIN setCompatibility upserts", await prisma.platformCompatibility.count({ where: { deviceId: wii.id! } }), 1);

// Without Redis each cache call prints a notice, so counting them shows which
// writes clear the cached game searches and autocomplete (two patterns each)
const cacheClears = async (write: () => Promise<unknown>) => {
  const warn = console.warn;
  let notices = 0;
  console.warn = (message?: unknown, ...rest: unknown[]) =>
    String(message).includes("REDIS_URL not configured") ? void notices++ : warn(message, ...rest);
  try {
    await write();
  } finally {
    console.warn = warn;
  }
  return notices / 2;
};
const CREATE_RELEASE = `mutation($input: CreateReleaseInput!) { createRelease(input: $input) { success id error { code } } }`;
let relGba!: Res;
check(
  "createRelease clears the game caches",
  await cacheClears(async () => (relGba = await gql(trusted, CREATE_RELEASE, { input: { editionId: stdEdition.id, platformId: gba.id } }))),
  1
);
check("createRelease", relGba.success, true);
const UPDATE_RELEASE = `mutation($id: ID!, $input: UpdateReleaseInput!) { updateRelease(id: $id, input: $input) { success id error { code } } }`;
const UPDATE_GAME = `mutation($id: ID!, $input: UpdateGameInput!) { updateGame(id: $id, input: $input) { success id error { code } } }`;
check(
  "cover changes clear them; other edits don't",
  [
    await cacheClears(() => gql(trusted, UPDATE_RELEASE, { id: relGba.id, input: { coverUrl: "https://x/gba-old.jpg" } })),
    await cacheClears(() => gql(trusted, UPDATE_RELEASE, { id: relGba.id, input: { description: "A port" } })),
    await cacheClears(() => gql(trusted, UPDATE_GAME, { id: made.id, input: { coverUrl: "https://x/blue.jpg" } })),
    await cacheClears(() => gql(trusted, UPDATE_GAME, { id: made.id, input: { genre: "RPG" } })),
  ],
  [1, 0, 1, 0]
);
check("a second release on the same platform is rejected", code(await gql(trusted, CREATE_RELEASE, { input: { editionId: stdEdition.id, platformId: gba.id } })), "ALREADY_EXISTS");
const deviceOnly = await prisma.platform.create({ data: { name: "Analogue Pocket", slug: "pocket", hasReleases: false } });
check("a device-only platform can't hold releases", code(await gql(trusted, CREATE_RELEASE, { input: { editionId: stdEdition.id, platformId: deviceOnly.id } })), "VALIDATION_ERROR");
await gql(trusted, `mutation($id: ID!, $input: UpdateReleaseInput!) { updateRelease(id: $id, input: $input) { success id error { code } } }`, { id: relGba.id, input: { coverUrl: "https://x/gba.jpg" } });
check("updateRelease", (await prisma.release.findUniqueOrThrow({ where: { id: relGba.id! } })).coverUrl, "https://x/gba.jpg");
const SET_DATE = `mutation($r: ID!, $d: DateTime!) { setReleaseDate(releaseId: $r, region: JAPAN, date: $d) { success id error { code } } }`;
await gql(trusted, SET_DATE, { r: relGba.id, d: "1996-02-27T00:00:00.000Z" });
await gql(trusted, SET_DATE, { r: relGba.id, d: "1996-03-01T00:00:00.000Z" });
check(
  "setReleaseDate upserts per region",
  (await prisma.releaseDate.findMany({ where: { releaseId: relGba.id! } })).map((d) => [d.region, d.date.toISOString()]),
  [["JAPAN", "1996-03-01T00:00:00.000Z"]]
);

const CREATE_DLC = `mutation($input: CreateDlcInput!) { createDlc(input: $input) { success id error { code } } }`;
const dlcMade = await gql(trusted, CREATE_DLC, { input: { gameId: made.id, name: "Cerulean Cave", releaseIds: [relGba.id] } });
check("createDlc links releases", [dlcMade.success, await prisma.release.count({ where: { dlcs: { some: { id: dlcMade.id! } } } })], [true, 1]);
await gql(trusted, `mutation($id: ID!, $input: UpdateDlcInput!) { updateDlc(id: $id, input: $input) { success id error { code } } }`, { id: dlcMade.id, input: { description: "A cave" } });
check("updateDlc", (await prisma.dLC.findUniqueOrThrow({ where: { id: dlcMade.id! } })).description, "A cave");
check("USER can't createDlc", code(await gql(plain, CREATE_DLC, { input: { gameId: made.id, name: "Nope" } })), "FORBIDDEN");

console.log("achievement lists");
const CREATE_SET = `mutation($input: CreateAchievementSetInput!) { createAchievementSet(input: $input) { success id error { code field } } }`;
const mine = await gql(plain, CREATE_SET, { input: { gameId: made.id, title: "My checklist", type: "CUSTOM", visibility: "PRIVATE", releaseIds: [relGba.id] } });
const mineRow = await prisma.achievementSet.findUniqueOrThrow({ where: { id: mine.id! } });
check("a USER can create a PRIVATE CUSTOM list", [mine.success, mineRow.type, mineRow.visibility, mineRow.createdByUserId], [true, "CUSTOM", "PRIVATE", plain.id]);
check("a USER can't create an OFFICIAL list", code(await gql(plain, CREATE_SET, { input: { gameId: made.id, title: "Trophies", type: "OFFICIAL", releaseIds: [relGba.id] } })), "FORBIDDEN");
const wiiGame = await gql(trusted, CREATE_GAME, { input: { title: "Elsewhere" } });
const elsewhereRelease = await prisma.release.create({
  data: { platformId: gba.id, editionId: (await prisma.edition.findFirstOrThrow({ where: { gameId: wiiGame.id! } })).id },
});
check(
  "linking a list to a release of another game is rejected",
  code(await gql(trusted, CREATE_SET, { input: { gameId: made.id, title: "Cross", type: "OFFICIAL", releaseIds: [elsewhereRelease.id] } })),
  "VALIDATION_ERROR"
);
const CREATE_ACH = `mutation($input: CreateAchievementInput!) { createAchievement(input: $input) { success id error { code } } }`;
check(
  "another user can't edit a CUSTOM list",
  code(await gql(await prisma.user.create({ data: { profile: { create: { supabaseId: "cur-other" } } } }), CREATE_ACH, { input: { achievementSetId: mine.id, title: "x" } })),
  "NOT_FOUND"
);
check("the creator adds to their CUSTOM list", (await gql(plain, CREATE_ACH, { input: { achievementSetId: mine.id, title: "Catch 'em" } })).success, true);
const officialList = await gql(trusted, CREATE_SET, { input: { gameId: made.id, title: "Trophies", type: "OFFICIAL", releaseIds: [relGba.id] } });
const madePrivate = await gql(
  trusted,
  `mutation($id: ID!) { updateAchievementSet(id: $id, input: { visibility: PRIVATE }) { success id error { code field } } }`,
  { id: officialList.id }
);
check("only a custom list's visibility can change (a validation error)", [madePrivate.error?.code, madePrivate.error?.field], ["VALIDATION_ERROR", "visibility"]);

// A game with releases and runs to watch settling
const fixture = async (label: string) => {
  const g = await prisma.game.create({ data: { title: `Settle ${label}`, slug: `settle-${label}` } });
  const ed = await prisma.edition.create({ data: { gameId: g.id, name: "Standard", slug: "standard", isDefault: true } });
  const release = await prisma.release.create({ data: { editionId: ed.id, platformId: gba.id } });
  const player = await prisma.user.create({ data: { profile: { create: { supabaseId: `cur-player-${label}` } } } });
  const newRun = (userId = player.id) => prisma.run.create({ data: { userId, releaseId: release.id, status: "PLAYING" } });
  const list = (title: string, data: Record<string, unknown> = {}) =>
    prisma.achievementSet.create({ data: { title, gameId: g.id, releases: { connect: { id: release.id } }, ...data } });
  const ach = (setId: string, title: string) => prisma.achievement.create({ data: { title, achievementSetId: setId } });
  const tick = (runId: string, achievementId: string) => prisma.runAchievement.create({ data: { runId, achievementId } });
  return { g, ed, release, player, newRun, list, ach, tick };
};

// Flipping countsTowardTrophy off (by script) completes a run that only lacked that list
const f1 = await fixture("flag");
const main = await f1.list("Main");
const restating = await f1.list("Restating");
const m1 = await f1.ach(main.id, "m1");
await f1.ach(restating.id, "r1");
const run1 = await f1.newRun();
await f1.tick(run1.id, m1.id);
await settleReleaseTrophies(prisma, f1.release.id);
check("a run lacking a list isn't complete", (await prisma.run.findUniqueOrThrow({ where: { id: run1.id } })).completedAt, null);
await prisma.achievementSet.update({ where: { id: restating.id }, data: { countsTowardTrophy: false } });
await settleReleaseTrophies(prisma, f1.release.id);
check(
  "countsTowardTrophy off completes the run and awards the trophy",
  [(await prisma.run.findUniqueOrThrow({ where: { id: run1.id } })).completedAt !== null, await prisma.trophy.count({ where: { runId: run1.id } })],
  [true, 1]
);

// Deleting the one achievement a run lacked completes it
const f2 = await fixture("delete");
const list2 = await f2.list("Main");
const d1 = await f2.ach(list2.id, "d1");
const d2 = await f2.ach(list2.id, "d2");
const run2 = await f2.newRun();
await f2.tick(run2.id, d1.id);
check("a run lacking an achievement isn't complete", (await runProgress(prisma, run2.id)).total, 2);
const DEL_ACH = `mutation($id: ID!) { deleteAchievement(id: $id) { success id error { code } } }`;
check("a USER can't delete from an OFFICIAL list", code(await gql(plain, DEL_ACH, { id: d2.id })), "FORBIDDEN");
check("TRUSTED deleteAchievement", (await gql(trusted, DEL_ACH, { id: d2.id })).success, true);
check(
  "deleting the lacked achievement completes the run",
  [(await prisma.run.findUniqueOrThrow({ where: { id: run2.id } })).completedAt !== null, await prisma.trophy.count({ where: { runId: run2.id } })],
  [true, 1]
);

// Deleting a whole list settles too
const f3 = await fixture("dellist");
const keep = await f3.list("Keep");
const drop = await f3.list("Drop");
const k1 = await f3.ach(keep.id, "k1");
await f3.ach(drop.id, "x1");
const run3 = await f3.newRun();
await f3.tick(run3.id, k1.id);
check("TRUSTED deleteAchievementSet", (await gql(trusted, `mutation($id: ID!) { deleteAchievementSet(id: $id) { success id error { code } } }`, { id: drop.id })).success, true);
check("deleting a list completes a run that lacked only it", (await prisma.run.findUniqueOrThrow({ where: { id: run3.id } })).completedAt !== null, true);

// A raised bar never takes a trophy away
const f4 = await fixture("dlcbar");
const base = await f4.list("Main");
const b1 = await f4.ach(base.id, "b1");
const dlc4 = await prisma.dLC.create({ data: { gameId: f4.g.id, name: "Expansion", slug: "expansion" } });
const dlcList = await f4.list("Expansion list", { dlcId: dlc4.id });
await f4.ach(dlcList.id, "e1");
const holder = await f4.newRun();
await f4.tick(holder.id, b1.id);
await settleReleaseTrophies(prisma, f4.release.id);
const heldAt = (await prisma.run.findUniqueOrThrow({ where: { id: holder.id } })).completedAt;
const fresh = await f4.newRun((await prisma.user.create({ data: { profile: { create: { supabaseId: "cur-player-dlcbar-2" } } } })).id);
check("the holder is complete before the DLC is included", heldAt !== null, true);
const include = await gql(trusted, UPDATE_EDITION, { id: f4.ed.id, input: { includedDlcIds: [dlc4.id] } });
check("updateEdition includedDlcIds", [include.success, await prisma.edition.count({ where: { id: f4.ed.id, includedDlcs: { some: { id: dlc4.id } } } })], [true, 1]);
const after = await prisma.run.findUniqueOrThrow({ where: { id: holder.id } });
check("a raised bar keeps the holder's completedAt and Trophy", [after.completedAt?.getTime(), await prisma.trophy.count({ where: { runId: holder.id } })], [heldAt?.getTime(), 1]);
check("a run that wasn't complete now counts the DLC list", await runProgress(prisma, fresh.id), { ticked: 0, total: 2 });
// Lowering the bar again settles: the run lacking only the DLC list completes
await f4.tick(fresh.id, b1.id);
await gql(trusted, UPDATE_EDITION, { id: f4.ed.id, input: { includedDlcIds: [] } });
check("removing the DLC lowers the bar and completes the run lacking it", (await prisma.run.findUniqueOrThrow({ where: { id: fresh.id } })).completedAt !== null, true);

// Changing a list's releases settles the ones it left
const f5 = await fixture("unlink");
const extra = await f5.list("Extra");
const extraAch = await f5.ach(extra.id, "x");
const base5 = await f5.list("Base");
const b5 = await f5.ach(base5.id, "b");
const run5 = await f5.newRun();
await f5.tick(run5.id, b5.id);
check("lacking the extra list, not complete", (await runProgress(prisma, run5.id)).total, 2);
await gql(trusted, `mutation($id: ID!, $input: UpdateAchievementSetInput!) { updateAchievementSet(id: $id, input: $input) { success id error { code } } }`, {
  id: extra.id,
  input: { releaseIds: [] },
});
check("unlinking a list from a release completes the run lacking it", (await prisma.run.findUniqueOrThrow({ where: { id: run5.id } })).completedAt !== null, true);
void extraAch;
check("updateAchievementSet takes no countsTowardTrophy", code(await gql(trusted, `mutation($id: ID!) { updateAchievementSet(id: $id, input: { countsTowardTrophy: false }) { success id error { code } } }`, { id: extra.id }).catch(() => ({ success: false, id: null, error: { code: "REJECTED", field: null } }))), "REJECTED");

console.log("platform seed");
const { seedPlatforms } = await import("./seed-platforms.js");
await resetDatabase();
await seedPlatforms(prisma, true);
const seededCounts = async () => [await prisma.platform.count(), await prisma.platformCompatibility.count()];
const afterFirst = await seededCounts();
const rerun = await seedPlatforms(prisma, true);
check("seeding twice changes nothing", [await seededCounts(), rerun.created, rerun.updated, rerun.compatibilityCreated], [afterFirst, 0, 0, 0]);
const seeded = await run<{ platforms: { slug: string; compatibleWith: { platform: { slug: string }; method: string }[] }[] }>(
  null,
  `{ platforms { slug compatibleWith { platform { slug } method } } }`
);
check("the seed makes 41 platforms and 41 compatibility rows", afterFirst, [41, 41]);
check(
  "Steam, Epic and GOG are storefronts, not platforms",
  await prisma.platform.count({ where: { slug: { in: ["steam", "epic", "gog"] } } }),
  0
);
check("ps2 plays ps1 by backward compatibility", seeded.platforms.find((x) => x.slug === "ps2")?.compatibleWith, [{ platform: { slug: "ps1" }, method: "BACKWARD_COMPATIBLE" }]);
const plays = (slug: string) =>
  seeded.platforms.find((x) => x.slug === slug)?.compatibleWith.map((row) => `${row.platform.slug} ${row.method}`).sort();
const nso = ["game-boy", "game-boy-color", "gba", "genesis", "n64", "nes", "snes"].map((slug) => `${slug} OFFICIAL_EMULATION`);
check("Switch plays the NSO libraries without GameCube", plays("switch"), nso);
check(
  "Switch 2 plays the same plus GameCube, and Switch releases",
  plays("switch-2"),
  [...nso, "gamecube OFFICIAL_EMULATION", "switch BACKWARD_COMPATIBLE"].sort()
);
check(
  "Steam Deck, Analogue Pocket and MiSTer hold no releases",
  (await prisma.platform.findMany({ where: { hasReleases: false }, orderBy: { slug: "asc" } })).map((x) => x.slug),
  ["analogue-pocket", "mister", "steam-deck"]
);

console.log("platform launch dates");
const { importPlatformLaunchDates } = await import("./import-platform-release-dates.js");
const { setIgdbTransport } = await import("../src/lib/igdb.js");
const day = (human: string, date: string, release_region: number) => ({ human, date: Date.parse(`${date}T00:00:00Z`) / 1000, release_region });
const igdbPlatforms = [
  { id: 5, name: "Wii", versions: [
    { id: 1, name: "Initial version", platform_version_release_dates: [
      day("Nov 19, 2006", "2006-11-19", 2), day("Dec 08, 2006", "2006-12-08", 1), day("Dec 02, 2006", "2006-12-02", 5),
      day("Feb 07, 2006", "2006-02-07", 3), day("Dec 07, 2006", "2006-12-07", 4), day("Dec 2006", "2006-12-31", 10),
    ] },
    { id: 2, name: "Wii Mini", platform_version_release_dates: [day("Nov 07, 2012", "2012-11-07", 2)] },
  ] },
  { id: 48, name: "PlayStation 4", versions: [
    { id: 3, name: "Initial version", platform_version_release_dates: [
      day("Nov 15, 2013", "2013-11-15", 2), day("Nov 29, 2013", "2013-11-29", 1), day("Feb 2014", "2014-02-28", 5),
    ] },
  ] },
  { id: 46, name: "PlayStation Vita", versions: [
    { id: 4, name: "PlayStation Vita", platform_version_release_dates: [day("Feb 15, 2012", "2012-02-15", 2)] },
    { id: 5, name: "PlayStation TV", platform_version_release_dates: [day("Nov 14, 2013", "2013-11-14", 5)] },
  ] },
];
setIgdbTransport({
  fetchToken: async () => ({ access_token: "t", expires_in: 5_000_000 }),
  post: async () => ({ status: 200, text: JSON.stringify(igdbPlatforms) }),
});
await resetDatabase();
await seedPlatforms(prisma, true);
const dryRun = await importPlatformLaunchDates(prisma, false);
check("a dry run writes nothing", [dryRun.created, dryRun.planned, await prisma.platformRelease.count()], [0, 14, 0]);
const applied = await importPlatformLaunchDates(prisma, true);
const launches = (await prisma.platformRelease.findMany({ include: { platform: true } }))
  .map((row) => `${row.platform.slug} ${row.region} ${row.releaseDate.toISOString().slice(0, 10)}`)
  .sort();
check("one row per platform and region, hand table fixes applied, month-only dates and PlayStation TV skipped", [applied.created, launches], [
  14,
  [
    "android WW 2008-09-23",
    "ios WW 2007-06-29",
    "linux WW 1991-09-17",
    "macos WW 2001-03-24",
    "pc WW 1985-11-20",
    "ps4 EU 2013-11-29",
    "ps4 JP 2014-02-22",
    "ps4 NA 2013-11-15",
    "vita NA 2012-02-15",
    "wii AU 2006-12-07",
    "wii EU 2006-12-08",
    "wii JP 2006-12-02",
    "wii NA 2006-11-19",
    "wii OTHER 2006-12-07",
  ],
]);
const again = await importPlatformLaunchDates(prisma, true);
check("a second apply creates nothing", [again.created, again.planned, await prisma.platformRelease.count()], [0, 0, 14]);
check("platforms without releases get no launch dates", await prisma.platformRelease.count({ where: { platform: { hasReleases: false } } }), 0);
setIgdbTransport(null);

console.log("browsing: orders, the trophies filter, counts and popular games");
await resetDatabase();
// A failed request reads as its error, so a missing field fails its check instead of the script
const orError = (error: Error) => error.message;
type BrowseNode = { slug: string; achievementCount: number; trophyCount: number };
type BrowsePage = { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string }; edges: { cursor: string; node: BrowseNode }[] };
const BROWSE = `query($orderBy: GameOrderBy, $seed: Int, $hasAchievements: Boolean, $platformSlug: String, $search: String, $type: GameType,
  $first: Int, $after: String, $last: Int, $before: String) {
  games(orderBy: $orderBy, seed: $seed, hasAchievements: $hasAchievements, platformSlug: $platformSlug, search: $search, type: $type,
    first: $first, after: $after, last: $last, before: $before) {
    totalCount pageInfo { hasNextPage endCursor } edges { cursor node { slug achievementCount trophyCount } } } }`;
const browsePage = (variables: Record<string, unknown>) =>
  run<{ games: BrowsePage }>(null, BROWSE, { first: 10, ...variables }).then((data) => data.games);
const browseSlugs = (variables: Record<string, unknown>) =>
  browsePage(variables).then((page) => page.edges.map((edge) => edge.node.slug), orError);
const popular = (limit?: number) =>
  run<{ popularGames: { slug: string }[] }>(null, `query($limit: Int) { popularGames(limit: $limit) { slug } }`, { limit }).then(
    (data) => data.popularGames.map((game) => game.slug),
    orError
  );

check("popularGames on an empty catalog is empty", await popular(3), []);

// Three games in the well-known list, one of them without a cover, and one that isn't in the list
const { WELL_KNOWN_IGDB_IDS } = await import("../src/lib/well-known-games.js");
const coverUrl = "https://example.com/cover.jpg";
await prisma.game.createMany({
  data: [
    { title: "Known One", slug: "known-one", igdbId: WELL_KNOWN_IGDB_IDS[0], coverUrl },
    { title: "Known Two", slug: "known-two", igdbId: WELL_KNOWN_IGDB_IDS[1], coverUrl },
    { title: "Known Without Cover", slug: "known-without-cover", igdbId: WELL_KNOWN_IGDB_IDS[2] },
    { title: "Obscure", slug: "obscure", igdbId: -1, coverUrl },
  ],
});
const random = (limit?: number) =>
  run<{ randomGames: { slug: string }[] }>(null, `query($limit: Int) { randomGames(limit: $limit) { slug } }`, { limit }).then(
    (data) => data.randomGames.map((game) => game.slug),
    orError
  );
const sorted = (slugs: Awaited<ReturnType<typeof random>>) => (Array.isArray(slugs) ? slugs.sort() : slugs);
check("randomGames picks well-known games with a cover", sorted(await random()), ["known-one", "known-two"]);
check("randomGames keeps to its limit", [(await random(1)).length, await random(-1)], [1, []]);
const shuffle = (seed: number) => browseSlugs({ orderBy: "RANDOM", seed });
const shuffles = await Promise.all(Array.from({ length: 20 }, (_, seed) => shuffle(seed)));
check("orderBy RANDOM puts the well-known games with a cover first, on every seed", [...new Set(shuffles.map((slugs) => slugs.slice(0, 2).sort().join()))], ["known-one,known-two"]);
check("orderBy RANDOM keeps the rest of the catalog after them", [...new Set(shuffles.map((slugs) => slugs.slice(2).sort().join()))], ["known-without-cover,obscure"]);
check("another seed is another order, the same seed the same one", [new Set(shuffles.map(String)).size > 1, await shuffle(7)], [true, shuffles[7]]);
const walked: string[] = [];
for (let after: string | undefined, more = true; more && walked.length < 9; ) {
  const page = await browsePage({ orderBy: "RANDOM", seed: 7, first: 1, after });
  walked.push(...page.edges.map((edge) => edge.node.slug));
  ({ endCursor: after, hasNextPage: more } = page.pageInfo);
}
check("orderBy RANDOM pages through every game once, in its own order", walked, shuffles[7]);
await prisma.game.deleteMany({ where: { slug: { in: ["known-one", "known-two", "known-without-cover", "obscure"] } } });

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const browseConsole = await prisma.platform.create({ data: { name: "Browse Console", slug: "browse" } });
const browseHandheld = await prisma.platform.create({ data: { name: "Browse Handheld", slug: "browse-handheld" } });
const browseGame = async (gameTitle: string, createdDaysAgo: number) => {
  const row = await prisma.game.create({
    data: {
      title: gameTitle,
      slug: gameTitle.toLowerCase().replace(/ /g, "-"),
      searchTitle: normalizeForSearch(gameTitle),
      createdAt: daysAgo(createdDaysAgo),
    },
  });
  const edition = await prisma.edition.create({ data: { gameId: row.id, name: "Standard", slug: "standard", isDefault: true } });
  const release = await prisma.release.create({ data: { editionId: edition.id, platformId: browseConsole.id } });
  return { ...row, edition, release };
};
// Created oldest first: Delta Echo, Bravo, Alpha, Echo, Charlie, so creation order matches no other order
const alpha = await browseGame("Alpha", 3);
const bravo = await browseGame("Bravo", 4);
const charlie = await browseGame("Charlie", 1);
const deltaEcho = await browseGame("Delta Echo", 5);
const echo = await browseGame("Echo", 2);
for (const g of [alpha, echo]) {
  await prisma.release.create({ data: { editionId: g.edition.id, platformId: browseHandheld.id } });
}

await prisma.game.update({ where: { id: echo.id }, data: { type: "MOD" } });
check("games(type:) keeps only that type", [await browseSlugs({ type: "MOD" }), await browseSlugs({ type: "ROM_HACK" })], [["echo"], []]);
check("games(type: BASE_GAME) leaves the mod out", await browseSlugs({ type: "BASE_GAME" }), ["alpha", "bravo", "charlie", "delta-echo"]);

const listOwner = await prisma.user.create({ data: { profile: { create: { supabaseId: "browse-owner" } } } });
const player = await prisma.user.create({ data: { profile: { create: { supabaseId: "browse-player" } } } });
let listNumber = 0;
const browseList = async (g: { id: string; release: { id: string } }, achievements: number, data: Record<string, unknown> = {}, platinum = false) => {
  const set = await prisma.achievementSet.create({
    data: { title: `List ${++listNumber}`, gameId: g.id, releases: { connect: { id: g.release.id } }, ...data },
  });
  await prisma.achievement.createMany({
    data: [
      ...Array.from({ length: achievements }, (_, i) => ({ title: `Achievement ${i}`, achievementSetId: set.id })),
      ...(platinum ? [{ title: "Platinum", tier: "PLATINUM" as const, achievementSetId: set.id }] : []),
    ],
  });
};
const privateList = { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE, createdByUserId: listOwner.id };
// Counted: official, completionist and published custom lists, less the Platinum.
// Not counted: a private custom list, a list that doesn't count toward the trophy, a lone Platinum.
await browseList(alpha, 2, {}, true);
await browseList(bravo, 1);
await browseList(bravo, 5, privateList);
await browseList(charlie, 4, { countsTowardTrophy: false });
await browseList(charlie, 3, { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PUBLIC, createdByUserId: listOwner.id });
await browseList(deltaEcho, 2, privateList);
await browseList(deltaEcho, 0, {}, true);
await browseList(echo, 2, { type: AchievementSetType.COMPLETIONIST });

// Ties break by title: Alpha before Echo on 2
check("popularGames with no runs or trophies orders by achievementCount", await popular(3), ["charlie", "alpha", "echo"]);

// Trophies come from month-old runs, so they aren't recent adds
const browseRun = (user: { id: string }, release: { id: string }, createdDaysAgo: number) =>
  prisma.run.create({ data: { userId: user.id, releaseId: release.id, status: "COMPLETED", createdAt: daysAgo(createdDaysAgo) } });
// Delta Echo has no trophies and no counted achievements, only two players
await browseRun(listOwner, deltaEcho.release, 30);
await browseRun(player, deltaEcho.release, 30);
check("popularGames puts a game with month-old runs before a game with none", await popular(2), ["delta-echo", "charlie"]);
const browseTrophy = async (user: { id: string }, release: { id: string }) => {
  const earning = await browseRun(user, release, 30);
  await prisma.trophy.create({ data: { userId: user.id, releaseId: release.id, runId: earning.id } });
};
await browseTrophy(player, bravo.release);
await browseTrophy(listOwner, bravo.release);
await browseTrophy(player, charlie.release);
await browseTrophy(player, echo.release);
// Two hours over a week old: not a recent add, in any session time zone
await browseRun(player, alpha.release, 7 + 2 / 24);

check(
  "Game.achievementCount and trophyCount",
  await browsePage({}).then((page) => page.edges.map((edge) => edge.node), orError),
  [
    { slug: "alpha", achievementCount: 2, trophyCount: 0 },
    { slug: "bravo", achievementCount: 1, trophyCount: 2 },
    { slug: "charlie", achievementCount: 3, trophyCount: 1 },
    { slug: "delta-echo", achievementCount: 0, trophyCount: 0 },
    { slug: "echo", achievementCount: 2, trophyCount: 1 },
  ]
);
check(
  "a private list's owner still gets the public count, next to the list itself",
  await run<{ game: { achievementSets: { title: string }[]; achievementCount: number; editions: { slug: string }[]; trophyCount: number } }>(
    listOwner,
    `{ game(slug: "delta-echo") { achievementSets { title } achievementCount editions { slug } trophyCount } }`
  ).then((data) => data.game, orError),
  { achievementSets: [{ title: "List 6" }, { title: "List 7" }], achievementCount: 0, editions: [{ slug: "standard" }], trophyCount: 0 }
);

const orders: [string, string[]][] = [
  ["TITLE_ASC", ["alpha", "bravo", "charlie", "delta-echo", "echo"]],
  ["TITLE_DESC", ["echo", "delta-echo", "charlie", "bravo", "alpha"]],
  ["CREATED_AT_DESC", ["charlie", "echo", "alpha", "bravo", "delta-echo"]],
  ["CREATED_AT_ASC", ["delta-echo", "bravo", "alpha", "echo", "charlie"]],
  // Ties break by title: Alpha before Echo on 2, Charlie before Echo on 1
  ["ACHIEVEMENT_COUNT_DESC", ["charlie", "alpha", "echo", "bravo", "delta-echo"]],
  ["TROPHY_COUNT_DESC", ["bravo", "charlie", "echo", "alpha", "delta-echo"]],
];
for (const [orderBy, expected] of orders) {
  check(`orderBy ${orderBy}`, await browseSlugs({ orderBy }), expected);
}
check("TITLE_ASC is the default", await browseSlugs({}), orders[0][1]);

check("hasAchievements: true", await browseSlugs({ hasAchievements: true }), ["alpha", "bravo", "charlie", "echo"]);
check("hasAchievements: false", await browseSlugs({ hasAchievements: false }), ["delta-echo"]);
check(
  "hasAchievements under a count order, with its total",
  await browsePage({ hasAchievements: true, orderBy: "ACHIEVEMENT_COUNT_DESC" }).then(
    (page) => [page.totalCount, page.edges.map((edge) => edge.node.slug)],
    orError
  ),
  [4, ["charlie", "alpha", "echo", "bravo"]]
);
check(
  "platformSlug under a count order",
  await browseSlugs({ platformSlug: "browse-handheld", orderBy: "TROPHY_COUNT_DESC" }),
  ["echo", "alpha"]
);

const pages: string[][] = [];
const hasNext: boolean[] = [];
let afterCursor: string | null = null;
do {
  const page: BrowsePage | string = await browsePage({ orderBy: "ACHIEVEMENT_COUNT_DESC", first: 2, after: afterCursor }).catch(orError);
  if (typeof page === "string") {
    pages.push([page]);
    break;
  }
  pages.push(page.edges.map((edge) => edge.node.slug));
  hasNext.push(page.pageInfo.hasNextPage);
  afterCursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
} while (afterCursor && pages.length < 5);
check(
  "ACHIEVEMENT_COUNT_DESC pages with after keep the order, with no repeats",
  [pages, hasNext],
  [[["charlie", "alpha"], ["echo", "bravo"], ["delta-echo"]], [true, true, false]]
);
const lastCursor = await browsePage({ orderBy: "ACHIEVEMENT_COUNT_DESC" }).then((page) => page.edges[4].cursor, orError);
check(
  "and pages backward with before",
  await browseSlugs({ orderBy: "ACHIEVEMENT_COUNT_DESC", first: undefined, last: 2, before: lastCursor }),
  ["echo", "bravo"]
);

// "Echo" is the closer match, though "Delta Echo" comes first by title
check("search without orderBy ranks by relevance", await browseSlugs({ search: "echo" }), ["echo", "delta-echo"]);
// "Delta Echo" is the closer match, though Echo is newer
check(
  "search with orderBy: CREATED_AT_DESC returns newest first",
  [await browseSlugs({ search: "delta echo" }), await browseSlugs({ search: "delta echo", orderBy: "CREATED_AT_DESC" })],
  [["delta-echo", "echo"], ["echo", "delta-echo"]]
);
check(
  "search with hasAchievements",
  await browsePage({ search: "echo", hasAchievements: true }).then((page) => [page.totalCount, page.edges.map((edge) => edge.node.slug)], orError),
  [1, ["echo"]]
);

// Bravo and Delta Echo have two players each, the rest one
check("popularGames with no recent runs ranks by players, then trophies", await popular(), ["bravo", "delta-echo", "charlie", "echo", "alpha"]);
await browseRun(player, echo.release, 1);
await browseRun(listOwner, echo.release, 2);
check("popularGames ranks recent players first", await popular(3), ["echo", "bravo", "delta-echo"]);
// One player's three runs this week are one recent player, fewer than Echo's two
for (const days of [1, 2, 3]) await browseRun(player, alpha.release, days);
check("popularGames counts players, not runs", await popular(2), ["echo", "alpha"]);
check("popularGames lists a thin catalog once each, up to the default 6", await popular(), ["echo", "alpha", "bravo", "delta-echo", "charlie"]);

/** Prisma operations, raw ones included, that one request makes, sorted. */
async function operations(source: string) {
  const { graphql } = await import("graphql");
  const { schema } = await import("../src/schema/index.js");
  const seen: string[] = [];
  const client = prisma.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        seen.push(model ? `${model}.${operation}` : operation);
        return query(args);
      },
    },
  });
  const result = await graphql({ schema, source, contextValue: { prisma: client, user: null, authUserId: null, accessToken: null } });
  return result.errors?.length ? result.errors.map((error) => error.message).join("\n") : seen.sort();
}
const COUNTS = "edges { node { achievementCount trophyCount } }";
check(
  "a page of games with counts costs no query per game",
  [
    await operations(`{ games(first: 50) { ${COUNTS} } }`),
    await operations(`{ games(first: 50, orderBy: TROPHY_COUNT_DESC) { ${COUNTS} } }`),
    await operations(`{ popularGames(limit: 50) { achievementCount trophyCount } }`),
  ],
  [
    ["$queryRaw", "Game.findMany"],
    ["$queryRaw", "Game.findMany"],
    ["$queryRaw", "Game.findMany"],
  ]
);

console.log("admin: deletes refuse on user data");
await resetDatabase();
const adm = await prisma.user.create({ data: { profile: { create: { supabaseId: "adm-admin" } }, role: UserRole.ADMIN } });
const curator = await prisma.user.create({ data: { profile: { create: { supabaseId: "adm-trusted" } }, role: UserRole.TRUSTED } });
const fan = await prisma.user.create({ data: { profile: { create: { supabaseId: "adm-fan" } } } });
const admConsole = await prisma.platform.create({ data: { name: "Admin Console", slug: "admin-console" } });

// Every table a catalog delete could touch, so a check can say exactly what changed
const TABLES = [
  "Game", "Edition", "Release", "ReleaseDate", "DLC", "AchievementSet", "Achievement", "GameRelation", "Product",
  "Platform", "PlatformRelease", "PlatformCompatibility", "Run", "RunAchievement", "Trophy", "Copy", "BuylistItem",
  "ProfileShowcaseEntry", "_ProductReleases", "_ProductDLCs", "_AchievementSetReleases", "_DLCReleases", "_EditionDLCs",
];
const tally = async () => {
  const counts: Record<string, number> = {};
  for (const table of TABLES) {
    counts[table] = Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}"`))[0].n);
  }
  return counts;
};
/** The rows a write added (+) or removed (-), by table. */
const delta = async (write: () => Promise<unknown>) => {
  const before = await tally();
  const result = await write();
  const after = await tally();
  const changed = Object.fromEntries(TABLES.filter((t) => after[t] !== before[t]).map((t) => [t, after[t] - before[t]]));
  return { result: result as Res, changed };
};
const refusal = (r: Res) => [r.success, r.error?.code ?? null, r.error?.message ?? null];

// A game with a row of every kind a delete removes: two editions, a release
// each (one dated), DLC in the GOTY edition, a base list and a DLC list, a
// product holding the standard release and the DLC, and a relation
const survivor = await prisma.game.create({ data: { title: "Survivor", slug: "survivor" } });
const doomed = async (slug: string) => {
  const g = await prisma.game.create({ data: { title: slug, slug } });
  const std = await prisma.edition.create({ data: { gameId: g.id, name: "Standard", slug: "standard", isDefault: true } });
  const goty = await prisma.edition.create({ data: { gameId: g.id, name: "GOTY", slug: "goty" } });
  const dlc = await prisma.dLC.create({ data: { gameId: g.id, name: "Expansion", slug: "expansion", editions: { connect: { id: goty.id } } } });
  const rStd = await prisma.release.create({
    data: { editionId: std.id, platformId: admConsole.id, releaseDates: { create: { region: Region.JAPAN, date: new Date("2001-01-01") } } },
  });
  const rGoty = await prisma.release.create({ data: { editionId: goty.id, platformId: admConsole.id, dlcs: { connect: { id: dlc.id } } } });
  const list = await prisma.achievementSet.create({
    data: { title: "Trophies", gameId: g.id, releases: { connect: [{ id: rStd.id }, { id: rGoty.id }] }, achievements: { create: { title: "a1" } } },
    include: { achievements: true },
  });
  const dlcList = await prisma.achievementSet.create({
    data: { title: "Expansion", gameId: g.id, dlcId: dlc.id, releases: { connect: { id: rGoty.id } }, achievements: { create: { title: "e1" } } },
    include: { achievements: true },
  });
  const product = await prisma.product.create({
    data: { name: slug, platformId: admConsole.id, format: "DISC", region: Region.JAPAN, releases: { connect: { id: rStd.id } }, includedDlcs: { connect: { id: dlc.id } } },
  });
  await prisma.gameRelation.create({ data: { fromGameId: g.id, toGameId: survivor.id, kind: "REMAKE_OF" } });
  return { g, std, goty, dlc, rStd, rGoty, list, dlcList, product };
};
const playRun = (releaseId: string, userId = fan.id) => prisma.run.create({ data: { userId, releaseId, status: "PLAYING" } });

const DELETE = (name: string) => `mutation($id: ID!) { ${name}(id: $id) { success id error { code message field } } }`;
for (const name of ["deleteGame", "deleteRelease", "deleteEdition", "deleteDlc"]) {
  check(`a TRUSTED user can't ${name}`, code(await gql(curator, DELETE(name), { id: "nope" })), "FORBIDDEN");
}
check("signed out can't deleteGame", code(await gql(null, DELETE("deleteGame"), { id: "nope" })), "UNAUTHORIZED");
check("deleteGame of a missing game", code(await gql(adm, DELETE("deleteGame"), { id: "nope" })), "NOT_FOUND");

// deleteRelease: unlinks products and lists, takes its dates
const dr = await doomed("del-release");
let attached = await playRun(dr.rStd.id);
let tried = await delta(() => gql(adm, DELETE("deleteRelease"), { id: dr.rStd.id }));
check("deleteRelease refuses with one run, naming the count", [refusal(tried.result), tried.changed], [[false, "VALIDATION_ERROR", "User data still depends on this release: 1 run."], {}]);
await prisma.run.delete({ where: { id: attached.id } });
const fanCopy = await prisma.copy.create({ data: { userId: fan.id, productId: dr.product.id } });
const fanWish = await prisma.buylistItem.create({ data: { userId: fan.id, releaseId: dr.rStd.id } });
const fanList = await prisma.achievementSet.create({
  data: { title: "My list", type: "CUSTOM", gameId: dr.g.id, createdByUserId: fan.id, releases: { connect: { id: dr.rStd.id } } },
});
tried = await delta(() => gql(adm, DELETE("deleteRelease"), { id: dr.rStd.id }));
check(
  "deleteRelease refuses on a copy of a product holding it, a buylist item and another user's list",
  [refusal(tried.result), tried.changed],
  [[false, "VALIDATION_ERROR", "User data still depends on this release: 1 copy, 1 buylist item, 1 custom list."], {}]
);
await prisma.copy.delete({ where: { id: fanCopy.id } });
await prisma.buylistItem.delete({ where: { id: fanWish.id } });
await prisma.achievementSet.delete({ where: { id: fanList.id } });
tried = await delta(() => gql(adm, DELETE("deleteRelease"), { id: dr.rStd.id }));
check(
  "deleteRelease refuses while a product would hold no release",
  [refusal(tried.result), tried.changed],
  [[false, "VALIDATION_ERROR", "1 product holds only this release. Delete it first."], {}]
);
await prisma.product.update({ where: { id: dr.product.id }, data: { releases: { connect: { id: dr.rGoty.id } } } });
tried = await delta(() => gql(adm, DELETE("deleteRelease"), { id: dr.rStd.id }));
check(
  "deleteRelease when clean removes it and its dates, and unlinks its product and list",
  [tried.result.success, tried.changed],
  [true, { Release: -1, ReleaseDate: -1, _ProductReleases: -1, _AchievementSetReleases: -1 }]
);
check(
  "a product holding two releases survives deleting one of them, and the list stays",
  [
    (await prisma.product.findUniqueOrThrow({ where: { id: dr.product.id }, include: { releases: true } })).releases.map((r) => r.id),
    await prisma.achievementSet.count({ where: { id: dr.list.id } }),
  ],
  [[dr.rGoty.id], 1]
);

// deleteEdition: never the default; otherwise takes its releases
const de = await doomed("del-edition");
tried = await delta(() => gql(adm, DELETE("deleteEdition"), { id: de.std.id }));
check("deleteEdition refuses the default edition", [tried.result.success, code(tried.result), tried.changed], [false, "VALIDATION_ERROR", {}]);
attached = await playRun(de.rGoty.id);
tried = await delta(() => gql(adm, DELETE("deleteEdition"), { id: de.goty.id }));
check("deleteEdition refuses with one run on its release", [refusal(tried.result), tried.changed], [[false, "VALIDATION_ERROR", "User data still depends on this edition: 1 run."], {}]);
await prisma.run.delete({ where: { id: attached.id } });
tried = await delta(() => gql(adm, DELETE("deleteEdition"), { id: de.goty.id }));
check(
  "deleteEdition when clean removes it and its release, unlinking DLC and lists",
  [tried.result.success, tried.changed],
  [true, { Edition: -1, Release: -1, _AchievementSetReleases: -2, _DLCReleases: -1, _EditionDLCs: -1 }]
);

// deleteDlc: takes its lists, refuses on their ticks, settles the releases they gated
const dd = await doomed("del-dlc");
attached = await playRun(dd.rGoty.id);
await prisma.runAchievement.create({ data: { runId: attached.id, achievementId: dd.dlcList.achievements[0].id } });
tried = await delta(() => gql(adm, DELETE("deleteDlc"), { id: dd.dlc.id }));
check("deleteDlc refuses with one run ticking its list", [refusal(tried.result), tried.changed], [[false, "VALIDATION_ERROR", "User data still depends on this DLC: 1 ticked achievement."], {}]);
await prisma.run.delete({ where: { id: attached.id } });
const productCopy = await prisma.copy.create({ data: { userId: fan.id, productId: dd.product.id } });
check("deleteDlc refuses on a copy of a product including it", refusal(await gql(adm, DELETE("deleteDlc"), { id: dd.dlc.id })), [false, "VALIDATION_ERROR", "User data still depends on this DLC: 1 copy."]);
await prisma.copy.delete({ where: { id: productCopy.id } });
const dlcOnly = await prisma.product.create({
  data: { name: "Expansion code", platformId: admConsole.id, format: "DOWNLOAD_CODE", region: Region.JAPAN, includedDlcs: { connect: { id: dd.dlc.id } } },
});
check(
  "deleteDlc refuses while a product would hold nothing",
  refusal(await gql(adm, DELETE("deleteDlc"), { id: dd.dlc.id })),
  [false, "VALIDATION_ERROR", "1 product holds only this DLC. Delete it first."]
);
await prisma.product.delete({ where: { id: dlcOnly.id } });
// A GOTY run with the base list done lacks only the DLC list
const lacking = await playRun(dd.rGoty.id);
await prisma.runAchievement.create({ data: { runId: lacking.id, achievementId: dd.list.achievements[0].id } });
check("a GOTY run lacking only the DLC list isn't complete", (await runProgress(prisma, lacking.id)).total, 2);
tried = await delta(() => gql(adm, DELETE("deleteDlc"), { id: dd.dlc.id }));
check(
  "deleteDlc when clean removes it and its list, unlinking releases, editions and products",
  [tried.result.success, tried.changed],
  [true, { DLC: -1, AchievementSet: -1, Achievement: -1, Trophy: 1, _AchievementSetReleases: -1, _DLCReleases: -1, _EditionDLCs: -1, _ProductDLCs: -1 }]
);
check("and settles: the run lacking only its list now holds the trophy", (await prisma.run.findUniqueOrThrow({ where: { id: lacking.id } })).completedAt !== null, true);

// deleteGame: takes editions, releases, dates, DLC, lists and relations
const dg = await doomed("del-game");
attached = await playRun(dg.rStd.id);
tried = await delta(() => gql(adm, DELETE("deleteGame"), { id: dg.g.id }));
check("deleteGame refuses with one run, naming the count", [refusal(tried.result), tried.changed], [[false, "VALIDATION_ERROR", "User data still depends on this game: 1 run."], {}]);
await prisma.run.delete({ where: { id: attached.id } });
const draft = await prisma.achievementSet.create({ data: { title: "Draft", type: "CUSTOM", gameId: dg.g.id, createdByUserId: fan.id } });
const pinned = await prisma.profileShowcaseEntry.create({ data: { userId: fan.id, list: "ALL_TIME", gameId: dg.g.id, position: 0 } });
check(
  "deleteGame refuses on another user's draft list and a profile pin",
  refusal(await gql(adm, DELETE("deleteGame"), { id: dg.g.id })),
  [false, "VALIDATION_ERROR", "User data still depends on this game: 1 custom list, 1 profile pin."]
);
await prisma.achievementSet.delete({ where: { id: draft.id } });
await prisma.profileShowcaseEntry.delete({ where: { id: pinned.id } });
tried = await delta(() => gql(adm, DELETE("deleteGame"), { id: dg.g.id }));
check(
  "deleteGame refuses while a product would hold no release",
  [refusal(tried.result), tried.changed],
  [[false, "VALIDATION_ERROR", "1 product holds only this game. Delete it first."], {}]
);
// A compilation with another game's release keeps that one
await prisma.product.update({ where: { id: dg.product.id }, data: { releases: { connect: { id: dd.rStd.id } } } });
tried = await delta(() => gql(adm, DELETE("deleteGame"), { id: dg.g.id }));
check(
  "deleteGame when clean removes exactly its editions, releases, dates, DLC, lists and relations",
  [tried.result.success, tried.changed],
  [
    true,
    {
      Game: -1, Edition: -2, Release: -2, ReleaseDate: -1, DLC: -1, AchievementSet: -2, Achievement: -2, GameRelation: -1,
      _ProductReleases: -1, _ProductDLCs: -1, _AchievementSetReleases: -3, _DLCReleases: -1, _EditionDLCs: -1,
    },
  ]
);

console.log("admin: platforms and their launch dates");
const UPDATE_PLATFORM = `mutation($id: ID!, $input: UpdatePlatformInput!) { updatePlatform(id: $id, input: $input) { success id error { code message field } } }`;
const CREATE_LAUNCH = `mutation($input: CreatePlatformReleaseInput!) { createPlatformRelease(input: $input) { success id error { code message field } } }`;
const UPDATE_LAUNCH = `mutation($id: ID!, $input: UpdatePlatformReleaseInput!) { updatePlatformRelease(id: $id, input: $input) { success id error { code message field } } }`;
const pocket = await prisma.platform.create({ data: { name: "Old Handheld", slug: "old-handheld", kind: "HANDHELD" } });
const launchInput = { platformId: pocket.id, region: "JP", date: "1989-04-21T00:00:00.000Z" };
check(
  "a TRUSTED user can't edit or delete platforms or their launch dates",
  [
    code(await gql(curator, UPDATE_PLATFORM, { id: pocket.id, input: { name: "Nope" } })),
    code(await gql(curator, DELETE("deletePlatform"), { id: pocket.id })),
    code(await gql(curator, CREATE_LAUNCH, { input: launchInput })),
    code(await gql(curator, UPDATE_LAUNCH, { id: "nope", input: { region: "NA" } })),
    code(await gql(curator, DELETE("deletePlatformRelease"), { id: "nope" })),
  ],
  ["FORBIDDEN", "FORBIDDEN", "FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]
);

const renamedPocket = await gql(adm, UPDATE_PLATFORM, { id: pocket.id, input: { name: "Pocket Handheld", description: "Small" } });
const pocketRow = await prisma.platform.findUniqueOrThrow({ where: { id: pocket.id } });
check(
  "updatePlatform renames a platform and keeps its slug",
  [renamedPocket.success, pocketRow.name, pocketRow.slug, pocketRow.description, pocketRow.kind],
  [true, "Pocket Handheld", "old-handheld", "Small", "HANDHELD"]
);
check("updatePlatform to a taken name", code(await gql(adm, UPDATE_PLATFORM, { id: pocket.id, input: { name: "Admin Console" } })), "ALREADY_EXISTS");
check(
  "a platform with releases can't become device-only",
  code(await gql(adm, UPDATE_PLATFORM, { id: admConsole.id, input: { hasReleases: false } })),
  "VALIDATION_ERROR"
);

const launch = await gql(adm, CREATE_LAUNCH, { input: launchInput });
check("createPlatformRelease", launch.success, true);
check("a second launch date in one region", code(await gql(adm, CREATE_LAUNCH, { input: launchInput })), "ALREADY_EXISTS");
const badRegion = await gql(adm, CREATE_LAUNCH, { input: { ...launchInput, region: "MARS" } });
check("an unknown launch region", [code(badRegion), badRegion.error?.field], ["VALIDATION_ERROR", "region"]);
await gql(adm, UPDATE_LAUNCH, { id: launch.id, input: { region: "NA", date: "1989-07-31T00:00:00.000Z" } });
check(
  "updatePlatformRelease moves the region and date",
  await run<{ platform: { launchDates: { id: string; region: string; date: string }[] } }>(null, `{ platform(slug: "old-handheld") { launchDates { id region date } } }`).then(
    (data) => data.platform.launchDates,
    orError
  ),
  [{ id: launch.id, region: "NA", date: "1989-07-31T00:00:00.000Z" }]
);
const euLaunch = await gql(adm, CREATE_LAUNCH, { input: { ...launchInput, region: "EU", date: "1990-09-28T00:00:00.000Z" } });
tried = await delta(() => gql(adm, DELETE("deletePlatformRelease"), { id: euLaunch.id }));
check("deletePlatformRelease", [tried.result.success, tried.changed], [true, { PlatformRelease: -1 }]);

// deletePlatform: refuses while releases, products or runs are on it
const shelf = await prisma.platform.create({ data: { name: "Shelf", slug: "shelf" } });
await prisma.release.create({ data: { editionId: dd.std.id, platformId: shelf.id } });
await prisma.product.create({ data: { name: "Shelf disc", platformId: shelf.id, format: "DISC", region: Region.JAPAN } });
check(
  "deletePlatform refuses while releases and products are on it",
  refusal(await gql(adm, DELETE("deletePlatform"), { id: shelf.id })),
  [false, "VALIDATION_ERROR", "This platform still has 1 release, 1 product."]
);
await prisma.platformCompatibility.create({ data: { deviceId: pocket.id, playsId: admConsole.id, method: "BACKWARD_COMPATIBLE" } });
attached = await prisma.run.create({ data: { userId: fan.id, releaseId: dd.rStd.id, deviceId: pocket.id, status: "PLAYING" } });
tried = await delta(() => gql(adm, DELETE("deletePlatform"), { id: pocket.id }));
check(
  "deletePlatform refuses with one run played on it",
  [refusal(tried.result), tried.changed],
  [[false, "VALIDATION_ERROR", "This platform still has 1 run played on it."], {}]
);
await prisma.run.delete({ where: { id: attached.id } });
tried = await delta(() => gql(adm, DELETE("deletePlatform"), { id: pocket.id }));
check(
  "deletePlatform when clean removes it, its launch dates and its compatibility",
  [tried.result.success, tried.changed],
  [true, { Platform: -1, PlatformRelease: -1, PlatformCompatibility: -1 }]
);

console.log("admin: list lookups");
const lookup = await prisma.game.create({ data: { title: "Lookup", slug: "lookup" } });
const lookupList = (listTitle: string, data: Record<string, unknown> = {}) =>
  prisma.achievementSet.create({ data: { title: listTitle, gameId: lookup.id, ...data } });
await lookupList("Official trophies", { achievements: { create: { title: "First steps" } } });
await lookupList("Completionist", { type: AchievementSetType.COMPLETIONIST });
await lookupList("Fan draft", { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE, createdByUserId: fan.id });
const stranger = await prisma.user.create({ data: { profile: { create: { supabaseId: "adm-stranger" } } } });
const SETS = `query($gameId: ID, $search: String, $first: Int, $after: ID) {
  achievementSets(gameId: $gameId, search: $search, first: $first, after: $after) { id title } }`;
const lookupSets = (user: typeof fan | null, variables: Record<string, unknown>) =>
  run<{ achievementSets: { id: string; title: string }[] }>(user, SETS, variables).then((data) => data.achievementSets, orError);
const setTitles = (user: typeof fan | null, variables: Record<string, unknown>) =>
  lookupSets(user, variables).then((sets) => (typeof sets === "string" ? sets : sets.map((set) => set.title)));
check(
  "achievementSets(gameId) hides another user's draft list",
  [await setTitles(null, { gameId: lookup.id }), await setTitles(stranger, { gameId: lookup.id })],
  [
    ["Completionist", "Official trophies"],
    ["Completionist", "Official trophies"],
  ]
);
check(
  "its creator and an admin see the draft",
  [await setTitles(fan, { gameId: lookup.id }), await setTitles(adm, { gameId: lookup.id })],
  [
    ["Completionist", "Fan draft", "Official trophies"],
    ["Completionist", "Fan draft", "Official trophies"],
  ]
);
check(
  "search finds lists across games in any case, under the same rule",
  [await setTitles(stranger, { search: "DRAFT" }), await setTitles(fan, { search: "draft" })],
  [[], ["Fan draft"]]
);
const firstSets = await lookupSets(adm, { gameId: lookup.id, first: 2 });
check(
  "achievementSets pages with first and after",
  typeof firstSets === "string"
    ? firstSets
    : [firstSets.map((set) => set.title), await setTitles(adm, { gameId: lookup.id, first: 2, after: firstSets[1].id })],
  [["Completionist", "Fan draft"], ["Official trophies"]]
);
check(
  "AchievementSet.game and Achievement.achievementSet",
  await run<{ achievementSets: unknown[] }>(
    null,
    `{ achievementSets(search: "official trophies") { game { slug } achievements { title achievementSet { title } } } }`
  ).then((data) => data.achievementSets, orError),
  [{ game: { slug: "lookup" }, achievements: [{ title: "First steps", achievementSet: { title: "Official trophies" } }] }]
);

console.log("admin: a list's type");
const UPDATE_SET = `mutation($id: ID!, $input: UpdateAchievementSetInput!) { updateAchievementSet(id: $id, input: $input) { success id error { code message field } } }`;
// The release's only list is a fan's private draft, so nobody can earn its trophy yet
const typed = await prisma.game.create({ data: { title: "Typed", slug: "typed" } });
const typedEdition = await prisma.edition.create({ data: { gameId: typed.id, name: "Standard", slug: "standard", isDefault: true } });
const typedRelease = await prisma.release.create({ data: { editionId: typedEdition.id, platformId: admConsole.id } });
const typedDraft = await prisma.achievementSet.create({
  data: {
    title: "Checklist", type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE, createdByUserId: fan.id,
    gameId: typed.id, releases: { connect: { id: typedRelease.id } }, achievements: { create: { title: "t1" } },
  },
  include: { achievements: true },
});
const typedRun = await playRun(typedRelease.id);
await prisma.runAchievement.create({ data: { runId: typedRun.id, achievementId: typedDraft.achievements[0].id } });
await settleReleaseTrophies(prisma, typedRelease.id);
check("a run ticking only a private list has no trophy", (await prisma.run.findUniqueOrThrow({ where: { id: typedRun.id } })).completedAt, null);
check(
  "changing a list's type is ADMIN only",
  [
    code(await gql(fan, UPDATE_SET, { id: typedDraft.id, input: { type: "OFFICIAL" } })),
    code(await gql(curator, UPDATE_SET, { id: typedDraft.id, input: { type: "OFFICIAL" } })),
  ],
  ["FORBIDDEN", "FORBIDDEN"]
);
check("its creator can still rename it", (await gql(fan, UPDATE_SET, { id: typedDraft.id, input: { title: "Checklist", type: "CUSTOM" } })).success, true);
const refusedType = await gql(adm, UPDATE_SET, { id: typedDraft.id, input: { type: "OFFICIAL" } });
const stillDraft = await prisma.achievementSet.findUniqueOrThrow({ where: { id: typedDraft.id } });
check(
  "ADMIN can't publish a private draft by changing its type",
  [refusal(refusedType), refusedType.error?.field, stillDraft.type, stillDraft.visibility],
  [[false, "VALIDATION_ERROR", "A private list’s type can’t change. Its owner has to publish it first."], "type", "CUSTOM", "PRIVATE"]
);
check(
  "its owner publishes it, which settles: the run that ticked all of it now holds the trophy",
  [
    (await gql(fan, UPDATE_SET, { id: typedDraft.id, input: { visibility: "PUBLIC" } })).success,
    (await prisma.run.findUniqueOrThrow({ where: { id: typedRun.id } })).completedAt !== null,
    await prisma.trophy.count({ where: { runId: typedRun.id } }),
  ],
  [true, true, 1]
);
check(
  "an OFFICIAL list can't be PRIVATE",
  code(await gql(adm, UPDATE_SET, { id: typedDraft.id, input: { type: "OFFICIAL", visibility: "PRIVATE" } })),
  "VALIDATION_ERROR"
);
await prisma.achievementSet.create({ data: { title: "Checklist", type: AchievementSetType.COMPLETIONIST, gameId: typed.id } });
check(
  "a type another list of that title already has",
  code(await gql(adm, UPDATE_SET, { id: typedDraft.id, input: { type: "COMPLETIONIST" } })),
  "ALREADY_EXISTS"
);
const madeOfficial = await gql(adm, UPDATE_SET, { id: typedDraft.id, input: { type: "OFFICIAL" } });
const officialRow = await prisma.achievementSet.findUniqueOrThrow({ where: { id: typedDraft.id } });
check("then ADMIN makes it OFFICIAL, which is always PUBLIC", [madeOfficial.success, officialRow.type, officialRow.visibility], [true, "OFFICIAL", "PUBLIC"]);
check(
  "ADMIN can make it a private CUSTOM list again in one go",
  [(await gql(adm, UPDATE_SET, { id: typedDraft.id, input: { type: "CUSTOM", visibility: "PRIVATE" } })).success, (await prisma.achievementSet.findUniqueOrThrow({ where: { id: typedDraft.id } })).visibility],
  [true, "PRIVATE"]
);

await finish();
