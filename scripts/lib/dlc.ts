import type { DLCType, Prisma, PrismaClient } from "@prisma/client";
import { editionName, slugify } from "./catalog-import.js";

/**
 * A DLC's name without its game's title in front, as IGDB writes them:
 * "Watch Dogs: Bad Blood" is Watch Dogs' "Bad Blood". A name that is only
 * the game's title stays whole.
 */
export const dlcName = (name: string, gameTitle: string) => editionName(name, gameTitle) || name.trim();

/**
 * The Game's DLC whose slug is its name's (dlcName), created if there's none.
 * A DLC has no IGDB id, so every script that adds DLC (import-game-relations.ts,
 * the achievement list imports) goes through here to find one another's rows,
 * whether it names the DLC with the game's title in front or not. An existing
 * row is returned as it is. Without `gameTitle` the Game is read for it.
 */
export async function findOrCreateDlc(
  db: PrismaClient | Prisma.TransactionClient,
  dlc: { gameId: string; gameTitle?: string; name: string; type: DLCType; description?: string | null; coverUrl?: string | null }
) {
  const { gameTitle, ...data } = dlc;
  const title = gameTitle ?? (await db.game.findUniqueOrThrow({ where: { id: dlc.gameId }, select: { title: true } })).title;
  const name = dlcName(dlc.name, title);
  const slug = slugify(name);
  if (!slug) throw new Error(`DLC name "${dlc.name}" has no letters or digits to make a slug from`);
  return db.dLC.upsert({ where: { gameId_slug: { gameId: dlc.gameId, slug } }, create: { ...data, name, slug }, update: {} });
}
