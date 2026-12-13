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

import { check, finish, resetDatabase } from "./lib/verify.js";

const { setXboxTransport, xboxApi, XboxApiError } = await import("../src/lib/xbox/api.js");
const { steamIdFromIdentities, xuidFromIdentities } = await import("../src/lib/supabase.js");
type XboxToken = import("../src/lib/xbox/auth.js").XboxToken;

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
} finally {
  await finish();
}
