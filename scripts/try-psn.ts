/**
 * PlayStation spike: reads a profile, its trophy titles and one PS4 and one
 * PS5 title's trophies with our own reading account, so the sync can be
 * built on real answers. Prints no token. Reads local trophy_dev to count
 * matches and writes nothing.
 *
 *   npx tsx scripts/try-psn.ts --online-id <id> [--out <dir>]
 *
 * Needs PSN_NPSSO in .env: the npsso of the reading account (never a
 * personal one). --out saves raw answers for building fixtures. Keep that
 * folder outside the repo: it holds the profile's game history.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  exchangeAccessCodeForAuthTokens,
  exchangeNpssoForAccessCode,
  getProfileFromUserName,
  getTitleTrophies,
  getTitleTrophyGroups,
  getUserTitles,
  getUserTrophiesEarnedForTitle,
  type TrophyTitle,
} from "psn-api";
import { matchTitles, platformSlugs, PSN_PLATFORMS } from "../src/lib/console-sync/match.js";

const arg = (name: string) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const onlineId = arg("--online-id");
const outDir = arg("--out");
if (!onlineId) throw new Error("Pass --online-id <PlayStation Online ID>");
const npsso = process.env.PSN_NPSSO;
if (!npsso) throw new Error("PSN_NPSSO is missing from .env");
if (outDir) mkdirSync(outDir, { recursive: true });
const save = (name: string, value: unknown) => outDir && writeFileSync(join(outDir, name), JSON.stringify(value, null, 2));

const tokens = await exchangeAccessCodeForAuthTokens(await exchangeNpssoForAccessCode(npsso));
console.log("Tokens: ok | access lasts", tokens.expiresIn, "s | refresh lasts", tokens.refreshTokenExpiresIn, "s");
const auth = { accessToken: tokens.accessToken };

const { profile } = await getProfileFromUserName(auth, onlineId);
console.log("Profile:", profile.onlineId, "| accountId", profile.accountId ? "present" : "MISSING", "| aboutMe:", JSON.stringify(profile.aboutMe));

let titles: TrophyTitle[] = [];
try {
  const first = await getUserTitles(auth, profile.accountId, { limit: 800 });
  titles = first.trophyTitles;
  let offset = first.nextOffset;
  while (offset) {
    const page = await getUserTitles(auth, profile.accountId, { limit: 800, offset });
    titles.push(...page.trophyTitles);
    offset = page.nextOffset;
  }
  save("titles.json", { trophyTitles: titles.slice(0, 5) });
} catch (error) {
  // What Sony says for a private trophy list
  console.log("Titles refused:", error instanceof Error ? `${error.name}: ${error.message}` : error);
  console.log("Error fields:", JSON.stringify(error, Object.getOwnPropertyNames(error ?? {})));
  process.exit(0);
}

const count = (values: string[]) => Object.entries(values.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {}));
console.log("\nTitles:", titles.length, "| platforms:", JSON.stringify(count(titles.map((t) => t.trophyTitlePlatform))));
console.log("services:", JSON.stringify(count(titles.map((t) => t.npServiceName))));
for (const t of titles.slice(0, 5)) {
  console.log(` - ${t.npCommunicationId} ${t.trophyTitleName} [${t.trophyTitlePlatform}] ${t.npServiceName} earned ${JSON.stringify(t.earnedTrophies)} of ${JSON.stringify(t.definedTrophies)} updated ${t.lastUpdatedDateTime}`);
}

for (const platform of ["PS4", "PS5"]) {
  const title = titles.find((t) => t.trophyTitlePlatform.split(",").includes(platform) && t.hasTrophyGroups) ?? titles.find((t) => t.trophyTitlePlatform.split(",").includes(platform));
  if (!title) continue;
  const options = { npServiceName: title.npServiceName };
  const groups = await getTitleTrophyGroups(auth, title.npCommunicationId, options);
  const defined = await getTitleTrophies(auth, title.npCommunicationId, "all", options);
  const earned = await getUserTrophiesEarnedForTitle(auth, profile.accountId, title.npCommunicationId, "all", options);
  save(`${platform}-groups.json`, groups);
  save(`${platform}-trophies.json`, { trophies: defined.trophies.slice(0, 5) });
  save(`${platform}-earned.json`, { trophies: earned.trophies.slice(0, 5) });
  console.log(`\n${platform}: ${title.trophyTitleName}`);
  console.log("groups:", groups.trophyGroups.map((g) => `${g.trophyGroupId}=${g.trophyGroupName}`).join(" | "));
  console.log("trophies:", defined.trophies.length, "| keys:", Object.keys(defined.trophies[0] ?? {}).join(", "));
  const hidden = defined.trophies.find((t) => t.trophyHidden);
  console.log("hidden trophy:", hidden ? JSON.stringify({ name: hidden.trophyName, detail: hidden.trophyDetail }) : "none");
  const got = earned.trophies.filter((t) => t.earned);
  console.log("earned:", got.length, "| sample:", JSON.stringify(got.slice(0, 2).map((t) => ({ id: t.trophyId, at: t.earnedDateTime, type: t.trophyType }))));
}

const prisma = new PrismaClient();
const [{ db }] = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
const known = titles.filter((t) => platformSlugs(PSN_PLATFORMS, t.trophyTitlePlatform.split(",")).length > 0);
const matched = await matchTitles(prisma, known.map((t) => ({ id: t.npCommunicationId, name: t.trophyTitleName, platforms: platformSlugs(PSN_PLATFORMS, t.trophyTitlePlatform.split(",")) })));
console.log(`\nMatches in ${db}: ${matched.size} of ${known.length} titles`);
for (const t of known.filter((t) => !matched.has(t.npCommunicationId)).slice(0, 40)) console.log(` unmatched: ${t.trophyTitleName} [${t.trophyTitlePlatform}]`);
await prisma.$disconnect();
