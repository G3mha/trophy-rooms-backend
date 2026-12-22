/**
 * Check that deleteMyAccount leaves no user row behind, even when a request
 * with the user's still-valid token races the deletion or arrives while
 * Supabase can't be reached.
 *
 * Runs the real createContext and mutation. fetch is stubbed to play
 * Supabase: it serves a test signing key for tokens and answers the admin
 * lookup and delete calls. A racing request is fired from inside the delete
 * call, after the first pass removed the row but before the identity is gone.
 *
 * Needs the disposable trophy_test database (see scripts/lib/verify.ts for
 * the recipe):
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-account-deletion.ts
 *
 * Exits non-zero if any check fails. Fixtures are deleted afterwards, so it
 * can be rerun against the same database.
 */

import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { AchievementSetType, AchievementSetVisibility, PlayMethod, ProductFormat, Region, RunStatus, ShowcaseList } from "@prisma/client";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl || !LOCAL_HOSTS.has(new URL(databaseUrl).hostname) || !new URL(databaseUrl).pathname.endsWith("_test")) {
  console.error(
    "Set DATABASE_URL to a disposable database on localhost whose name ends in _test (trophy_test). This script creates and deletes users."
  );
  process.exit(1);
}

const SUPABASE_URL = "https://verify.supabase.invalid";
process.env.NODE_ENV = "production";
process.env.SUPABASE_URL = SUPABASE_URL;
process.env.SUPABASE_SECRET_KEY = "test-secret";

const SUPABASE_ID = "00000000-0000-4000-8000-00000000d1e7";
const EMAIL = "verify-account-deletion@example.invalid";

// Fake Supabase: the identities that exist, a hook run when one is deleted
// (before it's gone), and whether its admin API is down.
const identities = new Set([SUPABASE_ID]);
let beforeIdentityDeleted: () => Promise<void> = async () => {};
let adminApiDown = false;
// Calls to the global sign-out, and whether it fails.
const logoutCalls: { search: string; apikey: string | null; authorization: string | null }[] = [];
let logoutFails = false;

const { publicKey, privateKey } = await generateKeyPair("ES256");
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "ES256" }] };

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname.endsWith("/.well-known/jwks.json")) return Response.json(jwks);

  if (url.pathname === "/auth/v1/logout") {
    logoutCalls.push({
      search: url.search,
      apikey: new Headers(init?.headers).get("apikey"),
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return new Response(null, { status: logoutFails ? 500 : 204 });
  }

  const id = url.pathname.match(/\/auth\/v1\/admin\/users\/(.+)$/)?.[1];
  if (!id) throw new Error(`Unexpected fetch: ${url}`);
  if (adminApiDown) throw new TypeError("fetch failed");
  if (init?.method === "DELETE") {
    await beforeIdentityDeleted();
    identities.delete(id);
    return new Response(null, { status: 200 });
  }
  return new Response(null, { status: identities.has(id) ? 200 : 404 });
};

const { graphql } = await import("graphql");
const { schema } = await import("../src/schema/index.js");
const { prisma } = await import("../src/lib/prisma.js");
const { createContext } = await import("../src/context.js");
const { storage } = await import("../src/lib/supabase.js");

// The avatars bucket holds the user's picture. Their product folder holds its
// saved box art and an upload never saved.
const PICTURE = `${SUPABASE_ID}/me.webp`;
storage.listFolder = async (bucket, folder) => {
  if (bucket === "avatars") return folder === SUPABASE_ID ? [PICTURE] : [];
  return productFolder && folder === productFolder ? ["front.jpg", "back.jpg", "stray.jpg"].map((file) => `${folder}/${file}`) : [];
};
let productFolder = "";
const deletedObjects: { bucket: string; paths: string[] }[] = [];
storage.deleteObjects = async (bucket, paths) => {
  deletedObjects.push({ bucket, paths });
  return true;
};

// Each jti makes a different token for the same user.
const tokenFor = (jti: string) =>
  new SignJWT({ email: EMAIL })
    .setProtectedHeader({ alg: "ES256", kid: "test" })
    .setSubject(SUPABASE_ID)
    .setIssuer(`${SUPABASE_URL}/auth/v1`)
    .setJti(jti)
    .setExpirationTime("1h")
    .sign(privateKey);
const token = await tokenFor("first");

const requestWith = (bearer: string) =>
  createContext(new Request("http://localhost/graphql", { headers: { authorization: `Bearer ${bearer}` } }));
const authenticatedRequest = () => requestWith(token);
const userRows = () => prisma.user.count({ where: { supabaseId: SUPABASE_ID } });
const profile = () => prisma.sharedProfile.findUnique({ where: { supabaseId: SUPABASE_ID }, select: { name: true, bio: true } });
const deletedPictures = () => deletedObjects.filter((call) => call.bucket === "avatars").flatMap((call) => call.paths);

const SLUG = "verify-account-deletion";
const OTHER_SUPABASE_ID = "00000000-0000-4000-8000-00000000d1e8";

async function cleanUp() {
  await prisma.user.deleteMany({ where: { supabaseId: { in: [SUPABASE_ID, OTHER_SUPABASE_ID] } } });
  await prisma.sharedProfile.deleteMany({ where: { supabaseId: { in: [SUPABASE_ID, OTHER_SUPABASE_ID] } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: SLUG } } });
  await prisma.achievementSet.deleteMany({ where: { title: { startsWith: SLUG } } });
  await prisma.game.deleteMany({ where: { slug: SLUG } });
  await prisma.platform.deleteMany({ where: { slug: SLUG } });
}

try {
  await cleanUp();

  // A first sign-in while Supabase can't confirm the identity creates nothing.
  adminApiDown = true;
  assert.equal((await authenticatedRequest()).user, null, "an unconfirmed sign-in is signed out");
  assert.equal(await userRows(), 0, "an unconfirmed sign-in leaves no row behind");
  assert.equal(await profile(), null, "nor a shared profile");
  // Someone from Shiny Radar has a profile already, and an outage mustn't cost them it
  await prisma.sharedProfile.create({ data: { supabaseId: SUPABASE_ID, name: "Ash", bio: "Hunting" } });
  assert.equal((await authenticatedRequest()).user, null, "an unconfirmed sign-in with a profile is signed out too");
  assert.deepEqual([await userRows(), await profile()], [0, { name: "Ash", bio: "Hunting" }], "and keeps the profile it came with");
  adminApiDown = false;

  // First sign-in creates the row.
  const ctx = await authenticatedRequest();
  assert.ok(ctx.user, "first sign-in creates the user");
  assert.deepEqual(await profile(), { name: "Ash", bio: "Hunting" }, "on the profile they already have");

  // One of everything personal, on a shared catalog game
  const userId = ctx.user.id;
  const game = await prisma.game.create({ data: { title: SLUG, slug: SLUG, searchTitle: SLUG } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true } });
  const platform = await prisma.platform.create({ data: { name: SLUG, slug: SLUG } });
  const release = await prisma.release.create({ data: { editionId: edition.id, platformId: platform.id } });
  const product = await prisma.product.create({
    data: {
      name: `${SLUG} disc`,
      platformId: platform.id,
      format: ProductFormat.DISC,
      region: Region.NORTH_AMERICA,
      createdByUserId: userId,
      releases: { connect: { id: release.id } },
    },
  });
  productFolder = product.id;
  await prisma.product.update({
    where: { id: product.id },
    data: { frontImagePath: `${product.id}/front.jpg`, backImagePath: `${product.id}/back.jpg` },
  });
  const makeSet = (title: string, type: AchievementSetType, visibility: AchievementSetVisibility) =>
    prisma.achievementSet.create({
      data: {
        title: `${SLUG} ${title}`,
        type,
        visibility,
        gameId: game.id,
        createdByUserId: userId,
        releases: { connect: { id: release.id } },
        achievements: { create: { title: `${title} achievement` } },
      },
      include: { achievements: true },
    });
  const customSet = await makeSet("private custom", AchievementSetType.CUSTOM, AchievementSetVisibility.PRIVATE);
  const publicSet = await makeSet("public custom", AchievementSetType.CUSTOM, AchievementSetVisibility.PUBLIC);
  const catalogSet = await makeSet("catalog", AchievementSetType.OFFICIAL, AchievementSetVisibility.PUBLIC);

  // Someone else's run that lacks only the user's public list, so it can't
  // complete until that list is gone
  const other = await prisma.user.create({ data: { profile: { create: { supabaseId: OTHER_SUPABASE_ID } } } });
  const otherRun = await prisma.run.create({
    data: {
      userId: other.id,
      releaseId: release.id,
      status: RunStatus.PLAYING,
      achievements: { create: { achievementId: catalogSet.achievements[0].id } },
    },
  });

  const copy = await prisma.copy.create({ data: { userId, productId: product.id } });
  const run = await prisma.run.create({
    data: {
      userId,
      releaseId: release.id,
      copyId: copy.id,
      status: RunStatus.PLAYING,
      method: PlayMethod.NATIVE,
      notes: "mine",
      achievements: { create: { achievementId: customSet.achievements[0].id } },
      playSessions: { create: { playedOn: new Date(), minutes: 30 } },
    },
  });
  await prisma.trophy.create({ data: { userId, releaseId: release.id, runId: run.id } });
  await prisma.buylistItem.create({ data: { userId, releaseId: release.id } });
  await prisma.sellListItem.create({ data: { userId, copyId: copy.id } });
  await prisma.sharedProfileLink.create({ data: { supabaseId: SUPABASE_ID, network: "X", handle: "verify" } });
  await prisma.profileShowcaseEntry.create({ data: { userId, list: ShowcaseList.ALL_TIME, gameId: game.id, position: 0 } });

  // A request lands after the first pass removed the row but before the
  // identity is gone, so it recreates the row.
  let racedRows = -1;
  beforeIdentityDeleted = async () => {
    await authenticatedRequest();
    racedRows = await userRows();
  };

  const result = await graphql({
    schema,
    source: "mutation { deleteMyAccount { success error { message } } }",
    contextValue: ctx,
  });
  assert.deepEqual(result.errors, undefined);
  assert.equal(
    (result.data as { deleteMyAccount: { success: boolean } }).deleteMyAccount.success,
    true,
    `the mutation succeeds: ${JSON.stringify(result.data)}`
  );
  assert.equal(racedRows, 1, "the racing request recreated the row (the race really happened)");
  assert.equal(await userRows(), 0, "the second pass removes the recreated row");
  assert.equal(identities.has(SUPABASE_ID), false, "the identity is deleted");
  assert.equal(await prisma.achievementSet.count({ where: { id: customSet.id } }), 0, "the user's private custom list is deleted");
  assert.equal(
    (await prisma.achievementSet.findUnique({ where: { id: catalogSet.id } }))?.createdByUserId,
    null,
    "a catalog set the user created stays, without its creator"
  );
  assert.equal(
    (await prisma.product.findUnique({ where: { id: product.id } }))?.createdByUserId,
    null,
    "a product the user created stays, without its creator"
  );
  assert.equal(await prisma.achievementSet.count({ where: { id: publicSet.id } }), 0, "a public custom list is deleted too");
  const settled = await prisma.run.findUnique({ where: { id: otherRun.id } });
  assert.ok(settled?.completedAt, "another user's run that only lacked the deleted public list completes");
  assert.equal(await prisma.trophy.count({ where: { userId: other.id, releaseId: release.id } }), 1, "and earns its trophy");
  const keptProduct = await prisma.product.findUnique({ where: { id: product.id } });
  assert.equal(keptProduct?.frontImagePath ?? keptProduct?.backImagePath ?? null, null, "the product's image paths are cleared");
  assert.deepEqual(
    deletedObjects.filter((call) => call.bucket === "product-images").flatMap((call) => call.paths).sort(),
    [`${product.id}/back.jpg`, `${product.id}/front.jpg`, `${product.id}/stray.jpg`],
    "the saved box art and an unsaved upload in the product's folder are deleted"
  );
  assert.ok(await prisma.release.findUnique({ where: { id: release.id } }), "the release stays");
  const personal = await Promise.all([
    prisma.copy.count({ where: { id: copy.id } }),
    prisma.run.count({ where: { id: run.id } }),
    prisma.runAchievement.count({ where: { runId: run.id } }),
    prisma.playSession.count({ where: { runId: run.id } }),
    prisma.trophy.count({ where: { runId: run.id } }),
    prisma.buylistItem.count({ where: { releaseId: release.id } }),
    prisma.sellListItem.count({ where: { copyId: copy.id } }),
    prisma.sharedProfile.count({ where: { supabaseId: SUPABASE_ID } }),
    prisma.sharedProfileLink.count({ where: { supabaseId: SUPABASE_ID } }),
    prisma.profileShowcaseEntry.count({ where: { userId } }),
  ]);
  assert.deepEqual(personal, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "every personal row is gone");
  assert.ok(deletedPictures().includes(PICTURE), "and so is their picture");

  // The token is still valid after the deletion.
  const afterwards = await authenticatedRequest();
  assert.equal(afterwards.user, null, "a later request is treated as signed out");
  assert.equal(await userRows(), 0, "a later request leaves no row behind");

  // The same holds while Supabase can't be reached to confirm it's gone.
  adminApiDown = true;
  assert.equal((await authenticatedRequest()).user, null, "a request during an outage is signed out");
  assert.equal(await userRows(), 0, "a request during an outage leaves no row behind");

  // The restore makes a User row with only the Supabase id, like `other` above. A sign-in fills its missing email
  // and name from the verified token, and never overwrites one that's set
  const signIn = async (claims: Record<string, unknown>) => {
    const otherToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", kid: "test" })
      .setSubject(OTHER_SUPABASE_ID)
      .setIssuer(`${SUPABASE_URL}/auth/v1`)
      .setExpirationTime("1h")
      .sign(privateKey);
    const { user } = await createContext(new Request("http://localhost/graphql", { headers: { authorization: `Bearer ${otherToken}` } }));
    const shared = await prisma.sharedProfile.findUnique({ where: { supabaseId: OTHER_SUPABASE_ID } });
    return [user?.id, user?.email, shared?.name];
  };
  const OTHER_EMAIL = "verify-account-deletion-other@example.invalid";
  assert.deepEqual(await signIn({ email: OTHER_EMAIL, user_metadata: { full_name: "Owner" } }), [other.id, OTHER_EMAIL, "Owner"], "a sign-in fills a restored row's email and name");
  assert.deepEqual(
    await signIn({ email: "someone-else@example.invalid", user_metadata: { full_name: "Someone Else" } }),
    [other.id, OTHER_EMAIL, "Owner"],
    "a later sign-in never overwrites them"
  );
  await prisma.sharedProfile.update({ where: { supabaseId: OTHER_SUPABASE_ID }, data: { name: null } });
  assert.deepEqual(
    await signIn({ email: OTHER_EMAIL, user_metadata: { full_name: "Owner" } }),
    [other.id, OTHER_EMAIL, null],
    "a name the user cleared stays cleared"
  );

  // Shiny Radar shares the login. Everything above ran without its schema,
  // which is how local and test databases are. Now add a minimal one.
  adminApiDown = false;
  await prisma.$executeRawUnsafe("create schema shiny_radar");
  await prisma.$executeRawUnsafe("create table shiny_radar.accounts (user_id uuid primary key)");
  const deleteAs = async (bearer: string) => {
    const context = await requestWith(bearer);
    assert.ok(context.user, "the sign-in creates the user row");
    const answer = await graphql({
      schema,
      source: "mutation { deleteMyAccount { success error { code message } } }",
      contextValue: context,
    });
    assert.deepEqual(answer.errors, undefined);
    return JSON.parse(JSON.stringify((answer.data as { deleteMyAccount: unknown }).deleteMyAccount));
  };

  // (a) Someone who uses Shiny Radar keeps their login, but is signed out everywhere.
  identities.add(SUPABASE_ID);
  await prisma.$executeRawUnsafe(`insert into shiny_radar.accounts (user_id) values ('${SUPABASE_ID}')`);
  const tokenA = await tokenFor("a");
  await requestWith(tokenA);
  await prisma.sharedProfile.update({ where: { supabaseId: SUPABASE_ID }, data: { name: "Ash", bio: "Hunting" } });
  deletedObjects.length = 0;
  assert.deepEqual(await deleteAs(tokenA), { success: true, error: null }, "a Shiny Radar user's deletion succeeds");
  assert.equal(identities.has(SUPABASE_ID), true, "their login stays");
  assert.equal(logoutCalls.length, 1, "other devices are signed out once");
  assert.deepEqual(
    logoutCalls[0],
    { search: "?scope=global", apikey: "test-secret", authorization: `Bearer ${tokenA}` },
    "with a global scope and this request's own token"
  );
  assert.equal(await userRows(), 0, "no Trophy Rooms row is left");
  assert.deepEqual([await profile(), deletedPictures()], [{ name: "Ash", bio: "Hunting" }, []], "the profile and picture stay for Shiny Radar");

  // (b) When the sign-out fails, the person is told, and the login still stays.
  logoutFails = true;
  assert.deepEqual(
    await deleteAs(await tokenFor("b")),
    {
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Your Trophy Rooms data was removed, but your other devices couldn’t be signed out. Try again in a moment.",
      },
    },
    "a failed sign-out is reported"
  );
  assert.equal(logoutCalls.length, 2, "the sign-out was tried");
  assert.equal(await userRows(), 0, "no row is left after a failed sign-out");
  assert.equal(identities.has(SUPABASE_ID), true, "the login still stays");
  logoutFails = false;

  // (c) The table exists but this person isn't in it: the login goes as before.
  await prisma.$executeRawUnsafe("delete from shiny_radar.accounts where user_id is not null");
  assert.deepEqual(await deleteAs(await tokenFor("c")), { success: true, error: null }, "a Trophy Rooms only deletion succeeds");
  assert.equal(identities.has(SUPABASE_ID), false, "their login is deleted");
  assert.equal(logoutCalls.length, 2, "and nobody is signed out");
  assert.equal(await userRows(), 0, "no row is left");
  assert.deepEqual([await profile(), deletedPictures()], [null, [PICTURE]], "and the profile and picture go with it");

  console.log("verify-account-deletion: all checks passed");
} finally {
  await prisma.$executeRawUnsafe("drop schema if exists shiny_radar cascade");
  await cleanUp();
  await prisma.$disconnect();
}
