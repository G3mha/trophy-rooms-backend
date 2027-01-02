/**
 * Rewrites src/lib/well-known-games.ts, the games the RANDOM order puts first:
 * everything on IGDB with enough ratings to clear the catalog's bar for crowded
 * platforms, less what IGDB files under the Erotic theme, since the app shows
 * the picks unasked. Reads IGDB only, never the database.
 *
 *   npx tsx scripts/update-well-known-games.ts
 *
 * Needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { MIN_RATING_COUNT_ON_HIGH_SHOVELWARE_PLATFORMS, igdbRequest } from "../src/lib/igdb.js";

const EROTIC_THEME = 42;
const PAGE = 500;
const PER_LINE = 16;

const ids: number[] = [];
for (let page = PAGE; page === PAGE; ) {
  const games = await igdbRequest<{ id: number }[]>(
    "games",
    `fields id; where rating_count >= ${MIN_RATING_COUNT_ON_HIGH_SHOVELWARE_PLATFORMS} & themes != (${EROTIC_THEME}); sort id asc; limit ${PAGE}; offset ${ids.length};`
  );
  ids.push(...games.map((game) => game.id));
  page = games.length;
}

const lines = Array.from({ length: Math.ceil(ids.length / PER_LINE) }, (_, i) => `  ${ids.slice(i * PER_LINE, (i + 1) * PER_LINE).join(", ")},`);
writeFileSync(
  new URL("../src/lib/well-known-games.ts", import.meta.url),
  `// Written by scripts/update-well-known-games.ts, which says what's in it. Run that instead of editing this.\nexport const WELL_KNOWN_IGDB_IDS = [\n${lines.join("\n")}\n];\n`
);
console.log(`wrote ${ids.length} games`);
