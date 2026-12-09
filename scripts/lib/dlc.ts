import type { DLCType, Prisma, PrismaClient } from "@prisma/client";
import { slugify } from "./catalog-import.js";

/**
 * The Game's DLC whose slug is its name's, created if there's none. A DLC has
 * no IGDB id, so every script that adds DLC (import-game-relations.ts, the
 * achievement list imports) goes through here to find one another's rows. An
 * existing row is returned as it is.
 */
export async function findOrCreateDlc(
  db: PrismaClient | Prisma.TransactionClient,
  dlc: { gameId: string; name: string; type: DLCType; description?: string | null; coverUrl?: string | null }
) {
  const slug = slugify(dlc.name);
  if (!slug) throw new Error(`DLC name "${dlc.name}" has no letters or digits to make a slug from`);
  return db.dLC.upsert({ where: { gameId_slug: { gameId: dlc.gameId, slug } }, create: { ...dlc, slug }, update: {} });
}
