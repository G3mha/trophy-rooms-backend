/**
 * Build each game's "RetroAchievements list" from its RetroAchievements set
 * (scripts/data/retroachievements-games.ts) plus the curation in
 * scripts/data/retroachievements-lists.ts, through import-achievement-lists.ts
 * and upsertList. Runs after import-achievement-lists.ts.
 *
 * - Each list is OFFICIAL, public, has no creator, gates the trophy and links
 *   every Release of its Game. Achievements come in RetroAchievements' order,
 *   tiered by points (25+ Gold, 10+ Silver, else Bronze), a repeated title
 *   suffixed " (2)", with its badge as icon.
 * - A clone row (the 3DS Zelda remakes) puts its original's set on the
 *   remake's own Game.
 * - A description override applies while RetroAchievements still has the old
 *   text; otherwise it's reported.
 * - The game's Platinum is appended when the RetroAchievements list is the
 *   game's only curated gating list (a user's published custom list doesn't
 *   count). It's derived, never ticked (notPlatinum).
 * - Icons are checked as import-achievement-lists.ts checks them, except
 *   RetroAchievements' own badges, whose URLs come from its API (R47).
 * - An achievement RetroAchievements renamed or dropped that runs have
 *   ticked stops the run with nothing written, as in
 *   import-achievement-lists.ts, unless --allow-tick-loss.
 * - A row without an id is skipped and reported. A list whose Game isn't
 *   there is reported "missing game" and makes the run exit non-zero, and its
 *   set isn't fetched. A list whose size differs from what the finder saw or
 *   from the owner's cached library is reported, not refused.
 *
 * It reads RetroAchievements live (RETROACHIEVEMENTS_API_KEY, from the
 * environment or .env) for every list whose Game exists. A dry run reports
 * what --apply does and writes nothing; a second --apply changes nothing.
 *
 * Usage:
 *   npx tsx scripts/import-retroachievements-lists.ts [--skip-url-check] [--allow-tick-loss] [--apply]
 */

import { fileURLToPath } from "node:url";
import { AchievementSetType, AchievementTier, PrismaClient } from "@prisma/client";
import { trophyEligibleSetWhere } from "../src/lib/trophies.js";
import { findGame, importAchievementLists, parseArgs, TICK_LOSS_REFUSED, type Entry, type ImportOptions } from "./import-achievement-lists.js";
import type { AchievementData, ListData } from "./lib/achievement-lists.js";
import {
  achievementsOf,
  BADGES,
  getGameExtended,
  RA_LIST_TITLE,
  type DescriptionOverride,
  type PlatinumData,
  type RetroAchievementsGame,
} from "./lib/retroachievements.js";
import { games as dataGames } from "./data/retroachievements-games.js";
import { cachedGatingCounts, descriptionOverrides, platinums as dataPlatinums } from "./data/retroachievements-lists.js";

export interface RaImportOptions extends ImportOptions {
  games?: RetroAchievementsGame[];
  platinums?: Record<string, PlatinumData>;
  overrides?: DescriptionOverride[];
  cachedCounts?: Record<string, number>;
}

export async function importRetroAchievementsLists(db: PrismaClient, options: RaImportOptions) {
  const log = options.log ?? console.log;
  const { games = dataGames, platinums = dataPlatinums, overrides = descriptionOverrides, cachedCounts = cachedGatingCounts } = options;
  const report = { unresolved: [] as string[], missing: [] as string[], counts: [] as string[], overrides: [] as string[], noPlatinum: [] as string[] };
  const sets = new Map<number, AchievementData[]>();
  const lists: ListData[] = [];

  for (const row of games) {
    const { slug } = row.game;
    if (row.raId === null) {
      report.unresolved.push(slug);
      log(`UNRESOLVED ${slug}: no RetroAchievements id; candidates ${row.candidates?.map((entry) => `${entry.id} "${entry.title}"`).join(", ") || "none"}`);
      continue;
    }
    const game = await findGame(db, row.game);
    if (!game) {
      report.missing.push(slug);
      log(`MISSING   ${slug}: ${RA_LIST_TITLE}: no Game with ${row.game.igdbId !== undefined ? `IGDB id ${row.game.igdbId} or ` : ""}slug ${slug}`);
      continue;
    }

    if (!sets.has(row.raId)) sets.set(row.raId, achievementsOf(await getGameExtended(row.raId)));
    let achievements = sets.get(row.raId)!;
    for (const override of overrides.filter((candidate) => candidate.slug === slug)) {
      const item = achievements.find((achievement) => achievement.title === override.title);
      if (item?.description === override.from) {
        achievements = achievements.map((achievement) => (achievement === item ? { ...item, description: override.to } : achievement));
      } else if (item?.description !== override.to) {
        report.overrides.push(`${slug}: "${override.title}" no longer reads as the override expects`);
      }
    }

    const size = achievements.length;
    if (row.expected !== null && size !== row.expected) report.counts.push(`${slug}: RetroAchievements has ${size}, the finder saw ${row.expected}`);
    const cached = cachedCounts[slug];
    if (cached !== undefined && size !== cached) report.counts.push(`${slug}: RetroAchievements has ${size}, the owner's library had ${cached}`);

    const platinum = platinums[slug];
    if (platinum) {
      // Curated lists only: a user's published custom list gates too, but it mustn't take the Platinum away on a rerun
      const others = await db.achievementSet.count({
        where: { gameId: game.id, ...trophyEligibleSetWhere, createdByUserId: null, NOT: { title: RA_LIST_TITLE, type: AchievementSetType.OFFICIAL } },
      });
      if (others === 0) achievements = [...achievements, { ...platinum, tier: AchievementTier.PLATINUM }];
      else report.noPlatinum.push(slug);
    }
    lists.push({ game: row.game, title: RA_LIST_TITLE, type: AchievementSetType.OFFICIAL, countsTowardTrophy: true, achievements });
  }
  for (const line of report.overrides) log(`OVERRIDE  ${line}`);
  for (const line of report.counts) log(`COUNT     ${line}`);
  for (const slug of report.noPlatinum) log(`NO PLATINUM ${slug}: the game has another gating list`);

  // RetroAchievements' API gives the badge ids its badge URLs are built from, so only the hand-written Platinum icons are
  // checked (R47)
  const check = options.urlCheck;
  const urlCheck = check && (async (url: string) => url.startsWith(BADGES) || check(url));
  const result = await importAchievementLists(db, lists, { apply: options.apply, urlCheck, allowTickLoss: options.allowTickLoss, log });
  const missing: Entry[] = report.missing.map((slug) => ({ label: `${slug}: ${RA_LIST_TITLE}`, status: "missing game" }));
  return { ...result, ...report, entries: [...result.entries, ...missing], failed: result.failed || missing.length > 0 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile?.();
  } catch {
    // No .env: the key must be in the environment
  }
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Import RetroAchievements Lists ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      const result = await importRetroAchievementsLists(prisma, options);
      const count = (status: Entry["status"]) => result.entries.filter((entry) => entry.status === status).length;
      console.log(
        `\nLists: ${count("created")} created, ${count("updated")} updated, ${count("unchanged")} unchanged, ${count("missing game")} missing game, ${result.unresolved.length} unresolved` +
          `\nAchievements: ${result.totals.created} created, ${result.totals.updated} updated, ${result.totals.deleted} deleted; ${result.totals.settled} releases settled` +
          `\nReported: ${result.counts.length} counts, ${result.overrides.length} overrides, ${result.noPlatinum.length} without a Platinum`
      );
      if (!options.apply) console.log("[DRY RUN] Nothing was written. Run with --apply to write.");
      if (result.ticksLost.length > 0 && !options.allowTickLoss) {
        console.log(TICK_LOSS_REFUSED);
        process.exitCode = 1;
      } else if (result.failed) {
        console.log("Missing games or dead icon URLs above: fix the data or the catalog and rerun.");
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
