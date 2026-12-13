import type { PrismaClient } from "@prisma/client";
import { logger } from "./logger.js";

/// Whether this Supabase login also has a Shiny Radar account. Shiny Radar
/// keeps its data in a `shiny_radar` schema that cascades from the login, so
/// deleting the login would delete that data too. Local and test databases
/// have no such schema, which counts as no.
export async function usesShinyRadar(prisma: PrismaClient, supabaseId: string): Promise<boolean> {
  const [table] = await prisma.$queryRaw<{ present: boolean }[]>`
    select to_regclass('shiny_radar.accounts') is not null as present`;
  if (!table?.present) return false;
  const [row] = await prisma.$queryRaw<{ found: boolean }[]>`
    select exists(select 1 from shiny_radar.accounts where user_id = ${supabaseId}::uuid) as found`;
  return row?.found ?? false;
}

/// The address of this login's public Shiny Radar profile, or null when they
/// haven't published one (or the database has no such schema).
export async function shinyRadarProfileUrl(prisma: PrismaClient, supabaseId: string): Promise<string | null> {
  // An optional link must never break a profile, so a failed lookup is no link
  try {
    const [table] = await prisma.$queryRaw<{ present: boolean }[]>`
      select to_regclass('shiny_radar.profiles') is not null as present`;
    if (!table?.present) return null;
    const [row] = await prisma.$queryRaw<{ username: string }[]>`
      select username from shiny_radar.profiles where user_id = ${supabaseId}::uuid`;
    return row ? `https://shinyradar.org/u/${encodeURIComponent(row.username)}` : null;
  } catch (error) {
    logger.warn({ error }, "Couldn’t look up a Shiny Radar profile");
    return null;
  }
}
