/**
 * Seed platforms and what plays what (PlatformCompatibility).
 *
 * The slugs and names are today's catalog's (the old seed-platforms.ts, which
 * src/lib/igdb.ts and later import scripts match on), plus the three devices
 * that only play other platforms' releases (hasReleases=false).
 *
 * Steam, Epic Games Store and GOG are storefronts, not platforms: Plan 2 maps
 * the old steam/epic/gog rows to `pc` with DIGITAL products whose storefront
 * is Steam, Epic or GOG.
 *
 * Launch dates (PlatformRelease) and pictures aren't seeded: the old scripts
 * fetch most dates from IGDB, so they come with the import in Plan 2.
 *
 * Idempotent: platforms upsert by slug, compatibility rows by (device, plays,
 * method). Running twice changes nothing.
 *
 *   npx tsx scripts/seed-platforms.ts           # dry run, prints the plan
 *   npx tsx scripts/seed-platforms.ts --apply   # writes
 */

import { PlatformKind, PlayMethod, PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";

type Seed = { name: string; slug: string; kind: PlatformKind; hasReleases?: boolean };
const { CONSOLE, HANDHELD, HYBRID, PC, MOBILE, OTHER } = PlatformKind;

export const PLATFORMS: Seed[] = [
  { name: "Nintendo Entertainment System", slug: "nes", kind: CONSOLE },
  { name: "Super Nintendo Entertainment System", slug: "snes", kind: CONSOLE },
  { name: "Nintendo 64", slug: "n64", kind: CONSOLE },
  { name: "Nintendo GameCube", slug: "gamecube", kind: CONSOLE },
  { name: "Wii", slug: "wii", kind: CONSOLE },
  { name: "Wii U", slug: "wii-u", kind: CONSOLE },
  { name: "Nintendo Switch", slug: "switch", kind: HYBRID },
  { name: "Nintendo Switch 2", slug: "switch-2", kind: HYBRID },
  { name: "Game Boy", slug: "game-boy", kind: HANDHELD },
  { name: "Game Boy Color", slug: "game-boy-color", kind: HANDHELD },
  { name: "Game Boy Advance", slug: "gba", kind: HANDHELD },
  { name: "Nintendo DS", slug: "nds", kind: HANDHELD },
  { name: "Nintendo 3DS", slug: "3ds", kind: HANDHELD },
  { name: "PlayStation", slug: "ps1", kind: CONSOLE },
  { name: "PlayStation 2", slug: "ps2", kind: CONSOLE },
  { name: "PlayStation 3", slug: "ps3", kind: CONSOLE },
  { name: "PlayStation 4", slug: "ps4", kind: CONSOLE },
  { name: "PlayStation 5", slug: "ps5", kind: CONSOLE },
  { name: "PlayStation Portable", slug: "psp", kind: HANDHELD },
  { name: "PlayStation Vita", slug: "vita", kind: HANDHELD },
  { name: "Xbox", slug: "xbox", kind: CONSOLE },
  { name: "Xbox 360", slug: "xbox-360", kind: CONSOLE },
  { name: "Xbox One", slug: "xbox-one", kind: CONSOLE },
  { name: "Xbox Series X|S", slug: "xbox-series", kind: CONSOLE },
  { name: "Sega Master System", slug: "master-system", kind: CONSOLE },
  { name: "Sega Genesis", slug: "genesis", kind: CONSOLE },
  { name: "Sega Saturn", slug: "saturn", kind: CONSOLE },
  { name: "Sega Dreamcast", slug: "dreamcast", kind: CONSOLE },
  { name: "Sega Game Gear", slug: "game-gear", kind: HANDHELD },
  { name: "PC (Windows)", slug: "pc", kind: PC },
  { name: "macOS", slug: "macos", kind: PC },
  { name: "Linux", slug: "linux", kind: PC },
  { name: "iOS", slug: "ios", kind: MOBILE },
  { name: "Android", slug: "android", kind: MOBILE },
  { name: "Atari 2600", slug: "atari-2600", kind: CONSOLE },
  { name: "Atari 7800", slug: "atari-7800", kind: CONSOLE },
  { name: "Neo Geo", slug: "neo-geo", kind: CONSOLE },
  { name: "TurboGrafx-16", slug: "turbografx-16", kind: CONSOLE },
  // Play-only devices
  { name: "Steam Deck", slug: "steam-deck", kind: HANDHELD, hasReleases: false },
  { name: "Analogue Pocket", slug: "analogue-pocket", kind: HANDHELD, hasReleases: false },
  { name: "MiSTer", slug: "mister", kind: OTHER, hasReleases: false },
];

const { BACKWARD_COMPATIBLE, OFFICIAL_EMULATION, FPGA, NATIVE } = PlayMethod;
// Nintendo Switch Online's classic libraries; its GameCube library is Switch 2 only
const NSO = ["nes", "snes", "n64", "game-boy", "game-boy-color", "gba", "genesis"];
// [device slugs, played slugs, method]
const COMPATIBILITY: [string[], string[], PlayMethod][] = [
  [["ps2", "ps3"], ["ps1"], BACKWARD_COMPATIBLE],
  [["switch"], NSO, OFFICIAL_EMULATION],
  [["switch-2"], [...NSO, "gamecube"], OFFICIAL_EMULATION],
  [["switch-2"], ["switch"], BACKWARD_COMPATIBLE],
  [["wii"], ["gamecube"], BACKWARD_COMPATIBLE],
  [["wii-u"], ["wii"], BACKWARD_COMPATIBLE],
  [["ps4", "ps5"], ["ps1", "ps2", "psp"], OFFICIAL_EMULATION],
  [["xbox-one", "xbox-series"], ["xbox", "xbox-360"], OFFICIAL_EMULATION],
  [["xbox-series"], ["xbox-one"], BACKWARD_COMPATIBLE],
  [["ps5"], ["ps4"], BACKWARD_COMPATIBLE],
  [["analogue-pocket"], ["game-boy", "game-boy-color", "gba"], FPGA],
  [["mister"], ["nes", "snes", "genesis", "game-boy", "gba"], FPGA],
  [["steam-deck"], ["pc"], NATIVE],
];

export const COMPATIBILITY_ROWS = COMPATIBILITY.flatMap(([devices, played, method]) =>
  devices.flatMap((device) => played.map((plays) => ({ device, plays, method })))
);

export async function seedPlatforms(prisma: PrismaClient, apply: boolean, log: (line: string) => void = () => {}) {
  const slugs = new Set(PLATFORMS.map((p) => p.slug));
  for (const r of COMPATIBILITY_ROWS) {
    if (!slugs.has(r.device) || !slugs.has(r.plays)) throw new Error(`Unknown platform in ${r.device} -> ${r.plays}`);
  }

  const counts = { created: 0, updated: 0, unchanged: 0, compatibilityCreated: 0, compatibilityUnchanged: 0 };
  const ids = new Map<string, string>();

  for (const p of PLATFORMS) {
    const data = { name: p.name, kind: p.kind, hasReleases: p.hasReleases ?? true };
    const existing = await prisma.platform.findUnique({ where: { slug: p.slug } });
    if (!existing) {
      log(`create platform ${p.slug} (${p.kind}${data.hasReleases ? "" : ", no releases"})`);
      counts.created++;
      if (apply) ids.set(p.slug, (await prisma.platform.create({ data: { slug: p.slug, ...data } })).id);
    } else if (existing.name !== data.name || existing.kind !== data.kind || existing.hasReleases !== data.hasReleases) {
      log(`update platform ${p.slug}`);
      counts.updated++;
      if (apply) await prisma.platform.update({ where: { slug: p.slug }, data });
      ids.set(p.slug, existing.id);
    } else {
      counts.unchanged++;
      ids.set(p.slug, existing.id);
    }
  }

  for (const r of COMPATIBILITY_ROWS) {
    const deviceId = ids.get(r.device);
    const playsId = ids.get(r.plays);
    // Missing ids only happen in a dry run against a database without the platform yet
    const existing = deviceId && playsId && (await prisma.platformCompatibility.findFirst({ where: { deviceId, playsId, method: r.method } }));
    if (existing) {
      counts.compatibilityUnchanged++;
      continue;
    }
    log(`create compatibility ${r.device} plays ${r.plays} (${r.method})`);
    counts.compatibilityCreated++;
    if (apply) await prisma.platformCompatibility.create({ data: { deviceId: deviceId!, playsId: playsId!, method: r.method } });
  }
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes("--apply");
  const prisma = new PrismaClient();
  try {
    console.log(apply ? "Applying" : "Dry run (pass --apply to write)");
    const counts = await seedPlatforms(prisma, apply, console.log);
    console.log(counts);
  } finally {
    await prisma.$disconnect();
  }
}
