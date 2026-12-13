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

import { check, finish, resetDatabase } from "./lib/verify.js";

process.env.PSN_NPSSO = "fake-npsso";

const { psnApi, PsnBusyError, PsnUnavailableError, setPsnClient } = await import("../src/lib/psn/api.js");
type PsnClient = import("../src/lib/psn/api.js").PsnClient;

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
} finally {
  setPsnClient(null);
  await finish();
}
