/**
 * Link Pokémon: Let's Go, Pikachu! and Eevee! REMAKE_OF Yellow instead of Red,
 * where they were linked while Yellow was an Edition of Red. The curated
 * relations say the same, for a rebuild.
 *
 * One transaction, which a dry run rolls back. A second --apply changes nothing.
 *
 * Usage:
 *   npx tsx scripts/fix-lets-go-remake-links.ts [--apply]
 */

import { GameRelationKind, PrismaClient } from "@prisma/client";

const RED = 1561;
const YELLOW = 1512;
const LETS_GO = [25877, 102873];

const apply = process.argv.includes("--apply");
const ROLLBACK = new Error("dry run");
const prisma = new PrismaClient();

try {
  console.log(`Mode: ${apply ? "apply" : "dry run"}`);
  if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
  await prisma.$transaction(async (tx) => {
    const kind = GameRelationKind.REMAKE_OF;
    const red = await tx.game.findUniqueOrThrow({ where: { igdbId: RED } });
    const yellow = await tx.game.findUniqueOrThrow({ where: { igdbId: YELLOW } });
    for (const igdbId of LETS_GO) {
      const game = await tx.game.findUniqueOrThrow({ where: { igdbId } });
      const { count: removed } = await tx.gameRelation.deleteMany({ where: { fromGameId: game.id, toGameId: red.id, kind } });
      if (removed) console.log(`  removed  ${game.slug} ${kind} ${red.slug}`);
      const { count: added } = await tx.gameRelation.createMany({ data: [{ fromGameId: game.id, toGameId: yellow.id, kind }], skipDuplicates: true });
      if (added) console.log(`  added    ${game.slug} ${kind} ${yellow.slug}`);
      if (!removed && !added) console.log(`  unchanged ${game.slug}`);
    }
    if (!apply) throw ROLLBACK;
  });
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
