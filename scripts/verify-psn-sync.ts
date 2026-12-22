/**
 * Check PlayStation sync (src/lib/psn/): the client around psn-api, linking
 * an account with an About Me code, the preview and the import, with Sony,
 * Redis and psn-api swapped for fakes.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-psn-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementTier, PlatformKind, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

process.env.PSN_NPSSO = "fake-npsso";

const { psnApi, PsnBusyError, PsnUnavailableError, setPsnClient } = await import("../src/lib/psn/api.js");
type PsnClient = import("../src/lib/psn/api.js").PsnClient;
type PsnApi = import("../src/lib/psn/api.js").PsnApi;
const { memoryLinkStore, startPlayStationLink, unlinkPlayStation, verifyPlayStationLink } = await import("../src/lib/psn/link.js");
const { memoryConsoleStore } = await import("../src/lib/console-sync/store.js");
const { setPsnDeps, psnDeps } = await import("../src/lib/psn/deps.js");
const { previewPlayStation, PSN_ALIASES, syncPlayStation } = await import("../src/lib/psn/sync.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");
type PsnTitle = import("../src/lib/psn/api.js").PsnTitle;
type PsnTrophy = import("../src/lib/psn/api.js").PsnTrophy;

let counter = 0;
const n = () => ++counter;
const newUser = () => prisma.user.create({ data: { profile: { create: { supabaseId: `psn-user-${n()}` } } } });

/** A fake Sony that knows these profiles, by Online ID; About Me can change between calls. */
function fakeSony(profiles: Array<{ accountId: string; onlineId: string; aboutMe: string }>, extra: Partial<PsnApi> = {}): PsnApi {
  return {
    async profileByOnlineId(onlineId) {
      return profiles.find((p) => p.onlineId.toLowerCase() === onlineId.toLowerCase()) ?? null;
    },
    async profileByAccountId(accountId) {
      const p = profiles.find((profile) => profile.accountId === accountId);
      // Like Sony: the account-ID lookup always leaves About Me empty (the spike saw it)
      return p ? { onlineId: p.onlineId, aboutMe: "" } : null;
    },
    async titles() {
      return [];
    },
    async groups() {
      return [];
    },
    async trophies() {
      return [];
    },
    async earned() {
      return [];
    },
    ...extra,
  };
}

/** Installs fake deps and returns them. */
function useDeps(psn: PsnApi) {
  setPsnDeps({ psn, links: memoryLinkStore(), store: memoryConsoleStore() });
  return psnDeps()!;
}
const platforms = new Map<string, string>();
async function platformId(slug: string) {
  if (!platforms.has(slug)) platforms.set(slug, (await prisma.platform.create({ data: { name: `Platform ${slug}`, slug, kind: PlatformKind.CONSOLE } })).id);
  return platforms.get(slug)!;
}

/** A Game with a default Edition and one release on each slug; returns the releases by slug. */
async function catalogGame(title: string, slugs: string[]) {
  const id = n();
  const game = await prisma.game.create({ data: { title, slug: `psn-game-${id}`, searchTitle: normalizeForSearch(title) } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: `standard-${id}`, isDefault: true } });
  const releases: Record<string, { id: string }> = {};
  for (const slug of slugs) releases[slug] = await prisma.release.create({ data: { editionId: edition.id, platformId: await platformId(slug) } });
  return { game, releases };
}

const psnTitle = (id: string, name: string, platforms: string[], extra: Partial<PsnTitle> = {}): PsnTitle => ({
  npCommunicationId: id, name, platforms, npServiceName: platforms.includes("PS5") ? "trophy2" : "trophy", lastPlayedAt: new Date("2026-12-01T00:00:00Z"), earned: 1, total: 4, ...extra,
});
const trophy = (trophyId: number, name: string, type: PsnTrophy["type"] = "bronze", groupId = "default"): PsnTrophy => ({
  trophyId, groupId, name, detail: `About ${name}`, iconUrl: `https://i.example/${trophyId}.png`, type,
});

/** A fake Sony serving one account's titles, and per title its groups, trophies and earned ones. Counts definition calls. */
function sonyWith(opts: {
  titles: PsnTitle[] | "PRIVATE" | Error;
  groups?: Record<string, Array<{ groupId: string; name: string }>>;
  trophies?: Record<string, PsnTrophy[]>;
  earned?: Record<string, Array<{ trophyId: number; earnedAt: Date | null }>>;
  failEarned?: Record<string, Error>;
  onlineId?: string;
}) {
  const definitions: string[] = [];
  const psn = fakeSony([{ accountId: "acct-sync", onlineId: opts.onlineId ?? "Syncer", aboutMe: "" }], {
    async titles() {
      if (opts.titles instanceof Error) throw opts.titles;
      return opts.titles;
    },
    async groups(id) {
      definitions.push(`groups ${id}`);
      return opts.groups?.[id] ?? [{ groupId: "default", name: "Base" }];
    },
    async trophies(id) {
      definitions.push(`trophies ${id}`);
      return opts.trophies?.[id] ?? [];
    },
    async earned(_account, id) {
      if (opts.failEarned?.[id]) throw opts.failEarned[id];
      const got = opts.earned?.[id] ?? [];
      return (opts.trophies?.[id] ?? []).map((t) => {
        const hit = got.find((e) => e.trophyId === t.trophyId);
        return { trophyId: t.trophyId, earned: !!hit, earnedAt: hit?.earnedAt ?? null };
      });
    },
  });
  return { psn, definitions };
}

const message = (result: { error: { message: string } } | object) => ("error" in result ? result.error.message : null);

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const tokens = (expiresIn = 3600) => ({ accessToken: `access-${Math.random()}`, expiresIn, idToken: "", refreshToken: "refresh", refreshTokenExpiresIn: 5_000_000, scope: "", tokenType: "bearer" });

/** psn-api with sign-in faked and the rest from `calls`. Records which sign-in calls ran. */
function fakeClient(calls: Partial<PsnClient>, opts: { npssoFails?: boolean; expiresIn?: number } = {}) {
  const signIns: string[] = [];
  const client = {
    exchangeNpssoForAccessCode: async () => {
      signIns.push("npsso");
      if (opts.npssoFails) throw new Error("npsso expired");
      return "code";
    },
    exchangeAccessCodeForAuthTokens: async () => tokens(opts.expiresIn),
    exchangeRefreshTokenForAuthTokens: async () => {
      signIns.push("refresh");
      return tokens();
    },
    ...calls,
  } as unknown as PsnClient;
  setPsnClient(client);
  return signIns;
}

const trophyTitle = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  npServiceName: "trophy",
  npCommunicationId: id,
  trophySetVersion: "01.00",
  trophyTitleName: name,
  trophyTitleIconUrl: `https://image.example/${id}.png`,
  trophyTitlePlatform: "PS4",
  hasTrophyGroups: false,
  definedTrophies: { bronze: 10, silver: 3, gold: 1, platinum: 1 },
  progress: 20,
  earnedTrophies: { bronze: 2, silver: 1, gold: 0, platinum: 0 },
  hiddenFlag: false,
  lastUpdatedDateTime: "2026-12-01T10:00:00Z",
  ...extra,
});

try {
  await resetDatabase();

  console.log("PlayStation client");
  {
    const offsets: Array<number | undefined> = [];
    const signIns = fakeClient({
      getUserTitles: (async (_auth: unknown, _account: string, options?: { offset?: number }) => {
        offsets.push(options?.offset);
        return options?.offset
          ? { trophyTitles: [trophyTitle("NPWR2_00", "Second", { trophyTitlePlatform: "PS5", npServiceName: "trophy2" })], totalItemCount: 2 }
          : { trophyTitles: [trophyTitle("NPWR1_00", "First™", { trophyTitlePlatform: "PS4,PSVITA" })], totalItemCount: 2, nextOffset: 1 };
      }) as unknown as PsnClient["getUserTitles"],
    });
    check("titles reads every page into titles", json(await psnApi.titles("acct")), json([
      { npCommunicationId: "NPWR1_00", name: "First™", platforms: ["PS4", "PSVITA"], npServiceName: "trophy", lastPlayedAt: new Date("2026-12-01T10:00:00Z"), earned: 3, total: 15 },
      { npCommunicationId: "NPWR2_00", name: "Second", platforms: ["PS5"], npServiceName: "trophy2", lastPlayedAt: new Date("2026-12-01T10:00:00Z"), earned: 3, total: 15 },
    ]));
    check("titles pages by offset", offsets, [undefined, 1]);
    await psnApi.titles("acct");
    check("our account signs in once and reuses its token", signIns, ["npsso"]);

    const refreshed = fakeClient({ getUserTitles: (async () => ({ trophyTitles: [], totalItemCount: 0 })) as unknown as PsnClient["getUserTitles"] }, { expiresIn: 0 });
    await psnApi.titles("acct");
    await psnApi.titles("acct");
    check("an expired token is refreshed", refreshed, ["npsso", "refresh"]);

    fakeClient({ getUserTitles: (async () => ({ error: { referenceId: "x", code: 2240526, message: "Not permitted by access control" } })) as unknown as PsnClient["getUserTitles"] });
    check("a private trophy list reads as PRIVATE", await psnApi.titles("acct"), "PRIVATE");

    fakeClient({ getUserTitles: (async () => ({ error: { referenceId: "x", code: 2240525, message: "Too Many Requests" } })) as unknown as PsnClient["getUserTitles"] });
    check("Sony's rate limit is PsnBusyError", await psnApi.titles("acct").then(() => null, (error: unknown) => error instanceof PsnBusyError), true);

    fakeClient({}, { npssoFails: true });
    check("a dead NPSSO is PsnUnavailableError", await psnApi.titles("acct").then(() => null, (error: unknown) => error instanceof PsnUnavailableError), true);

    const events: string[] = [];
    fakeClient({
      getProfileFromUserName: (async (_auth: unknown, onlineId: string) => {
        events.push(`start ${onlineId}`);
        await new Promise((resolve) => setTimeout(resolve, onlineId === "a" ? 30 : 1));
        events.push(`end ${onlineId}`);
        return { profile: { onlineId, accountId: `id-${onlineId}`, aboutMe: "hi" } };
      }) as unknown as PsnClient["getProfileFromUserName"],
    });
    const both = await Promise.all([psnApi.profileByOnlineId("a"), psnApi.profileByOnlineId("b")]);
    check("calls run one at a time", events, ["start a", "end a", "start b", "end b"]);
    check("a profile reads its account ID, Online ID and About Me", both[0], { accountId: "id-a", onlineId: "a", aboutMe: "hi" });

    fakeClient({ getProfileFromUserName: (async () => { throw new Error("User not found"); }) as unknown as PsnClient["getProfileFromUserName"] });
    check("an unknown Online ID reads as null", await psnApi.profileByOnlineId("nobody"), null);

    fakeClient({
      getTitleTrophies: (async () => ({ trophies: [
        { trophyId: 0, trophyHidden: false, trophyType: "platinum", trophyName: "All", trophyDetail: "Get all", trophyIconUrl: "https://i.example/0.png", trophyGroupId: "default" },
        { trophyId: 7, trophyHidden: true, trophyType: "bronze", trophyName: "Secret", trophyDetail: "", trophyIconUrl: "https://i.example/7.png", trophyGroupId: "001" },
      ], totalItemCount: 2 })) as unknown as PsnClient["getTitleTrophies"],
      getUserTrophiesEarnedForTitle: (async () => ({ trophies: [
        { trophyId: 0, trophyHidden: false, earned: false, trophyType: "platinum" },
        { trophyId: 7, trophyHidden: true, earned: true, earnedDateTime: "2026-11-05T08:00:00Z", trophyType: "bronze" },
      ] })) as unknown as PsnClient["getUserTrophiesEarnedForTitle"],
      getTitleTrophyGroups: (async () => ({ trophyGroups: [{ trophyGroupId: "default", trophyGroupName: "Base" }, { trophyGroupId: "001", trophyGroupName: "The DLC" }] })) as unknown as PsnClient["getTitleTrophyGroups"],
    });
    check("trophies read their group, type and words", json(await psnApi.trophies("NPWR1_00", "trophy")), json([
      { trophyId: 0, groupId: "default", name: "All", detail: "Get all", iconUrl: "https://i.example/0.png", type: "platinum" },
      { trophyId: 7, groupId: "001", name: "Secret", detail: null, iconUrl: "https://i.example/7.png", type: "bronze" },
    ]));
    check("earned trophies read their dates", json(await psnApi.earned("acct", "NPWR1_00", "trophy")), json([
      { trophyId: 0, earned: false, earnedAt: null },
      { trophyId: 7, earned: true, earnedAt: new Date("2026-11-05T08:00:00Z") },
    ]));
    check("groups read their names", await psnApi.groups("NPWR1_00", "trophy"), [{ groupId: "default", name: "Base" }, { groupId: "001", name: "The DLC" }]);
  }

  console.log("Linking");
  {
    const me = { accountId: "acct-1", onlineId: "Trophy_Hunter", aboutMe: "Hello" };
    const taken = { accountId: "acct-2", onlineId: "SomeoneElse", aboutMe: "" };
    const deps = useDeps(fakeSony([me, taken]));
    const u = await newUser();
    const other = await newUser();
    await prisma.user.update({ where: { id: other.id }, data: { psnAccountId: "acct-2", psnOnlineId: "SomeoneElse" } });

    check("link: a malformed Online ID is refused", [message(await startPlayStationLink(prisma, deps, u, "a b")), message(await startPlayStationLink(prisma, deps, u, "x"))], [
      "Enter your PlayStation Online ID.", "Enter your PlayStation Online ID.",
    ]);
    check("link: an unknown Online ID is refused", message(await startPlayStationLink(prisma, deps, u, "Nobody_Here")), "Couldn’t find that PlayStation Online ID.");
    check("link: an account linked to someone else is refused", message(await startPlayStationLink(prisma, deps, u, "someoneelse")), "That PlayStation account is already linked to another Trophy Rooms account.");
    check("link: verifying with no code started says it expired", message(await verifyPlayStationLink(prisma, deps, u)), "Your code expired. Start linking again.");

    const started = await startPlayStationLink(prisma, deps, u, " trophy_hunter ");
    const code = "code" in started ? started.code : "";
    check("link: the code looks like TR-XXXXXX, and Sony's spelling of the ID comes back", ["onlineId" in started ? started.onlineId : null, /^TR-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code)], ["Trophy_Hunter", true]);
    check("link: a profile without the code isn't linked", message(await verifyPlayStationLink(prisma, deps, u)), "Couldn’t find the code in your About Me. Save it on PlayStation, then check again in a minute.");
    me.aboutMe = `Hello ${code.toLowerCase()} there`;
    check("link: the code in About Me links the account", message(await verifyPlayStationLink(prisma, deps, u)), null);
    const linked = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("link: the account ID and Online ID are saved", [linked.psnAccountId, linked.psnOnlineId], ["acct-1", "Trophy_Hunter"]);
    const renamed = await newUser();
    const before = { accountId: "acct-5", onlineId: "Renamer", aboutMe: "" };
    const renameDeps = useDeps(fakeSony([before]));
    const renameStart = await startPlayStationLink(prisma, renameDeps, renamed, "Renamer");
    // Someone else now holds that Online ID, with the code in their About Me
    before.accountId = "acct-6";
    before.aboutMe = "code" in renameStart ? renameStart.code : "";
    check("link: the Online ID must still be the same account", message(await verifyPlayStationLink(prisma, renameDeps, renamed)), "Couldn’t find the code in your About Me. Save it on PlayStation, then check again in a minute.");
    check("link: the code works once", message(await verifyPlayStationLink(prisma, deps, u)), "Your code expired. Start linking again.");

    const tries = await newUser();
    const someone = { accountId: "acct-3", onlineId: "Persistent", aboutMe: "" };
    const triesDeps = useDeps(fakeSony([someone]));
    await startPlayStationLink(prisma, triesDeps, tries, "Persistent");
    const results: Array<string | null> = [];
    for (let i = 0; i < 11; i++) results.push(message(await verifyPlayStationLink(prisma, triesDeps, tries)));
    check("link: ten checks per code, then start again", [results.slice(0, 10).every((r) => r?.startsWith("Couldn’t find the code")), results[10]], [true, "Too many checks. Start linking again."]);

    const shared = { accountId: "acct-4", onlineId: "Shared", aboutMe: "" };
    const raceDeps = useDeps(fakeSony([shared]));
    const first = await newUser();
    const second = await newUser();
    const a = await startPlayStationLink(prisma, raceDeps, first, "Shared");
    const b = await startPlayStationLink(prisma, raceDeps, second, "Shared");
    shared.aboutMe = `${"code" in a ? a.code : ""} ${"code" in b ? b.code : ""}`;
    check("link: when two people race, the second is told it's taken", [message(await verifyPlayStationLink(prisma, raceDeps, first)), message(await verifyPlayStationLink(prisma, raceDeps, second))], [
      null, "That PlayStation account is already linked to another Trophy Rooms account.",
    ]);

    const run = await prisma.run.create({
      data: { userId: u.id, releaseId: (await prisma.release.create({ data: { edition: { create: { name: "S", slug: `s-${n()}`, isDefault: true, game: { create: { title: "Kept", slug: `kept-${n()}` } } } }, platform: { create: { name: "PS5", slug: `ps5-${n()}`, kind: "CONSOLE" } } } })).id, status: "PLAYING", psnCommunicationId: "NPWR1_00" },
    });
    await unlinkPlayStation(prisma, u);
    const unlinked = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("unlink: clears the link and keeps imported runs", [unlinked.psnAccountId, unlinked.psnOnlineId, (await prisma.run.count({ where: { id: run.id } }))], [null, null, 1]);

    await prisma.user.update({ where: { id: u.id }, data: { psnOnlineId: "Trophy_Hunter" } });
    const seen = async (viewer: User) => (await gql<{ user: { playStationOnlineId: string | null } }>(viewer, `{ user(id: "${u.id}") { playStationOnlineId } }`)).user.playStationOnlineId;
    check("graphql: playStationOnlineId is only for the user themself", [await seen(u), await seen(other)], ["Trophy_Hunter", null]);
    useDeps(fakeSony([{ accountId: "acct-9", onlineId: "ViaGraph", aboutMe: "" }]));
    const viaGraph = await newUser();
    const startedByGraph = await gql<{ startPlayStationLink: { success: boolean; code: string | null; onlineId: string | null } }>(viaGraph, `mutation { startPlayStationLink(onlineId: "ViaGraph") { success code onlineId error { message } } }`);
    check("graphql: startPlayStationLink returns the code", [startedByGraph.startPlayStationLink.success, /^TR-/.test(startedByGraph.startPlayStationLink.code ?? ""), startedByGraph.startPlayStationLink.onlineId], [true, true, "ViaGraph"]);
    const verifiedByGraph = await gql<{ verifyPlayStationLink: { success: boolean; error: { message: string } | null } }>(viaGraph, `mutation { verifyPlayStationLink { success error { message } } }`);
    check("graphql: verifyPlayStationLink reports the missing code", verifiedByGraph.verifyPlayStationLink.error?.message, "Couldn’t find the code in your About Me. Save it on PlayStation, then check again in a minute.");
  }

  console.log("Preview");
  {
    const linked = async () => prisma.user.create({ data: { profile: { create: { supabaseId: `psn-user-${n()}` } }, psnAccountId: `acct-${n()}`, psnOnlineId: "Syncer" } });
    const status = async (titles: PsnTitle[] | "PRIVATE" | Error, user?: User) => {
      useDeps(sonyWith({ titles }).psn);
      return (await previewPlayStation(prisma, psnDeps()!, user ?? (await linked()))).status;
    };
    check("preview: not linked", await status([], await newUser()), "NOT_LINKED");
    check("preview: a private trophy list", await status("PRIVATE"), "PRIVATE");
    check("preview: our account can't sign in", await status(new PsnUnavailableError("down")), "UNAVAILABLE");
    check("preview: Sony is busy", await status(new PsnBusyError("busy")), "UNAVAILABLE");
    check("preview: only titles on platforms we don't sync is no games", await status([psnTitle("NPWR9_00", "On PC", ["PSPC"])]), "NO_GAMES");

    const ps5 = await catalogGame("Astro Bot", ["ps5"]);
    const vitaOnly = await catalogGame("Hand Held", ["vita"]);
    useDeps(sonyWith({
      titles: [
        psnTitle("NPWR10_00", "ASTRO BOT", ["PS5"], { lastPlayedAt: new Date("2026-11-01T00:00:00Z") }),
        psnTitle("NPWR11_00", "Hand Held Trophies", ["PS4", "PSVITA"], { lastPlayedAt: new Date("2026-12-05T00:00:00Z") }),
        psnTitle("NPWR12_00", "On PC", ["PSPC"]),
        psnTitle("NPWR13_00", "Not Ours", ["PS4"]),
      ],
    }).psn);
    const ready = await previewPlayStation(prisma, psnDeps()!, await linked());
    check("preview: matched games newest first under our names, other platforms left out", [ready.status, ready.games.map((g) => [g.id, g.releaseId, g.name])], [
      "READY", [["NPWR11_00", vitaOnly.releases.vita!.id, "Hand Held"], ["NPWR10_00", ps5.releases.ps5!.id, "Astro Bot"]],
    ]);
    check("preview: unmatched titles", ready.unmatched, [{ id: "NPWR13_00", name: "Not Ours" }]);
  }

  console.log("Sync");
  {
    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `psn-user-${n()}` } }, psnAccountId: "acct-sync", psnOnlineId: "OldName" } });
    const game = await catalogGame("Ratchet Rift", ["ps5"]);
    const t1 = new Date("2026-09-01T00:00:00Z");
    const t2 = new Date("2026-09-02T00:00:00Z");
    const sony = sonyWith({
      onlineId: "NewName",
      titles: [psnTitle("NPWR20_00", "Ratchet Rift", ["PS5"])],
      groups: { NPWR20_00: [{ groupId: "default", name: "Ratchet Rift" }, { groupId: "001", name: "The DLC" }] },
      trophies: { NPWR20_00: [trophy(0, "Platinum", "platinum"), trophy(1, "Gold One", "gold"), trophy(2, "Bronze Two"), trophy(3, "Extra", "bronze", "001")] },
      earned: { NPWR20_00: [{ trophyId: 0, earnedAt: t2 }, { trophyId: 1, earnedAt: t1 }, { trophyId: 2, earnedAt: t2 }, { trophyId: 3, earnedAt: t1 }] },
    });
    useDeps(sony.psn);
    await previewPlayStation(prisma, psnDeps()!, u);
    const result = await syncPlayStation(prisma, psnDeps()!, u, ["NPWR20_00"]);
    const lists = await prisma.achievementSet.findMany({
      where: { gameId: game.game.id },
      orderBy: { countsTowardTrophy: "desc" },
      select: { title: true, countsTowardTrophy: true, achievements: { select: { title: true, tier: true }, orderBy: { title: "asc" } } },
    });
    check("sync: the base group gates with its Platinum, a DLC group doesn't gate", lists, [
      { title: "PlayStation Trophies", countsTowardTrophy: true, achievements: [{ title: "Bronze Two", tier: AchievementTier.BRONZE }, { title: "Gold One", tier: AchievementTier.GOLD }, { title: "Platinum", tier: AchievementTier.PLATINUM }] },
      { title: "The DLC", countsTowardTrophy: false, achievements: [{ title: "Extra", tier: AchievementTier.BRONZE }] },
    ]);
    const run = await prisma.run.findFirstOrThrow({ where: { userId: u.id }, select: { psnCommunicationId: true, completedAt: true } });
    check("sync: ticks all but the Platinum, and the trophy is dated by the last gating one", ["games" in result ? result.games.map((g) => [g.ticked, g.trophyEarned, g.error]) : null, run.psnCommunicationId, run.completedAt?.toISOString()], [
      [[3, true, null]], "NPWR20_00", t2.toISOString(),
    ]);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    check("sync: the Online ID refreshes and the sync time is kept", [after.psnOnlineId, after.psnSyncedAt !== null], ["NewName", true]);

    sony.definitions.length = 0;
    await syncPlayStation(prisma, psnDeps()!, after, ["NPWR20_00"]);
    check("sync: a title whose trophies are all known reads no definitions", sony.definitions, []);

    const curated = await catalogGame("Known Quest", ["ps4"]);
    await prisma.achievementSet.create({
      data: {
        title: "PSN Trophies", gameId: curated.game.id, type: "OFFICIAL", visibility: "PUBLIC",
        releases: { connect: { id: curated.releases.ps4!.id } },
        achievements: { create: [{ title: "Alpha" }, { title: "Beta" }, { title: "Gamma" }, { title: "Master", tier: AchievementTier.PLATINUM }] },
      },
    });
    useDeps(sonyWith({
      titles: [psnTitle("NPWR30_00", "Known Quest", ["PS4"])],
      trophies: { NPWR30_00: [trophy(0, "Master", "platinum"), trophy(1, "Alpha"), trophy(2, "Beta"), trophy(3, "Gamma")] },
      earned: { NPWR30_00: [{ trophyId: 1, earnedAt: t1 }] },
    }).psn);
    await previewPlayStation(prisma, psnDeps()!, after);
    const mapped = await syncPlayStation(prisma, psnDeps()!, after, ["NPWR30_00"]);
    check("sync: maps onto a curated PlayStation list by title", [await prisma.achievementSet.count({ where: { gameId: curated.game.id } }), "games" in mapped ? mapped.games[0]?.ticked : null], [1, 1]);

    // Sony's own names: a typo, and a separate list for a game's Expansion Pass
    const friday = await catalogGame("Friday the 13th: The Game", ["ps4"]);
    const hitman = await catalogGame("Hitman 2", ["ps4"]);
    await prisma.release.update({ where: { id: friday.releases.ps4!.id }, data: { igdbId: PSN_ALIASES.NPWR12903_00!.igdbId } });
    await prisma.release.update({ where: { id: hitman.releases.ps4!.id }, data: { igdbId: PSN_ALIASES.NPWR17113_00!.igdbId } });
    useDeps(sonyWith({
      titles: [
        psnTitle("NPWR12903_00", "Friday the 13: The Game", ["PS4"]),
        psnTitle("NPWR16339_00", "HITMAN™ 2", ["PS4"], { lastPlayedAt: new Date("2021-02-04T00:00:00Z"), earned: 1, total: 2 }),
        psnTitle("NPWR17113_00", "HITMAN™ 2 Expansion", ["PS4"], { lastPlayedAt: new Date("2021-03-01T00:00:00Z"), earned: 1, total: 2 }),
      ],
      trophies: {
        NPWR16339_00: [trophy(1, "Silent Assassin"), trophy(2, "Sniper")],
        NPWR17113_00: [trophy(1, "Haven Island"), trophy(2, "Special Assignment", "gold")],
      },
      earned: { NPWR16339_00: [{ trophyId: 1, earnedAt: t1 }], NPWR17113_00: [{ trophyId: 1, earnedAt: t2 }] },
    }).psn);
    const aliased = await previewPlayStation(prisma, psnDeps()!, after);
    check("aliases: Sony's own names match through the alias table", [aliased.games.map((g) => g.name).sort(), aliased.unmatched], [["Friday the 13th: The Game", "Hitman 2"], []]);
    const hitmanRow = aliased.games.find((g) => g.name === "Hitman 2");
    check("aliases: an add-on list shares its game's row, counting both lists", hitmanRow && [hitmanRow.id, hitmanRow.earned, hitmanRow.total, hitmanRow.lastPlayedAt], ["NPWR16339_00", 2, 4, "2021-03-01T00:00:00.000Z"]);
    const hitmanSync = await syncPlayStation(prisma, psnDeps()!, after, ["NPWR16339_00"]);
    check("aliases: syncing the game's row imports its add-on list too", "games" in hitmanSync ? hitmanSync.games.map((g) => [g.id, g.ticked, g.error]) : hitmanSync, [["NPWR16339_00", 2, null]]);
    const hitmanLists = await prisma.achievementSet.findMany({ where: { gameId: hitman.game.id }, orderBy: { countsTowardTrophy: "desc" }, select: { title: true, countsTowardTrophy: true, _count: { select: { achievements: true } } } });
    check("aliases: an add-on list goes on the game's release under its own name and never gates", hitmanLists, [
      { title: "PlayStation Trophies", countsTowardTrophy: true, _count: { achievements: 2 } },
      { title: "HITMAN™ 2 Expansion", countsTowardTrophy: false, _count: { achievements: 2 } },
    ]);
    useDeps(sonyWith({ titles: [psnTitle("NPWR17113_00", "HITMAN™ 2 Expansion", ["PS4"])] }).psn);
    const addOnAlone = await previewPlayStation(prisma, psnDeps()!, after);
    check("aliases: an add-on list without its game in the list keeps a row of its own", addOnAlone.games.map((g) => g.name), ["HITMAN™ 2 Expansion"]);

    await catalogGame("Busy One", ["ps4"]);
    await catalogGame("Busy Two", ["ps4"]);
    await catalogGame("Busy Three", ["ps4"]);
    useDeps(sonyWith({
      titles: [psnTitle("NPWR41_00", "Busy One", ["PS4"]), psnTitle("NPWR42_00", "Busy Two", ["PS4"]), psnTitle("NPWR43_00", "Busy Three", ["PS4"])],
      failEarned: { NPWR42_00: new PsnBusyError("slow down") },
    }).psn);
    await previewPlayStation(prisma, psnDeps()!, after);
    const busy = await syncPlayStation(prisma, psnDeps()!, after, ["NPWR41_00", "NPWR42_00", "NPWR43_00"]);
    check("sync: Sony saying slow down stops the batch", "games" in busy ? busy.games.map((g) => g.error) : null, [
      null, "PlayStation is busy right now. Try again in a few minutes.", "PlayStation is busy right now. Try again in a few minutes.",
    ]);
    check("sync: refused when not linked", message(await syncPlayStation(prisma, psnDeps()!, await newUser(), ["NPWR41_00"])), "Link PlayStation first.");
  }

  console.log("PlayStation GraphQL");
  {
    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `psn-user-${n()}` } }, psnAccountId: "acct-graph", psnOnlineId: "Syncer", psnSyncedAt: new Date("2026-12-10T00:00:00Z") } });
    const other = await newUser();
    const release = await catalogGame("Graph Quest", ["ps5"]);
    useDeps(sonyWith({ titles: [psnTitle("NPWR50_00", "Graph Quest", ["PS5"])] }).psn);
    check("graphql: the preview needs a signed-in user", await gql(null, "{ playStationSyncPreview { status } }").then(() => null, (error: Error) => error.message), "Sign in to do that.");
    const preview = await gql<{ playStationSyncPreview: unknown }>(u, "{ playStationSyncPreview { status games { id release { id } } unmatched { id } } }");
    check("graphql: the preview carries its releases", preview.playStationSyncPreview, { status: "READY", games: [{ id: "NPWR50_00", release: { id: release.releases.ps5!.id } }], unmatched: [] });
    const synced = await gql<{ syncPlayStationGames: unknown }>(u, `mutation { syncPlayStationGames(ids: ["NPWR50_00"]) { success error { message } games { id ticked } } }`);
    check("graphql: syncPlayStationGames imports", synced.syncPlayStationGames, { success: true, error: null, games: [{ id: "NPWR50_00", ticked: 0 }] });
    const seen = async (viewer: User) => (await gql<{ user: { playStationSyncedAt: string | null } }>(viewer, `{ user(id: "${u.id}") { playStationSyncedAt } }`)).user.playStationSyncedAt;
    check("graphql: playStationSyncedAt is only for the user themself", [(await seen(u)) !== null, await seen(other)], [true, null]);
  }
} finally {
  setPsnDeps(null);
  setPsnClient(null);
  await finish();
}
