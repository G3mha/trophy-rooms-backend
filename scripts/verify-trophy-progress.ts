/**
 * Check the trophy rule (src/lib/trophies.ts) on the new catalog and play
 * model: which lists gate a release, when a run completes, and how the one
 * Trophy per user and release moves between runs. The first half drives
 * src/lib/trophies.ts with Prisma fixtures; the second half drives the
 * personal mutations and queries through GraphQL.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-trophy-progress.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import {
  AchievementSetType,
  AchievementSetVisibility,
  AchievementTier,
  PlayMethod,
  ProductFormat,
  Region,
  RunStatus,
  Subscription,
  type User,
} from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

const { runProgress, settleRun, settleReleaseTrophies, settleAfterRunDeleted } = await import("../src/lib/trophies.js");

let counter = 0;
const n = () => ++counter;
const pause = () => new Promise((resolve) => setTimeout(resolve, 15));

const platform = async () =>
  prisma.platform.create({ data: { name: `Verify ${n()}`, slug: `verify-${counter}` } });

/** A game with a Standard edition and one release on a fresh platform. */
async function fixture() {
  const id = n();
  const user = await prisma.user.create({ data: { profile: { create: { supabaseId: `verify-${id}` } } } });
  const game = await prisma.game.create({ data: { title: `Verify ${id}`, slug: `verify-${id}` } });
  const edition = await prisma.edition.create({
    data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true },
  });
  const release = await prisma.release.create({ data: { editionId: edition.id, platformId: (await platform()).id } });
  return { user, game, edition, release };
}

/** A list linked to the release, with `count` bronze achievements (plus a platinum on request). */
async function list(
  f: { game: { id: string }; release: { id: string } },
  options: {
    count?: number;
    platinum?: boolean;
    dlcId?: string;
    type?: AchievementSetType;
    visibility?: AchievementSetVisibility;
    counts?: boolean;
    linked?: boolean;
  } = {}
) {
  const id = n();
  const set = await prisma.achievementSet.create({
    data: {
      title: `List ${id}`,
      gameId: f.game.id,
      type: options.type ?? AchievementSetType.OFFICIAL,
      visibility: options.visibility ?? AchievementSetVisibility.PRIVATE,
      countsTowardTrophy: options.counts ?? true,
      dlcId: options.dlcId,
      releases: options.linked === false ? undefined : { connect: { id: f.release.id } },
    },
  });
  const achievements = [];
  for (let i = 0; i < (options.count ?? 2); i++) {
    achievements.push(await prisma.achievement.create({ data: { title: `A${i}`, achievementSetId: set.id } }));
  }
  if (options.platinum) {
    achievements.push(
      await prisma.achievement.create({
        data: { title: "Platinum", tier: AchievementTier.PLATINUM, achievementSetId: set.id },
      })
    );
  }
  return { set, achievements };
}

const newRun = (f: { user: { id: string }; release: { id: string } }, status: RunStatus = RunStatus.PLAYING) =>
  prisma.run.create({ data: { userId: f.user.id, releaseId: f.release.id, status } });

const tick = (runId: string, achievements: Array<{ id: string }>) =>
  prisma.runAchievement.createMany({ data: achievements.map(({ id }) => ({ runId, achievementId: id })) });

const untick = (runId: string, achievementId: string) =>
  prisma.runAchievement.delete({ where: { runId_achievementId: { runId, achievementId } } });

const trophies = (f: { user: { id: string }; release: { id: string } }) =>
  prisma.trophy.findMany({ where: { userId: f.user.id, releaseId: f.release.id } });

const completedAt = async (runId: string) => (await prisma.run.findUniqueOrThrow({ where: { id: runId } })).completedAt;

// GraphQL: personal mutations answer with the changed object and a typed error
type Failure = { code: string; field: string | null } | null;
type CopyNode = { id: string; hasBox: boolean; condition: string | null; purchasePrice: number | null; notes: string | null; product: { id: string } };
type RunNode = {
  id: string;
  status: string;
  method: string | null;
  subscription: string | null;
  completedAt: string | null;
  device: { id: string } | null;
  copy: { id: string } | null;
  progress: { ticked: number; total: number };
};
type TrophyNode = { id: string; earnedAt: string; run: { id: string }; history: Array<{ id: string }> };
type CopyResult = { success: boolean; error: Failure; copy: CopyNode | null };
type RunResult = { success: boolean; error: Failure; run: RunNode | null; trophy: TrophyNode | null };

const COPY = "id hasBox condition purchasePrice notes product { id }";
const RUN = "id status method subscription completedAt device { id } copy { id } progress { ticked total }";
const TROPHY = "id earnedAt run { id } history { id }";
const COPY_RESULT = `success error { code field } copy { ${COPY} }`;
const RUN_RESULT = `success error { code field } run { ${RUN} } trophy { ${TROPHY} }`;
const ADD_COPY = `mutation($input: AddCopyInput!) { addCopy(input: $input) { ${COPY_RESULT} } }`;
const UPDATE_COPY = `mutation($id: ID!, $input: UpdateCopyInput!) { updateCopy(id: $id, input: $input) { ${COPY_RESULT} } }`;
const REMOVE_COPY = `mutation($id: ID!) { removeCopy(id: $id) { ${COPY_RESULT} } }`;
const CREATE_RUN = `mutation($input: CreateRunInput!) { createRun(input: $input) { ${RUN_RESULT} } }`;
const UPDATE_RUN = `mutation($id: ID!, $input: UpdateRunInput!) { updateRun(id: $id, input: $input) { ${RUN_RESULT} } }`;
const DELETE_RUN = `mutation($id: ID!) { deleteRun(id: $id) { ${RUN_RESULT} } }`;
const SET_TICK = `mutation($runId: ID!, $achievementId: ID!, $earned: Boolean!) {
  setRunAchievement(runId: $runId, achievementId: $achievementId, earned: $earned) { ${RUN_RESULT} }
}`;

const mutate = async <T extends { success: boolean; error: Failure }>(
  user: User | null,
  source: string,
  variables: Record<string, unknown>
) => Object.values(await gql<Record<string, T>>(user, source, variables))[0];
const code = (result: { success: boolean; error: Failure }) => (result.success ? "OK" : result.error?.code);
const setTick = (user: User | null, runId: string, achievementId: string, earned: boolean) =>
  mutate<RunResult>(user, SET_TICK, { runId, achievementId, earned });
const myTrophies = async (user: User | null) =>
  (await gql<{ myTrophies: { edges: Array<{ node: TrophyNode }> } }>(user, `{ myTrophies { edges { node { ${TROPHY} } } } }`))
    .myTrophies.edges.map((edge) => edge.node);
const stranger = () => prisma.user.create({ data: { profile: { create: { supabaseId: `verify-stranger-${n()}` } } } });

/** A GraphQL request whose context client records every Prisma operation it makes, raw ones included, sorted. */
async function counted<T>(user: User | null, source: string, variables?: Record<string, unknown>) {
  const { graphql } = await import("graphql");
  const { schema } = await import("../src/schema/index.js");
  const queries: string[] = [];
  const client = prisma.$extends({
    query: {
      $allOperations({ model, operation, args, query }) {
        queries.push(model ? `${model}.${operation}` : operation);
        return query(args);
      },
    },
  });
  const result = await graphql({ schema, source, variableValues: variables, contextValue: { prisma: client, user, authUserId: null, accessToken: null } });
  if (result.errors?.length) throw new Error(result.errors.map((error) => error.message).join("\n"));
  return { data: JSON.parse(JSON.stringify(result.data)) as T, queries: queries.sort() };
}
const productHolding = (release: { id: string; platformId: string }) =>
  prisma.product.create({
    data: {
      name: `Product ${n()}`,
      platformId: release.platformId,
      format: ProductFormat.DISC,
      region: Region.NORTH_AMERICA,
      releases: { connect: { id: release.id } },
    },
  });

try {
  await resetDatabase();

  console.log("Gating lists");

  {
    // base list + a DLC list linked to the release, but the Standard edition lacks the DLC
    const f = await fixture();
    const dlc = await prisma.dLC.create({ data: { gameId: f.game.id, name: "Expansion", slug: "expansion" } });
    const base = await list(f);
    await list(f, { dlcId: dlc.id });
    const run = await newRun(f);
    check("vanilla release: total counts the base list only", await runProgress(prisma, run.id), { ticked: 0, total: 2 });
    await tick(run.id, base.achievements);
    await settleRun(prisma, run.id);
    const [trophy] = await trophies(f);
    check("vanilla release: base ticks alone complete the run", (await completedAt(run.id)) !== null, true);
    check("vanilla release: one trophy on the run", [(await trophies(f)).length, trophy?.runId], [1, run.id]);
    check("vanilla release: trophy earnedAt is the run's completedAt", trophy?.earnedAt, await completedAt(run.id));
  }

  {
    // Steam sync dates a run at its last unlock instead of now
    const f = await fixture();
    const { achievements } = await list(f);
    const run = await newRun(f);
    await tick(run.id, achievements);
    await settleRun(prisma, run.id, { completedAt: new Date("2020-05-01T00:00:00Z") });
    check("settleRun uses the given completion date", (await completedAt(run.id))?.toISOString(), "2020-05-01T00:00:00.000Z");
    check("the trophy is dated the same", (await prisma.trophy.findFirstOrThrow({ where: { runId: run.id } })).earnedAt.toISOString(), "2020-05-01T00:00:00.000Z");
    await settleRun(prisma, run.id, { completedAt: new Date("2021-01-01T00:00:00Z") });
    check("a complete run keeps its first date", (await completedAt(run.id))?.toISOString(), "2020-05-01T00:00:00.000Z");

    const g = await fixture();
    const other = await list(g);
    const plain = await newRun(g);
    await tick(plain.id, other.achievements);
    await settleRun(prisma, plain.id);
    const at = (await completedAt(plain.id))?.getTime() ?? 0;
    check("without the option the date is now", Date.now() - at < 60_000, true);
  }

  {
    // GOTY includes the DLC: its list gates
    const f = await fixture();
    const dlc = await prisma.dLC.create({ data: { gameId: f.game.id, name: "Expansion", slug: "expansion" } });
    await prisma.edition.update({ where: { id: f.edition.id }, data: { includedDlcs: { connect: { id: dlc.id } } } });
    const base = await list(f);
    const extra = await list(f, { dlcId: dlc.id });
    const run = await newRun(f);
    check("GOTY: total counts base and DLC", await runProgress(prisma, run.id), { ticked: 0, total: 4 });
    await tick(run.id, base.achievements);
    await settleRun(prisma, run.id);
    check("GOTY: base ticks alone leave the run incomplete", [await completedAt(run.id), (await trophies(f)).length], [null, 0]);
    await tick(run.id, extra.achievements);
    await settleRun(prisma, run.id);
    check("GOTY: base and DLC complete the run", [(await completedAt(run.id)) !== null, (await trophies(f)).length], [true, 1]);
  }

  {
    // the edition includes the DLC but its list isn't linked to this release
    const f = await fixture();
    const dlc = await prisma.dLC.create({ data: { gameId: f.game.id, name: "Expansion", slug: "expansion" } });
    await prisma.edition.update({ where: { id: f.edition.id }, data: { includedDlcs: { connect: { id: dlc.id } } } });
    const base = await list(f);
    await list(f, { dlcId: dlc.id, linked: false });
    const run = await newRun(f);
    await tick(run.id, base.achievements);
    check("unlinked DLC list doesn't gate", await runProgress(prisma, run.id), { ticked: 2, total: 2 });
  }

  {
    const f = await fixture();
    const base = await list(f);
    await list(f, { counts: false });
    await list(f, { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE });
    const published = await list(f, { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PUBLIC, count: 1 });
    const run = await newRun(f);
    await tick(run.id, base.achievements);
    check(
      "countsTowardTrophy=false and private custom lists never gate; a public custom one does",
      await runProgress(prisma, run.id),
      { ticked: 2, total: 3 }
    );
    await tick(run.id, published.achievements);
    check("all gating lists ticked", await runProgress(prisma, run.id), { ticked: 3, total: 3 });
  }

  {
    const f = await fixture();
    const base = await list(f, { platinum: true });
    const run = await newRun(f);
    await tick(run.id, base.achievements.filter((a) => a.title !== "Platinum"));
    await settleRun(prisma, run.id);
    check("platinum-tier items aren't counted", await runProgress(prisma, run.id), { ticked: 2, total: 2 });
    check("platinum untouched, run complete", [(await completedAt(run.id)) !== null, (await trophies(f)).length], [true, 1]);
  }

  {
    // a platinum ticked by hand doesn't count either
    const f = await fixture();
    const base = await list(f, { platinum: true });
    const run = await newRun(f);
    await tick(run.id, [base.achievements[2]]);
    check("a ticked platinum adds nothing", await runProgress(prisma, run.id), { ticked: 0, total: 2 });
  }

  console.log("Release with no gating lists");

  {
    const f = await fixture();
    await list(f, { counts: false });
    const run = await newRun(f);
    await settleRun(prisma, run.id);
    check("total is 0", await runProgress(prisma, run.id), { ticked: 0, total: 0 });
    check("never completes, no trophy", [await completedAt(run.id), (await trophies(f)).length], [null, 0]);
  }

  console.log("Runs and the one trophy");

  {
    const f = await fixture();
    const base = await list(f);
    const first = await newRun(f);
    const second = await newRun(f);
    await tick(first.id, base.achievements);
    await settleRun(prisma, first.id);
    const firstDone = await completedAt(first.id);
    await pause();
    await settleRun(prisma, first.id);
    check("settling again changes nothing", [await completedAt(first.id), (await trophies(f)).length], [firstDone, 1]);
    await tick(second.id, base.achievements);
    await settleRun(prisma, second.id);
    const secondDone = await completedAt(second.id);
    const [trophy] = await trophies(f);
    check("second run completing: still one trophy, on the first run", [(await trophies(f)).length, trophy?.runId], [1, first.id]);
    check("both runs have completedAt", [firstDone !== null, secondDone !== null], [true, true]);
    check("trophy earnedAt is the first run's completedAt", trophy?.earnedAt, firstDone);

    await untick(first.id, base.achievements[0].id);
    await settleRun(prisma, first.id, { unticked: true });
    const [moved] = await trophies(f);
    check("unticking the first run: trophy moves to the second", [(await trophies(f)).length, moved?.runId], [1, second.id]);
    check("moved trophy earnedAt is the second run's completedAt", moved?.earnedAt, secondDone);
    check("first run's completedAt cleared", await completedAt(first.id), null);

    await prisma.run.delete({ where: { id: second.id } });
    await settleAfterRunDeleted(prisma, f.user.id, f.release.id);
    check("deleting the second run too: trophy gone", (await trophies(f)).length, 0);
  }

  {
    // deleting the earning run while another run is complete: the cascade removes the trophy, settling recreates it
    const f = await fixture();
    const base = await list(f);
    const first = await newRun(f);
    const second = await newRun(f);
    await tick(first.id, base.achievements);
    await settleRun(prisma, first.id);
    await pause();
    await tick(second.id, base.achievements);
    await settleRun(prisma, second.id);
    const secondDone = await completedAt(second.id);
    await prisma.run.delete({ where: { id: first.id } });
    await settleAfterRunDeleted(prisma, f.user.id, f.release.id);
    const [trophy] = await trophies(f);
    check("deleting the earning run: trophy recreated on the other", [(await trophies(f)).length, trophy?.runId], [1, second.id]);
    check("recreated trophy earnedAt is that run's completedAt", trophy?.earnedAt, secondDone);
  }

  {
    // one user's runs don't affect another's trophy
    const f = await fixture();
    const base = await list(f);
    const other = await prisma.user.create({ data: { profile: { create: { supabaseId: `verify-other-${n()}` } } } });
    const mine = await newRun(f);
    const theirs = await newRun({ user: other, release: f.release });
    await tick(mine.id, base.achievements);
    await tick(theirs.id, base.achievements);
    await settleRun(prisma, mine.id);
    await settleRun(prisma, theirs.id);
    await untick(mine.id, base.achievements[0].id);
    await settleRun(prisma, mine.id, { unticked: true });
    check(
      "each user has their own trophy",
      [(await trophies(f)).length, (await trophies({ user: other, release: f.release })).length],
      [0, 1]
    );
  }

  console.log("Settling");

  {
    const f = await fixture();
    const base = await list(f);
    const run = await newRun(f);
    await tick(run.id, base.achievements);
    await settleRun(prisma, run.id);
    const doneAt = await completedAt(run.id);
    const [held] = await trophies(f);
    const added = await list(f);
    check("new gating list, settleReleaseTrophies not called: trophy stays", (await trophies(f)).length, 1);
    await settleReleaseTrophies(prisma, f.release.id);
    const [kept] = await trophies(f);
    check(
      "raised bar, settleReleaseTrophies: run keeps completedAt, trophy keeps runId and earnedAt",
      [await completedAt(run.id), (await trophies(f)).length, kept?.runId, kept?.earnedAt],
      [doneAt, 1, held?.runId, held?.earnedAt]
    );
    await tick(run.id, [added.achievements[0]]);
    await settleRun(prisma, run.id);
    const [afterTick] = await trophies(f);
    check(
      "ticking one item of the new list: trophy and completedAt unchanged",
      [await completedAt(run.id), (await trophies(f)).length, afterTick?.earnedAt],
      [doneAt, 1, held?.earnedAt]
    );
    await untick(run.id, base.achievements[0].id);
    await settleRun(prisma, run.id, { unticked: true });
    check(
      "unticking an original item: completedAt clears, trophy goes (no other complete run)",
      [await completedAt(run.id), (await trophies(f)).length],
      [null, 0]
    );
  }

  {
    // never complete: stays without completedAt whatever the options
    const f = await fixture();
    const base = await list(f);
    const run = await newRun(f);
    await tick(run.id, [base.achievements[0]]);
    await settleRun(prisma, run.id);
    await settleRun(prisma, run.id, { unticked: true });
    check("never-complete run: no completedAt under either option", [await completedAt(run.id), (await trophies(f)).length], [null, 0]);
  }

  {
    // removing a list completes runs that now have everything ticked
    const f = await fixture();
    const base = await list(f);
    const extra = await list(f);
    const run = await newRun(f);
    await tick(run.id, base.achievements);
    await settleRun(prisma, run.id);
    check("one list still unticked: no trophy", (await trophies(f)).length, 0);
    await prisma.achievementSet.delete({ where: { id: extra.set.id } });
    await settleReleaseTrophies(prisma, f.release.id);
    check("list removed, settleReleaseTrophies: trophy earned", (await trophies(f)).length, 1);
  }

  {
    const f = await fixture();
    await list(f);
    const run = await newRun(f, RunStatus.COMPLETED);
    await settleRun(prisma, run.id);
    check("status COMPLETED on an incomplete run: no trophy", [(await trophies(f)).length, await completedAt(run.id)], [0, null]);
  }

  {
    const f = await fixture();
    const base = await list(f);
    const run = await newRun(f);
    await tick(run.id, base.achievements);
    await settleRun(prisma, run.id);
    await prisma.run.update({ where: { id: run.id }, data: { status: RunStatus.DROPPED } });
    await settleRun(prisma, run.id);
    check("status change on a complete run keeps its trophy", (await trophies(f)).length, 1);
  }

  console.log("Copies through GraphQL");

  {
    const f = await fixture();
    const other = await stranger();
    const product = await productHolding(f.release);
    check("addCopy signed out is refused", code(await mutate(null, ADD_COPY, { input: { productId: product.id } })), "UNAUTHORIZED");
    check("addCopy with an unknown product is NOT_FOUND", code(await mutate(f.user, ADD_COPY, { input: { productId: "nope" } })), "NOT_FOUND");
    const refusedAdd = [
      await mutate(f.user, ADD_COPY, { input: { productId: product.id, purchasePrice: -1 } }),
      await mutate(f.user, ADD_COPY, { input: { productId: product.id, notes: "x".repeat(2001) } }),
    ];
    check(
      "addCopy rejects a negative price and notes over 2000 characters",
      refusedAdd.map((result) => [code(result), result.error?.field]),
      [["VALIDATION_ERROR", "purchasePrice"], ["VALIDATION_ERROR", "notes"]]
    );
    check("the refusals added no copy", await prisma.copy.count({ where: { userId: f.user.id } }), 0);
    const added = await mutate<CopyResult>(f.user, ADD_COPY, {
      input: { productId: product.id, hasBox: true, condition: "GOOD", purchasePrice: 20, notes: " gift " },
    });
    check(
      "addCopy returns the copy",
      [added.success, added.copy?.product.id, added.copy?.hasBox, added.copy?.condition, added.copy?.purchasePrice, added.copy?.notes],
      [true, product.id, true, "GOOD", 20, "gift"]
    );
    const copyId = added.copy!.id;
    check(
      "updateCopy on another user's copy is NOT_FOUND",
      code(await mutate(other, UPDATE_COPY, { id: copyId, input: { hasBox: false } })),
      "NOT_FOUND"
    );
    check(
      "updateCopy rejects a negative price and notes over 2000 characters",
      [
        code(await mutate(f.user, UPDATE_COPY, { id: copyId, input: { purchasePrice: -5 } })),
        code(await mutate(f.user, UPDATE_COPY, { id: copyId, input: { notes: "x".repeat(2001) } })),
        (await prisma.copy.findUniqueOrThrow({ where: { id: copyId } })).purchasePrice,
      ],
      ["VALIDATION_ERROR", "VALIDATION_ERROR", 20]
    );
    const updated = await mutate<CopyResult>(f.user, UPDATE_COPY, { id: copyId, input: { hasBox: false, purchasePrice: null } });
    check(
      "updateCopy returns the changed copy, leaving unset fields alone",
      [updated.copy?.hasBox, updated.copy?.purchasePrice, updated.copy?.condition],
      [false, null, "GOOD"]
    );
    const collection = (user: User | null) => gql<{ myCollection: Array<{ id: string }> }>(user, "{ myCollection { id } }");
    check("myCollection lists the owner's copies", (await collection(f.user)).myCollection, [{ id: copyId }]);
    check(
      "myCollection is empty for another user and signed out",
      [(await collection(other)).myCollection, (await collection(null)).myCollection],
      [[], []]
    );
    check("removeCopy on another user's copy is NOT_FOUND", code(await mutate(other, REMOVE_COPY, { id: copyId })), "NOT_FOUND");
    check("the copy is still there", (await prisma.copy.findUnique({ where: { id: copyId } }))?.id, copyId);
  }

  console.log("Runs through GraphQL");

  {
    const f = await fixture();
    const other = await stranger();
    const elsewhere = await fixture();
    const holds = await productHolding(f.release);
    const myCopy = await prisma.copy.create({ data: { userId: f.user.id, productId: holds.id } });
    const wrongCopy = await prisma.copy.create({ data: { userId: f.user.id, productId: (await productHolding(elsewhere.release)).id } });
    const theirCopy = await prisma.copy.create({ data: { userId: other.id, productId: holds.id } });
    // A play-only device (Steam Deck, MiSTer): nothing rejects a run because of compatibility
    const device = await prisma.platform.create({ data: { name: `Device ${n()}`, slug: `device-${counter}`, hasReleases: false } });
    const input = { releaseId: f.release.id, status: "PLAYING", deviceId: device.id, method: "EMULATOR" };

    check("createRun signed out is refused", code(await mutate(null, CREATE_RUN, { input })), "UNAUTHORIZED");
    check("a playing run needs a device", code(await mutate(f.user, CREATE_RUN, { input: { ...input, deviceId: null } })), "VALIDATION_ERROR");
    check("a playing run needs a method", code(await mutate(f.user, CREATE_RUN, { input: { ...input, method: null } })), "VALIDATION_ERROR");
    check("an unknown release is NOT_FOUND", code(await mutate(f.user, CREATE_RUN, { input: { ...input, releaseId: "nope" } })), "NOT_FOUND");
    check("an unknown device is NOT_FOUND", code(await mutate(f.user, CREATE_RUN, { input: { ...input, deviceId: "nope" } })), "NOT_FOUND");
    const backwards = await mutate<RunResult>(f.user, CREATE_RUN, {
      input: { ...input, startedAt: "2026-03-02T00:00:00.000Z", finishedAt: "2026-03-01T00:00:00.000Z" },
    });
    check("a run finishing before it starts fails", [backwards.error?.code, backwards.error?.field], ["VALIDATION_ERROR", "finishedAt"]);
    const mismatch = await mutate<RunResult>(f.user, CREATE_RUN, { input: { ...input, copyId: wrongCopy.id } });
    check("a copy whose product doesn't hold the release fails", [mismatch.error?.code, mismatch.error?.field], ["VALIDATION_ERROR", "copyId"]);
    check("another user's copy is NOT_FOUND", code(await mutate(f.user, CREATE_RUN, { input: { ...input, copyId: theirCopy.id } })), "NOT_FOUND");
    check("the refusals created no run", await prisma.run.count({ where: { userId: f.user.id } }), 0);

    const planned = await mutate<RunResult>(f.user, CREATE_RUN, { input: { releaseId: f.release.id, status: "BACKLOG" } });
    check("a BACKLOG run may omit device and method", [planned.success, planned.run?.device, planned.run?.method], [true, null, null]);
    const played = await mutate<RunResult>(f.user, CREATE_RUN, {
      input: { ...input, copyId: myCopy.id, subscription: "NINTENDO_SWITCH_ONLINE" },
    });
    check(
      "a run on a play-only device from the user's own copy",
      [played.success, played.run?.device?.id, played.run?.copy?.id, played.run?.subscription, played.trophy],
      [true, device.id, myCopy.id, "NINTENDO_SWITCH_ONLINE", null]
    );
    const plannedId = planned.run!.id;
    const playedId = played.run!.id;

    const myRuns = (user: User | null, args = "") =>
      gql<{ myRuns: Array<{ id: string; device: { id: string } | null; method: string | null }> }>(
        user,
        `{ myRuns${args} { id device { id } method } }`
      );
    check("myRuns(status: BACKLOG) lists planned runs with no device", (await myRuns(f.user, "(status: BACKLOG)")).myRuns, [
      { id: plannedId, device: null, method: null },
    ]);
    check("myRuns without a status lists every run", (await myRuns(f.user)).myRuns.map((row) => row.id).sort(), [plannedId, playedId].sort());
    const signedOutRuns = await gql<{ myRuns: unknown[] }>(null, "{ myRuns { id } }");
    check("myRuns is empty for another user and signed out", [(await myRuns(other)).myRuns, signedOutRuns.myRuns], [[], []]);
    const runById = async (user: User | null, id: string) =>
      (await gql<{ run: { id: string; method: string | null } | null }>(user, `query($id: ID!) { run(id: $id) { id method } }`, { id })).run;
    check(
      "run(id) is the owner's; another user, signed out and an unknown id read as missing",
      [await runById(f.user, playedId), await runById(other, playedId), await runById(null, playedId), await runById(f.user, "nope")],
      [{ id: playedId, method: "EMULATOR" }, null, null, null]
    );

    check("updateRun on another user's run is NOT_FOUND", code(await mutate(other, UPDATE_RUN, { id: playedId, input: { status: "PAUSED" } })), "NOT_FOUND");
    check(
      "updateRun to a copy whose product doesn't hold the release fails",
      code(await mutate(f.user, UPDATE_RUN, { id: playedId, input: { copyId: wrongCopy.id } })),
      "VALIDATION_ERROR"
    );
    check(
      "updateRun to another user's copy is NOT_FOUND",
      code(await mutate(f.user, UPDATE_RUN, { id: playedId, input: { copyId: theirCopy.id } })),
      "NOT_FOUND"
    );
    check(
      "starting a planned run without a device fails",
      code(await mutate(f.user, UPDATE_RUN, { id: plannedId, input: { status: "PLAYING" } })),
      "VALIDATION_ERROR"
    );
    const started = await mutate<RunResult>(f.user, UPDATE_RUN, {
      id: plannedId,
      input: { status: "PLAYING", deviceId: f.release.platformId, method: "NATIVE", copyId: myCopy.id },
    });
    check(
      "starting a planned run with a device, method and copy",
      [started.run?.status, started.run?.device?.id, started.run?.method, started.run?.copy?.id],
      ["PLAYING", f.release.platformId, "NATIVE", myCopy.id]
    );
    const dated = await mutate<RunResult>(f.user, UPDATE_RUN, { id: playedId, input: { startedAt: "2026-03-01T00:00:00.000Z" } });
    check(
      "updateRun checks the dates the run ends up with",
      [code(dated), code(await mutate(f.user, UPDATE_RUN, { id: playedId, input: { finishedAt: "2026-02-28T00:00:00.000Z" } }))],
      ["OK", "VALIDATION_ERROR"]
    );
    const cleared = await mutate<RunResult>(f.user, UPDATE_RUN, { id: playedId, input: { subscription: null, copyId: null } });
    check("null clears the subscription and copy", [cleared.run?.subscription, cleared.run?.copy, cleared.run?.method], [null, null, "EMULATOR"]);

    const runNotes = (id: string) => prisma.run.findUniqueOrThrow({ where: { id } }).then((row) => row.notes);
    const noted = await mutate<{ success: boolean; error: Failure; run: { notes: string | null } | null }>(
      f.user,
      `mutation($id: ID!, $input: UpdateRunInput!) { updateRun(id: $id, input: $input) { success error { code field } run { notes } } }`,
      { id: playedId, input: { notes: "  Hard mode, no deaths  " } }
    );
    check("the owner reads back the notes they set, trimmed", [noted.success, noted.run?.notes], [true, "Hard mode, no deaths"]);
    const tooLong = await mutate<RunResult>(f.user, UPDATE_RUN, { id: playedId, input: { notes: "x".repeat(2001) } });
    check("notes over 2000 characters fail", [tooLong.error?.code, tooLong.error?.field], ["VALIDATION_ERROR", "notes"]);
    const paused = await mutate<RunResult>(f.user, UPDATE_RUN, { id: playedId, input: { status: "PAUSED" } });
    check("leaving notes out keeps them", [paused.success, await runNotes(playedId)], [true, "Hard mode, no deaths"]);
    const blanked = await mutate<RunResult>(f.user, UPDATE_RUN, { id: playedId, input: { notes: "  " } });
    check("an empty string clears the notes", [blanked.success, await runNotes(playedId)], [true, null]);

    check("removeCopy by the owner", code(await mutate(f.user, REMOVE_COPY, { id: myCopy.id })), "OK");
    check("the copy is gone", await prisma.copy.findUnique({ where: { id: myCopy.id } }), null);
    check("the run that used it stays, without a copy", (await prisma.run.findUnique({ where: { id: plannedId } }))?.copyId, null);

    check("deleteRun on another user's run is NOT_FOUND", code(await mutate(other, DELETE_RUN, { id: playedId })), "NOT_FOUND");
    check("deleteRun by the owner", code(await mutate(f.user, DELETE_RUN, { id: playedId })), "OK");
    check("the run is gone", await prisma.run.findUnique({ where: { id: playedId } }), null);
  }

  console.log("Ticking through GraphQL");

  {
    const f = await fixture();
    const other = await stranger();
    const base = await list(f, { platinum: true });
    const [a0, a1, platinum] = base.achievements;
    const unlinked = await list(f, { linked: false });
    const theirList = await prisma.achievementSet.create({
      data: {
        title: `Their list ${n()}`,
        gameId: f.game.id,
        type: AchievementSetType.CUSTOM,
        createdByUserId: other.id,
        releases: { connect: { id: f.release.id } },
        achievements: { create: { title: "Secret" } },
      },
      include: { achievements: true },
    });
    const start = async () =>
      (
        await mutate<RunResult>(f.user, CREATE_RUN, {
          input: { releaseId: f.release.id, status: "PLAYING", deviceId: f.release.platformId, method: "NATIVE" },
        })
      ).run!.id;
    const first = await start();
    const second = await start();

    const offList = await setTick(f.user, first, unlinked.achievements[0].id, true);
    check("ticking an item from a list not linked to the run's release fails", [offList.error?.code, offList.error?.field], ["VALIDATION_ERROR", "achievementId"]);
    check("ticking an item of another user's private list is NOT_FOUND", code(await setTick(f.user, first, theirList.achievements[0].id, true)), "NOT_FOUND");
    check("ticking an unknown item is NOT_FOUND", code(await setTick(f.user, first, "nope", true)), "NOT_FOUND");
    check("ticking in another user's run is NOT_FOUND", code(await setTick(other, first, a0.id, true)), "NOT_FOUND");
    check("unticking in another user's run is NOT_FOUND", code(await setTick(other, first, a0.id, false)), "NOT_FOUND");
    check("ticking signed out is refused", code(await setTick(null, first, a0.id, true)), "UNAUTHORIZED");
    check("the Platinum is never ticked by hand", code(await setTick(f.user, first, platinum.id, true)), "VALIDATION_ERROR");
    check("the refusals ticked nothing", await prisma.runAchievement.count({ where: { runId: { in: [first, second] } } }), 0);

    await setTick(f.user, first, a0.id, true);
    const twice = await setTick(f.user, first, a0.id, true);
    check(
      "ticking twice keeps one row",
      [twice.success, twice.run?.progress, await prisma.runAchievement.count({ where: { runId: first } })],
      [true, { ticked: 1, total: 2 }, 1]
    );
    const firstDone = await setTick(f.user, first, a1.id, true);
    check(
      "the last tick completes the run and answers with its trophy",
      [firstDone.run?.progress, firstDone.run?.completedAt !== null, firstDone.trophy?.run.id],
      [{ ticked: 2, total: 2 }, true, first]
    );
    check("trophy earnedAt is the run's completedAt", firstDone.trophy?.earnedAt, firstDone.run?.completedAt);

    await pause();
    await setTick(f.user, second, a0.id, true);
    const secondDone = await setTick(f.user, second, a1.id, true);
    check(
      "a second run completing: completedAt set, trophy stays on the first run",
      [secondDone.run?.completedAt !== null, secondDone.trophy?.run.id],
      [true, first]
    );
    const held = await myTrophies(f.user);
    check(
      "myTrophies: one trophy, history lists both complete runs, earliest first",
      [held.length, held[0]?.history.map((row) => row.id)],
      [1, [first, second]]
    );

    // Load-bearing: unticking passes { unticked: true }, so the earning run gives the trophy up
    const unticked = await setTick(f.user, first, a0.id, false);
    check("unticking in the earning run clears its completedAt", [unticked.success, unticked.run?.completedAt], [true, null]);
    check("and moves the trophy to the other complete run", unticked.trophy?.run.id, second);
    check("the moved trophy's earnedAt is that run's completedAt", unticked.trophy?.earnedAt, secondDone.run?.completedAt);
    check("history drops the unticked run", unticked.trophy?.history.map((row) => row.id), [second]);

    await pause();
    const again = await setTick(f.user, first, a0.id, true);
    check("re-ticking completes the first run again; the trophy stays on the earlier second", again.trophy?.run.id, second);
    const deleted = await mutate<RunResult>(f.user, DELETE_RUN, { id: second });
    check("deleteRun on the earning run moves the trophy to the other complete run", [deleted.success, deleted.trophy?.run.id], [true, first]);
    check("the moved trophy's earnedAt is the first run's new completedAt", deleted.trophy?.earnedAt, again.run?.completedAt);

    const added = await list(f);
    const raised = await setTick(f.user, first, added.achievements[0].id, true);
    check(
      "ticking an item of a list added after the trophy keeps it",
      [raised.run?.completedAt, raised.trophy?.run.id, raised.trophy?.earnedAt, raised.run?.progress],
      [again.run?.completedAt, first, again.run?.completedAt, { ticked: 3, total: 4 }]
    );
    const noop = await setTick(f.user, first, added.achievements[1].id, false);
    check(
      "unticking an item that isn't ticked changes nothing",
      [noop.success, noop.run?.completedAt, noop.trophy?.run.id],
      [true, again.run?.completedAt, first]
    );
    const dropped = await mutate<RunResult>(f.user, UPDATE_RUN, { id: first, input: { status: "DROPPED" } });
    check("a status change keeps the trophy", [dropped.run?.status, dropped.trophy?.run.id], ["DROPPED", first]);

    const gone = await setTick(f.user, first, a1.id, false);
    check("unticking in the only complete run: completedAt cleared, trophy gone", [gone.run?.completedAt, gone.trophy], [null, null]);
    check("myTrophies is empty", await myTrophies(f.user), []);
    const finished = await mutate<RunResult>(f.user, UPDATE_RUN, { id: first, input: { status: "COMPLETED" } });
    check("status COMPLETED on an incomplete run: no trophy", [finished.run?.status, finished.run?.completedAt, finished.trophy], ["COMPLETED", null, null]);

    await mutate<RunResult>(f.user, DELETE_RUN, { id: first });
    const solo = await start();
    for (const achievement of [a0, ...added.achievements]) await setTick(f.user, solo, achievement.id, true);
    check("a new run completing earns the trophy", (await setTick(f.user, solo, a1.id, true)).trophy?.run.id, solo);
    const soloDeleted = await mutate<RunResult>(f.user, DELETE_RUN, { id: solo });
    check("deleteRun on the only complete run: trophy gone", [soloDeleted.success, soloDeleted.trophy, await myTrophies(f.user)], [true, null, []]);
  }

  console.log("Release.myTrophy");

  {
    const f = await fixture();
    const other = await stranger();
    const { achievements } = await list(f, { count: 1 });
    const earning = await newRun(f);
    await tick(earning.id, achievements);
    await settleRun(prisma, earning.id);
    const q = `query($id: ID!) { release(id: $id) { myTrophy { id run { id } } } }`;
    const view = async (user: User | null) =>
      (await gql<{ release: { myTrophy: { id: string; run: { id: string } } | null } }>(user, q, { id: f.release.id })).release.myTrophy;
    const mine = await trophies(f);
    check("myTrophy: the holder sees their trophy on the run it points at", await view(f.user), { id: mine[0].id, run: { id: mine[0].runId } });
    check("myTrophy: another signed-in user gets null", await view(other), null);
    check("myTrophy: a signed-out viewer gets null", await view(null), null);
    await untick(earning.id, achievements[0].id);
    await settleRun(prisma, earning.id, { unticked: true });
    check("myTrophy: null once the holder loses the trophy", await view(f.user), null);
  }

  console.log("Unticking outside the gating lists");

  {
    // A holder whose bar was raised after they earned the trophy unticks items
    // that don't gate it: their own private list, a list that doesn't count,
    // and a DLC list their edition doesn't include. Only a gating untick clears.
    const f = await fixture();
    const base = await list(f, { count: 1 });
    const privateList = await list(f, { count: 1, type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PRIVATE });
    await prisma.achievementSet.update({ where: { id: privateList.set.id }, data: { createdByUserId: f.user.id } });
    const restating = await list(f, { count: 1, counts: false });
    const dlc = await prisma.dLC.create({ data: { gameId: f.game.id, name: `Expansion ${n()}`, slug: `expansion-${counter}` } });
    const excluded = await list(f, { count: 1, dlcId: dlc.id });
    const holder = (
      await mutate<RunResult>(f.user, CREATE_RUN, {
        input: { releaseId: f.release.id, status: "PLAYING", deviceId: f.release.platformId, method: "NATIVE" },
      })
    ).run!.id;
    const extras = [privateList, restating, excluded].map((extra) => extra.achievements[0]);
    for (const extra of extras) await setTick(f.user, holder, extra.id, true);
    const earned = await setTick(f.user, holder, base.achievements[0].id, true);
    check("the holder completes on the gating list alone", [earned.run?.progress, earned.trophy?.run.id], [{ ticked: 1, total: 1 }, holder]);
    await list(f, { count: 1 });
    const raised = await prisma.run.findUniqueOrThrow({ where: { id: holder } });
    check("a new gating list raises the bar without taking the trophy", [raised.completedAt?.toISOString(), (await trophies(f)).length], [earned.run?.completedAt, 1]);
    const kept = [];
    for (const extra of extras) {
      const result = await setTick(f.user, holder, extra.id, false);
      kept.push([result.success, result.run?.completedAt, result.trophy?.run.id]);
    }
    check(
      "unticking a private, a non-counting and an excluded-DLC item keeps completedAt and the trophy",
      kept,
      extras.map(() => [true, earned.run?.completedAt, holder])
    );
    const cleared = await setTick(f.user, holder, base.achievements[0].id, false);
    check("unticking a gating item clears completedAt and the trophy", [cleared.run?.completedAt, cleared.trophy], [null, null]);
  }

  console.log("Progress batched per request");

  {
    // Four runs of one user on two releases, with ticks the filters must drop:
    // a list that doesn't count, a Platinum, a DLC list g's edition lacks and
    // a list not linked to g. f's edition includes its DLC, so that list gates.
    const f = await fixture();
    const g = await fixture();
    const onG = { user: f.user, release: g.release };
    const fDlc = await prisma.dLC.create({ data: { gameId: f.game.id, name: "Expansion", slug: "expansion" } });
    await prisma.edition.update({ where: { id: f.edition.id }, data: { includedDlcs: { connect: { id: fDlc.id } } } });
    const gDlc = await prisma.dLC.create({ data: { gameId: g.game.id, name: "Expansion", slug: "expansion" } });
    const fList = await list(f, { count: 3, platinum: true });
    const fRestating = await list(f, { count: 1, counts: false });
    const fExpansion = await list(f, { count: 1, dlcId: fDlc.id });
    const gList = await list(g, { count: 2 });
    const gExcluded = await list(g, { count: 1, dlcId: gDlc.id });
    const gUnlinked = await list(g, { count: 1, linked: false });
    const runs = [await newRun(f), await newRun(f), await newRun(onG), await newRun(onG)];
    await tick(runs[0].id, [...fList.achievements.slice(0, 2), ...fRestating.achievements]);
    await tick(runs[1].id, [...fList.achievements, ...fExpansion.achievements]);
    await tick(runs[2].id, [...gList.achievements.slice(0, 1), ...gExcluded.achievements, ...gUnlinked.achievements]);
    const expected = Object.fromEntries(await Promise.all(runs.map(async (row) => [row.id, await runProgress(prisma, row.id)])));
    check("runProgress on the fixture", runs.map((row) => expected[row.id]), [
      { ticked: 2, total: 4 },
      { ticked: 4, total: 4 },
      { ticked: 1, total: 2 },
      { ticked: 0, total: 2 },
    ]);

    const listed = await counted<{ myRuns: Array<{ id: string; progress: { ticked: number; total: number } }> }>(
      f.user,
      "{ myRuns { id progress { ticked total } } }"
    );
    const rows = listed.data.myRuns;
    const queries = listed.queries;
    check(
      "myRuns { progress } matches runProgress for every run",
      Object.fromEntries(rows.map((row) => [row.id, { ...row.progress }])),
      expected
    );
    check("and costs one tick count and one total count, however many releases", queries.sort(), ["$queryRaw", "$queryRaw", "Run.findMany"]);
  }

  console.log("Trophies on profiles");

  {
    const f = await fixture();
    const other = await stranger();
    const base = await list(f);
    const mine = await prisma.achievementSet.create({
      data: {
        title: `My list ${n()}`,
        gameId: f.game.id,
        type: AchievementSetType.CUSTOM,
        createdByUserId: f.user.id,
        releases: { connect: { id: f.release.id } },
        achievements: { create: { title: "Private goal" } },
      },
      include: { achievements: true },
    });
    const copy = await prisma.copy.create({ data: { userId: f.user.id, productId: (await productHolding(f.release)).id } });
    const runId = (
      await mutate<RunResult>(f.user, CREATE_RUN, {
        input: { releaseId: f.release.id, status: "PLAYING", deviceId: f.release.platformId, method: "NATIVE", copyId: copy.id, notes: "Paid too much" },
      })
    ).run!.id;
    check("the owner ticks an item of their own private list", code(await setTick(f.user, runId, mine.achievements[0].id, true)), "OK");
    for (const achievement of base.achievements) await setTick(f.user, runId, achievement.id, true);

    type Seen = {
      history: Array<{ id: string }>;
      run: { id: string; notes: string | null; copy: { id: string } | null; achievements: Array<{ achievement: { id: string } }> };
    };
    const profile = (viewer: User | null) =>
      gql<{ userTrophies: { edges: Array<{ node: Seen }> } }>(
        viewer,
        `query($id: ID!) { userTrophies(userId: $id) { edges { node { history { id } run { id notes copy { id } achievements { achievement { id } } } } } } }`,
        { id: f.user.id }
      ).then((data) => data.userTrophies.edges.map((edge) => edge.node));
    const [publicView] = await profile(null);
    check("userTrophies is public", [publicView?.run.id, publicView?.history.map((row) => row.id)], [runId, [runId]]);
    check("other viewers don't see the run's copy", publicView?.run.copy, null);
    check("anonymous viewers don't see the run's notes", publicView?.run.notes, null);
    check("another signed-in user doesn't see the run's notes", (await profile(other))[0]?.run.notes, null);
    check(
      "other viewers don't see ticks in the owner's private list",
      publicView?.run.achievements.map((row) => row.achievement.id).sort(),
      base.achievements.map((row) => row.id).sort()
    );
    const [ownView] = await profile(f.user);
    check("the owner sees the copy and the notes set on createRun", [ownView?.run.copy?.id, ownView?.run.notes], [copy.id, "Paid too much"]);
    check("the owner sees every tick", ownView?.run.achievements.length, 3);
    check("another signed-in user sees them too", (await profile(other)).length, 1);
  }

  console.log("Player stats and runs");

  {
    // A completes one release (a Platinum ticked by a script stays out), half-ticks
    // a second, replays the first, plans a run, and ticks their own private list
    // on a third release whose only other list doesn't count. B also plays.
    const a = await fixture();
    const second = await fixture();
    const ungated = await fixture();
    const b = await stranger();
    const nobody = await stranger();
    const first = await list(a, { count: 2, platinum: true });
    const [gold, silver] = first.achievements;
    const [silver2, bronze, bronze2] = (await list(second, { count: 3 })).achievements;
    for (const [id, tier] of [[gold.id, AchievementTier.GOLD], [silver.id, AchievementTier.SILVER], [silver2.id, AchievementTier.SILVER]] as const) {
      await prisma.achievement.update({ where: { id }, data: { tier } });
    }
    await list(ungated, { count: 1, counts: false });
    const draft = await prisma.achievementSet.create({
      data: {
        title: `Draft ${n()}`,
        gameId: ungated.game.id,
        type: AchievementSetType.CUSTOM,
        createdByUserId: a.user.id,
        releases: { connect: { id: ungated.release.id } },
        achievements: { create: { title: "Private goal", tier: AchievementTier.GOLD } },
      },
      include: { achievements: true },
    });
    const copy = await prisma.copy.create({ data: { userId: a.user.id, productId: (await productHolding(a.release)).id } });
    const done = await prisma.run.create({
      data: {
        userId: a.user.id,
        releaseId: a.release.id,
        status: RunStatus.COMPLETED,
        deviceId: a.release.platformId,
        method: PlayMethod.NATIVE,
        copyId: copy.id,
        subscription: Subscription.NINTENDO_SWITCH_ONLINE,
        notes: "Secret",
      },
    });
    await tick(done.id, first.achievements);
    await settleRun(prisma, done.id);
    const replay = await newRun(a);
    await tick(replay.id, [gold]);
    const partial = await newRun({ user: a.user, release: second.release });
    await tick(partial.id, [silver2, bronze]);
    const planned = await newRun({ user: a.user, release: second.release }, RunStatus.BACKLOG);
    const drafting = await newRun({ user: a.user, release: ungated.release });
    await tick(drafting.id, draft.achievements);
    const theirs = await newRun({ user: b, release: a.release });
    await tick(theirs.id, [gold, silver]);
    await settleRun(prisma, theirs.id);
    await tick((await newRun({ user: b, release: second.release })).id, [bronze2]);
    check("fixture: A and B each hold one trophy", [(await trophies(a)).length, (await trophies({ user: b, release: a.release })).length], [1, 1]);

    const STATS = `query($id: ID!) { user(id: $id) { trophyCount achievementCount stats { goldCount silverCount bronzeCount completionRate } } }`;
    type Stats = { trophyCount: number; achievementCount: number; stats: { goldCount: number; silverCount: number; bronzeCount: number; completionRate: number } };
    const stats = async (viewer: User | null, id: string) => (await gql<{ user: Stats }>(viewer, STATS, { id })).user;
    const seenByB = await stats(b, a.user.id);
    check(
      "A's trophyCount, achievementCount and tier counts",
      [seenByB.trophyCount, seenByB.achievementCount, seenByB.stats.goldCount, seenByB.stats.silverCount, seenByB.stats.bronzeCount],
      [1, 4, 1, 2, 1]
    );
    check("A's completionRate is 1 trophy over 2 releases with gating lists, in percent", seenByB.stats.completionRate, 50);
    check("the stats are the same for A, B and a signed-out viewer", [await stats(a.user, a.user.id), await stats(null, a.user.id)], [seenByB, seenByB]);
    check("a user with no runs has zero stats and a completionRate of 0", await stats(null, nobody.id), {
      trophyCount: 0,
      achievementCount: 0,
      stats: { goldCount: 0, silverCount: 0, bronzeCount: 0, completionRate: 0 },
    });
    check(
      "the stats cost a fixed set of grouped queries, none per run",
      (await counted<{ user: Stats }>(b, STATS, { id: a.user.id })).queries,
      // Block.findMany and User.findMany: who the viewer can't see, once per request (lib/moderation.ts)
      ["Achievement.groupBy", "Achievement.groupBy", "Block.findMany", "Release.findMany", "Run.groupBy", "Trophy.count", "Trophy.count", "User.findMany", "User.findUnique"]
    );

    type PublicRun = {
      id: string;
      status: string;
      release: { id: string };
      completedAt: string | null;
      progress: { ticked: number; total: number };
      notes: string | null;
      copy: { id: string } | null;
      subscription: string | null;
      device: { id: string } | null;
      method: string | null;
    };
    const USER_RUNS = (args = "") =>
      `query($id: ID!) { userRuns(userId: $id${args}) { id status release { id } completedAt progress { ticked total } notes copy { id } subscription device { id } method } }`;
    const userRuns = async (viewer: User | null, args = "") => (await gql<{ userRuns: PublicRun[] }>(viewer, USER_RUNS(args), { id: a.user.id })).userRuns;
    const listedForB = await userRuns(b);
    const doneForB = listedForB.find((row) => row.id === done.id);
    check(
      "B sees A's run status, release, completion and progress",
      [doneForB?.status, doneForB?.release.id, doneForB?.completedAt !== null, doneForB?.progress],
      ["COMPLETED", a.release.id, true, { ticked: 2, total: 2 }]
    );
    const hidden = (row?: PublicRun) => [row?.notes, row?.copy, row?.subscription, row?.device, row?.method];
    check("B sees null notes, copy, subscription, device and method", hidden(doneForB), [null, null, null, null, null]);
    check("so does a signed-out viewer", hidden((await userRuns(null)).find((row) => row.id === done.id)), [null, null, null, null, null]);
    check(
      "the owner sees them",
      hidden((await userRuns(a.user)).find((row) => row.id === done.id)),
      ["Secret", { id: copy.id }, "NINTENDO_SWITCH_ONLINE", { id: a.release.platformId }, "NATIVE"]
    );
    const stamps = async (viewer: User | null) =>
      (await gql<{ userRuns: { id: string; createdAt: string; updatedAt: string | null }[] }>(viewer, `query($id: ID!) { userRuns(userId: $id) { id createdAt updatedAt } }`, { id: a.user.id })).userRuns.find((row) => row.id === done.id);
    const ownerStamps = await stamps(a.user);
    check("Run.createdAt is public and updatedAt is the owner's only", [(await stamps(b))?.createdAt === ownerStamps?.createdAt, (await stamps(b))?.updatedAt, (await stamps(null))?.updatedAt, typeof ownerStamps?.updatedAt], [true, null, null, "string"]);
    const copyRow = (await gql<{ userRuns: { id: string; copy: { createdAt: string; updatedAt: string } | null }[] }>(a.user, `query($id: ID!) { userRuns(userId: $id) { id copy { createdAt updatedAt } } }`, { id: a.user.id })).userRuns.find((row) => row.id === done.id)?.copy;
    check("Copy has createdAt and updatedAt", [typeof copyRow?.createdAt, typeof copyRow?.updatedAt], ["string", "string"]);
    check(
      "userRuns lists A's runs and nobody else's",
      listedForB.map((row) => row.id).sort(),
      [done.id, replay.id, partial.id, planned.id, drafting.id].sort()
    );
    check("userRuns(status:) filters", (await userRuns(b, ", status: BACKLOG")).map((row) => row.id), [planned.id]);
    const page = async (args: string) => (await userRuns(b, args)).map((row) => row.id);
    const page1 = await page(", first: 2");
    const page2 = await page(`, first: 2, after: "${page1[1]}"`);
    const page3 = await page(`, first: 2, after: "${page2[1]}"`);
    check("first and after page through the same list", [page1.length, [...page1, ...page2, ...page3]], [2, listedForB.map((row) => row.id)]);
    // A's first run is the oldest; editing its private notes mustn't move it up for B
    await prisma.run.update({ where: { id: done.id }, data: { notes: "Secret" } });
    check("userRuns lists the newest-added run first, however recently one was edited", (await userRuns(b)).map((row) => row.id).at(-1), done.id);
    check(
      "userRuns with progress and device costs one run query, one tick count and one total count",
      (await counted(b, `query($id: ID!) { userRuns(userId: $id) { id device { id } progress { ticked total } } }`, { id: a.user.id })).queries,
      ["$queryRaw", "$queryRaw", "Block.findMany", "Run.findMany", "User.findMany"]
    );

    const myRuns = async (viewer: User, args: string) =>
      (await gql<{ myRuns: Array<{ id: string }> }>(viewer, `{ myRuns${args} { id } }`)).myRuns.map((row) => row.id).sort();
    check("myRuns(gameId:) returns only that game's runs", await myRuns(a.user, `(gameId: "${a.game.id}")`), [done.id, replay.id].sort());
    check("myRuns(releaseId:) returns only that release's runs", await myRuns(a.user, `(releaseId: "${second.release.id}")`), [partial.id, planned.id].sort());
    check("the filters combine with status", await myRuns(a.user, `(releaseId: "${second.release.id}", status: BACKLOG)`), [planned.id]);
    check("myRuns(gameId:) stays the viewer's own", await myRuns(b, `(gameId: "${a.game.id}")`), [theirs.id]);

    // A plans a third gated release, a run that doesn't count against the rate
    const backlogOnly = await fixture();
    await list(backlogOnly, { count: 1 });
    await newRun({ user: a.user, release: backlogOnly.release }, RunStatus.BACKLOG);
    check("a release with only a backlog run doesn't count against completionRate", (await stats(null, a.user.id)).stats.completionRate, 50);

    // A's first release stops gating: the trophy stays, but leaves completionRate
    await prisma.achievementSet.update({ where: { id: first.set.id }, data: { countsTowardTrophy: false } });
    await settleReleaseTrophies(prisma, a.release.id);
    const lowered = await stats(null, a.user.id);
    check("a trophy on a release that stopped gating counts in trophyCount, not completionRate", [lowered.trophyCount, lowered.stats.completionRate], [1, 0]);
  }

  {
    // gamesPlayedCount: distinct Games with a run past the backlog, public
    const one = await fixture();
    const two = await fixture();
    const three = await fixture();
    const remaster = await prisma.edition.create({ data: { gameId: one.game.id, name: "Remaster", slug: "remaster" } });
    const port = await prisma.release.create({ data: { editionId: remaster.id, platformId: (await platform()).id } });
    await newRun(one);
    await newRun({ user: one.user, release: port }, RunStatus.COMPLETED);
    await newRun({ user: one.user, release: two.release }, RunStatus.PAUSED);
    await newRun({ user: one.user, release: three.release }, RunStatus.BACKLOG);
    const PLAYED = `query($id: ID!) { user(id: $id) { gamesPlayedCount } }`;
    const played = async (viewer: User | null, id: string) => (await gql<{ user: { gamesPlayedCount: number } }>(viewer, PLAYED, { id })).user.gamesPlayedCount;
    const viewer = await stranger();
    check("gamesPlayedCount counts distinct games with a run past the backlog", await played(one.user, one.user.id), 2);
    check("another viewer and a signed-out viewer see the same count", [await played(viewer, one.user.id), await played(null, one.user.id)], [2, 2]);
    check("a user with no runs has played 0 games", await played(null, viewer.id), 0);
  }

  console.log("Trophy holders");

  {
    // Three players earn the trophy in turn, the second on another release of the game
    const h = await fixture();
    const other = await prisma.release.create({ data: { editionId: h.edition.id, platformId: (await platform()).id } });
    const only = await list(h, { count: 1 });
    await prisma.achievementSet.update({ where: { id: only.set.id }, data: { releases: { connect: { id: other.id } } } });
    const players = [h.user, await stranger(), await stranger()];
    const releases = [h.release, other, h.release];
    for (const [index, player] of players.entries()) {
      await prisma.user.update({ where: { id: player.id }, data: { profile: { update: { name: `Player ${index + 1}` } }, email: `player${index + 1}@example.com` } });
      const earning = await newRun({ user: player, release: releases[index] });
      await tick(earning.id, only.achievements);
      await settleRun(prisma, earning.id);
      await pause();
    }
    type Holder = { earnedAt: string; release: { id: string }; user: { id: string; name: string | null; avatarUrl: string | null } };
    const HOLDER = "earnedAt release { id } user { id name avatarUrl }";
    const releaseTrophies = async (args = "") =>
      (await gql<{ release: { trophies: Holder[] } }>(null, `query($id: ID!) { release(id: $id) { trophies${args} { ${HOLDER} } } }`, { id: h.release.id }))
        .release.trophies;
    const gameHolders = async (args = "") =>
      (await gql<{ game: { trophyHolders: Holder[] } }>(null, `query($id: ID) { game(id: $id) { trophyHolders${args} { ${HOLDER} } } }`, { id: h.game.id }))
        .game.trophyHolders;
    const ids = (rows: Holder[]) => rows.map((row) => row.user.id);
    const [first, second, third] = players.map((player) => player.id);
    const onRelease = await releaseTrophies();
    check("Release.trophies lists the release's holders newest first", ids(onRelease), [third, first]);
    check("each with the user's public fields", onRelease[0]?.user, { id: third, name: "Player 3", avatarUrl: null });
    check("Game.trophyHolders lists every release's holders newest first", ids(await gameHolders()), [third, second, first]);
    check("first limits both", [ids(await releaseTrophies("(first: 1)")), ids(await gameHolders("(first: 2)"))], [[third], [third, second]]);
    const earnedAt = (await gameHolders()).map((row) => row.earnedAt);
    check("newest first means earnedAt descending", earnedAt, [...earnedAt].sort().reverse());
    const userType = await gql<{ trophy: { fields: Array<{ name: string; type: { ofType: { name: string } | null } }> } | null; user: { fields: Array<{ name: string }> } | null }>(
      null,
      `{ trophy: __type(name: "Trophy") { fields { name type { ofType { name } } } } user: __type(name: "PublicUser") { fields { name } } }`
    );
    check(
      "Trophy.user is a PublicUser with only id, name and avatarUrl, so no email or role",
      [userType.trophy?.fields.find((field) => field.name === "user")?.type.ofType?.name, userType.user?.fields.map((field) => field.name).sort()],
      ["PublicUser", ["avatarUrl", "id", "name"]]
    );

    // Player 1 also earns the trophy on the other release, last of all
    const again = await newRun({ user: h.user, release: other });
    await tick(again.id, only.achievements);
    await settleRun(prisma, again.id);
    const holders = await gameHolders();
    check(
      "a user with trophies on two of the game's releases is one holder, with the newer trophy, newest first",
      holders.map((row) => [row.user.id, row.release.id]),
      [[first, other.id], [third, h.release.id], [second, other.id]]
    );
    check("first still caps the holders", ids(await gameHolders("(first: 2)")), [first, third]);
    check("Release.trophies still lists each of the release's holders", ids(await releaseTrophies()), [third, first]);
  }

  console.log("Achievement rarity");

  {
    // A, B and C run the list's release; only A ticks x, in two runs. D ticked
    // x in a run of another release the list isn't linked to, so D isn't one
    // of the list's players. A also ticks an item of their own draft list.
    const f = await fixture();
    const elsewhere = await prisma.release.create({ data: { editionId: f.edition.id, platformId: (await platform()).id } });
    const [b, c, d] = [await stranger(), await stranger(), await stranger()];
    const main = await list(f, { count: 2 });
    const longer = await list(f, { count: 5, platinum: true });
    const [x, y] = main.achievements;
    const draft = await prisma.achievementSet.create({
      data: {
        title: `Draft ${n()}`,
        gameId: f.game.id,
        type: AchievementSetType.CUSTOM,
        createdByUserId: f.user.id,
        releases: { connect: { id: f.release.id } },
        achievements: { create: { title: "Private goal" } },
      },
      include: { achievements: true },
    });
    const [goal] = draft.achievements;
    const replay = await newRun(f);
    await tick((await newRun(f)).id, [x, goal]);
    await tick(replay.id, [x]);
    await newRun({ user: b, release: f.release });
    await newRun({ user: c, release: f.release }, RunStatus.BACKLOG);
    // A share only shows from 10 players, so 7 more make the list's 3 players 10
    for (let i = 0; i < 7; i++) await newRun({ user: await stranger(), release: f.release });
    await tick((await newRun({ user: d, release: elsewhere })).id, [x]);
    const lonely = await fixture();
    const unplayed = await list(lonely, { count: 1, platinum: true });

    type Rarity = { id: string; earnedPercent: number | null };
    const RARITY = `query($id: ID) { game(id: $id) { achievementSets { id achievements { id earnedPercent } } } }`;
    const rarity = async (viewer: User | null, gameId = f.game.id) =>
      Object.fromEntries(
        (await gql<{ game: { achievementSets: Array<{ achievements: Rarity[] }> } }>(viewer, RARITY, { id: gameId })).game.achievementSets
          .flatMap((set) => set.achievements)
          .map((row) => [row.id, row.earnedPercent])
      );
    const seenByB = await rarity(b);
    check("1 of the list's 10 players ticked x, so earnedPercent is 10", seenByB[x.id], 10);
    check("nobody ticked y, so it's 0", seenByB[y.id], 0);
    const unplayedSeen = await rarity(b, lonely.game.id);
    check(
      "a list nobody has a run for has a null earnedPercent, its Platinum too",
      unplayed.achievements.map((row) => unplayedSeen[row.id]),
      [null, null]
    );
    check("signed out reads the same", await rarity(null), seenByB);

    check("another viewer can't reach the draft list's achievement", goal.id in seenByB, false);
    const releaseSets = await gql<{ release: { achievementSets: Array<{ achievements: Rarity[] }> } }>(
      b,
      `query($id: ID!) { release(id: $id) { achievementSets { achievements { id earnedPercent } } } }`,
      { id: f.release.id }
    );
    check(
      "nor through the release",
      releaseSets.release.achievementSets.some((set) => set.achievements.some((row) => row.id === goal.id)),
      false
    );
    check("the owner sees its earnedPercent", (await rarity(f.user))[goal.id], 10);
    const { loadEarnedPercent } = await import("../src/schema/types/achievement.js");
    check(
      "and earnedPercent itself resolves the draft for its owner only",
      [await loadEarnedPercent({ prisma, user: f.user }, goal), await loadEarnedPercent({ prisma, user: b }, goal)].map((value) => value !== null),
      [true, false]
    );

    check(
      "a page of 8 achievements in 2 lists, a Platinum among them, costs a player count and a grouped tick count per list, none per achievement",
      (await counted(b, RARITY, { id: f.game.id })).queries,
      ["$queryRaw", "$queryRaw", "Game.findUnique", "User.count", "User.count"]
    );
    check("fixture: both lists are on the page", Object.keys(seenByB).length, main.achievements.length + longer.achievements.length);

    // The Platinum is never ticked: earning it means holding the trophy
    const p = await fixture();
    const withPlatinum = await list(p, { count: 1, platinum: true });
    const [item, platinum] = withPlatinum.achievements;
    const holding = await newRun(p);
    await tick(holding.id, [item]);
    await settleRun(prisma, holding.id);
    await newRun({ user: await stranger(), release: p.release });
    check("fixture: 1 of the 2 players holds the trophy", (await trophies(p)).length, 1);
    check(
      "under 10 players there's no share yet, earned or not",
      Object.values(await rarity(null, p.game.id)),
      [null, null]
    );
    for (let i = 0; i < 8; i++) await newRun({ user: await stranger(), release: p.release });
    check("a Platinum where 1 of 10 players holds the trophy shows 10", (await rarity(null, p.game.id))[platinum.id], 10);
  }

  console.log("Sell list");

  {
    const f = await fixture();
    const other = await stranger();
    const product = await productHolding(f.release);
    const mine = await prisma.copy.create({ data: { userId: f.user.id, productId: product.id } });
    const theirs = await prisma.copy.create({ data: { userId: other.id, productId: product.id } });
    type SellItem = { id: string; price: number | null; status: string; copy: { id: string } };
    type SellResult = { success: boolean; error: Failure; item: SellItem | null };
    const SELL_RESULT = "success error { code field } item { id price status copy { id } }";
    const ADD = `mutation($input: AddToSellListInput!) { addToSellList(input: $input) { ${SELL_RESULT} } }`;
    const UPDATE = `mutation($id: ID!, $input: UpdateSellListItemInput!) { updateSellListItem(id: $id, input: $input) { ${SELL_RESULT} } }`;
    const SOLD = `mutation($id: ID!, $input: MarkAsSoldInput!) { markAsSold(id: $id, input: $input) { ${SELL_RESULT} } }`;
    const REMOVE = `mutation($id: ID!) { removeFromSellList(id: $id) { ${SELL_RESULT} } }`;

    check("addToSellList signed out is refused", code(await mutate(null, ADD, { input: { copyId: mine.id } })), "UNAUTHORIZED");
    check("another user's copy can't be listed", code(await mutate(f.user, ADD, { input: { copyId: theirs.id } })), "NOT_FOUND");
    check("an unknown copy is NOT_FOUND", code(await mutate(f.user, ADD, { input: { copyId: "nope" } })), "NOT_FOUND");
    check("an empty copy id is NOT_FOUND", code(await mutate(f.user, ADD, { input: { copyId: "" } })), "NOT_FOUND");
    check("a negative asking price is rejected", code(await mutate(f.user, ADD, { input: { copyId: mine.id, price: -1 } })), "VALIDATION_ERROR");
    check("overlong notes are rejected", code(await mutate(f.user, ADD, { input: { copyId: mine.id, notes: "x".repeat(2001) } })), "VALIDATION_ERROR");
    check("the refusals listed nothing", await prisma.sellListItem.count(), 0);

    const listed = await mutate<SellResult>(f.user, ADD, { input: { copyId: mine.id, price: 40 } });
    check("addToSellList lists my copy as ACTIVE", [listed.item?.copy.id, listed.item?.price, listed.item?.status], [mine.id, 40, "ACTIVE"]);
    const itemId = listed.item!.id;
    check("listing it again returns the same item", (await mutate<SellResult>(f.user, ADD, { input: { copyId: mine.id } })).item?.id, itemId);
    check("one row exists", await prisma.sellListItem.count({ where: { userId: f.user.id } }), 1);

    check("another user can't update it", code(await mutate(other, UPDATE, { id: itemId, input: { price: 1 } })), "NOT_FOUND");
    check("a negative price on update is rejected", code(await mutate(f.user, UPDATE, { id: itemId, input: { price: -2 } })), "VALIDATION_ERROR");
    check("update changes the price", (await mutate<SellResult>(f.user, UPDATE, { id: itemId, input: { price: 35 } })).item?.price, 35);
    check("another user can't mark it sold", code(await mutate(other, SOLD, { id: itemId, input: { salePrice: 1 } })), "NOT_FOUND");
    check("a negative sale price is rejected", code(await mutate(f.user, SOLD, { id: itemId, input: { salePrice: -1 } })), "VALIDATION_ERROR");
    check("another user can't remove it", code(await mutate(other, REMOVE, { id: itemId })), "NOT_FOUND");

    const stats = (user: User) =>
      gql<{ mySellList: Array<{ id: string }>; sellListStats: Record<string, number>; isInSellList: boolean }>(
        user,
        `query($copyId: ID!) { mySellList { id } sellListStats { activeCount soldCount totalAskingValue totalSoldValue } isInSellList(copyId: $copyId) }`,
        { copyId: mine.id }
      );
    const before = await stats(f.user);
    check(
      "queries show the active listing",
      [before.mySellList.map((row) => row.id), before.sellListStats, before.isInSellList],
      [[itemId], { activeCount: 1, soldCount: 0, totalAskingValue: 35, totalSoldValue: 0 }, true]
    );
    const strangerView = await stats(other);
    check("another user's lists are empty", [strangerView.mySellList, strangerView.isInSellList], [[], false]);

    const sold = await mutate<SellResult>(f.user, SOLD, { id: itemId, input: { salePrice: 30 } });
    check("markAsSold sets SOLD", [sold.success, sold.item?.status], [true, "SOLD"]);
    const row = await prisma.sellListItem.findUniqueOrThrow({ where: { id: itemId } });
    check("with the sale price and a date", [row.salePrice, row.soldAt instanceof Date], [30, true]);
    check("the copy is kept", (await prisma.copy.findUnique({ where: { id: mine.id } }))?.id, mine.id);
    const failure = async (source: string, variables: Record<string, unknown>) => {
      const result = await mutate<{ success: boolean; error: { code: string; field: string | null; message: string } | null }>(
        f.user,
        source.replace("error { code field }", "error { code field message }"),
        variables
      );
      return [result.error?.code, result.error?.message];
    };
    check("a sold item can't be sold again", await failure(SOLD, { id: itemId, input: { salePrice: 31 } }), ["VALIDATION_ERROR", "That item is already sold."]);
    check("or removed", await failure(REMOVE, { id: itemId }), ["VALIDATION_ERROR", "That item is already sold."]);
    const after = await gql<{ mySellHistory: Array<{ id: string }>; sellListStats: Record<string, number>; isInSellList: boolean }>(
      f.user,
      `query($copyId: ID!) { mySellHistory { id } sellListStats { activeCount soldCount totalAskingValue totalSoldValue } isInSellList(copyId: $copyId) }`,
      { copyId: mine.id }
    );
    check(
      "history and stats move to sold",
      [after.mySellHistory.map((r) => r.id), after.sellListStats, after.isInSellList],
      [[itemId], { activeCount: 0, soldCount: 1, totalAskingValue: 0, totalSoldValue: 30 }, false]
    );

    const second = await prisma.copy.create({ data: { userId: f.user.id, productId: product.id } });
    const secondItem = (await mutate<SellResult>(f.user, ADD, { input: { copyId: second.id } })).item!.id;
    check("removeFromSellList marks it REMOVED", (await mutate<SellResult>(f.user, REMOVE, { id: secondItem })).item?.status, "REMOVED");
    const listing = (status = "") =>
      gql<{ mySellList: Array<{ id: string; status: string }> }>(f.user, `{ mySellList${status} { id status } }`).then((r) => r.mySellList);
    check("mySellList leaves a withdrawn item out, keeping sold ones", await listing(), [{ id: itemId, status: "SOLD" }]);
    check("asking for REMOVED lists it", await listing("(filter: { status: REMOVED })"), [{ id: secondItem, status: "REMOVED" }]);
    check("a withdrawn item can't be sold: it's no longer listed", await failure(SOLD, { id: secondItem, input: {} }), ["VALIDATION_ERROR", "That item is no longer listed."]);
    check("and keeps the copy", (await prisma.copy.findUnique({ where: { id: second.id } }))?.id, second.id);
    check("a removed copy can be listed again, as the same row", (await mutate<SellResult>(f.user, ADD, { input: { copyId: second.id, price: 9 } })).item?.id, secondItem);
    check("which is ACTIVE with the new price", (await prisma.sellListItem.findUniqueOrThrow({ where: { id: secondItem } })).price, 9);
    check("deleting the copy deletes its listing", [await prisma.copy.deleteMany({ where: { id: second.id } }).then((r) => r.count), await prisma.sellListItem.count({ where: { id: secondItem } })], [1, 0]);
  }

  console.log("Play sessions");

  {
    const f = await fixture();
    const other = await stranger();
    const mine = await newRun(f);
    const theirs = await newRun({ user: other, release: f.release });
    type Session = { id: string; minutes: number; playedOn: string; notes: string | null; run: { id: string } };
    type SessionResult = { success: boolean; error: Failure; session: Session | null };
    const S = "success error { code field } session { id minutes playedOn notes run { id } }";
    const LOG = `mutation($input: LogPlaySessionInput!) { logPlaySession(input: $input) { ${S} } }`;
    const EDIT = `mutation($id: ID!, $input: UpdatePlaySessionInput!) { updatePlaySession(id: $id, input: $input) { ${S} } }`;
    const DROP = `mutation($id: ID!) { deletePlaySession(id: $id) { ${S} } }`;
    const day = "2026-12-01T00:00:00.000Z";

    check("logPlaySession signed out is refused", code(await mutate(null, LOG, { input: { runId: mine.id, playedOn: day, minutes: 30 } })), "UNAUTHORIZED");
    check("someone else's run is NOT_FOUND", code(await mutate(f.user, LOG, { input: { runId: theirs.id, playedOn: day, minutes: 30 } })), "NOT_FOUND");
    check("an empty run id is NOT_FOUND", code(await mutate(f.user, LOG, { input: { runId: "", playedOn: day, minutes: 30 } })), "NOT_FOUND");
    check("zero minutes is rejected", code(await mutate(f.user, LOG, { input: { runId: mine.id, playedOn: day, minutes: 0 } })), "VALIDATION_ERROR");
    check("negative minutes are rejected", code(await mutate(f.user, LOG, { input: { runId: mine.id, playedOn: day, minutes: -5 } })), "VALIDATION_ERROR");
    check("more than a day is rejected", code(await mutate(f.user, LOG, { input: { runId: mine.id, playedOn: day, minutes: 1441 } })), "VALIDATION_ERROR");
    check("overlong notes are rejected", code(await mutate(f.user, LOG, { input: { runId: mine.id, playedOn: day, minutes: 5, notes: "x".repeat(2001) } })), "VALIDATION_ERROR");
    check("the refusals logged nothing", await prisma.playSession.count(), 0);

    const logged = await mutate<SessionResult>(f.user, LOG, { input: { runId: mine.id, playedOn: day, minutes: 90, notes: " boss fight " } });
    check("logPlaySession stores the session", [logged.success, logged.session?.run.id, logged.session?.minutes, logged.session?.notes], [true, mine.id, 90, "boss fight"]);
    const id = logged.session!.id;
    check("another user can't edit it", code(await mutate(other, EDIT, { id, input: { minutes: 1 } })), "NOT_FOUND");
    check("an edit to zero minutes is rejected", code(await mutate(f.user, EDIT, { id, input: { minutes: 0 } })), "VALIDATION_ERROR");
    check("update changes minutes", (await mutate<SessionResult>(f.user, EDIT, { id, input: { minutes: 45 } })).session?.minutes, 45);
    check("another user can't delete it", code(await mutate(other, DROP, { id })), "NOT_FOUND");
    check("the session survived", await prisma.playSession.count({ where: { id } }), 1);

    await mutate<SessionResult>(f.user, LOG, { input: { runId: mine.id, playedOn: "2026-12-02T00:00:00.000Z", minutes: 15 } });
    const read = await gql<{ myPlaySessions: Array<{ id: string }>; myPlayStats: Record<string, number> }>(
      f.user,
      `query($runId: ID!) { myPlaySessions(runId: $runId) { id } myPlayStats { totalMinutes sessionCount daysLogged } }`,
      { runId: mine.id }
    );
    check("myPlaySessions and stats read the journal", [read.myPlaySessions.length, read.myPlayStats], [2, { totalMinutes: 60, sessionCount: 2, daysLogged: 2 }]);
    const theirSession = await prisma.playSession.create({ data: { runId: theirs.id, playedOn: new Date(day), minutes: 500 } });
    check(
      "another user's sessions stay out of my journal",
      (await gql<{ myPlayStats: { totalMinutes: number } }>(f.user, `{ myPlayStats { totalMinutes } }`)).myPlayStats.totalMinutes,
      60
    );
    check("logging never settles a trophy", await trophies(f), []);
    check("or ticks anything", await prisma.runAchievement.count({ where: { runId: mine.id } }), 0);

    check("deletePlaySession removes my session", code(await mutate(f.user, DROP, { id })), "OK");
    check("deleting it again is NOT_FOUND", code(await mutate(f.user, DROP, { id })), "NOT_FOUND");
    await prisma.run.delete({ where: { id: theirs.id } });
    check("deleting a run deletes its sessions", await prisma.playSession.count({ where: { id: theirSession.id } }), 0);
  }
} finally {
  await finish();
}
