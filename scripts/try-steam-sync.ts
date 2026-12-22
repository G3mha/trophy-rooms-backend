/**
 * One real Steam sync of the owner's library into the local trophy_dev, with
 * the real Steam, IGDB and Supabase. It answers what the checks can't: how
 * many games match, whether Steam's unlock times are seconds, which calls
 * fail, and how long a sync takes. Run it twice: the second run should add
 * nothing.
 *
 *   npx tsx --env-file=.env scripts/try-steam-sync.ts
 *
 * Refuses any database but trophy_dev on 127.0.0.1:5499. Prints counts and
 * per-game results, never the key or the SteamID.
 */

import { readFileSync } from "node:fs";

const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
if (url.host !== "127.0.0.1:5499" || url.pathname !== "/trophy_dev") {
  throw new Error("try-steam-sync only runs against trophy_dev on 127.0.0.1:5499");
}

const { prisma } = await import("../src/lib/prisma.js");
const { previewSteamLibrary, steamSyncDeps, syncSteamApps, MAX_APPS_PER_SYNC } = await import("../src/lib/steam/sync.js");
type SteamApi = import("../src/lib/steam/web-api.js").SteamApi;

const [{ current_database: database }] = await prisma.$queryRaw<Array<{ current_database: string }>>`SELECT current_database()`;
if (database !== "trophy_dev") throw new Error(`Connected to ${database}, not trophy_dev`);

const real = steamSyncDeps();
if (!real) throw new Error("No sync deps (set NODE_ENV=development or REDIS_URL)");

// Record what Steam says about hidden achievements and failed calls
const seen = { schemas: 0, hidden: 0, hiddenWithoutDescription: 0, failures: [] as string[] };
const steam: SteamApi = {
  ownedGames: (steamId) => real.steam.ownedGames(steamId),
  playerAchievements: async (steamId, appId) => {
    try {
      return await real.steam.playerAchievements(steamId, appId);
    } catch (error) {
      seen.failures.push(`${appId}: ${(error as Error).message}`);
      throw error;
    }
  },
  schema: async (appId) => {
    const schema = await real.steam.schema(appId);
    seen.schemas++;
    seen.hidden += schema.filter((a) => a.hidden).length;
    seen.hiddenWithoutDescription += schema.filter((a) => a.hidden && !a.description).length;
    return schema;
  },
  globalPercentages: (appId) => real.steam.globalPercentages(appId),
};
const deps = { ...real, steam };

const ownerId = readFileSync(new URL("../../recovery-2026-12-09/owner-id.txt", import.meta.url), "utf8").trim();
const owner =
  (await prisma.user.findUnique({ where: { supabaseId: ownerId } })) ?? (await prisma.user.create({ data: { profile: { connectOrCreate: { where: { supabaseId: ownerId }, create: { supabaseId: ownerId } } } } }));

const started = Date.now();
const preview = await previewSteamLibrary(prisma, deps, owner);
console.log(`preview: ${preview.status}, ${preview.games.length + preview.unmatched.length} owned, ${preview.games.length} matched, ${preview.unmatched.length} unmatched (${Date.now() - started} ms)`);

const played = preview.games.filter((game) => game.playtimeMinutes > 0);
const totals = { games: 0, ticked: 0, trophies: 0, errors: 0 };
const syncStarted = Date.now();
for (let i = 0; i < played.length; i += MAX_APPS_PER_SYNC) {
  const batch = played.slice(i, i + MAX_APPS_PER_SYNC);
  const result = await syncSteamApps(prisma, deps, owner, batch.map((game) => game.appId));
  if ("error" in result) throw new Error(`batch refused: ${result.error.message}`);
  for (const game of result.games) {
    const name = batch.find((g) => g.appId === game.appId)?.name;
    console.log(`  ${game.appId} ${name}: ticked ${game.ticked}${game.trophyEarned ? ", trophy" : ""}${game.error ? `, error: ${game.error}` : ""}`);
    totals.games++;
    totals.ticked += game.ticked;
    if (game.trophyEarned) totals.trophies++;
    if (game.error) totals.errors++;
  }
}
const seconds = ((Date.now() - syncStarted) / 1000).toFixed(1);
console.log(`synced ${totals.games} played games in ${seconds} s: ${totals.ticked} ticks, ${totals.trophies} trophies, ${totals.errors} errors`);

const dates = await prisma.runAchievement.aggregate({ where: { run: { userId: owner.id, steamAppId: { not: null } } }, _min: { earnedAt: true }, _max: { earnedAt: true } });
console.log(`tick dates on synced runs: ${dates._min.earnedAt?.toISOString()} to ${dates._max.earnedAt?.toISOString()}`);
const lists = await prisma.achievementSet.count({ where: { title: "Steam Achievements", createdByUserId: null } });
console.log(`Steam lists: ${lists}; schemas fetched ${seen.schemas}, hidden achievements ${seen.hidden}, hidden without a description ${seen.hiddenWithoutDescription}`);
console.log(`playerAchievements failures: ${seen.failures.length ? seen.failures.join("; ") : "none"}`);
await prisma.$disconnect();
