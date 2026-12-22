/**
 * Check Steam sync (src/lib/steam/): the Steam Web API client, the sync
 * rules, the preview and the import, with every outside system (Steam,
 * IGDB, Supabase, Redis) swapped for a fake.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-steam-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, AchievementTier, PlatformKind, ProductFormat, Region, RunStatus, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

const { setSteamTransport, steamApi } = await import("../src/lib/steam/web-api.js");
const { steamIdFromIdentities } = await import("../src/lib/supabase.js");
const { igdbIdsForSteamApps, setIgdbClock, setIgdbTransport } = await import("../src/lib/igdb.js");
const { fakeClock } = await import("./lib/igdb-fake.js");
const rules = await import("../src/lib/steam/rules.js");
const { memorySyncStore } = await import("../src/lib/steam/store.js");
const { ensureSteamList, setSteamSyncDeps, steamSyncDeps } = await import("../src/lib/steam/sync.js");
type SteamApi = import("../src/lib/steam/web-api.js").SteamApi;
type OwnedGame = import("../src/lib/steam/web-api.js").OwnedGame;
type PlayerAchievement = import("../src/lib/steam/web-api.js").PlayerAchievement;
type SchemaAchievement = import("../src/lib/steam/web-api.js").SchemaAchievement;
type SyncStore = import("../src/lib/steam/store.js").SyncStore;

const STEAM_ID = "76561197960287930";

/** A Steam library and its achievement data, served by a fake SteamApi that counts its calls. */
function fakeSteam() {
  const steam = {
    owned: [] as OwnedGame[] | null,
    unlocks: new Map<number, PlayerAchievement[]>(),
    schemas: new Map<number, SchemaAchievement[]>(),
    percents: new Map<number, Map<string, number>>(),
    failFor: new Set<number>(),
    calls: { playerAchievements: 0, schema: 0 },
  };
  const failing = (appId: number) => {
    if (steam.failFor.has(appId)) throw new Error(`Steam ISteamUserStats/GetPlayerAchievements/v1/ answered 429`);
  };
  const api: SteamApi = {
    ownedGames: async () => steam.owned,
    playerAchievements: async (_steamId, appId) => {
      steam.calls.playerAchievements++;
      failing(appId);
      return steam.unlocks.get(appId) ?? [];
    },
    schema: async (appId) => {
      steam.calls.schema++;
      failing(appId);
      return steam.schemas.get(appId) ?? [];
    },
    globalPercentages: async (appId) => steam.percents.get(appId) ?? new Map(),
  };
  return { steam, api };
}

/** Swaps every outside system of Steam sync for fakes: Steam, IGDB (app → IGDB ID), Supabase and the store. */
function fakeDeps(igdb: Record<number, number>, opts: { steamId?: string | null } = {}) {
  const { steam, api } = fakeSteam();
  const store: SyncStore = memorySyncStore();
  setSteamSyncDeps({
    steam: api,
    igdbIdsForSteamApps: async (ids) => new Map(ids.filter((id) => igdb[id] !== undefined).map((id) => [id, igdb[id]])),
    steamIdFor: async () => (opts.steamId === undefined ? STEAM_ID : opts.steamId),
    store,
  });
  return { steam, store };
}

const steamAch = (apiName: string, displayName: string, extra: Partial<SchemaAchievement> = {}): SchemaAchievement => ({
  apiName, displayName, description: `About ${displayName}`, iconUrl: `https://cdn.example/${apiName}.jpg`, hidden: false, ...extra,
});

/** A list linked to the release with these titles, plus a Platinum titled `platinum` on request. */
async function listOn(
  r: { game: { id: string }; release: { id: string } },
  titles: string[],
  opts: { type?: AchievementSetType; visibility?: AchievementSetVisibility; platinum?: string } = {}
) {
  return prisma.achievementSet.create({
    data: {
      title: `List ${n()}`,
      gameId: r.game.id,
      type: opts.type ?? AchievementSetType.OFFICIAL,
      visibility: opts.visibility ?? AchievementSetVisibility.PUBLIC,
      releases: { connect: { id: r.release.id } },
      achievements: {
        create: [
          ...titles.map((title) => ({ title })),
          ...(opts.platinum ? [{ title: opts.platinum, tier: AchievementTier.PLATINUM }] : []),
        ],
      },
    },
  });
}

const owned = (appId: number, name: string, opts: Partial<OwnedGame> = {}): OwnedGame => ({
  appId, name, playtimeMinutes: 600, deckMinutes: 0, recentMinutes: 0, lastPlayedAt: new Date("2024-01-01T00:00:00Z"), hasStats: true, ...opts,
});
type Call = { path: string; params: Record<string, string>; withKey: boolean };

/** A Steam transport that answers every request with `body` and `status`, and records the calls. */
function scripted(body: unknown, status = 200) {
  const calls: Call[] = [];
  setSteamTransport({
    get: async (path, params, withKey) => {
      calls.push({ path, params, withKey });
      return { status, body };
    },
  });
  return calls;
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

let counter = 0;
const n = () => ++counter;

let pc: { id: string } | null = null;
/** The `pc` platform, created once. */
async function pcPlatform() {
  pc ??= await prisma.platform.create({ data: { name: "PC", slug: "pc", kind: PlatformKind.PC } });
  return pc;
}

let deck: { id: string } | null = null;
/** The Steam Deck: a device with no releases of its own. */
async function steamDeck() {
  deck ??= await prisma.platform.create({
    data: { name: "Steam Deck", slug: "steam-deck", kind: PlatformKind.HANDHELD, hasReleases: false },
  });
  return deck;
}

/** A Game with one Edition and a `pc` Release carrying `igdbId`. Pass `game` to add a second, non-default Edition to it. */
async function pcRelease(igdbId: number, opts: { game?: { id: string }; defaultEdition?: boolean } = {}) {
  const id = n();
  const game = opts.game ?? (await prisma.game.create({ data: { title: `Steam ${id}`, slug: `steam-${id}` } }));
  const edition = await prisma.edition.create({
    data: { gameId: game.id, name: `Edition ${id}`, slug: `edition-${id}`, isDefault: opts.defaultEdition ?? !opts.game },
  });
  const release = await prisma.release.create({
    data: { editionId: edition.id, platformId: (await pcPlatform()).id, igdbId },
  });
  return { game, edition, release };
}

/** A User with a unique Supabase ID. */
const user = () => prisma.user.create({ data: { profile: { create: { supabaseId: `steam-user-${n()}` } } } });

try {
  await resetDatabase();

  console.log("Activity feed");
  {
    const { release } = await pcRelease(100);
    const manual = await prisma.run.create({ data: { userId: (await user()).id, releaseId: release.id, status: RunStatus.PLAYING } });
    const synced = await prisma.run.create({
      data: { userId: (await user()).id, releaseId: release.id, status: RunStatus.PLAYING, steamAppId: 243470 },
    });
    const ids = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
    check("a manual run's start is in the feed", ids.includes(`run-${manual.id}-started`), true);
    check("a run created by sync isn't", ids.includes(`run-${synced.id}-started`), false);
  }

  console.log("Steam Web API");
  {
    let calls = scripted({
      response: {
        game_count: 1,
        games: [
          { appid: 243470, name: "Watch_Dogs", playtime_forever: 600, playtime_deck_forever: 400, playtime_2weeks: 30, rtime_last_played: 1700000000, has_community_visible_stats: true },
        ],
      },
    });
    check("ownedGames reads a game", json(await steamApi.ownedGames("76561197960287930")), json([
      { appId: 243470, name: "Watch_Dogs", playtimeMinutes: 600, deckMinutes: 400, recentMinutes: 30, lastPlayedAt: new Date(1700000000 * 1000), hasStats: true },
    ]));
    check("ownedGames asks with the key, app info and free games", [calls[0]?.path, calls[0]?.params, calls[0]?.withKey], [
      "IPlayerService/GetOwnedGames/v1/",
      { steamid: "76561197960287930", include_appinfo: "1", include_played_free_games: "1" },
      true,
    ]);

    scripted({ response: { games: [{ appid: 1, name: "Bare", playtime_forever: 5, rtime_last_played: 0 }] } });
    check("missing fields read as zero, false and null", json(await steamApi.ownedGames("1")), json([
      { appId: 1, name: "Bare", playtimeMinutes: 5, deckMinutes: 0, recentMinutes: 0, lastPlayedAt: null, hasStats: false },
    ]));

    scripted({ response: {} });
    check("no games list gives null", await steamApi.ownedGames("1"), null);

    calls = scripted({
      playerstats: {
        achievements: [
          { apiname: "A", achieved: 1, unlocktime: 1600000000 },
          { apiname: "B", achieved: 0, unlocktime: 0 },
          { apiname: "C", achieved: 1, unlocktime: 0 },
        ],
      },
    });
    check("playerAchievements reads unlocks, locked ones and undated unlocks", json(await steamApi.playerAchievements("1", 243470)), json([
      { apiName: "A", achieved: true, unlockedAt: new Date(1600000000000) },
      { apiName: "B", achieved: false, unlockedAt: null },
      { apiName: "C", achieved: true, unlockedAt: null },
    ]));
    check("playerAchievements asks for the app", [calls[0]?.path, calls[0]?.params], [
      "ISteamUserStats/GetPlayerAchievements/v1/",
      { steamid: "1", appid: "243470" },
    ]);

    scripted({ game: { availableGameStats: { achievements: [{ name: "A", displayName: "Alpha", description: "d", hidden: 0, icon: "https://x/a.jpg" }] } } });
    check("schema reads achievements", await steamApi.schema(243470), [
      { apiName: "A", displayName: "Alpha", description: "d", iconUrl: "https://x/a.jpg", hidden: false },
    ]);
    scripted({ game: {} });
    check("schema without achievements is empty", await steamApi.schema(1), []);

    calls = scripted({ achievementpercentages: { achievements: [{ name: "A", percent: "12.5" }] } });
    check("globalPercentages reads percents", [...(await steamApi.globalPercentages(243470))], [["A", 12.5]]);
    check("globalPercentages goes without the key", [calls[0]?.path, calls[0]?.params, calls[0]?.withKey], [
      "ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/",
      { gameid: "243470" },
      false,
    ]);

    scripted({}, 500);
    check("a 500 rejects with the status", await steamApi.schema(1).then(() => "resolved", (error: Error) => error.message.includes("500")), true);
    setSteamTransport(null);
  }

  console.log("SteamID and IGDB lookups");
  {
    const steam = { provider: "custom:steam", identity_data: { sub: "76561197960287930" } };
    check("the SteamID comes from the custom:steam identity", steamIdFromIdentities([{ provider: "google" }, steam]), "76561197960287930");
    check("a sub that isn't a SteamID64 gives null", steamIdFromIdentities([{ provider: "custom:steam", identity_data: { sub: "123" } }]), null);
    check("no identities give null", steamIdFromIdentities(undefined), null);

    const bodies: string[] = [];
    setIgdbClock(fakeClock());
    setIgdbTransport({
      fetchToken: async () => ({ access_token: "fake", expires_in: 5_000_000 }),
      post: async (_endpoint, body) => {
        bodies.push(body);
        return { status: 200, text: JSON.stringify([{ game: 119133, uid: "1245620" }, { game: 999, uid: "1245620" }]) };
      },
    });
    check("an app maps to its first IGDB game", [...(await igdbIdsForSteamApps([1245620]))], [[1245620, 119133]]);
    check("the query asks for Steam's external games", bodies[0]?.includes("external_game_source = 1"), true);
    bodies.length = 0;
    await igdbIdsForSteamApps(Array.from({ length: 251 }, (_, i) => i + 1));
    check("251 apps take 2 requests", bodies.length, 2);
    setIgdbTransport(null);
    setIgdbClock(null);
  }

  console.log("Sync rules");
  {
    const game = (playtimeMinutes: number, deckMinutes = 0, recentMinutes = 0) => ({
      appId: 1, name: "G", playtimeMinutes, deckMinutes, recentMinutes, lastPlayedAt: null, hasStats: true,
    });
    const ach = (apiName: string, displayName: string) => ({ apiName, displayName, description: null, iconUrl: null, hidden: false });
    check("titleKey folds case, accents and punctuation", rules.titleKey("Bad Blood: Déjà Vu!"), "badblooddejavu");
    check("tiers by global percent", [5, 10, 34.9, 35, undefined].map(rules.tierFor), [
      AchievementTier.GOLD, AchievementTier.SILVER, AchievementTier.SILVER, AchievementTier.BRONZE, AchievementTier.BRONZE,
    ]);
    check("mostly played on the Deck", rules.deviceSlugFor(game(600, 400)), "steam-deck");
    check("half on the Deck stays pc", rules.deviceSlugFor(game(600, 300)), "pc");
    check("statuses from playtime", [rules.statusFor(game(0)), rules.statusFor(game(60, 0, 30)), rules.statusFor(game(60))], [
      RunStatus.BACKLOG, RunStatus.PLAYING, RunStatus.PAUSED,
    ]);
    check("a repeated display name gets its API name", rules.listTitles([ach("H1", "Hero"), ach("H2", "Hero")]), ["Hero", "Hero (H2)"]);
    const matched = rules.matchByTitle([ach("A", "Alpha"), ach("B", "Beta"), ach("C", "Gamma")], [{ id: "1", title: "alpha" }, { id: "2", title: "BETA!" }]);
    check("titles match by key", [[...matched.byApiName], matched.unmatched], [[["A", "1"], ["B", "2"]], ["C"]]);
    const first = rules.matchByTitle([ach("A", "Alpha")], [{ id: "1", title: "Alpha" }, { id: "2", title: "alpha" }]);
    check("the first of ours with a key wins", [...first.byApiName], [["A", "1"]]);
    const once = rules.matchByTitle([ach("A", "Alpha"), ach("A2", "Alpha"), ach("J", "勝利")], [{ id: "1", title: "Alpha" }, { id: "2", title: "栄光" }]);
    check("each of ours matches once, and empty keys never match", [[...once.byApiName], once.unmatched], [[["A", "1"]], ["A2", "J"]]);
  }

  console.log("Sync deps");
  {
    const env = { NODE_ENV: process.env.NODE_ENV, REDIS_URL: process.env.REDIS_URL };
    delete process.env.REDIS_URL;
    process.env.NODE_ENV = "development";
    const local = steamSyncDeps();
    check("outside production, sync works without Redis", local !== null, true);
    check("and keeps one store across requests", steamSyncDeps()?.store, local?.store);
    process.env.NODE_ENV = "production";
    check("production needs Redis", steamSyncDeps(), null);
    Object.assign(process.env, env);
    if (env.NODE_ENV === undefined) delete process.env.NODE_ENV;
    if (env.REDIS_URL === undefined) delete process.env.REDIS_URL;
  }

  console.log("Preview");
  {
    const PREVIEW = "{ steamSyncPreview { status games { appId name playtimeMinutes synced playedSinceSync release { id } } unmatched { appId name } } }";
    type PreviewResult = {
      steamSyncPreview: {
        status: string;
        games: Array<{ appId: number; name: string; playtimeMinutes: number; synced: boolean; playedSinceSync: boolean; release: { id: string } }>;
        unmatched: Array<{ appId: number; name: string }>;
      };
    };
    const preview = async (u: User) => (await gql<PreviewResult>(u, PREVIEW)).steamSyncPreview;

    const me = await user();
    fakeDeps({});
    check("signed out is refused", await gql(null, PREVIEW).then(() => "answered", (error: Error) => error.message), "Sign in to do that.");
    fakeDeps({}, { steamId: null });
    check("without Steam the preview says so", await preview(me), { status: "NOT_CONNECTED", games: [], unmatched: [] });

    let { steam, store } = fakeDeps({});
    steam.owned = null;
    check("a private library gives NO_GAMES", (await preview(me)).status, "NO_GAMES");

    const ps4 = await prisma.platform.create({ data: { name: "PS4", slug: "ps4" } });
    const ps4Game = await prisma.game.create({ data: { title: "PS4 only", slug: "ps4-only" } });
    const ps4Edition = await prisma.edition.create({ data: { gameId: ps4Game.id, name: "Standard", slug: "standard", isDefault: true } });
    await prisma.release.create({ data: { editionId: ps4Edition.id, platformId: ps4.id, igdbId: 4200 } });
    const dogs = await prisma.game.create({ data: { title: "Watch Dogs", slug: "watch-dogs" } });
    await pcRelease(4100, { game: dogs, defaultEdition: false });
    const standard = await pcRelease(4100, { game: dogs, defaultEdition: true });
    ({ steam, store } = fakeDeps({ 243470: 4100, 555: 4200 }));
    steam.owned = [owned(999, "Another Tool", { playtimeMinutes: 5 }), owned(243470, "Watch_Dogs"), owned(555, "PS4 Only")];
    const counts = async () => [await prisma.product.count(), await prisma.copy.count(), await prisma.run.count()];
    const before = await counts();
    let result = await preview(me);
    check("matched games are pc releases", result.games.map((g) => [g.appId, g.name, g.playtimeMinutes]), [[243470, "Watch_Dogs", 600]]);
    check("unmatched games are listed by name", result.unmatched, [{ appId: 999, name: "Another Tool" }, { appId: 555, name: "PS4 Only" }]);
    check("the default edition's release wins", result.games[0]?.release.id, standard.release.id);
    check("a game without a Steam copy isn't synced", [result.games[0]?.synced, result.games[0]?.playedSinceSync], [false, false]);
    check("the preview is kept for the sync", (await store.loadPreview(me.id))?.map((e) => [e.appId, e.releaseId]), [[243470, standard.release.id]]);
    check("the preview writes nothing", await counts(), before);

    const product = await prisma.product.create({
      data: { name: "Watch_Dogs", platformId: (await pcPlatform()).id, format: ProductFormat.DIGITAL, storefront: "Steam", region: Region.WORLDWIDE, releases: { connect: { id: standard.release.id } } },
    });
    const copy = await prisma.copy.create({ data: { userId: me.id, productId: product.id } });
    await store.markSynced(me.id, 243470, new Date("2023-06-01T00:00:00Z"));
    result = await preview(me);
    check("a Steam copy makes it synced, played since", [result.games[0]?.synced, result.games[0]?.playedSinceSync], [true, true]);
    await store.markSynced(me.id, 243470, new Date("2024-06-01T00:00:00Z"));
    check("synced after the last play isn't played since", (await preview(me)).games[0]?.playedSinceSync, false);
    await prisma.copy.delete({ where: { id: copy.id } });
    await prisma.product.delete({ where: { id: product.id } });
    setSteamSyncDeps(null);
  }

  console.log("Import");
  {
    const SYNC = "mutation($ids: [Int!]!) { syncSteamGames(appIds: $ids) { success error { code field } games { appId runId ticked trophyEarned error } } }";
    type SyncResult = {
      syncSteamGames: {
        success: boolean;
        error: { code: string; field: string | null } | null;
        games: Array<{ appId: number; runId: string | null; ticked: number; trophyEarned: boolean; error: string | null }>;
      };
    };
    const sync = async (u: User | null, ids: number[]) => (await gql<SyncResult>(u, SYNC, { ids })).syncSteamGames;
    const look = (u: User) => gql(u, "{ steamSyncPreview { status } }");
    const code = (r: SyncResult["syncSteamGames"]) => (r.success ? "OK" : r.error?.code);

    await steamDeck();
    const dogs = await pcRelease(5100);
    const deckGame = await pcRelease(5300);
    const trilogyPart = await pcRelease(5301);
    const otherPart = await pcRelease(5399);
    const manualGame = await pcRelease(5302);
    const failing = await pcRelease(5111);
    const deviceOf = async (runId: string | null) =>
      (await prisma.platform.findUniqueOrThrow({ where: { id: (await prisma.run.findUniqueOrThrow({ where: { id: runId ?? "" } })).deviceId ?? "" } })).slug;
    const { steam } = fakeDeps({ 243470: 5100, 300: 5300, 301: 5301, 302: 5302, 111: 5111 });
    steam.owned = [
      owned(243470, "Watch_Dogs"),
      owned(300, "Deck Game", { deckMinutes: 400 }),
      owned(301, "Trilogy Part One"),
      owned(302, "Manual Game"),
      owned(111, "Flaky Game"),
    ];
    const me = await user();

    check("signed out is UNAUTHORIZED", code(await sync(null, [243470])), "UNAUTHORIZED");
    check("no preview yet is refused", code(await sync(me, [243470])), "VALIDATION_ERROR");
    await look(me);
    check("no games is refused", code(await sync(me, [])), "VALIDATION_ERROR");
    check("11 games is refused", [code(await sync(me, Array.from({ length: 11 }, (_, i) => i + 1))), (await sync(me, Array.from({ length: 11 }, (_, i) => i + 1))).error?.field], ["VALIDATION_ERROR", "appIds"]);
    check("an app outside the preview is refused", code(await sync(me, [243470, 4242])), "VALIDATION_ERROR");
    check("refusals write nothing", [await prisma.product.count(), await prisma.copy.count()], [0, 0]);
    const syncedAt = async (u: User | null) =>
      (await gql<{ user: { steamSyncedAt: string | null } }>(u, `{ user(id: "${me.id}") { steamSyncedAt } }`)).user.steamSyncedAt;
    check("refusals record no sync time", await syncedAt(me), null);

    let result = await sync(me, [243470]);
    check("the first import succeeds", [result.success, result.games.map((g) => [g.appId, g.error])], [true, [[243470, null]]]);
    check("it records the sync time, which only the user sees", [(await syncedAt(me)) !== null, await syncedAt(await user()), await syncedAt(null)], [true, null, null]);
    const product = await prisma.product.findFirstOrThrow({ where: { releases: { some: { id: dogs.release.id } } }, include: { releases: true } });
    check("it makes a Steam product", [product.name, product.format, product.storefront, product.region, product.createdByUserId, product.releases.map((r) => r.id)], [
      "Watch_Dogs", "DIGITAL", "Steam", "WORLDWIDE", null, [dogs.release.id],
    ]);
    check("and one copy of it", await prisma.copy.count({ where: { userId: me.id, productId: product.id } }), 1);
    const run = await prisma.run.findUniqueOrThrow({ where: { id: result.games[0]?.runId ?? "" }, include: { copy: true } });
    check("and a run on that copy", [run.status, run.method, run.steamAppId, run.releaseId, run.copy?.productId], ["PAUSED", "NATIVE", 243470, dogs.release.id, product.id]);
    check("played on pc", await deviceOf(run.id), "pc");

    result = await sync(me, [300]);
    const deckRun = await prisma.run.findUniqueOrThrow({ where: { id: result.games[0]?.runId ?? "" } });
    check("mostly Deck playtime runs on the Steam Deck", [deckRun.releaseId, await deviceOf(deckRun.id)], [deckGame.release.id, "steam-deck"]);

    const other = await user();
    await look(other);
    await sync(other, [243470]);
    check("a second user reuses the product", await prisma.product.count({ where: { releases: { some: { id: dogs.release.id } } } }), 1);

    const compilation = await prisma.product.create({
      data: {
        name: "Trilogy", platformId: (await pcPlatform()).id, format: ProductFormat.DIGITAL, storefront: "Steam", region: Region.WORLDWIDE,
        releases: { connect: [{ id: trilogyPart.release.id }, { id: otherPart.release.id }] },
      },
    });
    await sync(me, [301]);
    const trilogyCopy = await prisma.copy.findFirstOrThrow({ where: { userId: me.id, product: { releases: { some: { id: trilogyPart.release.id } } } }, include: { product: { include: { releases: true } } } });
    check("a compilation isn't the standalone app", [trilogyCopy.productId !== compilation.id, trilogyCopy.product.releases.length], [true, 1]);

    const manual = await prisma.run.create({ data: { userId: me.id, releaseId: manualGame.release.id, status: RunStatus.PLAYING } });
    result = await sync(me, [302]);
    const linked = await prisma.run.findUniqueOrThrow({ where: { id: manual.id } });
    check("an existing copy-less run gets the copy", [result.games[0]?.runId, linked.copyId !== null, linked.status, linked.steamAppId], [manual.id, true, "PLAYING", null]);
    check("and no second run is made", await prisma.run.count({ where: { userId: me.id, releaseId: manualGame.release.id } }), 1);

    const tally = async () => [await prisma.product.count(), await prisma.copy.count(), await prisma.run.count()];
    const before = await tally();
    await sync(me, [243470, 300, 301, 302]);
    check("syncing again adds nothing", await tally(), before);

    const twice = await user();
    await look(twice);
    result = await sync(twice, [243470, 243470]);
    check("a repeated app is synced once", [result.games.length, await prisma.run.count({ where: { userId: twice.id } })], [1, 1]);

    const flaky = await user();
    await look(flaky);
    steam.failFor.add(111);
    result = await sync(flaky, [111, 243470]);
    const failed = result.games.find((g) => g.appId === 111);
    check("a Steam failure is that game's error", [result.success, failed?.error !== null, failed?.runId], [true, true, null]);
    check("and writes nothing for it", [
      await prisma.product.count({ where: { releases: { some: { id: failing.release.id } } } }),
      await prisma.run.count({ where: { userId: flaky.id, releaseId: failing.release.id } }),
    ], [0, 0]);
    check("the rest of the batch goes on", result.games.find((g) => g.appId === 243470)?.error, null);
    const allFailed = await user();
    await look(allFailed);
    await sync(allFailed, [111]);
    check("a sync where every game fails records no time", (await prisma.user.findUniqueOrThrow({ where: { id: allFailed.id } })).steamSyncedAt, null);
    setSteamSyncDeps(null);
  }

  console.log("Steam lists");
  {
    const { steam, api } = fakeSteam();
    const target = (r: { game: { id: string }; release: { id: string } }) => ({ id: r.release.id, gameId: r.game.id });
    const ensure = (r: { game: { id: string }; release: { id: string } }, appId: number, names: string[]) =>
      ensureSteamList(prisma, api, target(r), appId, names);
    const setsOf = (r: { game: { id: string } }) =>
      prisma.achievementSet.findMany({ where: { gameId: r.game.id }, include: { releases: true, achievements: { orderBy: { steamApiName: "asc" } } }, orderBy: { createdAt: "asc" } });
    const fourSteam = [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("C", "Gamma"), steamAch("D", "Delta")];

    const fresh = await pcRelease(6001);
    steam.schemas.set(601, [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("C", "Gamma")]);
    steam.percents.set(601, new Map([["A", 5], ["B", 20], ["C", 50]]));
    await ensure(fresh, 601, ["A", "B", "C"]);
    let [created] = await setsOf(fresh);
    check("a release with no lists gets a Steam list", created && [created.title, created.type, created.visibility, created.countsTowardTrophy, created.createdByUserId, created.releases.map((r) => r.id)], [
      "Steam Achievements", "OFFICIAL", "PUBLIC", true, null, [fresh.release.id],
    ]);
    check("its achievements come from Steam's schema", created?.achievements.map((a) => [a.steamApiName, a.title, a.description, a.iconUrl, a.tier]), [
      ["A", "Alpha", "About Alpha", "https://cdn.example/A.jpg", "GOLD"],
      ["B", "Beta", "About Beta", "https://cdn.example/B.jpg", "SILVER"],
      ["C", "Gamma", "About Gamma", "https://cdn.example/C.jpg", "BRONZE"],
    ]);
    check("with no Platinum", created?.achievements.some((a) => a.tier === AchievementTier.PLATINUM), false);

    const heroes = await pcRelease(6002);
    steam.schemas.set(602, [steamAch("H1", "Hero"), steamAch("H2", "Hero")]);
    await ensure(heroes, 602, ["H1", "H2"]);
    check("a repeated display name gets its API name", (await setsOf(heroes))[0]?.achievements.map((a) => a.title), ["Hero", "Hero (H2)"]);

    const mapped = await pcRelease(6003);
    await listOn(mapped, ["Alpha", "Beta", "Gamma", "Unrelated"]);
    steam.schemas.set(603, fourSteam);
    await ensure(mapped, 603, ["A", "B", "C", "D"]);
    const sets = await setsOf(mapped);
    check("a matching OFFICIAL list is mapped, not duplicated", [sets.length, sets[0]?.achievements.map((a) => [a.title, a.steamApiName])], [
      1, [["Alpha", "A"], ["Beta", "B"], ["Gamma", "C"], ["Unrelated", null]],
    ]);

    const custom = await pcRelease(6004);
    const customList = await listOn(custom, ["Alpha", "Beta", "Gamma", "Delta"], { type: AchievementSetType.CUSTOM });
    steam.schemas.set(604, fourSteam);
    await ensure(custom, 604, ["A", "B", "C", "D"]);
    check("a custom list never takes the mapping", await prisma.achievement.count({ where: { achievementSetId: customList.id, steamApiName: { not: null } } }), 0);

    const few = await pcRelease(6005);
    const fewList = await listOn(few, ["Alpha", "X", "Y"]);
    steam.schemas.set(605, fourSteam);
    await ensure(few, 605, ["A", "B", "C", "D"]);
    check("matching under half makes a Steam list", [
      (await setsOf(few)).map((set) => set.title).includes("Steam Achievements"),
      await prisma.achievement.count({ where: { achievementSetId: fewList.id, steamApiName: { not: null } } }),
    ], [true, 0]);

    const elden = await pcRelease(6006);
    await listOn(elden, ["Alpha", "Beta"], { platinum: "Elden Ring" });
    steam.schemas.set(606, [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("E", "Elden Ring")]);
    await ensure(elden, 606, ["A", "B", "E"]);
    const platinum = await prisma.achievement.findFirstOrThrow({ where: { achievementSet: { gameId: elden.game.id }, tier: AchievementTier.PLATINUM } });
    check("Steam's all-achievements entry never maps onto the Platinum", platinum.steamApiName, null);

    steam.schemas.set(601, [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("C", "Gamma"), steamAch("NEW", "Newcomer")]);
    await ensure(fresh, 601, ["A", "B", "C", "NEW"]);
    [created] = await setsOf(fresh);
    check("a new Steam achievement is appended to the Steam list", created?.achievements.map((a) => [a.steamApiName, a.title]), [
      ["A", "Alpha"], ["B", "Beta"], ["C", "Gamma"], ["NEW", "Newcomer"],
    ]);

    steam.schemas.set(603, [...fourSteam, steamAch("NEW", "Newcomer")]);
    const mappedCount = await prisma.achievement.count({ where: { achievementSet: { gameId: mapped.game.id } } });
    await ensure(mapped, 603, ["A", "B", "C", "NEW"]);
    check("a mapped list isn't appended to", await prisma.achievement.count({ where: { achievementSet: { gameId: mapped.game.id } } }), mappedCount);

    steam.schemas.set(601, [steamAch("A", "Alpha Prime"), steamAch("B", "Beta"), steamAch("C", "Gamma"), steamAch("NEW", "Newcomer"), steamAch("NEW2", "Second")]);
    await ensure(fresh, 601, ["A", "B", "C", "NEW", "NEW2"]);
    [created] = await setsOf(fresh);
    check("a renamed Steam achievement keeps its title", [created?.achievements.find((a) => a.steamApiName === "A")?.title, created?.achievements.length], ["Alpha", 5]);

    const racing = await pcRelease(6007);
    steam.schemas.set(607, [steamAch("A", "Alpha")]);
    await Promise.all([ensure(racing, 607, ["A"]), ensure(racing, 607, ["A"])]);
    check("two syncs at once make one list", (await setsOf(racing)).length, 1);

    steam.calls.schema = 0;
    await ensure(fresh, 601, ["A", "B"]);
    check("known API names skip Steam", steam.calls.schema, 0);
  }

  console.log("Ticks and trophies");
  {
    const SYNC = "mutation($ids: [Int!]!) { syncSteamGames(appIds: $ids) { success games { appId runId ticked trophyEarned error } } }";
    type Game = { appId: number; runId: string | null; ticked: number; trophyEarned: boolean; error: string | null };
    const syncOne = async (u: User, appId: number) => {
      await gql(u, "{ steamSyncPreview { status } }");
      return (await gql<{ syncSteamGames: { games: Game[] } }>(u, SYNC, { ids: [appId] })).syncSteamGames.games[0];
    };
    const at = (iso: string) => new Date(iso);
    const unlock = (apiName: string, iso: string | null) => ({ apiName, achieved: iso !== null, unlockedAt: iso ? at(iso) : null });
    const ticksOf = async (runId: string | null | undefined) =>
      (await prisma.runAchievement.findMany({ where: { runId: runId ?? "" }, include: { achievement: true }, orderBy: { achievement: { steamApiName: "asc" } } }))
        .map((t) => [t.achievement.steamApiName, t.earnedAt.toISOString()]);

    const partial = await pcRelease(7001);
    const whole = await pcRelease(7002);
    const psn = await pcRelease(7003);
    const noStats = await pcRelease(7004);
    const { steam } = fakeDeps({ 701: 7001, 702: 7002, 703: 7003, 704: 7004 });
    steam.owned = [owned(701, "Partial"), owned(702, "Whole"), owned(703, "Mapped"), owned(704, "No Stats", { hasStats: false })];
    steam.schemas.set(701, [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("C", "Gamma")]);
    steam.unlocks.set(701, [unlock("A", "2016-01-01T00:00:00Z"), unlock("B", "2016-02-01T00:00:00Z"), unlock("C", null)]);
    steam.schemas.set(702, [steamAch("A", "Alpha"), steamAch("B", "Beta")]);
    steam.unlocks.set(702, [unlock("A", "2016-01-01T00:00:00Z"), unlock("B", "2016-02-01T00:00:00Z")]);
    const me = await user();

    let game = await syncOne(me, 701);
    check("unlocks are ticked at their unlock time", [game?.ticked, await ticksOf(game?.runId)], [2, [
      ["A", "2016-01-01T00:00:00.000Z"], ["B", "2016-02-01T00:00:00.000Z"],
    ]]);
    check("a locked achievement leaves no trophy", [game?.trophyEarned, await prisma.trophy.count({ where: { userId: me.id, releaseId: partial.release.id } })], [false, 0]);

    game = await syncOne(me, 702);
    const run = await prisma.run.findUniqueOrThrow({ where: { id: game?.runId ?? "" } });
    const trophy = await prisma.trophy.findFirst({ where: { userId: me.id, releaseId: whole.release.id } });
    check("finishing the list earns the trophy at the last unlock", [game?.trophyEarned, run.completedAt?.toISOString(), trophy?.earnedAt.toISOString()], [
      true, "2016-02-01T00:00:00.000Z", "2016-02-01T00:00:00.000Z",
    ]);
    const feed = (await gql<{ recentTrophyActivity: Array<{ releaseId: string; happenedAt: string }> }>(null, "{ recentTrophyActivity(limit: 50) { releaseId happenedAt } }")).recentTrophyActivity;
    check("the feed shows it at its real date", feed.find((e) => e.releaseId === whole.release.id)?.happenedAt, "2016-02-01T00:00:00.000Z");

    steam.unlocks.set(702, [unlock("A", "2016-01-01T00:00:00Z"), unlock("B", null)]);
    game = await syncOne(me, 702);
    check("a re-sync adds nothing and keeps ticks Steam now calls locked", [game?.ticked, game?.trophyEarned, (await ticksOf(game?.runId)).length], [0, false, 2]);

    const dlc = await prisma.dLC.create({ data: { gameId: psn.game.id, name: "Bad Blood", slug: "bad-blood" } });
    await listOn(psn, ["Alpha", "Beta"], { platinum: "Mapped" });
    await prisma.achievementSet.create({
      data: {
        title: "Bad Blood", gameId: psn.game.id, dlcId: dlc.id, type: AchievementSetType.OFFICIAL, visibility: AchievementSetVisibility.PUBLIC,
        releases: { connect: { id: psn.release.id } }, achievements: { create: [{ title: "Delta" }, { title: "Epsilon" }] },
      },
    });
    steam.schemas.set(703, [steamAch("A", "Alpha"), steamAch("B", "Beta"), steamAch("D", "Delta"), steamAch("E", "Epsilon")]);
    steam.unlocks.set(703, [unlock("A", "2017-01-01T00:00:00Z"), unlock("B", "2017-03-01T00:00:00Z"), unlock("D", "2017-02-01T00:00:00Z"), unlock("E", null)]);
    game = await syncOne(me, 703);
    check("ticks land in mapped gating and DLC lists", (await ticksOf(game?.runId)).map(([name]) => name), ["A", "B", "D"]);
    check("the gating list alone earns the trophy", [game?.trophyEarned, (await prisma.trophy.findFirst({ where: { userId: me.id, releaseId: psn.release.id } }))?.earnedAt.toISOString()], [
      true, "2017-03-01T00:00:00.000Z",
    ]);

    steam.calls.playerAchievements = 0;
    steam.calls.schema = 0;
    game = await syncOne(me, 704);
    check("a game without stats still imports, with no achievement calls", [game?.runId !== null, game?.ticked, steam.calls.playerAchievements, steam.calls.schema], [true, 0, 0, 0]);
    check("and no list", await prisma.achievementSet.count({ where: { gameId: noStats.game.id } }), 0);
    setSteamSyncDeps(null);
  }
} finally {
  await finish();
}
