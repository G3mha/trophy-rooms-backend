import type { PrismaClient } from "@prisma/client";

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
