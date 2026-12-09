import {
  AchievementSetType,
  AchievementSetVisibility,
  AchievementTier,
  type Prisma,
} from "@prisma/client";

type Db = Prisma.TransactionClient;

/**
 * Achievement sets that count towards a game's trophy: official and
 * completionist sets, plus custom sets their creator has made public, less
 * any set whose `countsTowardTrophy` has been cleared.
 *
 * Private custom sets are personal checklists, so they neither gate a trophy
 * nor count in progress towards one.
 *
 * `countsTowardTrophy` is here because a game can ship two real lists that
 * restate each other. Resident Evil Requiem has both a PSN trophy list and an
 * in-game Challenges list, and 49 of the 50 challenges are the same
 * accomplishments as the trophies under the same names. A trophy needs every
 * achievement in every eligible set, so carrying both lists unflagged made
 * the trophy ask for 100 ticks covering 51 distinct accomplishments. Clearing
 * the flag on the restating list leaves it browsable and tickable without
 * doubling the bar.
 *
 * The rule stays "finish every eligible set" rather than "finish any one of
 * them". Any user can create a custom set and publish it, so crediting a
 * trophy for a single completed set would let a one-achievement public set
 * hand out trophies for free. Requiring all of them means an extra set can
 * only ever raise the bar, never lower it, which is why the escape hatch is
 * an explicit flag rather than a rule the data can trip on its own.
 *
 * Both the earned and the total side of progress read this same filter
 * (queries/game-progress.ts), so they cannot drift apart.
 */
export const trophyEligibleSetWhere = {
  countsTowardTrophy: true,
  OR: [
    { type: { in: [AchievementSetType.OFFICIAL, AchievementSetType.COMPLETIONIST] } },
    { type: AchievementSetType.CUSTOM, visibility: AchievementSetVisibility.PUBLIC },
  ],
} satisfies Prisma.AchievementSetWhereInput;

/**
 * The achievements a player ticks towards a trophy leave out the Platinum.
 *
 * A list's Platinum-tier achievement is the trophy itself, under the game's
 * own name ("Jump Up, Super Star!"). It stands for finishing everything else,
 * so it is derived: awardTrophyIfComplete completes it for the player, and
 * neither progress nor the trophy rule counts it. Counting it would make the
 * trophy require a tick that means "you have the trophy".
 *
 * Spread this into every Achievement filter that feeds progress or awarding,
 * next to trophyEligibleSetWhere on the set.
 */
export const notPlatinum = {
  tier: { not: AchievementTier.PLATINUM },
} satisfies Prisma.AchievementWhereInput;

/**
 * How to list a game's sets: the ones that count towards its trophy first, so
 * a set that merely restates another never leads the page.
 */
export const trophySetsFirstOrderBy = [
  { countsTowardTrophy: "desc" },
  { title: "asc" },
] satisfies Prisma.AchievementSetOrderByWithRelationInput[];

/**
 * The lists a release's trophy asks for: eligible lists linked to the release,
 * and for a DLC's list only when the release's Edition includes that DLC (so a
 * GOTY edition's trophy needs the expansion, the standard one's doesn't).
 *
 * trophyEligibleSetWhere carries its own OR, so it goes in an AND rather than
 * being spread next to the DLC condition.
 */
export function gatingSetsWhere(releaseId: string): Prisma.AchievementSetWhereInput {
  return {
    AND: [
      trophyEligibleSetWhere,
      { releases: { some: { id: releaseId } } },
      {
        OR: [
          { dlcId: null },
          { dlc: { editions: { some: { releases: { some: { id: releaseId } } } } } },
        ],
      },
    ],
  };
}

/** How many of a run's achievements are ticked, out of all the release's gating ones. */
export async function runProgress(db: Db, runId: string): Promise<{ ticked: number; total: number }> {
  const run = await db.run.findUniqueOrThrow({ where: { id: runId }, select: { releaseId: true } });
  const achievement = { achievementSet: gatingSetsWhere(run.releaseId), ...notPlatinum };
  const [ticked, total] = await Promise.all([
    db.runAchievement.count({ where: { runId, achievement } }),
    db.achievement.count({ where: achievement }),
  ]);
  return { ticked, total };
}

/**
 * Keeps one user's Trophy for a release on their earliest complete run (oldest
 * completedAt, then createdAt, then id), with earnedAt equal to that run's
 * completedAt, or gone when no run is complete. The upsert on (userId,
 * releaseId) is what stops two concurrent completions making two rows.
 */
async function settleTrophy(db: Db, userId: string, releaseId: string): Promise<void> {
  const earliest = await db.run.findFirst({
    where: { userId, releaseId, completedAt: { not: null } },
    orderBy: [{ completedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, completedAt: true },
  });
  if (!earliest?.completedAt) {
    await db.trophy.deleteMany({ where: { userId, releaseId } });
    return;
  }
  const data = { runId: earliest.id, earnedAt: earliest.completedAt };
  await db.trophy.upsert({
    where: { userId_releaseId: { userId, releaseId } },
    create: { userId, releaseId, ...data },
    update: data,
  });
}

/**
 * Sets a run's completedAt when its progress reaches 100%, then settles its
 * Trophy. Safe to call after every tick or untick, and again with nothing
 * changed.
 *
 * completedAt is only cleared when `unticked` is true, so a raised bar (a new
 * list, a longer list, countsTowardTrophy turned on) never takes a trophy
 * away from someone who holds it; only the user unticking a gating item can.
 * The untick mutation passes `{ unticked: true }` only when it removed a tick
 * from one of the release's gating lists that isn't Platinum-tier; every
 * other caller, including settleReleaseTrophies, leaves it off. A release
 * with no gating lists never completes. The run's status is not looked at:
 * COMPLETED means the game was finished, not that every list is.
 */
export async function settleRun(db: Db, runId: string, options: { unticked?: boolean } = {}): Promise<void> {
  const run = await db.run.findUnique({
    where: { id: runId },
    select: { userId: true, releaseId: true, completedAt: true },
  });
  if (!run) return;
  const { ticked, total } = await runProgress(db, runId);
  const complete = total > 0 && ticked === total;
  if (complete && !run.completedAt) {
    await db.run.update({ where: { id: runId }, data: { completedAt: new Date() } });
  } else if (!complete && run.completedAt && options.unticked) {
    await db.run.update({ where: { id: runId }, data: { completedAt: null } });
  }
  await settleTrophy(db, run.userId, run.releaseId);
}

/**
 * Settles every run of a release. Callers run it after a list or achievement
 * is removed or edited, after countsTowardTrophy changes, or after an
 * Edition's included DLCs change. Adding a list doesn't call it, so existing
 * trophies stay.
 */
export async function settleReleaseTrophies(db: Db, releaseId: string): Promise<void> {
  const runs = await db.run.findMany({ where: { releaseId }, select: { id: true } });
  for (const { id } of runs) await settleRun(db, id);
}

/**
 * After a run row is deleted: Trophy.run cascades, so the trophy went with the
 * run. Puts it back on the earliest remaining complete run, or leaves none.
 */
export async function settleAfterRunDeleted(db: Db, userId: string, releaseId: string): Promise<void> {
  await settleTrophy(db, userId, releaseId);
}
