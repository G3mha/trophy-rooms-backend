/**
 * Helpers shared by the scripts/verify-*.ts checks. They write fixtures and
 * empty tables, so importing this refuses any DATABASE_URL that isn't on this
 * machine. Pass the local URL in the command:
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   npx tsx scripts/verify-<name>.ts
 */

import assert from "node:assert/strict";
import type { User } from "@prisma/client";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function requireLocalDatabase(): void {
  let host = "";
  try {
    host = new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    // not a URL, refused below
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      "Set DATABASE_URL to a disposable database on localhost. Verify scripts write fixtures and empty tables."
    );
  }
}

requireLocalDatabase();

// context.ts resolves SUPABASE_URL and SUPABASE_SECRET_KEY at import. No
// token is verified here.
process.env.SUPABASE_URL ??= "http://127.0.0.1.invalid";
process.env.SUPABASE_SECRET_KEY ??= "unused";

// src/lib/prisma.ts reuses this client. Checks expect some writes to fail, and
// the app client would log each one (and every query under NODE_ENV=development).
const { PrismaClient } = await import("@prisma/client");
(globalThis as { prisma?: unknown }).prisma = new PrismaClient();

const { graphql } = await import("graphql");
const { schema } = await import("../../src/schema/index.js");
export const { prisma } = await import("../../src/lib/prisma.js");

const failures: string[] = [];
let passed = 0;

export function check(name: string, actual: unknown, expected: unknown) {
  try {
    assert.deepStrictEqual(actual, expected);
    passed++;
    console.log(`  PASS ${name}`);
  } catch {
    failures.push(name);
    console.log(`  FAIL ${name}`);
    console.log(`       expected ${JSON.stringify(expected)}`);
    console.log(`       actual   ${JSON.stringify(actual)}`);
  }
}

export async function run<T>(user: User | null, source: string, variables?: Record<string, unknown>) {
  const result = await graphql({
    schema,
    source,
    variableValues: variables,
    contextValue: { prisma, user, authUserId: null },
  });
  if (result.errors?.length) {
    throw new Error(result.errors.map((error) => error.message).join("\n"));
  }
  // graphql-js builds null-prototype objects, which deepStrictEqual rejects
  return JSON.parse(JSON.stringify(result.data)) as T;
}

/** Empties every table but Prisma's migration history. */
export async function resetDatabase() {
  requireLocalDatabase();
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;
  const list = tables.map(({ tablename }) => `"${tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

/** Prints the tally, fails the process if any check failed, and disconnects. */
export async function finish() {
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
  await prisma.$disconnect();
}
