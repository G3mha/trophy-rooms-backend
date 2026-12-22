/**
 * Check Xbox sync (src/lib/xbox/): the API client, the XUID lookup, the
 * preview and the import, with Xbox, Supabase and Redis swapped for fakes.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-xbox-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementTier, PlatformKind, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

const { setXboxTransport, xboxApi, XboxApiError } = await import("../src/lib/xbox/api.js");
const { steamIdFromIdentities, xuidFromIdentities } = await import("../src/lib/supabase.js");
const { previewXbox, setXboxSyncDeps, syncXbox, xboxSyncDeps } = await import("../src/lib/xbox/sync.js");
const { memoryConsoleStore } = await import("../src/lib/console-sync/store.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");
type XboxToken = import("../src/lib/xbox/auth.js").XboxToken;
type XboxTitle = import("../src/lib/xbox/api.js").XboxTitle;
type XboxAchievement = import("../src/lib/xbox/api.js").XboxAchievement;
type XboxApi = import("../src/lib/xbox/api.js").XboxApi;

const XUID = "2535400000000001";
const TOKEN: XboxToken = { xuid: XUID, gamertag: "Gamer One", uhs: "1234567890", xsts: "xsts-token", expiresAt: "2099-01-01T00:00:00.000Z" };
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

type Call = { url: string; headers: Record<string, string> };
/** An Xbox transport answering each request from `answers` in order, recording the calls. */
function scripted(...answers: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  setXboxTransport(async (url, init) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const answer = answers.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  });
  return calls;
}

/** A title-history entry shaped like titlehub's contract 2. */
const historyTitle = (titleId: string, name: string, extra: Record<string, unknown> = {}) => ({
  titleId,
  pfn: `Pfn.${titleId}`,
  name,
  type: "Game",
  devices: ["XboxSeries", "XboxOne"],
  displayImage: `https://store-images.example/${titleId}.png`,
  achievement: { currentAchievements: 2, totalAchievements: 3, currentGamerscore: 30, totalGamerscore: 100, progressPercentage: 66 },
  titleHistory: { lastTimePlayed: "2026-12-01T20:15:00.123Z", visible: true, canHide: false },
  ...extra,
});

/** An achievement shaped like achievements.xboxlive.com's contract 2. */
const xboxAch = (id: string, name: string, opts: { achieved?: boolean; at?: string; score?: number; rarity?: number | null; secret?: boolean } = {}) => ({
  id,
  serviceConfigId: "00000000-0000-0000-0000-000000000000",
  name,
  titleAssociations: [{ name: "A Game", id: 1 }],
  progressState: opts.achieved ? "Achieved" : "NotStarted",
  progression: { requirements: [], timeUnlocked: opts.achieved ? (opts.at ?? "2026-11-02T10:00:00.0000000Z") : "0001-01-01T00:00:00.0000000Z" },
  mediaAssets: [{ name: "icon", type: "Icon", url: `https://images.example/${id}.png` }],
  platforms: ["XboxOne"],
  isSecret: opts.secret ?? false,
  description: `Do ${name}`,
  lockedDescription: `Locked ${name}`,
  productId: "00000000",
  achievementType: "Persistent",
  participationType: "Individual",
  rewards: [{ name: null, description: null, value: String(opts.score ?? 10), type: "Gamerscore", valueType: "Int" }],
  ...(opts.rarity === null ? {} : { rarity: { currentCategory: "Common", currentPercentage: opts.rarity ?? 42.5 } }),
});

let counter = 0;
const n = () => ++counter;

const platforms = new Map<string, string>();
async function platformId(slug: string) {
  if (!platforms.has(slug)) platforms.set(slug, (await prisma.platform.create({ data: { name: `Platform ${slug}`, slug, kind: PlatformKind.CONSOLE } })).id);
  return platforms.get(slug)!;
}

/** A Game with a default Edition and one release on `slug`. */
async function catalogGame(title: string, slug = "xbox-series") {
  const id = n();
  const game = await prisma.game.create({ data: { title, slug: `xbox-game-${id}`, searchTitle: normalizeForSearch(title) } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: `standard-${id}`, isDefault: true } });
  return prisma.release.create({ data: { editionId: edition.id, platformId: await platformId(slug) } });
}

const title = (titleId: string, name: string, extra: Partial<XboxTitle> = {}): XboxTitle => ({
  titleId, name, type: "Game", devices: ["XboxSeries"], lastPlayedAt: new Date("2026-12-01T00:00:00Z"), earned: 1, total: 3, ...extra,
});
const achievement = (id: string, name: string, extra: Partial<XboxAchievement> = {}): XboxAchievement => ({
  id, name, description: `Do ${name}`, iconUrl: `https://images.example/${id}.png`, achieved: false, unlockedAt: null, gamerscore: 10, rarityPercent: 50, ...extra,
});

/** Fake Xbox: a title history, achievements per title, and titles whose achievements fail with a status. */
function fakeXbox(history: XboxTitle[] | number, achievements: Record<string, XboxAchievement[]> = {}, failing: Record<string, number> = {}) {
  const asked: string[] = [];
  const api: XboxApi = {
    async titleHistory() {
      if (typeof history === "number") throw new XboxApiError(history, "title history");
      return history;
    },
    async achievements(_token, titleId) {
      asked.push(titleId);
      if (failing[titleId]) throw new XboxApiError(failing[titleId]!, "achievements");
      return achievements[titleId] ?? [];
    },
  };
  return { api, asked };
}

/** Installs fake deps: the user's XUID and the tokens Redis would hold. */
function useDeps(xbox: XboxApi, opts: { xuid?: string | null; tokens?: XboxToken[] } = {}) {
  const store = memoryConsoleStore();
  const tokens = opts.tokens ?? [TOKEN];
  setXboxSyncDeps({
    xbox,
    xuidFor: async () => (opts.xuid === undefined ? XUID : opts.xuid),
    loadToken: async (xuid) => tokens.find((t) => t.xuid === xuid) ?? null,
    store,
  });
  return store;
}

const newUser = () => prisma.user.create({ data: { profile: { create: { supabaseId: `xbox-user-${n()}` } } } });
const deps = () => xboxSyncDeps()!;

try {
  await resetDatabase();

  console.log("Xbox API");
  {
    let calls = scripted({ body: { xuid: XUID, titles: [historyTitle("1144039928", "Halo Infinite", { devices: ["XboxSeries", "XboxOne", "PC"] }), historyTitle("2", "Netflix", { type: "App", achievement: undefined, titleHistory: undefined })] } });
    check("titleHistory reads titles", json(await xboxApi.titleHistory(TOKEN)), json([
      { titleId: "1144039928", name: "Halo Infinite", type: "Game", devices: ["XboxSeries", "XboxOne", "PC"], lastPlayedAt: new Date("2026-12-01T20:15:00.123Z"), earned: 2, total: 3 },
      { titleId: "2", name: "Netflix", type: "App", devices: ["XboxSeries", "XboxOne"], lastPlayedAt: null, earned: 0, total: 0 },
    ]));
    check("titleHistory asks titlehub with the XBL3.0 header and contract 2", [calls[0]?.url, calls[0]?.headers.Authorization, calls[0]?.headers["x-xbl-contract-version"]], [
      `https://titlehub.xboxlive.com/users/xuid(${XUID})/titles/titlehistory/decoration/achievement,image,productId?maxItems=1000`,
      "XBL3.0 x=1234567890;xsts-token",
      "2",
    ]);

    calls = scripted(
      { body: { achievements: [xboxAch("1", "First", { achieved: true, score: 50, rarity: 4.2 }), xboxAch("2", "Second", { rarity: null })], pagingInfo: { continuationToken: "abc", totalRecords: 3 } } },
      { body: { achievements: [xboxAch("3", "Third", { secret: true })], pagingInfo: { continuationToken: null, totalRecords: 3 } } }
    );
    check("achievements follow pages and read each one", json(await xboxApi.achievements(TOKEN, "1144039928")), json([
      { id: "1", name: "First", description: "Do First", iconUrl: "https://images.example/1.png", achieved: true, unlockedAt: new Date("2026-11-02T10:00:00Z"), gamerscore: 50, rarityPercent: 4.2 },
      { id: "2", name: "Second", description: "Do Second", iconUrl: "https://images.example/2.png", achieved: false, unlockedAt: null, gamerscore: 10, rarityPercent: null },
      { id: "3", name: "Third", description: "Do Third", iconUrl: "https://images.example/3.png", achieved: false, unlockedAt: null, gamerscore: 10, rarityPercent: 42.5 },
    ]));
    check("achievements ask per title, then with the continuation token", calls.map((c) => c.url), [
      `https://achievements.xboxlive.com/users/xuid(${XUID})/achievements?titleId=1144039928&maxItems=1000`,
      `https://achievements.xboxlive.com/users/xuid(${XUID})/achievements?titleId=1144039928&maxItems=1000&continuationToken=abc`,
    ]);

    scripted({ status: 401, body: {} });
    let failure: unknown = null;
    await xboxApi.titleHistory(TOKEN).catch((error: unknown) => (failure = error));
    check("a 401 throws XboxApiError with the status", [failure instanceof XboxApiError, (failure as InstanceType<typeof XboxApiError> | null)?.status], [true, 401]);
  }

  console.log("XUID");
  {
    const identities = [
      { provider: "custom:steam", identity_data: { sub: "76561197960287930" } },
      { provider: "custom:xbox", identity_data: { sub: XUID } },
    ];
    check("the XUID comes from the custom:xbox identity", [xuidFromIdentities(identities), xuidFromIdentities(identities.slice(0, 1)), xuidFromIdentities(undefined)], [XUID, null, null]);
    check("a non-numeric sub isn't an XUID", xuidFromIdentities([{ provider: "custom:xbox", identity_data: { sub: "gamer" } }]), null);
    check("Steam's lookup still reads Steam", steamIdFromIdentities(identities), "76561197960287930");
  }

  console.log("Preview");
  {
    const u = await newUser();
    const status = async (xbox: XboxApi, opts: Parameters<typeof useDeps>[1] = {}) => {
      useDeps(xbox, opts);
      return (await previewXbox(prisma, deps(), u)).status;
    };
    const ok = fakeXbox([title("1", "Anything")]).api;
    check("preview: not connected without an Xbox identity", await status(ok, { xuid: null }), "NOT_CONNECTED");
    check("preview: no token asks to sign in", await status(ok, { tokens: [] }), "NEEDS_AUTHORIZATION");
    check("preview: a token under another XUID isn't used", await status(ok, { tokens: [{ ...TOKEN, xuid: "2535400000000999" }] }), "NEEDS_AUTHORIZATION");
    check("preview: an expired token asks to sign in", await status(fakeXbox(401).api), "NEEDS_AUTHORIZATION");
    check("preview: only apps is no games", await status(fakeXbox([title("2", "Netflix", { type: "App" })]).api), "NO_GAMES");

    const halo = await catalogGame("Halo Infinite");
    const again = await catalogGame("Played Again");
    await catalogGame("Old Game", "xbox-360");
    const store = useDeps(
      fakeXbox([
        title("10", "Halo Infinite™", { lastPlayedAt: new Date("2026-11-01T00:00:00Z") }),
        title("11", "Netflix", { type: "App" }),
        title("12", "Old Game", { devices: ["Xbox360"] }),
        title("13", "Played Again", { lastPlayedAt: new Date("2026-12-05T00:00:00Z") }),
        title("14", "Not Ours"),
      ]).api
    );
    await store.markSynced("xbox", u.id, "13", new Date("2026-12-01T00:00:00Z"));
    const ready = await previewXbox(prisma, deps(), u);
    check("preview: games newest first, apps left out, flags", [ready.status, ready.games.map((g) => [g.id, g.releaseId, g.synced, g.playedSinceSync])], [
      "READY",
      [["13", again.id, true, true], ["10", halo.id, false, false]],
    ]);
    check("preview: an Xbox 360 title and an unknown one are unmatched", ready.unmatched, [{ id: "14", name: "Not Ours" }, { id: "12", name: "Old Game" }]);

    const arkham = await catalogGame("Arkham Played", "xbox-one");
    useDeps(fakeXbox([
      title("15", "Arkham Played", { devices: ["Xbox360", "XboxOne", "XboxSeries"] }),
      title("16", "Epic Shooter", { devices: ["Win32"], total: 0 }),
      title("17", "Pocket Blocks", { devices: ["Android"] }),
    ]).api);
    const filtered = await previewXbox(prisma, deps(), u);
    check("preview: a 360 game played on an Xbox One stays unmatched, never its Xbox One release", [filtered.games.length, filtered.unmatched.map((g) => g.id), arkham.id.length > 0], [0, ["15"], true]);
  }

  console.log("Sync");
  {
    const u = await newUser();
    const release = await catalogGame("Gears Tactics");
    const t1 = new Date("2026-10-01T00:00:00Z");
    const t2 = new Date("2026-10-02T00:00:00Z");
    useDeps(
      fakeXbox([title("20", "Gears Tactics")], {
        "20": [
          achievement("1", "Rare One", { achieved: true, unlockedAt: t1, rarityPercent: 4.2 }),
          achievement("2", "Common Two", { rarityPercent: 50 }),
          achievement("3", "Middle Three", { achieved: true, unlockedAt: t2, rarityPercent: 20 }),
        ],
      }).api
    );
    await previewXbox(prisma, deps(), u);
    const result = await syncXbox(prisma, deps(), u, ["20"]);
    const games = "games" in result ? result.games : [];
    const list = await prisma.achievementSet.findFirst({
      where: { releases: { some: { id: release.id } } },
      select: { title: true, achievements: { select: { title: true, tier: true }, orderBy: { title: "asc" } } },
    });
    const run = await prisma.run.findFirst({ where: { userId: u.id, releaseId: release.id }, select: { xboxTitleId: true, achievements: { select: { earnedAt: true }, orderBy: { earnedAt: "asc" } } } });
    check("sync: one title creates its list with rarity tiers", list, {
      title: "Xbox Achievements",
      achievements: [
        { title: "Common Two", tier: AchievementTier.BRONZE },
        { title: "Middle Three", tier: AchievementTier.SILVER },
        { title: "Rare One", tier: AchievementTier.GOLD },
      ],
    });
    check("sync: ticks the achieved ones, dated by Xbox, on a tagged run", [games.map((g) => [g.id, g.ticked, g.error]), run?.xboxTitleId, run?.achievements.map((a) => a.earnedAt.toISOString())], [
      [["20", 2, null]], "20", [t1.toISOString(), t2.toISOString()],
    ]);
    check("sync: records when the user last synced Xbox", (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).xboxSyncedAt !== null, true);

    const scored = await catalogGame("No Rarity");
    useDeps(fakeXbox([title("21", "No Rarity")], { "21": [achievement("1", "Big", { gamerscore: 50, rarityPercent: null }), achievement("2", "Mid", { gamerscore: 30, rarityPercent: null }), achievement("3", "Small", { gamerscore: 20, rarityPercent: null })] }).api);
    await previewXbox(prisma, deps(), u);
    await syncXbox(prisma, deps(), u, ["21"]);
    check(
      "sync: Gamerscore sets the tier when Xbox has no rarity",
      (await prisma.achievement.findMany({ where: { achievementSet: { releases: { some: { id: scored.id } } } }, select: { title: true, tier: true }, orderBy: { title: "asc" } })).map((a) => [a.title, a.tier]),
      [["Big", AchievementTier.GOLD], ["Mid", AchievementTier.SILVER], ["Small", AchievementTier.BRONZE]]
    );

    await catalogGame("Batch One");
    await catalogGame("Batch Two");
    await catalogGame("Batch Three");
    const fake = fakeXbox([title("31", "Batch One"), title("32", "Batch Two"), title("33", "Batch Three")], { "31": [achievement("1", "A", { achieved: true })] }, { "32": 401 });
    useDeps(fake.api);
    await previewXbox(prisma, deps(), u);
    const expired = await syncXbox(prisma, deps(), u, ["31", "32", "33"]);
    check("sync: a token that expires mid-batch stops it", ["games" in expired ? expired.games.map((g) => [g.id, g.error]) : null, fake.asked], [
      [["31", null], ["32", "Sign in with Xbox again to sync."], ["33", "Sign in with Xbox again to sync."]],
      ["31", "32"],
    ]);

    const failing = fakeXbox([title("31", "Batch One")], {}, { "31": 503 });
    useDeps(failing.api);
    await previewXbox(prisma, deps(), u);
    const busy = await syncXbox(prisma, deps(), u, ["31"]);
    check("sync: Xbox failing for one game says so", "games" in busy ? busy.games[0]?.error : null, "Xbox didn’t answer for this game. Try again in a few minutes.");

    const refusal = async (opts: Parameters<typeof useDeps>[1]) => {
      useDeps(fakeXbox([]).api, opts);
      const r = await syncXbox(prisma, deps(), u, ["31"]);
      return "error" in r ? r.error.message : null;
    };
    check("sync: refused without Xbox, or without a token", [await refusal({ xuid: null }), await refusal({ tokens: [] })], ["Connect Xbox first.", "Sign in with Xbox again to sync."]);
  }

  console.log("GraphQL");
  {
    const u = await newUser();
    const other = await newUser();
    await prisma.user.update({ where: { id: u.id }, data: { xboxSyncedAt: new Date("2026-12-10T00:00:00Z") } });
    const release = await catalogGame("Graph Game");
    useDeps(fakeXbox([title("40", "Graph Game")]).api);
    const refused = await gql(null, "{ xboxSyncPreview { status } }").then(() => null, (error: Error) => error.message);
    check("graphql: the preview needs a signed-in user", refused, "Sign in to do that.");
    const preview = await gql<{ xboxSyncPreview: { status: string; games: Array<{ id: string; earned: number; total: number; release: { id: string } }> } }>(
      u as User,
      "{ xboxSyncPreview { status games { id earned total release { id } } unmatched { id name } } }"
    );
    check("graphql: the preview carries its releases", preview.xboxSyncPreview, { status: "READY", games: [{ id: "40", earned: 1, total: 3, release: { id: release.id } }], unmatched: [] });
    const synced = await gql<{ syncXboxGames: { success: boolean; games: Array<{ id: string; ticked: number }> } }>(u as User, `mutation { syncXboxGames(ids: ["40"]) { success error { message } games { id ticked } } }`);
    check("graphql: syncXboxGames imports", synced.syncXboxGames, { success: true, error: null, games: [{ id: "40", ticked: 0 }] });
    const seen = async (viewer: User) => (await gql<{ user: { xboxSyncedAt: string | null } }>(viewer, `{ user(id: "${u.id}") { xboxSyncedAt } }`)).user.xboxSyncedAt;
    check("graphql: xboxSyncedAt is only for the user themself", [(await seen(u)) !== null, await seen(other)], [true, null]);
  }
} finally {
  setXboxSyncDeps(null);
  await finish();
}
