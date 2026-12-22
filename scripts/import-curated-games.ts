/**
 * Add the named games from their entries in scripts/data/curated-catalog.ts,
 * without applying the rest of it. import-game-relations.ts may have made one
 * an Edition of the game it expands (Crystal of Silver, Gran Turismo 5 of its
 * Prologue), so that Edition goes first. One with anything attached (runs,
 * products, lists, ...) stops the run.
 *
 * One transaction, which a dry run rolls back. A second --apply changes nothing.
 *
 * Usage:
 *   npx tsx scripts/import-curated-games.ts <game slug>... [--apply]
 * Then npx tsx scripts/import-release-search-names.ts [--apply]
 */

import { PrismaClient } from "@prisma/client";
import { applyCuratedCatalog } from "./apply-curated-catalog.js";
import { games, relations } from "./data/curated-catalog.js";

const slugs = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const wanted = (entry: { game: string }) => slugs.includes(entry.game);
const entries = games.filter(wanted);
const unknown = slugs.filter((slug) => !entries.some((entry) => entry.game === slug && entry.igdbId));
if (slugs.length === 0 || unknown.length > 0) {
  console.error(slugs.length === 0 ? "Name at least one game slug" : `No curated game with an IGDB id: ${unknown.join(", ")}`);
  process.exit(1);
}
const igdbIds = entries.map((entry) => entry.igdbId!);

const apply = process.argv.includes("--apply");
const ROLLBACK = new Error("dry run");
const prisma = new PrismaClient();

try {
  console.log(`Mode: ${apply ? "apply" : "dry run"}`);
  if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
  await prisma.$transaction(
    async (tx) => {
      const editions = await tx.edition.findMany({
        where: { releases: { some: { igdbId: { in: igdbIds } } }, game: { igdbId: { notIn: igdbIds } } },
        include: {
          game: { select: { slug: true } },
          _count: { select: { includedDlcs: true } },
          releases: {
            include: {
              platform: { select: { slug: true } },
              _count: { select: { dlcs: true, products: true, achievementSets: true, runs: true, trophies: true, buylistItems: true } },
            },
          },
        },
      });
      for (const edition of editions) {
        const label = `${edition.game.slug} / ${edition.name} (${edition.releases.map((release) => release.platform.slug).join(", ")})`;
        const attached = [edition._count, ...edition.releases.map((release) => release._count)].some((counts) => Object.values(counts).some((n) => n > 0));
        if (edition.isDefault || attached || edition.releases.some((release) => !igdbIds.includes(release.igdbId ?? 0))) {
          throw new Error(`${label} holds more than the game's own unused Releases; nothing was changed`);
        }
        await tx.edition.delete({ where: { id: edition.id } });
        console.log(`  removed   edition ${label}`);
      }

      // applyCuratedCatalog opens a transaction of its own; it gets this one, so a failure brings the Editions back
      const db = { platform: tx.platform, $transaction: (run: (inner: typeof tx) => Promise<void>) => run(tx) } as unknown as PrismaClient;
      const result = await applyCuratedCatalog(
        db,
        { merges: [], games: entries, relations: relations.filter(wanted), dlcs: [], editions: [], releaseFixes: [], switch2Editions: [], compilations: [] },
        { apply: true },
        console.log
      );
      console.log(`\n${Object.entries(result.counts).map(([status, n]) => `${status} ${n}`).join(", ")}`);
      if (result.failed) throw new Error("Unmatched entries above; nothing was changed");
      if (!apply) throw ROLLBACK;
    },
    { timeout: 120_000, maxWait: 30_000 }
  );
} catch (error) {
  if (error === ROLLBACK) {
    console.log("[DRY RUN] Nothing was written. Run with --apply to write.");
  } else {
    console.error(error);
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
