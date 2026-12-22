/**
 * Check moderation: blocks and the people a viewer can't see (blocked either
 * way, or suspended unless the viewer is an admin) across profiles, runs,
 * trophies, buylists, the activity feeds, the leaderboards and product credit.
 * Each section empties the database and builds its own fixtures, so sections
 * don't depend on each other.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-moderation.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, Region, RunStatus, UserRole, type User } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

const { storage } = await import("../src/lib/supabase.js");

// What the buckets hold, and every delete call
let bucketFiles: string[] = [];
storage.listFolder = async (_bucket, folder) => bucketFiles.filter((path) => path.startsWith(`${folder}/`));
storage.deleteObjects = async (_bucket, paths) => {
  bucketFiles = bucketFiles.filter((path) => !paths.includes(path));
  return true;
};

const HOUR = 60 * 60 * 1000;

// Four people, one game with one release. ana, ben and cai each finished it
// (a tick an hour before the trophy, so fastestCompletions counts it) and
// have it on their buylist.
async function fixtures() {
  const game = await prisma.game.create({ data: { title: "Zelda", slug: "zelda", searchTitle: "zelda" } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true } });
  const platform = await prisma.platform.create({ data: { name: "GameCube", slug: "gamecube" } });
  const release = await prisma.release.create({ data: { editionId: edition.id, platformId: platform.id } });
  const set = await prisma.achievementSet.create({
    data: { gameId: game.id, title: "Trophies", releases: { connect: { id: release.id } }, achievements: { create: { title: "Done" } } },
    include: { achievements: true },
  });
  const user = (supabaseId: string, role: UserRole = UserRole.USER) => prisma.user.create({ data: { profile: { create: { supabaseId, name: supabaseId } }, role } });
  const [ana, ben, cai, admin] = [await user("ana"), await user("ben"), await user("cai"), await user("admin", UserRole.ADMIN)];
  for (const person of [ana, ben, cai]) {
    const earnedAt = new Date();
    const finished = await prisma.run.create({
      data: {
        userId: person.id,
        releaseId: release.id,
        status: RunStatus.COMPLETED,
        completedAt: earnedAt,
        achievements: { create: { achievementId: set.achievements[0].id, earnedAt: new Date(earnedAt.getTime() - HOUR) } },
      },
    });
    await prisma.trophy.create({ data: { userId: person.id, releaseId: release.id, runId: finished.id, earnedAt } });
    await prisma.buylistItem.create({ data: { userId: person.id, releaseId: release.id } });
  }
  return { ana, ben, cai, admin, game, platform, release };
}

type Result = { success: boolean; error: { code: string } | null };
const RESULT = "success error { code }";
const BLOCK = `mutation($id: ID!) { blockUser(userId: $id) { ${RESULT} } }`;
const UNBLOCK = `mutation($id: ID!) { unblockUser(userId: $id) { ${RESULT} } }`;
const mutate = async (user: User, source: string, id: string) =>
  Object.values(await run<Record<string, Result>>(user, source, { id }))[0];
const code = (result: Result) => (result.success ? "OK" : result.error?.code);

type Profile = { id: string; isBlockedByMe: boolean } | null;
const profile = async (viewer: User, id: string) =>
  (await run<{ user: Profile }>(viewer, `query($id: ID!) { user(id: $id) { id isBlockedByMe } }`, { id })).user;

// Everything of `owner` a viewer can reach through their id
async function contentOf(viewer: User, owner: string) {
  const data = await run<{
    userRuns: { id: string }[];
    userTrophies: { totalCount: number; edges: unknown[] };
    userBuylist: { id: string }[];
  }>(
    viewer,
    `query($id: ID!) {
      userRuns(userId: $id) { id }
      userTrophies(userId: $id) { totalCount edges { node { id } } }
      userBuylist(userId: $id) { id }
    }`,
    { id: owner }
  );
  return { runs: data.userRuns.length, trophies: [data.userTrophies.totalCount, data.userTrophies.edges.length], buylist: data.userBuylist.length };
}

// The ids of everyone a viewer sees on each board, feed and holder list
async function publicLists(viewer: User, gameId: string, releaseId: string) {
  const data = await run<Record<string, { userId: string }[]> & {
    game: { trophyHolders: { user: { id: string } }[] };
    release: { trophies: { user: { id: string } }[] };
  }>(
    viewer,
    `query($gameId: ID!, $releaseId: ID!) {
      leaderboardByTrophies { userId }
      leaderboardByAchievements { userId }
      leaderboardByGamesPlayed { userId }
      fastestCompletions { userId }
      recentTrophyActivity { userId }
      recentRunActivity { userId }
      activityFeed { userId }
      game(id: $gameId) { trophyHolders { user { id } } }
      release(id: $releaseId) { trophies { user { id } } }
    }`,
    { gameId, releaseId }
  );
  const { game, release, ...rest } = data;
  return {
    ...Object.fromEntries(Object.entries(rest).map(([name, rows]) => [name, rows.map((row) => row.userId)])),
    trophyHolders: game.trophyHolders.map((trophy) => trophy.user.id),
    releaseTrophies: release.trophies.map((trophy) => trophy.user.id),
  };
}

{
  console.log("blocks and visibility");
  await resetDatabase();
  const { ana, ben, cai, admin, game, platform, release } = await fixtures();

  check("blocking someone works", await mutate(ana, BLOCK, ben.id), { success: true, error: null });
  check("blocking them again still works", await mutate(ana, BLOCK, ben.id), { success: true, error: null });
  check("blocking yourself fails", code(await mutate(ana, BLOCK, ana.id)), "VALIDATION_ERROR");
  check("blocking nobody fails", code(await mutate(ana, BLOCK, "nope")), "NOT_FOUND");
  check("one block row", await prisma.block.count(), 1);

  check("the blocked person sees the blocker as missing", await profile(ben, ana.id), null);
  check("and none of their runs, trophies or buylist", await contentOf(ben, ana.id), { runs: 0, trophies: [0, 0], buylist: 0 });

  check("the blocker sees the blocked person, marked", await profile(ana, ben.id), { id: ben.id, isBlockedByMe: true });
  check("but none of their runs, trophies or buylist", await contentOf(ana, ben.id), { runs: 0, trophies: [0, 0], buylist: 0 });
  check(
    "myBlockedUsers lists them",
    (await run<{ myBlockedUsers: { id: string }[] }>(ana, "{ myBlockedUsers { id } }")).myBlockedUsers,
    [{ id: ben.id }]
  );

  check("someone else sees both", [await profile(cai, ana.id), await profile(cai, ben.id)], [
    { id: ana.id, isBlockedByMe: false },
    { id: ben.id, isBlockedByMe: false },
  ]);
  check("and their content", await contentOf(cai, ben.id), { runs: 1, trophies: [1, 1], buylist: 1 });
  check("signed out, isBlockedByMe is false", (await run<{ user: Profile }>(null, `query($id: ID!) { user(id: $id) { id isBlockedByMe } }`, { id: ben.id })).user, {
    id: ben.id,
    isBlockedByMe: false,
  });
  check("an admin sees the blocked person", (await profile(admin, ben.id))?.id, ben.id);

  for (const [name, ids] of Object.entries(await publicLists(cai, game.id, release.id))) check(`${name} shows them to someone else`, ids.includes(ben.id), true);
  for (const [name, ids] of Object.entries(await publicLists(ana, game.id, release.id))) check(`${name} as the blocker leaves them out`, ids.includes(ben.id), false);
  const top2 = (await run<{ leaderboardByTrophies: { userId: string }[] }>(ana, "{ leaderboardByTrophies(limit: 2) { userId } }")).leaderboardByTrophies;
  check("a top 2 still has 2 rows without them", [top2.length, top2.some((row) => row.userId === ben.id)], [2, false]);

  const product = await prisma.product.create({
    data: { name: "Zelda", platformId: platform.id, format: "DISC", region: Region.NORTH_AMERICA, createdByUserId: ben.id },
  });
  const creator = async (viewer: User) =>
    (await run<{ product: { createdBy: { id: string } | null } }>(viewer, `query($id: ID!) { product(id: $id) { createdBy { id } } }`, { id: product.id })).product;
  check("a product's credit is hidden from the blocker", await creator(ana), { createdBy: null });
  check("and shown to someone else", await creator(cai), { createdBy: { id: ben.id } });

  check("blocking back works", code(await mutate(ben, BLOCK, ana.id)), "OK");
  check("unblocking works", code(await mutate(ana, UNBLOCK, ben.id)), "OK");
  check("unblocking again still works", code(await mutate(ana, UNBLOCK, ben.id)), "OK");
  check("the other block stays, so they stay hidden", await profile(ana, ben.id), null);
  check("myBlockedUsers is empty again", (await run<{ myBlockedUsers: unknown[] }>(ana, "{ myBlockedUsers { id } }")).myBlockedUsers, []);

  await prisma.user.update({ where: { id: cai.id }, data: { suspendedAt: new Date() } });
  check("a suspended person is hidden", await profile(ana, cai.id), null);
  check("and gone from the boards", (await publicLists(ana, game.id, release.id)).leaderboardByTrophies.includes(cai.id), false);
  check("but an admin sees them", (await profile(admin, cai.id))?.id, cai.id);
  check("and they still see themselves", (await profile(cai, cai.id))?.id, cai.id);

  await mutate(ana, BLOCK, ben.id);
  const blocksOfAna = () => prisma.block.count({ where: { OR: [{ blockerId: ana.id }, { blockedId: ana.id }] } });
  check("ana has blocks both ways", await blocksOfAna(), 2);
  await prisma.user.delete({ where: { id: ana.id } });
  check("deleting ana deletes them", await blocksOfAna(), 0);
}

{
  console.log("reports");
  await resetDatabase();
  const { ana, ben, game, platform } = await fixtures();

  type Reported = { success: boolean; error: { code: string; field: string | null } | null };
  const report = async (user: User | null, target: string, targetId: string, reason = "OFFENSIVE", details?: string): Promise<Reported> =>
    (
      await run<{ reportContent: Reported }>(
        user,
        `mutation($input: ReportContentInput!) { reportContent(input: $input) { success error { code field } } }`,
        { input: { target, targetId, reason, details } }
      )
    ).reportContent;

  check("signed out is refused", (await report(null, "USER", ben.id)).error?.code, "UNAUTHORIZED");
  check("reporting someone works", (await report(ana, "USER", ben.id, "OFFENSIVE", "  rude bio  ")).success, true);
  const rows = await prisma.report.findMany();
  check("one open row, details trimmed", rows.map((row) => [row.details, row.status, row.userId, row.reporterId]), [["rude bio", "OPEN", ben.id, ana.id]]);
  check("reporting again works", (await report(ana, "USER", ben.id, "SPAM")).success, true);
  check("still one open row, new reason", (await prisma.report.findMany()).map((row) => [row.reason, row.status]), [["SPAM", "OPEN"]]);
  check("reporting yourself fails", (await report(ana, "USER", ana.id)).error?.code, "VALIDATION_ERROR");
  check("501 characters of details fail", (await report(ana, "USER", ben.id, "OTHER", "x".repeat(501))).error, { code: "VALIDATION_ERROR", field: "details" });
  check("blank details mean none", [(await report(ana, "USER", ben.id, "OTHER", "   ")).success, (await prisma.report.findFirst())?.details], [true, null]);
  check("a missing user is NOT_FOUND", (await report(ana, "USER", "nope")).error?.code, "NOT_FOUND");
  check("a missing product is NOT_FOUND", (await report(ana, "PRODUCT", "nope")).error?.code, "NOT_FOUND");
  check("a missing list is NOT_FOUND", (await report(ana, "LIST", "nope")).error?.code, "NOT_FOUND");

  const list = await prisma.achievementSet.create({
    data: { gameId: game.id, title: "Mine", type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE, createdByUserId: ben.id },
  });
  check("someone else's private list is NOT_FOUND", (await report(ana, "LIST", list.id)).error?.code, "NOT_FOUND");
  await prisma.achievementSet.update({ where: { id: list.id }, data: { visibility: AchievementSetVisibility.PUBLIC } });
  check("a public list can be reported", (await report(ana, "LIST", list.id)).success, true);
  check("it lands on the list", await prisma.report.count({ where: { achievementSetId: list.id } }), 1);
  check("reporting your own list fails", (await report(ben, "LIST", list.id)).error?.code, "VALIDATION_ERROR");
  const mine = async (user: User | null) =>
    (await run<{ achievementSets: { id: string; createdByMe: boolean }[] }>(user, `query($g: ID) { achievementSets(gameId: $g) { id createdByMe } }`, { g: game.id }))
      .achievementSets.find((set) => set.id === list.id)?.createdByMe;
  check("createdByMe is true for the list's creator only", [await mine(ben), await mine(ana), await mine(null)], [true, false, false]);
  const official = await prisma.achievementSet.create({ data: { gameId: game.id, title: "Official" } });
  check("an official list can't be reported", (await report(ana, "LIST", official.id)).error?.code, "VALIDATION_ERROR");

  const product = await prisma.product.create({ data: { name: "Zelda", platformId: platform.id, format: "DISC", region: Region.NORTH_AMERICA } });
  check("a product can be reported", (await report(ana, "PRODUCT", product.id)).success, true);
  check("it lands on the product", await prisma.report.count({ where: { productId: product.id } }), 1);
  await prisma.product.delete({ where: { id: product.id } });
  check("deleting the product deletes its report", await prisma.report.count({ where: { productId: product.id } }), 0);
}

{
  console.log("suspension");
  await resetDatabase();
  const { ana, ben, cai, admin } = await fixtures();
  const admin2 = await prisma.user.create({ data: { profile: { create: { supabaseId: "admin2", name: "admin2" } }, role: UserRole.ADMIN } });
  const fresh = (user: User) => prisma.user.findUniqueOrThrow({ where: { id: user.id } });

  const SUSPEND = `mutation($id: ID!, $reason: String) { suspendUser(userId: $id, reason: $reason) { success error { code message field } } }`;
  const UNSUSPEND = `mutation($id: ID!) { unsuspendUser(userId: $id) { ${RESULT} } }`;
  type Failure = { success: boolean; error: { code: string; message: string; field: string | null } | null };
  const suspend = async (user: User, id: string, reason?: string) =>
    (await run<{ suspendUser: Failure }>(user, SUSPEND, { id, reason })).suspendUser;

  check("a normal user can't suspend", (await suspend(ana, ben.id)).error?.code, "FORBIDDEN");
  check("an admin can't suspend themselves", (await suspend(admin, admin.id)).error?.code, "VALIDATION_ERROR");
  check("an admin can't suspend another admin", (await suspend(admin, admin2.id)).error?.code, "FORBIDDEN");
  check("a 301 character reason fails", (await suspend(admin, ben.id, "x".repeat(301))).error, {
    code: "VALIDATION_ERROR",
    message: "The reason can be up to 300 characters.",
    field: "reason",
  });
  check("a missing person is NOT_FOUND", (await suspend(admin, "nope")).error?.code, "NOT_FOUND");
  check("nobody was suspended so far", await prisma.user.count({ where: { suspendedAt: { not: null } } }), 0);

  check("an admin suspends ben", (await suspend(admin, ben.id, "  Spam  ")).success, true);
  const suspended = await fresh(ben);
  const mine = (await run<{ me: { suspendedAt: string | null; suspensionReason: string | null } }>(suspended, "{ me { suspendedAt suspensionReason } }")).me;
  check("ben sees the date and reason", [typeof mine.suspendedAt, mine.suspensionReason], ["string", "Spam"]);
  const seen = (viewer: User) =>
    run<{ user: { suspensionReason: string | null; suspendedAt: string | null } | null }>(
      viewer,
      `query($id: ID!) { user(id: $id) { suspendedAt suspensionReason } }`,
      { id: ben.id }
    ).then((data) => data.user);
  check("an admin sees the reason", (await seen(admin))?.suspensionReason, "Spam");
  check("someone else can't see ben", await seen(cai), null);

  const failure = async (user: User, source: string, variables: Record<string, unknown>) => {
    try {
      return Object.values(await run<Record<string, Result & { error: { message: string } | null }>>(user, source, variables))[0].error?.message;
    } catch (error) {
      return (error as Error).message;
    }
  };
  check("ben's blockUser is refused", await failure(suspended, BLOCK, { id: cai.id }), "Your account is suspended.");
  check(
    "so is updateMyProfile",
    await failure(suspended, `mutation { updateMyProfile(input: { bio: "hi" }) { success } }`, {}),
    "Your account is suspended."
  );
  check("ben can still read", (await run<{ me: { id: string } }>(suspended, "{ me { id } }")).me.id, ben.id);
  check("an admin unsuspends ben", code(await mutate(admin, UNSUSPEND, ben.id)), "OK");
  check("ben is clean", await fresh(ben).then((user) => [user.suspendedAt, user.suspensionReason]), [null, null]);
  check("ben is visible again", (await profile(ana, ben.id))?.id, ben.id);
  check("and so are his runs", (await contentOf(ana, ben.id)).runs, 1);
  check("a normal user can't unsuspend", code(await mutate(ana, UNSUSPEND, ben.id)), "FORBIDDEN");

  // The account is gone after this, so it's a throwaway. Its Supabase call fails against the stub URL.
  const dan = await prisma.user.create({ data: { profile: { create: { supabaseId: "dan", name: "dan" } }, suspendedAt: new Date() } });
  check(
    "a suspended person can still delete their account",
    (await failure(dan, `mutation { deleteMyAccount { success error { message } } }`, {})) !== "Your account is suspended.",
    true
  );
}

{
  console.log("word filter");
  await resetDatabase();
  const { ana, game, platform, release } = await fixtures();
  const trusted = await prisma.user.create({ data: { profile: { create: { supabaseId: "trusted", name: "trusted" } }, role: UserRole.TRUSTED } });

  type Out = { success: boolean; error: { code: string; field: string | null; message: string } | null };
  const call = async (user: User, source: string, variables: Record<string, unknown> = {}) =>
    Object.values(await run<Record<string, Out>>(user, source, variables))[0];
  const FIELDS = "success error { code field message }";

  check(
    "a rude bio is refused",
    (await call(ana, `mutation { updateMyProfile(input: { bio: "what the fuck" }) { ${FIELDS} } }`)).error,
    { code: "VALIDATION_ERROR", field: "bio", message: "Please remove the offensive language." }
  );
  check("a rude social handle is refused on socialLinks", (await call(ana, `mutation { updateMyProfile(input: { socialLinks: [{ network: TWITCH, handle: "fuckyou" }] }) { ${FIELDS} } }`)).error?.field, "socialLinks");
  check("Scunthorpe is fine", (await call(ana, `mutation { updateMyProfile(input: { name: "Scunthorpe fan" }) { ${FIELDS} } }`)).success, true);

  const create = (name: string) =>
    `mutation { createProduct(input: { name: "${name}", platformId: "${platform.id}", format: DISC, region: NORTH_AMERICA, releaseIds: ["${release.id}"] }) { ${FIELDS} } }`;
  check("a trusted user can create a rude product", (await call(trusted, create("Fuck"))).success, true);
  check("a normal user can't", (await call(ana, create("Fuck"))).error?.field, "name");

  const old = await prisma.product.create({
    data: { name: "shit edition", platformId: platform.id, format: "DISC", region: Region.NORTH_AMERICA, createdByUserId: ana.id, releases: { connect: { id: release.id } } },
  });
  const update = (input: string) => `mutation { updateProduct(id: "${old.id}", input: { ${input} }) { ${FIELDS} } }`;
  check("an old rude name stays editable when untouched", (await call(ana, update('variant: "Gold"'))).success, true);
  check("changing it to another rude name is refused", (await call(ana, update('name: "piss edition"'))).error?.field, "name");

  const list = (title: string) =>
    `mutation { createAchievementSet(input: { gameId: "${game.id}", title: "${title}", type: CUSTOM, releaseIds: [] }) { ${FIELDS} } }`;
  check("a rude list title is refused", (await call(ana, list("bitch list"))).error?.field, "title");
  check("a clean list title works", (await call(ana, list("My list"))).success, true);

  const mine = await prisma.achievementSet.findFirstOrThrow({ where: { createdByUserId: ana.id } });
  check(
    "a rude achievement is refused",
    (await call(ana, `mutation { createAchievement(input: { achievementSetId: "${mine.id}", title: "Fine", description: "fuck this" }) { ${FIELDS} } }`)).error?.field,
    "description"
  );
}

{
  console.log("admin queue");
  await resetDatabase();
  const { ana, ben, cai, admin, platform, release } = await fixtures();
  await prisma.user.update({ where: { id: ben.id }, data: { profile: { update: { bio: "rude", name: "Ben", avatarPath: "ben/a.png" } } } });
  const product = await prisma.product.create({
    data: {
      name: "Box",
      platformId: platform.id,
      format: "DISC",
      region: Region.NORTH_AMERICA,
      createdByUserId: cai.id,
      releases: { connect: { id: release.id } },
    },
  });
  await prisma.product.update({ where: { id: product.id }, data: { frontImagePath: `${product.id}/front.png`, backImagePath: `${product.id}/back.png` } });
  bucketFiles = [`${product.id}/front.png`, `${product.id}/back.png`];
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  await prisma.report.createMany({
    data: [
      { reporterId: ana.id, userId: ben.id, reason: "OFFENSIVE", createdAt: at(3) },
      { reporterId: cai.id, userId: ben.id, reason: "SPAM", createdAt: at(2) },
      { reporterId: ana.id, productId: product.id, reason: "WRONG_INFO", createdAt: at(1) },
    ],
  });

  type Group = { target: string; targetId: string; title: string; imageUrl: string | null; count: number; reasons: string[]; ownerId: string | null; ownerSuspended: boolean; gameSlug: string | null };
  const queue = (user: User) =>
    run<{ openReportCount: number; reportQueue: Group[] }>(
      user,
      `{ openReportCount reportQueue { target targetId title imageUrl count reasons ownerId ownerSuspended gameSlug } }`
    );
  check("a normal user sees an empty queue", await queue(ana), { openReportCount: 0, reportQueue: [] });
  const seen = await queue(admin);
  check("the admin counts reports, not items", seen.openReportCount, 3);
  check(
    "two groups, newest first, ben's holds both reasons",
    seen.reportQueue.map((group) => [group.target, group.title, group.count, [...group.reasons].sort(), group.ownerId, group.imageUrl]),
    [
      ["PRODUCT", "Box", 1, ["WRONG_INFO"], cai.id, null],
      ["USER", "Ben", 2, ["OFFENSIVE", "SPAM"], ben.id, null],
    ]
  );
  const details = await run<{ reportsFor: { reason: string; reporter: { id: string } | null }[] }>(
    admin,
    `query($id: ID!) { reportsFor(target: USER, targetId: $id) { reason reporter { id } } }`,
    { id: ben.id }
  );
  check("reportsFor lists them newest first", details.reportsFor.map((report) => [report.reason, report.reporter?.id]), [["SPAM", cai.id], ["OFFENSIVE", ana.id]]);
  const denied = await run(ana, `{ reportsFor(target: USER, targetId: "${ben.id}") { id } }`, {}).then(
    () => "allowed",
    (error: Error) => error.message
  );
  check("a normal user can't read reportsFor", denied, "Only admins can do this.");

  type Moderated = { success: boolean; error: { code: string; field: string | null } | null };
  const moderate = async (user: User, target: string, targetId: string, action: string, reason?: string) =>
    (
      await run<{ moderate: Moderated }>(user, `mutation($input: ModerateInput!) { moderate(input: $input) { success error { code field } } }`, {
        input: { target, targetId, action, reason },
      })
    ).moderate;

  check("a normal user can't moderate", (await moderate(ana, "USER", ben.id, "CLEAR_BIO")).error?.code, "FORBIDDEN");
  check("clearing a bio works", (await moderate(admin, "USER", ben.id, "CLEAR_BIO")).success, true);
  check("ben's bio is gone, his name stays", await prisma.sharedProfile.findUnique({ where: { supabaseId: ben.supabaseId }, select: { bio: true, name: true } }), { bio: null, name: "Ben" });
  check(
    "his reports are closed as actioned",
    (await prisma.report.findMany({ where: { userId: ben.id } })).map((report) => [report.status, report.resolution, report.resolvedById]),
    [["ACTIONED", "Cleared bio", admin.id], ["ACTIONED", "Cleared bio", admin.id]]
  );
  check("one open report left", (await queue(admin)).openReportCount, 1);
  check("an action that doesn't fit is refused", await moderate(admin, "PRODUCT", product.id, "CLEAR_NAME"), {
    success: false,
    error: { code: "VALIDATION_ERROR", field: "action" },
  });

  check("removing product photos works", (await moderate(admin, "PRODUCT", product.id, "REMOVE_PRODUCT_PHOTOS")).success, true);
  const photoless = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  check("both paths cleared", [photoless.frontImagePath, photoless.backImagePath], [null, null]);
  check("the bucket folder is empty", bucketFiles, []);

  // A release gated by an official list ana finished and a public custom list she hasn't
  const game2 = await prisma.game.create({ data: { title: "Mario", slug: "mario", searchTitle: "mario" } });
  const edition2 = await prisma.edition.create({ data: { gameId: game2.id, name: "Standard", slug: "standard", isDefault: true } });
  const release2 = await prisma.release.create({ data: { editionId: edition2.id, platformId: platform.id } });
  const official = await prisma.achievementSet.create({
    data: { gameId: game2.id, title: "Official", type: AchievementSetType.OFFICIAL, releases: { connect: { id: release2.id } }, achievements: { create: { title: "One" } } },
    include: { achievements: true },
  });
  const custom = await prisma.achievementSet.create({
    data: {
      gameId: game2.id,
      title: "Mine",
      type: AchievementSetType.CUSTOM,
      visibility: AchievementSetVisibility.PUBLIC,
      createdByUserId: ben.id,
      releases: { connect: { id: release2.id } },
      achievements: { create: { title: "Hard" } },
    },
  });
  const anaRun = await prisma.run.create({
    data: { userId: ana.id, releaseId: release2.id, status: RunStatus.PLAYING, achievements: { create: { achievementId: official.achievements[0].id } } },
  });
  await prisma.report.create({ data: { reporterId: ana.id, achievementSetId: custom.id, reason: "OTHER" } });
  const listGroup = (await queue(admin)).reportQueue.find((group) => group.target === "LIST");
  check("a list group has its game slug and owner", [listGroup?.title, listGroup?.gameSlug, listGroup?.ownerId], ["Mine", "mario", ben.id]);
  check("her run isn't complete yet", (await prisma.run.findUniqueOrThrow({ where: { id: anaRun.id } })).completedAt, null);
  check("making the list private works", (await moderate(admin, "LIST", custom.id, "MAKE_LIST_PRIVATE")).success, true);
  check("the list is private", (await prisma.achievementSet.findUniqueOrThrow({ where: { id: custom.id } })).visibility, "PRIVATE");
  check("ana's run is complete", (await prisma.run.findUniqueOrThrow({ where: { id: anaRun.id } })).completedAt !== null, true);

  await prisma.report.create({ data: { reporterId: ana.id, userId: ben.id, reason: "OTHER" } });
  check("suspending the owner works", (await moderate(admin, "USER", ben.id, "SUSPEND_OWNER", "Spam")).success, true);
  const suspended = await prisma.user.findUniqueOrThrow({ where: { id: ben.id } });
  check("ben is suspended with the reason", [suspended.suspendedAt !== null, suspended.suspensionReason], [true, "Spam"]);
  check(
    "his new report closed as Suspended",
    (await prisma.report.findMany({ where: { userId: ben.id, resolution: "Suspended" } })).map((report) => report.status),
    ["ACTIONED"]
  );

  await prisma.product.delete({ where: { id: product.id } });
  check("an item deleted since the queue loaded is NOT_FOUND", (await moderate(admin, "PRODUCT", product.id, "DISMISS")).error?.code, "NOT_FOUND");

  const other = await prisma.product.create({
    data: { name: "Other", platformId: platform.id, format: "DISC", region: Region.NORTH_AMERICA, releases: { connect: { id: release.id } } },
  });
  check("suspending an item with no owner is refused", (await moderate(admin, "PRODUCT", other.id, "SUSPEND_OWNER")).error?.code, "VALIDATION_ERROR");
  await prisma.report.create({ data: { reporterId: cai.id, productId: other.id, reason: "SPAM" } });
  await prisma.user.delete({ where: { id: cai.id } });
  check("a deleted reporter leaves the report, anonymous", (await prisma.report.findMany({ where: { productId: other.id } })).map((report) => report.reporterId), [null]);
}

await finish();
