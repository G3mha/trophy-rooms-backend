/**
 * Seeds the App Review demo account (appreview@trophyrooms.org) on the catalog
 * model: library runs, collection copies, a play journal, trophies and a
 * buylist, so reviewers and store screenshots don't land on empty states.
 *
 * Idempotent: deletes the demo user (its rows cascade) and builds it again.
 * Products it had to create stay, and the next run reuses them.
 *
 * Usage: npx tsx scripts/seed-demo-account.ts
 */

import { BuylistPriority, PlayMethod, PrismaClient, ProductFormat, Region, RunStatus } from "@prisma/client";
import { gatingSetsWhere, notPlatinum, settleRun } from "../src/lib/trophies.js";

const prisma = new PrismaClient();

const DEMO_SUPABASE_ID = "9de0439a-f714-47f2-996a-1ba281b282e0";
const DEMO_EMAIL = "appreview@trophyrooms.org";

type Pick = {
  title: string;
  platform: string;
  status?: RunStatus; // no status: not in the library
  copy?: boolean;
  ticked?: number; // share of the release's gating achievements to tick, 0 to 1
  buylist?: boolean;
  startedDaysAgo?: number;
  finishedDaysAgo?: number;
};

// Recognizable titles make far better screenshots than whatever sorts first
const PICKS: Pick[] = [
  { title: "The Legend of Zelda: Tears of the Kingdom", platform: "Nintendo Switch", status: RunStatus.PLAYING, copy: true, ticked: 0.6, startedDaysAgo: 40 },
  { title: "Hollow Knight: Silksong", platform: "Nintendo Switch", status: RunStatus.PLAYING, copy: true, startedDaysAgo: 12 },
  { title: "Super Mario Odyssey", platform: "Nintendo Switch", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 200, finishedDaysAgo: 150 },
  { title: "Metroid Dread", platform: "Nintendo Switch", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 120, finishedDaysAgo: 95 },
  { title: "Super Mario RPG", platform: "Nintendo Switch", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 80, finishedDaysAgo: 60 },
  { title: "The Legend of Zelda: Breath of the Wild", platform: "Nintendo Switch", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 400, finishedDaysAgo: 300 },
  { title: "Elden Ring", platform: "PlayStation 5", status: RunStatus.PAUSED, copy: true, ticked: 0.35, startedDaysAgo: 90 },
  { title: "Hades", platform: "Nintendo Switch", status: RunStatus.BACKLOG, copy: true },
  { title: "Super Metroid", platform: "Super Nintendo Entertainment System", status: RunStatus.COMPLETED, copy: true, startedDaysAgo: 30, finishedDaysAgo: 25 },
  { title: "Resident Evil Requiem", platform: "PlayStation 5", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 70, finishedDaysAgo: 45 },
  { title: "Watch Dogs 2", platform: "PlayStation 4", status: RunStatus.COMPLETED, ticked: 1, startedDaysAgo: 260, finishedDaysAgo: 210 },
  { title: "The Legend of Zelda: Ocarina of Time 3D", platform: "Nintendo 3DS", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 520, finishedDaysAgo: 480 },
  { title: "Castlevania: Symphony of the Night", platform: "PlayStation", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 360, finishedDaysAgo: 340 },
  { title: "Silent Hill 2", platform: "PlayStation 2", status: RunStatus.COMPLETED, copy: true, ticked: 1, startedDaysAgo: 18, finishedDaysAgo: 8 },
  { title: "Pokémon Pokopia", platform: "Nintendo Switch 2", status: RunStatus.BACKLOG, copy: true },
  { title: "Ghost of Tsushima", platform: "PlayStation 5", status: RunStatus.BACKLOG },
  { title: "Red Dead Redemption 2", platform: "PlayStation 4", status: RunStatus.BACKLOG },
  { title: "Bloodborne", platform: "PlayStation 4", buylist: true },
  { title: "Chrono Trigger", platform: "Super Nintendo Entertainment System", buylist: true },
  { title: "Stardew Valley", platform: "Nintendo Switch", buylist: true },
  // Collection only: a shelf full enough for the 13" iPad grid
  { title: "Super Mario 64", platform: "Nintendo 64", copy: true },
  { title: "The Legend of Zelda: Majora's Mask", platform: "Nintendo 64", copy: true },
  { title: "Super Mario World", platform: "Super Nintendo Entertainment System", copy: true },
  { title: "The Legend of Zelda: A Link to the Past", platform: "Super Nintendo Entertainment System", copy: true },
  { title: "Pokémon Emerald Version", platform: "Game Boy Advance", copy: true },
  { title: "Castlevania: Aria of Sorrow", platform: "Game Boy Advance", copy: true },
  { title: "Advance Wars", platform: "Game Boy Advance", copy: true },
  { title: "Mario Kart DS", platform: "Nintendo DS", copy: true },
  { title: "Castlevania: Dawn of Sorrow", platform: "Nintendo DS", copy: true },
  { title: "Metroid Prime", platform: "Nintendo GameCube", copy: true },
  { title: "Super Smash Bros. Melee", platform: "Nintendo GameCube", copy: true },
  { title: "The Legend of Zelda: The Wind Waker", platform: "Nintendo GameCube", copy: true },
  { title: "Final Fantasy VII", platform: "PlayStation", copy: true },
  { title: "Silent Hill", platform: "PlayStation", copy: true },
  { title: "Final Fantasy X", platform: "PlayStation 2", copy: true },
  { title: "Shadow of the Colossus", platform: "PlayStation 2", copy: true },
  { title: "Ico", platform: "PlayStation 2", copy: true },
  { title: "The Last of Us Part II", platform: "PlayStation 4", copy: true },
  { title: "Uncharted 4: A Thief's End", platform: "PlayStation 4", copy: true },
  { title: "Astro Bot", platform: "PlayStation 5", copy: true },
  { title: "Animal Crossing: New Horizons", platform: "Nintendo Switch", copy: true },
  { title: "Splatoon 3", platform: "Nintendo Switch", copy: true },
  { title: "Super Mario Bros. Wonder", platform: "Nintendo Switch", copy: true },
  { title: "Kirby and the Forgotten Land", platform: "Nintendo Switch", copy: true },
  { title: "Xenoblade Chronicles 3", platform: "Nintendo Switch", copy: true },
  { title: "Pikmin 4", platform: "Nintendo Switch", copy: true },
  { title: "Mario Kart World", platform: "Nintendo Switch 2", copy: true },
  { title: "Donkey Kong Bananza", platform: "Nintendo Switch 2", copy: true },
];

// Play journal: a streak over the last four days, plus older sessions
const SESSIONS = [
  { title: "The Legend of Zelda: Tears of the Kingdom", day: 0, minutes: 45 },
  { title: "Hollow Knight: Silksong", day: 1, minutes: 90 },
  { title: "The Legend of Zelda: Tears of the Kingdom", day: 2, minutes: 30 },
  { title: "The Legend of Zelda: Tears of the Kingdom", day: 3, minutes: 60 },
  { title: "Hollow Knight: Silksong", day: 5, minutes: 75 },
  { title: "The Legend of Zelda: Tears of the Kingdom", day: 7, minutes: 50 },
  { title: "Hollow Knight: Silksong", day: 9, minutes: 40 },
  { title: "Elden Ring", day: 20, minutes: 120 },
  { title: "Elden Ring", day: 22, minutes: 95 },
];

function daysAgo(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

// playedOn is a date column: the local calendar day, at UTC midnight
function dayAgo(days: number): Date {
  const local = daysAgo(days);
  return new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
}

const CARTRIDGE_PLATFORMS = /Nintendo Switch|Super Nintendo|Nintendo 64|Game Boy|Nintendo DS|Nintendo 3DS|Nintendo Entertainment System/;

function physicalFormat(platform: string): ProductFormat {
  return CARTRIDGE_PLATFORMS.test(platform) ? ProductFormat.CARTRIDGE : ProductFormat.DISC;
}

async function findRelease(pick: Pick) {
  const releases = await prisma.release.findMany({
    where: { platform: { name: pick.platform }, edition: { game: { title: pick.title } } },
    include: { edition: { include: { game: true } }, platform: true },
    orderBy: { createdAt: "asc" },
  });
  const release = releases.find((r) => r.edition.isDefault) ?? releases[0];
  if (!release) throw new Error(`No ${pick.platform} release of ${pick.title} - aborting`);
  return release;
}

async function physicalProduct(release: Awaited<ReturnType<typeof findRelease>>) {
  const format = physicalFormat(release.platform.name);
  const existing = await prisma.product.findFirst({
    where: { platformId: release.platformId, format, releases: { some: { id: release.id } } },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing;
  return prisma.product.create({
    data: {
      name: release.edition.game.title,
      platformId: release.platformId,
      format,
      region: Region.NORTH_AMERICA,
      releases: { connect: { id: release.id } },
    },
  });
}

async function main() {
  await prisma.user.deleteMany({ where: { supabaseId: DEMO_SUPABASE_ID } });
  const user = await prisma.user.create({
    data: {
      email: DEMO_EMAIL,
      profile: { connectOrCreate: { where: { supabaseId: DEMO_SUPABASE_ID }, create: { supabaseId: DEMO_SUPABASE_ID, name: "App Review" } } },
    },
  });

  const runIds = new Map<string, string>();
  let copies = 0;
  let trophies = 0;

  for (const [i, pick] of PICKS.entries()) {
    const release = await findRelease(pick);

    let copyId: string | undefined;
    if (pick.copy) {
      const product = await physicalProduct(release);
      const copy = await prisma.copy.create({
        data: {
          userId: user.id,
          productId: product.id,
          hasDisc: true,
          hasBox: true,
          hasManual: i % 3 === 0,
          purchasedAt: pick.startedDaysAgo ? daysAgo(pick.startedDaysAgo + 3) : undefined,
        },
      });
      copyId = copy.id;
      copies++;
    }

    if (pick.buylist) {
      await prisma.buylistItem.create({
        data: { userId: user.id, releaseId: release.id, priority: BuylistPriority.HIGH },
      });
    }

    if (!pick.status) continue;
    const startedAt = pick.startedDaysAgo !== undefined ? daysAgo(pick.startedDaysAgo) : null;
    const finishedAt = pick.finishedDaysAgo !== undefined ? daysAgo(pick.finishedDaysAgo) : null;
    const run = await prisma.run.create({
      data: {
        userId: user.id,
        releaseId: release.id,
        deviceId: release.platformId,
        method: PlayMethod.NATIVE,
        copyId,
        status: pick.status,
        startedAt,
        finishedAt,
      },
    });
    runIds.set(pick.title, run.id);

    if (!pick.ticked) continue;
    const gating = await prisma.achievement.findMany({
      where: { ...notPlatinum, achievementSet: gatingSetsWhere(release.id) },
      orderBy: { id: "asc" },
      select: { id: true },
    });
    const ticks = gating.slice(0, Math.ceil(gating.length * pick.ticked));
    // Spread the earned dates over the run, oldest first
    const from = (startedAt ?? daysAgo(30)).getTime();
    const to = (finishedAt ?? new Date()).getTime();
    await prisma.runAchievement.createMany({
      data: ticks.map((a, n) => ({
        runId: run.id,
        achievementId: a.id,
        earnedAt: new Date(from + ((to - from) * (n + 1)) / ticks.length),
      })),
    });

    // Let the app's own rule decide the trophy, then date it to the finish
    await settleRun(prisma, run.id);
    if (finishedAt) {
      const settled = await prisma.run.findUnique({ where: { id: run.id }, select: { completedAt: true } });
      if (settled?.completedAt) {
        await prisma.run.update({ where: { id: run.id }, data: { completedAt: finishedAt } });
        await prisma.trophy.updateMany({ where: { runId: run.id }, data: { earnedAt: finishedAt } });
        trophies++;
      }
    }
  }

  for (const s of SESSIONS) {
    const runId = runIds.get(s.title);
    if (!runId) throw new Error(`No run for the ${s.title} session - aborting`);
    await prisma.playSession.create({ data: { runId, playedOn: dayAgo(s.day), minutes: s.minutes } });
  }

  const library = PICKS.filter((p) => p.status).length;
  const buylist = PICKS.filter((p) => p.buylist).length;
  console.log(`Seeded demo account ${user.id}:`);
  console.log(`  library ${library}, collection ${copies}, trophies ${trophies}, sessions ${SESSIONS.length}, buylist ${buylist}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
