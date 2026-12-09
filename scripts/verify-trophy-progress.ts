/**
 * Check the trophy rule (src/lib/trophies.ts) on the new catalog and play
 * model: which lists gate a release, when a run completes, and how the one
 * Trophy per user and release moves between runs. The first half drives
 * src/lib/trophies.ts with Prisma fixtures; the second half drives the
 * personal mutations and queries through GraphQL.
 *
 *   scripts/local-db.sh reset
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-trophy-progress.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import {
  AchievementSetType,
  AchievementSetVisibility,
  AchievementTier,
  ProductFormat,
  Region,
  RunStatus,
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
  const user = await prisma.user.create({ data: { supabaseId: `verify-${id}` } });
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
type CopyResult = { success: boolean; error: Failure; copy: CopyNode | null };

const COPY = "id hasBox condition purchasePrice notes product { id }";
const COPY_RESULT = `success error { code field } copy { ${COPY} }`;
const ADD_COPY = `mutation($input: AddCopyInput!) { addCopy(input: $input) { ${COPY_RESULT} } }`;
const UPDATE_COPY = `mutation($id: ID!, $input: UpdateCopyInput!) { updateCopy(id: $id, input: $input) { ${COPY_RESULT} } }`;
const REMOVE_COPY = `mutation($id: ID!) { removeCopy(id: $id) { ${COPY_RESULT} } }`;

const mutate = async <T extends { success: boolean; error: Failure }>(
  user: User | null,
  source: string,
  variables: Record<string, unknown>
) => Object.values(await gql<Record<string, T>>(user, source, variables))[0];
const code = (result: { success: boolean; error: Failure }) => (result.success ? "OK" : result.error?.code);
const stranger = () => prisma.user.create({ data: { supabaseId: `verify-stranger-${n()}` } });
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
    const other = await prisma.user.create({ data: { supabaseId: `verify-other-${n()}` } });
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
} finally {
  await finish();
}
