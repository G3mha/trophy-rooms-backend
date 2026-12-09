/**
 * Settle trophies for releases whose lists a script changed.
 *
 * The GraphQL mutations settle a release's runs whenever a list or
 * achievement that gates it changes (src/lib/trophies.ts). Scripts write
 * through Prisma, so they skip that step. This runs the same
 * settleReleaseTrophies for every Release of the Games given by slug, or for
 * every release linked to a list when none are.
 *
 * A dry run settles each release inside a transaction, prints what changed
 * (runs completed, trophies earned or moved) and rolls it back, so the report
 * comes from the same code as --apply.
 *
 * Usage:
 *   npx tsx scripts/settle-release-trophies.ts                    # dry run, every release with a list
 *   npx tsx scripts/settle-release-trophies.ts <slug> [<slug>...] # dry run, these Games' releases
 *   npx tsx scripts/settle-release-trophies.ts [<slug>...] --apply
 */

import { fileURLToPath } from "node:url";
import { PrismaClient, type Prisma } from "@prisma/client";
import { settleReleaseTrophies } from "../src/lib/trophies.js";

const ROLLBACK = new Error("dry run");

// Complete runs and trophies, the rows settling can add or remove, as readable lines
async function snapshot(tx: Prisma.TransactionClient, releaseId: string): Promise<Set<string>> {
  const [runs, trophies] = await Promise.all([
    tx.run.findMany({ where: { releaseId, completedAt: { not: null } }, select: { id: true, userId: true } }),
    tx.trophy.findMany({ where: { releaseId }, select: { userId: true, runId: true } }),
  ]);
  return new Set([
    ...runs.map((run) => `user ${run.userId}: run ${run.id} complete`),
    ...trophies.map((trophy) => `user ${trophy.userId}: trophy from run ${trophy.runId}`),
  ]);
}

export async function settleReleases(db: PrismaClient, slugs: string[], options: { apply?: boolean; log?: (line: string) => void } = {}) {
  const log = options.log ?? console.log;
  if (slugs.length > 0) {
    const found = await db.game.findMany({ where: { slug: { in: slugs } }, select: { slug: true } });
    const missing = slugs.filter((slug) => !found.some((game) => game.slug === slug));
    if (missing.length > 0) throw new Error(`No Game with slug: ${missing.join(", ")}`);
  }
  const releases = await db.release.findMany({
    where: slugs.length > 0 ? { edition: { game: { slug: { in: slugs } } } } : { achievementSets: { some: {} } },
    select: { id: true, platform: { select: { name: true } }, edition: { select: { name: true, game: { select: { slug: true } } } } },
    orderBy: [{ edition: { game: { slug: "asc" } } }, { id: "asc" }],
  });

  const changes: string[] = [];
  for (const release of releases) {
    const lines: string[] = [];
    await db
      .$transaction(
        async (tx) => {
          const before = await snapshot(tx, release.id);
          await settleReleaseTrophies(tx, release.id);
          const after = await snapshot(tx, release.id);
          for (const line of after) if (!before.has(line)) lines.push(`+ ${line}`);
          for (const line of before) if (!after.has(line)) lines.push(`- ${line}`);
          if (!options.apply) throw ROLLBACK;
        },
        { timeout: 60_000 }
      )
      .catch((error) => {
        if (error !== ROLLBACK) throw error;
      });
    if (lines.length === 0) continue;
    log(`${release.edition.game.slug} ${release.edition.name} on ${release.platform.name} (${release.id})`);
    for (const line of lines.sort()) log(`  ${line}`);
    changes.push(...lines.sort());
  }
  return { releases: releases.length, changes };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  console.log("=== Settle Release Trophies ===");
  console.log(`Mode: ${apply ? "apply" : "dry run"}`);
  if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
  settleReleases(
    prisma,
    args.filter((arg) => arg !== "--apply"),
    { apply }
  )
    .then(({ releases, changes }) => {
      console.log(`\nReleases checked: ${releases}\nChanges: ${changes.length}`);
      if (!apply) console.log("[DRY RUN] Nothing was written. Run with --apply to settle.");
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
