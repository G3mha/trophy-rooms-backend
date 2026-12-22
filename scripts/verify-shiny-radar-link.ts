/**
 * Check the Shiny Radar link: the setting is saved through updateMyProfile,
 * only its owner can read it, and shinyRadarUrl is set only when the switch
 * is on and shiny_radar.profiles has a row for the login. Builds a throwaway
 * shiny_radar schema, as verify-account-deletion.ts does.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-shiny-radar-link.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

const SUPABASE_ID = "00000000-0000-4000-8000-0000000051a1";
const PROFILE = `query($id: ID!) { user(id: $id) { shinyRadarUrl linkShinyRadar } }`;
const SET = `mutation($on: Boolean) { updateMyProfile(input: { linkShinyRadar: $on }) { success user { linkShinyRadar } } }`;

try {
  await resetDatabase();
  const me = await prisma.user.create({ data: { profile: { create: { supabaseId: SUPABASE_ID } } } });
  const viewer = await prisma.user.create({ data: { profile: { create: { supabaseId: "00000000-0000-4000-8000-0000000051a2" } } } });
  const urlSeenBy = async (who: typeof me | null) =>
    ((await run(who, PROFILE, { id: me.id })) as { user: { shinyRadarUrl: string | null } }).user.shinyRadarUrl;

  // A database with no shiny_radar schema, like local and test ones
  check("off by default", ((await run(me, PROFILE, { id: me.id })) as { user: { linkShinyRadar: boolean } }).user.linkShinyRadar, false);
  check("on, but no schema: no link", await (async () => {
    await run(me, SET, { on: true });
    return urlSeenBy(null);
  })(), null);

  await prisma.$executeRawUnsafe("create schema shiny_radar");
  await prisma.$executeRawUnsafe("create table shiny_radar.profiles (user_id uuid primary key, username text unique)");

  check("on, schema but no profile row: no link", await urlSeenBy(null), null);

  await prisma.$executeRawUnsafe(`insert into shiny_radar.profiles values ('${SUPABASE_ID}', 'ash_ketchum')`);
  check("on with a profile row: the link, for a signed-out visitor", await urlSeenBy(null), "https://shinyradar.org/u/ash_ketchum");
  check("and for another signed-in person", await urlSeenBy(viewer), "https://shinyradar.org/u/ash_ketchum");

  check("a null leaves the switch alone", (await run(me, SET, { on: null })) as unknown, {
    updateMyProfile: { success: true, user: { linkShinyRadar: true } },
  });

  await run(me, SET, { on: false });
  check("off with a profile row: no link", await urlSeenBy(null), null);

  await run(me, SET, { on: true });
  const seen = (await run(viewer, PROFILE, { id: me.id })) as { user: { linkShinyRadar: boolean } };
  check("someone else can't read the switch", seen.user.linkShinyRadar, false);

  await prisma.$executeRawUnsafe("delete from shiny_radar.profiles");
  check("profile unpublished: no link", await urlSeenBy(null), null);

  // A table that can't be read (here, a renamed column) is no link, not an error
  await prisma.$executeRawUnsafe(`insert into shiny_radar.profiles values ('${SUPABASE_ID}', 'ash_ketchum')`);
  await prisma.$executeRawUnsafe("alter table shiny_radar.profiles rename column username to handle");
  check("lookup fails: no link, and the profile still loads", await urlSeenBy(null), null);
} finally {
  await prisma.$executeRawUnsafe("drop schema if exists shiny_radar cascade");
}
await finish();
