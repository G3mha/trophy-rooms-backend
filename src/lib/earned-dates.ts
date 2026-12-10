import type { Context } from "../context.js";

// Bulk imports write many completions with one createdAt, while a player's own
// ticks never share one (the rule withoutBulkMarked in
// schema/queries/activity.ts applies to the feed). A bulk row's createdAt is
// the import's time, not when the trophy was earned, so it gets no date.
const bulkTimes = new WeakMap<Context, Map<string, Promise<Set<number>>>>();

// Takes the player whose completions are being dated, which need not be the
// viewer.
export function bulkMarkedTimes(ctx: Context, userId: string): Promise<Set<number>> {
  let perUser = bulkTimes.get(ctx);
  if (!perUser) bulkTimes.set(ctx, (perUser = new Map()));
  let times = perUser.get(userId);
  if (!times) {
    times = ctx.prisma.userAchievement
      .groupBy({
        by: ["createdAt"],
        where: { userId },
        having: { achievementId: { _count: { gt: 1 } } },
      })
      .then((groups) => new Set(groups.map((group) => group.createdAt.getTime())));
    perUser.set(userId, times);
  }
  return times;
}

// The signed-in player's dated completions in one list, by achievement id.
// Loaded once per list per request: every trophy row on a page asks.
const setDates = new WeakMap<Context, Map<string, Promise<Map<string, Date>>>>();

export function earnedDatesInSet(ctx: Context, achievementSetId: string): Promise<Map<string, Date>> {
  const user = ctx.user;
  if (!user) return Promise.resolve(new Map());
  let perSet = setDates.get(ctx);
  if (!perSet) setDates.set(ctx, (perSet = new Map()));
  let dates = perSet.get(achievementSetId);
  if (!dates) {
    dates = Promise.all([
      ctx.prisma.userAchievement.findMany({
        where: { userId: user.id, achievement: { achievementSetId } },
        select: { achievementId: true, createdAt: true },
      }),
      bulkMarkedTimes(ctx, user.id),
    ]).then(
      ([rows, bulk]) =>
        new Map(
          rows
            .filter((row) => !bulk.has(row.createdAt.getTime()))
            .map((row) => [row.achievementId, row.createdAt])
        )
    );
    perSet.set(achievementSetId, dates);
  }
  return dates;
}
