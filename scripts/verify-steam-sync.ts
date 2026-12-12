/**
 * Check Steam sync (src/lib/steam/): the Steam Web API client, the sync
 * rules, the preview and the import, with every outside system (Steam,
 * IGDB, Supabase, Redis) swapped for a fake.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-steam-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { PlatformKind, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

let counter = 0;
const n = () => ++counter;

let pc: { id: string } | null = null;
/** The `pc` platform, created once. */
async function pcPlatform() {
  pc ??= await prisma.platform.create({ data: { name: "PC", slug: "pc", kind: PlatformKind.PC } });
  return pc;
}

let deck: { id: string } | null = null;
/** The Steam Deck: a device with no releases of its own. */
async function steamDeck() {
  deck ??= await prisma.platform.create({
    data: { name: "Steam Deck", slug: "steam-deck", kind: PlatformKind.HANDHELD, hasReleases: false },
  });
  return deck;
}

/** A Game with one Edition and a `pc` Release carrying `igdbId`. Pass `game` to add a second, non-default Edition to it. */
async function pcRelease(igdbId: number, opts: { game?: { id: string }; defaultEdition?: boolean } = {}) {
  const id = n();
  const game = opts.game ?? (await prisma.game.create({ data: { title: `Steam ${id}`, slug: `steam-${id}` } }));
  const edition = await prisma.edition.create({
    data: { gameId: game.id, name: `Edition ${id}`, slug: `edition-${id}`, isDefault: opts.defaultEdition ?? !opts.game },
  });
  const release = await prisma.release.create({
    data: { editionId: edition.id, platformId: (await pcPlatform()).id, igdbId },
  });
  return { game, edition, release };
}

/** A User with a unique Supabase ID. */
const user = () => prisma.user.create({ data: { supabaseId: `steam-user-${n()}` } });

try {
  await resetDatabase();

  console.log("Activity feed");
  {
    const { release } = await pcRelease(100);
    const manual = await prisma.run.create({ data: { userId: (await user()).id, releaseId: release.id, status: RunStatus.PLAYING } });
    const synced = await prisma.run.create({
      data: { userId: (await user()).id, releaseId: release.id, status: RunStatus.PLAYING, steamAppId: 243470 },
    });
    const ids = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
    check("a manual run's start is in the feed", ids.includes(`run-${manual.id}-started`), true);
    check("a run created by sync isn't", ids.includes(`run-${synced.id}-started`), false);
    await steamDeck();
  }
} finally {
  await finish();
}
