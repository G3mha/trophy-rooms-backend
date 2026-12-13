/**
 * Xbox spike: signs in through Microsoft on localhost:4400 and prints what
 * Xbox's APIs return, so the sync can be built on real answers. Prints no
 * token and no XUID. Reads local trophy_dev to count matches and writes
 * nothing.
 *
 *   npx tsx scripts/try-xbox.ts [--out <dir>] [--sync <email>]
 *
 * Needs XBOX_CLIENT_ID and XBOX_CLIENT_SECRET in .env, and the Entra app's
 * redirect URI http://localhost:4400/callback. --out saves the raw title
 * history and one title's achievements (XUID replaced) for building
 * fixtures. Keep that folder outside the repo: it holds your game history.
 * --sync then previews and syncs every matched game for the user with that
 * email in local trophy_dev, ten at a time (it refuses any other database).
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { matchTitles, platformSlugs, XBOX_PLATFORMS } from "../src/lib/console-sync/match.js";
import { memoryConsoleStore } from "../src/lib/console-sync/store.js";
import { xboxApi } from "../src/lib/xbox/api.js";
import { previewXbox, setXboxSyncDeps, syncXbox, xboxSyncDeps } from "../src/lib/xbox/sync.js";

const PORT = 4400;
const REDIRECT = `http://localhost:${PORT}/callback`;
const AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing from .env`);
  return value;
}

const arg = (name: string) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const outDir = arg("--out");
const syncEmail = arg("--sync");
const clientId = need("XBOX_CLIENT_ID");
const clientSecret = need("XBOX_CLIENT_SECRET");

/** POSTs and returns the JSON body, or throws with the status and Xbox's XErr. */
async function post(url: string, body: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method: "POST", body, headers, signal: AbortSignal.timeout(15_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status} ${response.headers.get("x-err") ?? ""} ${text.slice(0, 300)}`);
  return JSON.parse(text) as Record<string, unknown>;
}

async function get(url: string, auth: string, contract: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, {
    headers: { Authorization: auth, "x-xbl-contract-version": contract, "Accept-Language": "en-US", Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

const state = randomBytes(16).toString("hex");
const authorize = new URL(`${AUTHORITY}/authorize`);
authorize.search = new URLSearchParams({
  client_id: clientId,
  response_type: "code",
  redirect_uri: REDIRECT,
  response_mode: "query",
  scope: "XboxLive.signin",
  state,
  prompt: "select_account",
}).toString();

const code = await new Promise<string>((resolve, reject) => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", REDIRECT);
    if (url.pathname !== "/callback") return void response.writeHead(404).end();
    response.end("You can close this tab.");
    server.close();
    const error = url.searchParams.get("error");
    if (error) return reject(new Error(`Microsoft refused: ${error}: ${url.searchParams.get("error_description")}`));
    if (url.searchParams.get("state") !== state) return reject(new Error("State mismatch"));
    resolve(url.searchParams.get("code") ?? "");
  });
  server.listen(PORT, () => console.log(`Open this URL and sign in:\n\n${authorize}\n`));
});

const microsoft = await post(
  `${AUTHORITY}/token`,
  new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: REDIRECT, grant_type: "authorization_code", scope: "XboxLive.signin" }).toString(),
  { "Content-Type": "application/x-www-form-urlencoded" }
);
console.log("Microsoft token: ok, scope", microsoft.scope, "expires in", microsoft.expires_in, "s");

const jsonHeaders = { "Content-Type": "application/json", Accept: "application/json", "x-xbl-contract-version": "1" };
const user = await post(
  "https://user.auth.xboxlive.com/user/authenticate",
  JSON.stringify({ Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: `d=${String(microsoft.access_token)}` }, RelyingParty: "http://auth.xboxlive.com", TokenType: "JWT" }),
  jsonHeaders
);
console.log("Xbox user token: ok");

const xsts = await post(
  "https://xsts.auth.xboxlive.com/xsts/authorize",
  JSON.stringify({ Properties: { SandboxId: "RETAIL", UserTokens: [user.Token] }, RelyingParty: "http://xboxlive.com", TokenType: "JWT" }),
  jsonHeaders
);
const claims = ((xsts.DisplayClaims as { xui?: Array<Record<string, string>> }).xui ?? [])[0] ?? {};
const xuid = claims.xid ?? "";
console.log("XSTS: gamertag", claims.gtg, "| xid", xuid ? "present" : "MISSING", "| uhs", claims.uhs ? "present" : "MISSING");
console.log("XSTS claim names:", Object.keys(claims).join(", "));
console.log("XSTS lifetime:", Math.round((Date.parse(String(xsts.NotAfter)) - Date.now()) / 60000), "minutes");
const auth = `XBL3.0 x=${claims.uhs};${String(xsts.Token)}`;
const redact = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(xuid, "2535400000000000")) as unknown;
if (outDir) mkdirSync(outDir, { recursive: true });

const history = await get(`https://titlehub.xboxlive.com/users/xuid(${xuid})/titles/titlehistory/decoration/achievement,image,productId?maxItems=1000`, auth, "2");
console.log("\nTitle history:", history.status);
type Title = { titleId: string; name: string; type: string; devices?: string[]; achievement?: Record<string, number>; titleHistory?: { lastTimePlayed?: string } } & Record<string, unknown>;
const titles = (history.body.titles ?? []) as Title[];
if (outDir) writeFileSync(join(outDir, "titlehistory.json"), JSON.stringify(redact(history.body), null, 2));
const count = (values: string[]) => Object.entries(values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {}));
console.log("titles:", titles.length, "| types:", JSON.stringify(count(titles.map((t) => t.type))));
console.log("device sets:", JSON.stringify(count(titles.map((t) => (t.devices ?? []).join("+")))));
console.log("title keys:", Object.keys(titles[0] ?? {}).join(", "));
console.log("product fields:", Object.keys(titles[0] ?? {}).filter((key) => /product/i.test(key)).map((key) => `${key}=${JSON.stringify(titles[0]![key])}`).join(" "));
for (const t of titles.slice(0, 5)) {
  console.log(` - ${t.titleId} ${t.name} [${t.type}] ${(t.devices ?? []).join(",")} ${JSON.stringify(t.achievement)} last ${t.titleHistory?.lastTimePlayed}`);
}
const only360 = titles.filter((t) => t.devices?.includes("Xbox360") && !t.devices.some((d) => d === "XboxOne" || d === "XboxSeries"));
console.log("Xbox 360 only:", only360.length, only360.slice(0, 3).map((t) => `${t.name} ${JSON.stringify(t.devices)} ${JSON.stringify(t.achievement)}`).join(" | "));

const sample = titles.find((t) => t.type === "Game" && t.devices?.some((d) => d === "XboxOne" || d === "XboxSeries") && (t.achievement?.totalAchievements ?? 0) > 0);
if (sample) {
  const achievements: Array<Record<string, unknown>> = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const page = await get(
      `https://achievements.xboxlive.com/users/xuid(${xuid})/achievements?titleId=${sample.titleId}&maxItems=50${token ? `&continuationToken=${token}` : ""}`,
      auth,
      "2"
    );
    if (pages === 0 && outDir) writeFileSync(join(outDir, "achievements.json"), JSON.stringify(redact(page.body), null, 2));
    pages++;
    achievements.push(...((page.body.achievements ?? []) as Array<Record<string, unknown>>));
    token = (page.body.pagingInfo as { continuationToken?: string } | undefined)?.continuationToken ?? undefined;
  } while (token && pages < 20);
  console.log(`\nAchievements of ${sample.name}: ${achievements.length} in ${pages} pages`);
  console.log("achievement keys:", Object.keys(achievements[0] ?? {}).join(", "));
  console.log("rarity:", JSON.stringify(achievements[0]?.rarity));
  console.log("progressState values:", JSON.stringify(count(achievements.map((a) => String(a.progressState)))));
  const scores = achievements.map((a) => (a.rewards as Array<{ type: string; value: string }> | undefined)?.find((r) => r.type === "Gamerscore")?.value ?? "none");
  console.log("Gamerscore values:", JSON.stringify(count(scores)));
  const secret = achievements.find((a) => a.isSecret && a.progressState !== "Achieved");
  console.log("locked secret:", secret ? JSON.stringify({ name: secret.name, description: secret.description, lockedDescription: secret.lockedDescription }) : "none");
}

const prisma = new PrismaClient();
const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
const games = titles.filter((t) => t.type === "Game");
const matched = await matchTitles(prisma, games.map((t) => ({ id: t.titleId, name: t.name, platforms: platformSlugs(XBOX_PLATFORMS, t.devices ?? []) })));
const unmatched = games.filter((t) => !matched.has(t.titleId));
console.log(`\nMatches in ${db}: ${matched.size} of ${games.length} games`);
for (const t of unmatched.slice(0, 40)) console.log(` unmatched: ${t.name} ${JSON.stringify(t.devices)}`);

if (syncEmail) {
  const target = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
  if (target.host !== "127.0.0.1:5499" || target.pathname !== "/trophy_dev" || db !== "trophy_dev") throw new Error("--sync only runs against trophy_dev on 127.0.0.1:5499");
  const user = await prisma.user.findUniqueOrThrow({ where: { email: syncEmail }, select: { id: true, supabaseId: true } });
  const token = { xuid, gamertag: String(claims.gtg), uhs: String(claims.uhs), xsts: String(xsts.Token), expiresAt: new Date(String(xsts.NotAfter)).toISOString() };
  setXboxSyncDeps({ xbox: xboxApi, xuidFor: async () => xuid, loadToken: async (id) => (id === xuid ? token : null), store: memoryConsoleStore() });
  const syncXboxDeps = xboxSyncDeps()!;
  const preview = await previewXbox(prisma, syncXboxDeps, user);
  console.log(`\nSync preview: ${preview.status}, ${preview.games.length} matched, ${preview.unmatched.length} unmatched`);
  const totals = { imported: 0, ticked: 0, trophies: 0, failed: 0 };
  for (let i = 0; i < preview.games.length; i += 10) {
    const result = await syncXbox(prisma, syncXboxDeps, user, preview.games.slice(i, i + 10).map((g) => g.id));
    if ("error" in result) throw new Error(result.error.message);
    for (const game of result.games) {
      if (game.error) {
        totals.failed++;
        console.log(` failed: ${game.id} ${game.error}`);
        continue;
      }
      totals.imported++;
      totals.ticked += game.ticked;
      if (game.trophyEarned) totals.trophies++;
    }
  }
  console.log("Sync:", JSON.stringify(totals));
}
await prisma.$disconnect();
