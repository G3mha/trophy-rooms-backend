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

import type { User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

process.env.PSN_NPSSO = "fake-npsso";

const { psnApi, PsnBusyError, PsnUnavailableError, setPsnClient } = await import("../src/lib/psn/api.js");
type PsnClient = import("../src/lib/psn/api.js").PsnClient;
type PsnApi = import("../src/lib/psn/api.js").PsnApi;
const { memoryLinkStore, startPlayStationLink, unlinkPlayStation, verifyPlayStationLink } = await import("../src/lib/psn/link.js");
const { memoryConsoleStore } = await import("../src/lib/console-sync/store.js");
const { setPsnDeps, psnDeps } = await import("../src/lib/psn/deps.js");

let counter = 0;
const n = () => ++counter;
const newUser = () => prisma.user.create({ data: { supabaseId: `psn-user-${n()}` } });

/** A fake Sony that knows these profiles, by Online ID; About Me can change between calls. */
function fakeSony(profiles: Array<{ accountId: string; onlineId: string; aboutMe: string }>, extra: Partial<PsnApi> = {}): PsnApi {
  return {
    async profileByOnlineId(onlineId) {
      return profiles.find((p) => p.onlineId.toLowerCase() === onlineId.toLowerCase()) ?? null;
    },
    async profileByAccountId(accountId) {
      const p = profiles.find((profile) => profile.accountId === accountId);
      return p ? { onlineId: p.onlineId, aboutMe: p.aboutMe } : null;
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
} finally {
  setPsnDeps(null);
  setPsnClient(null);
  await finish();
}
