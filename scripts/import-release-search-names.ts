/**
 * Fill Release.searchNames from IGDB: the name and alternative names of each
 * release's igdbId, normalized by searchNamesFor. Console sync falls back on
 * them for a title named after a port or edition rather than the Game, such
 * as "The Last of Us™ Remastered" or "Minecraft: PlayStation®4 Edition".
 *
 * Only releases with an igdbId and no names yet, so rerun it after imports
 * add releases. Releases sharing an IGDB id get the same names.
 *
 * Usage:
 *   npx tsx scripts/import-release-search-names.ts           # dry run, prints counts and examples
 *   npx tsx scripts/import-release-search-names.ts --apply   # writes them
 */

import { PrismaClient } from "@prisma/client";
import { searchNamesFor } from "../src/lib/console-sync/match.js";
import { fetchGamesByIds } from "../src/lib/igdb.js";

const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();

try {
  if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
  const rows = await prisma.release.findMany({
    where: { igdbId: { not: null }, searchNames: { isEmpty: true } },
    select: { igdbId: true },
    distinct: ["igdbId"],
  });
  const ids = rows.map((row) => row.igdbId!);
  console.log(`${ids.length} IGDB ids on releases with no search names`);

  const games = await fetchGamesByIds<{ id: number; name: string; alternative_names?: Array<{ name: string }> }>(ids, "name, alternative_names.name");
  const names = games
    .map((game) => ({ igdb: game.id, names: searchNamesFor([game.name, ...(game.alternative_names ?? []).map((alt) => alt.name)]) }))
    .filter((entry) => entry.names.length > 0);
  console.log(`IGDB answered for ${games.length}, ${names.length} with at least one Latin name`);
  for (const entry of names.slice(0, 5)) console.log(`  ${entry.igdb}: ${entry.names.join(", ")}`);

  if (!apply) {
    console.log("Dry run: pass --apply to write them.");
  } else {
    let updated = 0;
    for (let start = 0; start < names.length; start += 1000) {
      const part = JSON.stringify(names.slice(start, start + 1000));
      updated += await prisma.$executeRaw`
        UPDATE "Release" r SET "searchNames" = ARRAY(SELECT jsonb_array_elements_text(v.names))
        FROM jsonb_to_recordset(${part}::jsonb) AS v(igdb int, names jsonb)
        WHERE r."igdbId" = v.igdb AND r."searchNames" = '{}'`;
    }
    console.log(`Wrote search names on ${updated} releases`);
  }
} finally {
  await prisma.$disconnect();
}
