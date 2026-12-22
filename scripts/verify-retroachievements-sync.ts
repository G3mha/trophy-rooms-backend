/**
 * Check RetroAchievements sync (src/lib/retroachievements/): the client
 * through a fake transport, the rules and key sealing, linking with the
 * user's own API key, the preview and the import, with RA and Redis swapped
 * for fakes.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-retroachievements-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementTier, PlatformKind, PlayMethod, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

process.env.RA_KEY_SECRET = "check-secret";

const { raApi, RaBusyError, RaKeyError, RaUnavailableError, setRaTransport } = await import("../src/lib/retroachievements/api.js");
type RaApi = import("../src/lib/retroachievements/api.js").RaApi;
type RaAchievement = import("../src/lib/retroachievements/api.js").RaAchievement;
type RaUserGame = import("../src/lib/retroachievements/api.js").RaUserGame;
const { raAchievements, raDate, raTitle } = await import("../src/lib/retroachievements/rules.js");
const { openRaKey, sealRaKey } = await import("../src/lib/retroachievements/key.js");
const { memoryConsoleStore } = await import("../src/lib/console-sync/store.js");
const { raDeps, setRaDeps } = await import("../src/lib/retroachievements/deps.js");
const { linkRetroAchievements, unlinkRetroAchievements } = await import("../src/lib/retroachievements/link.js");
const { previewRetroAchievements, syncRetroAchievements } = await import("../src/lib/retroachievements/sync.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");

let counter = 0;
const n = () => ++counter;
const newUser = () => prisma.user.create({ data: { profile: { create: { supabaseId: `ra-user-${n()}` } } } });
const KEY = "A".repeat(32);
const linked = (ulid = `ULID${n()}`, username = "Syncer", key = KEY) =>
  prisma.user.create({ data: { profile: { create: { supabaseId: `ra-user-${n()}` } }, raUlid: ulid, raUsername: username, raApiKey: sealRaKey(key) } });
const message = (result: { error: { message: string } } | object) => ("error" in result ? result.error.message : null);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

type FakeProfile = { ulid: string; username: string };

/** Every key a fake RA was called with. */
const keysUsed: string[] = [];

/**
 * A fake RA: profiles by username or ULID, one account's games, and each
 * game's achievements with the user's dates. Only `KEY` (or `opts.key`) is
 * accepted, like RA refusing a wrong or reset key.
 */
function fakeRa(opts: { profiles?: FakeProfile[]; games?: RaUserGame[] | Error; sets?: Record<number, RaAchievement[]>; failGame?: Record<number, Error>; key?: string } = {}): RaApi {
  const accept = (key: string) => {
    keysUsed.push(key);
    if (key !== (opts.key ?? KEY)) throw new RaKeyError("401");
  };
  return {
    async profile(key, user) {
      accept(key);
      return opts.profiles?.find((p) => p.ulid === user || p.username.toLowerCase() === user.toLowerCase()) ?? null;
    },
    async games(key) {
      accept(key);
      if (opts.games instanceof Error) throw opts.games;
      return opts.games ?? [];
    },
    async game(key, _ulid, gameId) {
      accept(key);
      if (opts.failGame?.[gameId]) throw opts.failGame[gameId];
      return opts.sets?.[gameId] ?? [];
    },
  };
}

function useDeps(ra: RaApi) {
  setRaDeps({ ra, store: memoryConsoleStore() });
  return raDeps()!;
}

const platforms = new Map<string, string>();
async function platformId(slug: string) {
  if (!platforms.has(slug)) platforms.set(slug, (await prisma.platform.create({ data: { name: `Platform ${slug}`, slug, kind: PlatformKind.CONSOLE } })).id);
  return platforms.get(slug)!;
}

/** A Game with a default Edition and one release on each slug; returns the releases by slug. */
async function catalogGame(title: string, slugs: string[], searchNames: string[] = []) {
  const id = n();
  const game = await prisma.game.create({ data: { title, slug: `ra-game-${id}`, searchTitle: normalizeForSearch(title) } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: `standard-${id}`, isDefault: true } });
  const releases: Record<string, { id: string }> = {};
  for (const slug of slugs) releases[slug] = await prisma.release.create({ data: { editionId: edition.id, platformId: await platformId(slug), searchNames: searchNames.map(normalizeForSearch) } });
  return { game, releases };
}

const NES = 7;
const SNES = 3;
const userGame = (gameId: number, title: string, consoleId = NES, extra: Partial<RaUserGame> = {}): RaUserGame => ({
  gameId, title, consoleId, total: 3, earned: 1, lastUnlockAt: new Date("2026-12-01T00:00:00Z"), ...extra,
});
const achievement = (ID: number, Title: string, extra: Partial<RaAchievement> = {}): RaAchievement => ({
  ID, Title, Description: `About ${Title}`, Points: 5, BadgeName: `${ID}00`, DisplayOrder: ID, ...extra,
});

try {
  await resetDatabase();

  console.log("RetroAchievements client");
  {
    const asked: string[] = [];
    let answer: (endpoint: string, params: Record<string, string>) => { status: number; body: unknown } = () => ({ status: 200, body: {} });
    const keys: string[] = [];
    setRaTransport(async (endpoint, params, key) => {
      asked.push(`${endpoint} ${new URLSearchParams(params)}`);
      keys.push(key);
      return answer(endpoint, params);
    });

    const row = (i: number) => ({ GameID: i, Title: `Game ${i}`, ConsoleID: NES, MaxPossible: 10, NumAwarded: 2, MostRecentAwardedDate: "2023-10-27T02:52:34+00:00" });
    answer = (_endpoint, params) => ({ status: 200, body: { Count: 0, Total: 501, Results: params.o === "0" ? Array.from({ length: 500 }, (_v, i) => row(i + 1)) : [row(501)] } });
    const games = await raApi.games("user-key", "ULID1");
    check("games reads every page of 500 with the user's key", [games.length, asked, keys], [501, ["API_GetUserCompletionProgress.php u=ULID1&c=500&o=0", "API_GetUserCompletionProgress.php u=ULID1&c=500&o=500"], ["user-key", "user-key"]]);
    check("games reads a row", json(games[0]), json({ gameId: 1, title: "Game 1", consoleId: NES, total: 10, earned: 2, lastUnlockAt: new Date("2023-10-27T02:52:34Z") }));

    answer = () => ({ status: 200, body: { ULID: "ULID9", User: "Hunter", Motto: "Hi" } });
    check("profile reads the ULID and username", await raApi.profile("k", "hunter"), { ulid: "ULID9", username: "Hunter" });
    answer = () => ({ status: 404, body: [] });
    check("an unknown user is null", await raApi.profile("k", "nobody"), null);
    const failure = async () =>
      raApi.profile("k", "x").then(
        () => "none",
        (error: unknown) => (error instanceof RaBusyError ? "busy" : error instanceof RaKeyError ? "key" : error instanceof RaUnavailableError ? "unavailable" : "other")
      );
    answer = () => ({ status: 401, body: null });
    check("a key RA refuses is RaKeyError", await failure(), "key");
    answer = () => ({ status: 200, body: "not json" });
    check("a body that makes no sense is RaUnavailableError", await failure(), "unavailable");
    answer = () => ({ status: 429, body: null });
    check("slow down is RaBusyError", await failure(), "busy");
    answer = () => ({ status: 503, body: null });
    check("a server error is RaBusyError", await failure(), "busy");

    answer = () => ({ status: 200, body: { Achievements: [] } });
    check("a game without achievements has none", await raApi.game("k", "ULID1", 5), []);
    answer = () => ({ status: 200, body: { Achievements: { "7": { ID: 7, Title: "Seven", DateEarned: "2016-03-12 17:47:29" } } } });
    check("a game's achievements come as a list", await raApi.game("k", "ULID1", 5), [{ ID: 7, Title: "Seven", DateEarned: "2016-03-12 17:47:29" }]);
    setRaTransport(null);
  }

  console.log("Rules");
  {
    const sealed = sealRaKey(KEY);
    check("a sealed key opens again, and never reads as itself", [openRaKey(sealed), sealed.includes(KEY), sealRaKey(KEY) === sealed], [KEY, false, false]);
    process.env.RA_KEY_SECRET = "another-secret";
    check("a key sealed under another secret doesn't open", [openRaKey(sealed), openRaKey("garbage")], [null, null]);
    process.env.RA_KEY_SECRET = "check-secret";
    check("RA dates without an offset are UTC", [raDate("2016-03-12 17:47:29")?.toISOString(), raDate("2023-10-27T02:52:34+00:00")?.toISOString(), raDate(""), raDate("nope")], [
      "2016-03-12T17:47:29.000Z", "2023-10-27T02:52:34.000Z", null, null,
    ]);
    check("names: a trailing article moves back", raTitle("Legend of Lost Woods, The: Deep Forest"), { names: ["The Legend of Lost Woods: Deep Forest"], subset: null });
    check("names: each | alternative", raTitle("Mountain Climb | Twin Peaks: Mountain")?.names, ["Mountain Climb", "Twin Peaks: Mountain"]);
    check("names: a subset gives its base game's names and its own name", raTitle("Legend of Lost Woods, The [Subset - Bonus Rooms]"), { names: ["The Legend of Lost Woods"], subset: "Bonus Rooms" });
    check("names: hacks have none", raTitle("~Hack~ Star Quest"), null);
    check("a set as a list: display order, repeats numbered, untitled dropped, tiers by points", raAchievements(9, [
      achievement(3, "Jump", { DisplayOrder: 2, Points: 25 }),
      achievement(1, "Jump", { DisplayOrder: 1, Points: 10 }),
      achievement(2, " ", { DisplayOrder: 0 }),
      achievement(4, "Run", { DisplayOrder: 3, BadgeName: "", Description: "" }),
    ]), [
      { externalId: "9:1", title: "Jump", description: "About Jump", tier: AchievementTier.SILVER, iconUrl: "https://media.retroachievements.org/Badge/100.png" },
      { externalId: "9:3", title: "Jump (2)", description: "About Jump", tier: AchievementTier.GOLD, iconUrl: "https://media.retroachievements.org/Badge/300.png" },
      { externalId: "9:4", title: "Run", description: null, tier: AchievementTier.BRONZE, iconUrl: null },
    ]);
  }

  console.log("Linking");
  {
    const deps = useDeps(fakeRa({ profiles: [{ ulid: "ULID-ME", username: "Trophy_Hunter" }] }));
    const u = await newUser();
    const link = (username: string, key: string) => linkRetroAchievements(prisma, deps, u, username, key);

    check("link: a malformed username is refused", [message(await link("a b", KEY)), message(await link("x", KEY))], [
      "Enter your RetroAchievements username.", "Enter your RetroAchievements username.",
    ]);
    check("link: the shortened key from RA's settings page is refused", message(await link("Trophy_Hunter", "AAAA…AAAA")), "Paste your whole web API key from your RetroAchievements settings.");
    check("link: a key RA refuses is refused", message(await link("Trophy_Hunter", "B".repeat(32))), "RetroAchievements didn’t accept that API key. Copy it again from your settings.");
    check("link: an unknown username is refused", message(await link("Nobody", KEY)), "Couldn’t find that RetroAchievements user.");
    const busyRa: RaApi = { ...fakeRa(), profile: async () => Promise.reject(new RaBusyError("429")) };
    check("link: RA being busy is a retry", message(await linkRetroAchievements(prisma, { ra: busyRa }, u, "Trophy_Hunter", KEY)), "Couldn’t reach RetroAchievements. Try again in a few minutes.");
    useDeps(fakeRa({ profiles: [{ ulid: "ULID-ME", username: "Trophy_Hunter" }] }));
    const linkedNow = await link(" trophy_hunter ", ` ${KEY} `);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("link: RA's spelling of the username comes back, and the key is kept sealed", [
      "username" in linkedNow ? linkedNow.username : null, after.raUlid, after.raUsername, after.raApiKey !== KEY && openRaKey(after.raApiKey ?? "") === KEY,
    ], ["Trophy_Hunter", "ULID-ME", "Trophy_Hunter", true]);
    const second = await newUser();
    check("link: someone else can link the same RA account, since a key proves no ownership", message(await linkRetroAchievements(prisma, raDeps()!, second, "Trophy_Hunter", KEY)), null);

    const runRelease = (await catalogGame("Kept", ["nes"])).releases.nes!;
    const kept = await prisma.run.create({ data: { userId: u.id, releaseId: runRelease.id, status: "PLAYING", raGameId: 1 } });
    await unlinkRetroAchievements(prisma, u);
    const unlinked = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("unlink: clears the account and its key and keeps imported runs", [unlinked.raUlid, unlinked.raUsername, unlinked.raApiKey, await prisma.run.count({ where: { id: kept.id } })], [null, null, null, 1]);

    const seen = async (viewer: User) => (await gql<{ user: { retroAchievementsUsername: string | null } }>(viewer, `{ user(id: "${second.id}") { retroAchievementsUsername } }`)).user.retroAchievementsUsername;
    check("graphql: retroAchievementsUsername is only for the user themself", [await seen(second), await seen(u)], ["Trophy_Hunter", null]);
  }

  console.log("Preview");
  {
    const status = async (games: RaUserGame[] | Error, user?: User) => {
      useDeps(fakeRa({ games }));
      return (await previewRetroAchievements(prisma, raDeps()!, user ?? (await linked()))).status;
    };
    check("preview: not linked", await status([], await newUser()), "NOT_LINKED");
    check("preview: linked without a key is not linked", await status([], await prisma.user.create({ data: { profile: { create: { supabaseId: `ra-user-${n()}` } }, raUlid: "OLD", raUsername: "Old" } })), "NOT_LINKED");
    check("preview: a key RA refuses now", await status([], await linked(undefined, undefined, "C".repeat(32))), "KEY_REFUSED");
    check("preview: RA doesn't answer", await status(new RaUnavailableError("down")), "UNAVAILABLE");
    check("preview: RA is busy", await status(new RaBusyError("429")), "UNAVAILABLE");
    check("preview: only games without a set is no games", await status([userGame(1, "Empty", NES, { total: 0, earned: 0 })]), "NO_GAMES");

    const woods = await catalogGame("The Legend of Lost Woods: Deep Forest", ["snes"]);
    const peaks = await catalogGame("Mountain Climb", ["nes"], ["Twin Peaks: Mountain"]);
    await catalogGame("Red Version", ["nes"]);
    useDeps(fakeRa({
      games: [
        userGame(10, "Legend of Lost Woods, The: Deep Forest", SNES, { lastUnlockAt: new Date("2026-11-01T00:00:00Z") }),
        userGame(11, "Mountain Climb | Twin Peaks: Mountain", NES, { lastUnlockAt: new Date("2026-12-05T00:00:00Z") }),
        userGame(12, "Red Version | Blue Version"),
        userGame(13, "~Hack~ Mountain Climb"),
        userGame(14, "Mountain Climb", 27),
        userGame(15, "Mountain Climb [Subset - Speedruns]", NES, { total: 4, earned: 2, lastUnlockAt: new Date("2026-12-07T00:00:00Z") }),
        userGame(16, "Legend of Lost Woods, The: Deep Forest [Subset - Bonus]", SNES, { total: 5, earned: 0, lastUnlockAt: null }),
      ],
    }));
    const ready = await previewRetroAchievements(prisma, raDeps()!, await linked());
    check("preview: a subset rides on its base game's row, which counts both", [ready.status, ready.games.map((g) => [g.id, g.releaseId, g.name, g.earned, g.total, g.lastPlayedAt])], [
      "READY", [
        ["11", peaks.releases.nes!.id, "Mountain Climb", 3, 7, "2026-12-07T00:00:00.000Z"],
        ["10", woods.releases.snes!.id, "The Legend of Lost Woods: Deep Forest", 1, 8, "2026-11-01T00:00:00.000Z"],
      ],
    ]);
    check("preview: a | title with a name we don't have, a hack and a console we don't have are unmatched", ready.unmatched.map((g) => g.id), ["13", "14", "12"]);
    useDeps(fakeRa({ games: [userGame(17, "Mountain Climb [Subset - Speedruns]", NES)] }));
    const alone = await previewRetroAchievements(prisma, raDeps()!, await linked());
    check("preview: a subset without its base game gets its own row under RA's name", alone.games.map((g) => [g.id, g.name]), [["17", "Mountain Climb [Subset - Speedruns]"]]);
  }

  console.log("Sync");
  {
    const t1 = "2026-09-01 10:00:00";
    const t2 = "2026-09-02 10:00:00";
    keysUsed.length = 0;
    const u = await linked("ULID-SYNC", "OldName");
    const fresh = await catalogGame("Star Quest", ["nes"]);
    const sets: Record<number, RaAchievement[]> = {
      20: [achievement(1, "Begin", { Points: 10, DateEarned: t1, DateEarnedHardcore: t1 }), achievement(2, "Finish", { Points: 25, DateEarned: t2 })],
    };
    const ra = fakeRa({ profiles: [{ ulid: "ULID-SYNC", username: "NewName" }], games: [userGame(20, "Star Quest")], sets });
    useDeps(ra);
    await previewRetroAchievements(prisma, raDeps()!, u);
    const result = await syncRetroAchievements(prisma, raDeps()!, u, ["20"]);
    const list = await prisma.achievementSet.findMany({
      where: { gameId: fresh.game.id },
      select: { title: true, type: true, countsTowardTrophy: true, achievements: { select: { title: true, tier: true }, orderBy: { title: "asc" } } },
    });
    check("sync: a new set becomes a gating RetroAchievements list", list, [
      { title: "RetroAchievements list", type: AchievementSetType.OFFICIAL, countsTowardTrophy: true, achievements: [{ title: "Begin", tier: AchievementTier.SILVER }, { title: "Finish", tier: AchievementTier.GOLD }] },
    ]);
    const run = await prisma.run.findFirstOrThrow({ where: { userId: u.id }, select: { method: true, deviceId: true, raGameId: true, completedAt: true } });
    check("sync: softcore unlocks tick too, the run is emulated on no device, and the trophy is dated by the last unlock", [
      "games" in result ? result.games.map((g) => [g.ticked, g.trophyEarned, g.error]) : null, run,
    ], [[[2, true, null]], { method: PlayMethod.EMULATOR, deviceId: null, raGameId: 20, completedAt: new Date("2026-09-02T10:00:00Z") }]);
    check("sync: every call carried the user's own key", keysUsed.length > 0 && keysUsed.every((key) => key === KEY), true);
    const renamed = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("sync: the username refreshes and the sync time is kept", [renamed.raUsername, renamed.raSyncedAt !== null], ["NewName", true]);
    const again = await syncRetroAchievements(prisma, raDeps()!, renamed, ["20"]);
    check("sync: a second sync ticks nothing new and adds no list", ["games" in again ? again.games[0]?.ticked : null, await prisma.achievementSet.count({ where: { gameId: fresh.game.id } })], [0, 1]);
    // A subset on Star Quest's row: its own optional list, and its unlocks ticked too
    sets[21] = [achievement(1, "Speedy", { DateEarned: t1 }), achievement(2, "Speedier")];
    useDeps(fakeRa({ profiles: [{ ulid: "ULID-SYNC", username: "NewName" }], games: [userGame(20, "Star Quest"), userGame(21, "Star Quest [Subset - Speedruns]")], sets }));
    const subsetUser = await linked();
    const subsetPreview = await previewRetroAchievements(prisma, raDeps()!, subsetUser);
    const subsetSync = await syncRetroAchievements(prisma, raDeps()!, subsetUser, subsetPreview.games.map((g) => g.id));
    const optional = await prisma.achievementSet.findMany({ where: { gameId: fresh.game.id }, orderBy: { title: "asc" }, select: { title: true, countsTowardTrophy: true, _count: { select: { achievements: true } } } });
    check("sync: a subset becomes an optional list that never gates, synced with its base game", [
      subsetPreview.games.map((g) => g.id), "games" in subsetSync ? subsetSync.games.map((g) => [g.id, g.ticked, g.trophyEarned]) : null, optional,
    ], [["20"], [["20", 3, true]], [
      { title: "Optional: Speedruns", countsTowardTrophy: false, _count: { achievements: 2 } },
      { title: "RetroAchievements list", countsTowardTrophy: true, _count: { achievements: 2 } },
    ]]);

    // The list scripts' list: the same titles, a repeat numbered " (2)"
    const curated = await catalogGame("Jump Land", ["nes"]);
    await prisma.achievementSet.create({
      data: {
        title: "RetroAchievements list", gameId: curated.game.id, type: "OFFICIAL", visibility: "PUBLIC",
        releases: { connect: { id: curated.releases.nes!.id } },
        achievements: { create: [{ title: "Jump" }, { title: "Jump (2)" }, { title: "Run" }, { title: "Jump Master", tier: AchievementTier.PLATINUM }] },
      },
    });
    // A curated completionist list RA's set doesn't restate
    const house = await catalogGame("House Rules", ["nes"]);
    await prisma.achievementSet.create({
      data: {
        title: "Completionist", gameId: house.game.id, type: "COMPLETIONIST", visibility: "PUBLIC",
        releases: { connect: { id: house.releases.nes!.id } },
        achievements: { create: [{ title: "Every room" }, { title: "Every key" }] },
      },
    });
    useDeps(fakeRa({
      games: [userGame(30, "Jump Land"), userGame(31, "House Rules")],
      sets: {
        30: [achievement(1, "Jump", { DateEarned: t1 }), achievement(2, "Jump", { DateEarned: t1 }), achievement(3, "Run")],
        31: [achievement(1, "Beat it", { DateEarned: t1 }), achievement(2, "No damage")],
      },
    }));
    const other = await linked();
    await previewRetroAchievements(prisma, raDeps()!, other);
    const mapped = await syncRetroAchievements(prisma, raDeps()!, other, ["30", "31"]);
    check("sync: maps onto the scripts' RetroAchievements list by title, repeats included", [
      await prisma.achievementSet.count({ where: { gameId: curated.game.id } }), "games" in mapped ? mapped.games[0]?.ticked : null,
    ], [1, 2]);
    const houseLists = await prisma.achievementSet.findMany({ where: { gameId: house.game.id }, orderBy: { title: "asc" }, select: { title: true, countsTowardTrophy: true } });
    check("sync: beside a curated gating list, the RetroAchievements list doesn't gate", houseLists, [
      { title: "Completionist", countsTowardTrophy: true }, { title: "RetroAchievements list", countsTowardTrophy: false },
    ]);

    await catalogGame("Busy One", ["nes"]);
    await catalogGame("Busy Two", ["nes"]);
    await catalogGame("Busy Three", ["nes"]);
    useDeps(fakeRa({ games: [userGame(41, "Busy One"), userGame(42, "Busy Two"), userGame(43, "Busy Three")], failGame: { 42: new RaBusyError("429") } }));
    const busyUser = await linked();
    await previewRetroAchievements(prisma, raDeps()!, busyUser);
    const busy = await syncRetroAchievements(prisma, raDeps()!, busyUser, ["41", "42", "43"]);
    check("sync: RA saying slow down stops the batch", "games" in busy ? busy.games.map((g) => g.error) : null, [
      null, "RetroAchievements is busy right now. Try again in a few minutes.", "RetroAchievements is busy right now. Try again in a few minutes.",
    ]);
    const reset = await linked(undefined, undefined, "D".repeat(32));
    check("sync: a key RA refuses now asks to link again", message(await syncRetroAchievements(prisma, raDeps()!, reset, ["41"])), "RetroAchievements didn’t accept your API key. Link RetroAchievements again with your current key.");
    check("sync: refused when not linked", message(await syncRetroAchievements(prisma, raDeps()!, await newUser(), ["41"])), "Link RetroAchievements first.");
    check("sync: refused for a game not in the preview", message(await syncRetroAchievements(prisma, raDeps()!, busyUser, ["99"])), "Open RetroAchievements sync again to refresh your games.");
  }

  console.log("RetroAchievements GraphQL");
  {
    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `ra-user-${n()}` } }, raUlid: "ULID-GRAPH", raUsername: "Grapher", raApiKey: sealRaKey(KEY), raSyncedAt: new Date("2026-12-10T00:00:00Z") } });
    const release = await catalogGame("Graph Quest", ["nes"]);
    useDeps(fakeRa({ games: [userGame(50, "Graph Quest")] }));
    check("graphql: the preview needs a signed-in user", await gql(null, "{ retroAchievementsSyncPreview { status } }").then(() => null, (error: Error) => error.message), "Sign in to do that.");
    const preview = await gql<{ retroAchievementsSyncPreview: unknown }>(u, "{ retroAchievementsSyncPreview { status games { id release { id } } unmatched { id } } }");
    check("graphql: the preview carries its releases", preview.retroAchievementsSyncPreview, { status: "READY", games: [{ id: "50", release: { id: release.releases.nes!.id } }], unmatched: [] });
    const synced = await gql<{ syncRetroAchievementsGames: unknown }>(u, `mutation { syncRetroAchievementsGames(ids: ["50"]) { success error { message } games { id ticked } } }`);
    check("graphql: syncRetroAchievementsGames imports", synced.syncRetroAchievementsGames, { success: true, error: null, games: [{ id: "50", ticked: 0 }] });
    const signedOut = await gql<{ linkRetroAchievements: { error: { message: string } | null } }>(null, `mutation { linkRetroAchievements(username: "x", apiKey: "y") { success error { message } } }`);
    check("graphql: linking needs a signed-in user", signedOut.linkRetroAchievements.error?.message, "Sign in to link RetroAchievements.");
    useDeps(fakeRa({ profiles: [{ ulid: "ULID-VIA", username: "ViaGraph" }] }));
    const viaGraph = await gql<{ linkRetroAchievements: unknown }>(await newUser(), `mutation { linkRetroAchievements(username: "viagraph", apiKey: "${KEY}") { success username error { message } } }`);
    check("graphql: linkRetroAchievements links and spells the username RA's way", viaGraph.linkRetroAchievements, { success: true, username: "ViaGraph", error: null });
    const me = await gql<{ me: { retroAchievementsSyncedAt: string | null } }>(u, "{ me { retroAchievementsSyncedAt } }");
    check("graphql: retroAchievementsSyncedAt is the user's own", me.me.retroAchievementsSyncedAt !== null, true);
  }
} finally {
  setRaDeps(null);
  setRaTransport(null);
  await finish();
}
