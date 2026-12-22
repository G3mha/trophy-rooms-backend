/**
 * Check the profile Trophy Rooms and Shiny Radar share: that migration
 * 11_shared_profile copies what people had, and what /shared-profile answers
 * and refuses. Runs the real server and GraphQL schema. fetch and storage are
 * stubbed to play Supabase, and a throwaway shiny_radar schema plays the other app.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-shared-profile.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

process.env.SUPABASE_URL = "https://verify.supabase.invalid";
process.env.SUPABASE_SECRET_KEY = "test-secret";
const { check, finish, prisma, resetDatabase, run } = await import("./lib/verify.js");
const { storage } = await import("../src/lib/supabase.js");
const { yoga } = await import("../src/server.js");

const ASH = "00000000-0000-4000-8000-0000000000a1"; // only uses Shiny Radar
const MISTY = "00000000-0000-4000-8000-0000000000b2"; // has a Trophy Rooms account
const GONE = "00000000-0000-4000-8000-0000000000c3"; // a login that was deleted

const { publicKey, privateKey } = await generateKeyPair("ES256");
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "ES256" }] };
const logins = new Set([ASH, MISTY]);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  if (url.pathname.endsWith("/.well-known/jwks.json")) return Response.json(jwks);
  const id = url.pathname.match(/\/auth\/v1\/admin\/users\/(.+)$/)?.[1];
  if (id) return new Response(null, { status: logins.has(id) ? 200 : 404 });
  const signed = url.pathname.match(/\/object\/sign\/avatars\/(.+)$/)?.[1];
  if (signed) return Response.json({ signedURL: `/object/sign/avatars/${signed}?token=t` });
  throw new Error(`Unexpected fetch: ${url}`);
};
let files: string[] = [];
let storageDown = false;
storage.listFolder = async (_bucket, folder) => files.filter((file) => file.startsWith(`${folder}/`));
storage.deleteObjects = async (_bucket, paths) => {
  if (!storageDown) files = files.filter((file) => !paths.includes(file));
  return !storageDown;
};

const server = createServer(yoga);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/shared-profile`;

async function call(method: string, who: string | null, body?: unknown, path = "") {
  const token =
    who &&
    (await new SignJWT({ email: `${who}@example.invalid`, user_metadata: { full_name: "Real Name" } })
      .setProtectedHeader({ alg: "ES256", kid: "test" })
      .setSubject(who)
      .setIssuer(`${process.env.SUPABASE_URL}/auth/v1`)
      .setExpirationTime("1h")
      .sign(privateKey));
  const response = await realFetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  return [response.status, await response.json()] as [number, Record<string, unknown>];
}
const picture = (file: string) => `https://verify.supabase.invalid/storage/v1/object/sign/avatars/${file}?token=t`;

try {
  await prisma.$executeRawUnsafe("drop schema if exists shiny_radar cascade");
  await resetDatabase();

  console.log("the migration");
  {
    // The two copies in the migration itself, run against rows written the old way
    const sql = readFileSync(new URL("../prisma/migrations/11_shared_profile/migration.sql", import.meta.url), "utf8");
    const copies = sql.match(/INSERT INTO[\s\S]*?;/g) ?? [];
    const old = await prisma.user.create({
      data: { profile: { create: { supabaseId: MISTY } }, legacyName: "Misty", legacyBio: "Water", legacyAvatarPath: `${MISTY}/a.webp` },
    });
    await prisma.userSocialLink.create({ data: { userId: old.id, network: "TWITCH", handle: "misty" } });
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`ALTER TABLE "User" DROP CONSTRAINT "User_supabaseId_fkey"`),
      prisma.sharedProfile.deleteMany({ where: { supabaseId: MISTY } }),
      ...copies.map((copy) => prisma.$executeRawUnsafe(copy)),
      prisma.$executeRawUnsafe(
        `ALTER TABLE "User" ADD CONSTRAINT "User_supabaseId_fkey" FOREIGN KEY ("supabaseId") REFERENCES "SharedProfile"("supabaseId") ON DELETE RESTRICT ON UPDATE CASCADE`
      ),
    ]);
    check("it copies profiles and links", copies.length, 2);
    check(
      "the app shows what people had",
      await run(null, `query($id: ID!) { user(id: $id) { name bio avatarUrl socialLinks { network handle } } }`, { id: old.id }),
      { user: { name: "Misty", bio: "Water", avatarUrl: picture(`${MISTY}/a.webp`), socialLinks: [{ network: "TWITCH", handle: "misty" }] } }
    );
  }

  console.log("a login that only uses Shiny Radar");
  const start = { name: "Real Name", bio: null, avatarUrl: null, socialLinks: [] };
  check("starts with its sign-in name", await call("GET", ASH), [200, start]);
  check("and reading creates nothing", await prisma.sharedProfile.count({ where: { supabaseId: ASH } }), 0);
  check("a first save keeps the sign-in name", await call("PATCH", ASH, { bio: " Hunting " }), [200, { ...start, bio: "Hunting" }]);
  check("and never makes a Trophy Rooms account", await prisma.user.count({ where: { supabaseId: ASH } }), 0);
  check(
    "handles are cleaned and sorted",
    (await call("PATCH", ASH, { socialLinks: [{ network: "TWITCH", handle: "@ash" }, { network: "DISCORD", handle: "ash" }, { network: "X", handle: " " }] }))[1].socialLinks,
    [{ network: "TWITCH", handle: "ash" }, { network: "DISCORD", handle: "ash" }]
  );
  check("leaving them out keeps them", ((await call("PATCH", ASH, { name: null }))[1].socialLinks as unknown[]).length, 2);
  check("a cleared name stays cleared", (await call("GET", ASH))[1].name, null);

  console.log("the picture");
  files = [`${ASH}/old.webp`, `${ASH}/new.webp`];
  check("saving one answers its address", (await call("PATCH", ASH, { avatarPath: `${ASH}/new.webp` }))[1].avatarUrl, picture(`${ASH}/new.webp`));
  check("and deletes the old file", files, [`${ASH}/new.webp`]);
  check("someone else's file is refused", await call("PATCH", ASH, { avatarPath: `${MISTY}/a.webp` }), [400, { message: "That picture isn’t one you uploaded.", field: "avatarPath" }]);
  check("a refused handle deletes no picture", [(await call("PATCH", ASH, { avatarPath: null, socialLinks: [{ network: "X", handle: "<script>" }] }))[0], files], [400, [`${ASH}/new.webp`]]);

  console.log("what it refuses");
  check("signed out", (await call("GET", null))[0], 401);
  check("a long name", await call("PATCH", ASH, { name: "a".repeat(51) }), [400, { message: "Name can be at most 50 characters.", field: "name" }]);
  check("a rude bio", [(await call("PATCH", ASH, { bio: "what the fuck" }))[1].field, (await call("GET", ASH))[1].bio], ["bio", "Hunting"]);
  check("a body that isn't a profile", [(await call("PATCH", ASH, "nope"))[0], (await call("PATCH", ASH, { bio: 3 }))[0], (await call("PATCH", ASH, { socialLinks: [{ network: "MYSPACE", handle: "a" }] }))[0]], [400, 400, 400]);
  check("another method", (await call("PUT", ASH, {}))[0], 405);
  check("a save from a login that's gone leaves nothing", [(await call("PATCH", GONE, { bio: "back" }))[0], await prisma.sharedProfile.count({ where: { supabaseId: GONE } })], [503, 0]);

  console.log("what anyone can see");
  check("nothing until a page is public", (await call("GET", null, undefined, `/${ASH}`))[0], 404);
  await prisma.$executeRawUnsafe("create schema shiny_radar");
  await prisma.$executeRawUnsafe("create table shiny_radar.accounts (user_id uuid primary key)");
  await prisma.$executeRawUnsafe("create table shiny_radar.profiles (user_id uuid primary key, username text unique)");
  await prisma.$executeRawUnsafe(`insert into shiny_radar.profiles values ('${ASH}', 'ash_ketchum')`);
  check("then the bio and picture, never the name", await call("GET", null, undefined, `/${ASH}`), [200, { bio: "Hunting", avatarUrl: picture(`${ASH}/new.webp`) }]);
  check("a Trophy Rooms account is public already", (await call("GET", null, undefined, `/${MISTY}`))[1].bio, "Water");
  await prisma.user.update({ where: { supabaseId: MISTY }, data: { suspendedAt: new Date() } });
  check("unless it's suspended", (await call("GET", null, undefined, `/${MISTY}`))[0], 404);
  check("which also stops changes", await call("PATCH", MISTY, { bio: "x" }), [403, { message: "Your account is suspended.", field: null }]);
  check("an id that isn't one", (await call("GET", null, undefined, "/nope"))[0], 404);

  console.log("both apps, one profile");
  await prisma.user.update({ where: { supabaseId: MISTY }, data: { suspendedAt: null } });
  await call("PATCH", MISTY, { bio: "From Shiny Radar" });
  const misty = await prisma.user.findUniqueOrThrow({ where: { supabaseId: MISTY } });
  const SAVE = `mutation($input: UpdateMyProfileInput!) { updateMyProfile(input: $input) { success user { name bio } } }`;
  check("Trophy Rooms sees it and changes it", await run(misty, SAVE, { input: { name: "Misty W" } }), {
    updateMyProfile: { success: true, user: { name: "Misty W", bio: "From Shiny Radar" } },
  });
  check("and Shiny Radar sees that", (await call("GET", MISTY))[1].name, "Misty W");

  console.log("deleting from Shiny Radar");
  files.push(`${MISTY}/a.webp`);
  check("keeps a profile Trophy Rooms uses", [await call("DELETE", MISTY), files.length], [[200, { deleted: false }], 2]);
  storageDown = true;
  check("a picture that won't delete stops it", [(await call("DELETE", ASH))[0], await prisma.sharedProfile.count({ where: { supabaseId: ASH } })], [503, 1]);
  storageDown = false;
  check("otherwise the profile and picture go", [await call("DELETE", ASH), files, await prisma.sharedProfileLink.count({ where: { supabaseId: ASH } })], [[200, { deleted: true }], [`${MISTY}/a.webp`], 0]);

  console.log("from the browser");
  const preflight = await realFetch(base, {
    method: "OPTIONS",
    headers: { origin: "https://shinyradar.org", "access-control-request-method": "PATCH", "access-control-request-headers": "authorization,content-type" },
  });
  check("Shiny Radar may PATCH and DELETE", [preflight.headers.get("access-control-allow-origin"), /PATCH.*DELETE/.test(preflight.headers.get("access-control-allow-methods") ?? "")], ["https://shinyradar.org", true]);
  const stranger = await realFetch(base, { headers: { origin: "https://shinyradar.org.evil.example" } });
  check("a lookalike site may not", stranger.headers.get("access-control-allow-origin") === "https://shinyradar.org.evil.example", false);
} finally {
  await prisma.$executeRawUnsafe("drop schema if exists shiny_radar cascade");
  server.close();
}
await finish();
