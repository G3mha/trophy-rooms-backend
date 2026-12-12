/**
 * Count the catalog per platform: Games with a Release there, Releases, and
 * Products sold for it. Read-only.
 *
 * Usage:
 *   npx tsx scripts/platform-counts.ts <database-url>
 */

import { PrismaClient } from "@prisma/client";

const url = process.argv[2];
if (!url?.startsWith("postgres")) {
  console.error("Usage: npx tsx scripts/platform-counts.ts <database-url>");
  process.exit(2);
}
const prisma = new PrismaClient({ datasourceUrl: url });

try {
  console.log(`Database: ${new URL(url).host}${new URL(url).pathname}\n`);
  const platforms = await prisma.platform.findMany({ select: { id: true, slug: true }, orderBy: { slug: "asc" } });
  const releases = new Map((await prisma.release.groupBy({ by: ["platformId"], _count: true })).map((row) => [row.platformId, row._count]));
  const products = new Map((await prisma.product.groupBy({ by: ["platformId"], _count: true })).map((row) => [row.platformId, row._count]));
  const rows: Array<[string, number, number, number]> = [];
  for (const platform of platforms) {
    const games = await prisma.game.count({ where: { editions: { some: { releases: { some: { platformId: platform.id } } } } } });
    const row: [string, number, number, number] = [platform.slug, games, releases.get(platform.id) ?? 0, products.get(platform.id) ?? 0];
    if (row[1] + row[2] + row[3] > 0) rows.push(row);
  }
  rows.sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));

  const line = (cells: Array<string | number>) => console.log(`${String(cells[0]).padEnd(22)}${cells.slice(1).map((cell) => String(cell).padStart(10)).join("")}`);
  line(["platform", "games", "releases", "products"]);
  for (const row of rows) line(row);
  // A Game with Releases on several platforms counts once in the total
  line(["total", await prisma.game.count(), await prisma.release.count(), await prisma.product.count()]);
} finally {
  await prisma.$disconnect();
}
