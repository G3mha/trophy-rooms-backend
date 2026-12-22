/**
 * Check the baseline migration on the local database: RLS and no Data API
 * grants on every table, the search setup, and the unique rules the trophy
 * and catalog code relies on.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-baseline.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

// "ok", the Prisma error code (P2002 is a unique violation), or the last line
// of the error message
async function outcome(write: () => Promise<unknown>): Promise<string> {
  try {
    await write();
    return "ok";
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    return code ?? message?.trim().split("\n").at(-1) ?? String(error);
  }
}

async function release(slug: string) {
  const platform = await prisma.platform.create({
    data: { name: `Verify ${slug}`, slug: `verify-${slug}` },
  });
  const edition = await prisma.edition.create({
    data: {
      name: "Standard",
      slug: "standard",
      isDefault: true,
      game: { create: { title: `Verify ${slug}`, slug: `verify-${slug}` } },
    },
  });
  const { id } = await prisma.release.create({ data: { editionId: edition.id, platformId: platform.id } });
  return { releaseId: id, gameId: edition.gameId };
}

try {
  await resetDatabase();

  console.log("Database");

  const unprotected = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND NOT rowsecurity
    ORDER BY tablename
  `;
  check("every public table has RLS enabled", unprotected.map((row) => row.tablename), []);

  const grants = await prisma.$queryRaw<Array<{ grantee: string; table_name: string }>>`
    SELECT DISTINCT grantee, table_name FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
  `;
  check("anon and authenticated hold no privileges on public tables", grants, []);

  const trigram = await prisma.$queryRaw<Array<{ extname: string }>>`
    SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'
  `;
  check("pg_trgm is installed", trigram.length, 1);

  const searchVector = await prisma.$queryRaw<Array<{ is_generated: string }>>`
    SELECT is_generated FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Achievement' AND column_name = 'search_vector'
  `;
  check(
    "Achievement.search_vector is a generated column",
    searchVector.map((column) => column.is_generated),
    ["ALWAYS"]
  );

  console.log("Unique rules");

  check(
    "two users can both have no email",
    await outcome(async () => {
      for (const supabaseId of ["verify-steam-a", "verify-steam-b"]) {
        await prisma.user.create({ data: { profile: { create: { supabaseId } }, email: null } });
      }
    }),
    "ok"
  );

  check(
    "a second trophy for the same user and release is rejected",
    await outcome(async () => {
      const user = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-trophy" } } } });
      const { releaseId } = await release("trophy");
      for (let i = 0; i < 2; i++) {
        const { id: runId } = await prisma.run.create({
          data: { userId: user.id, releaseId, status: "COMPLETED", completedAt: new Date() },
        });
        await prisma.trophy.create({ data: { userId: user.id, releaseId, runId } });
      }
    }),
    "P2002"
  );

  check(
    "a second edition with the same slug in one game is rejected",
    await outcome(async () => {
      const { gameId } = await release("edition");
      await prisma.edition.create({ data: { gameId, name: "Standard", slug: "standard" } });
    }),
    "P2002"
  );
  check(
    "another game can use the same edition slug",
    await outcome(() =>
      prisma.edition.create({
        data: { name: "Standard", slug: "standard", game: { create: { title: "Other", slug: "verify-other" } } },
      })
    ),
    "ok"
  );

  const buyer = await prisma.user.create({ data: { profile: { create: { supabaseId: "verify-buyer" } } } });
  const { releaseId: huntedId } = await release("buylist");
  check(
    "a buylist item with neither a product nor a release is rejected",
    // Prisma has no error code for CHECK violations
    (await outcome(() => prisma.buylistItem.create({ data: { userId: buyer.id } }))).includes(
      "BuylistItem_product_xor_release"
    ),
    true
  );
  check(
    "a buylist item on a release is accepted",
    await outcome(() => prisma.buylistItem.create({ data: { userId: buyer.id, releaseId: huntedId } })),
    "ok"
  );

  console.log("GraphQL");

  check("the schema answers a signed-out me query", await run(null, "{ me { id } }"), { me: null });
} finally {
  await finish();
}
