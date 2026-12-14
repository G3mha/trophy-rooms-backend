import { AchievementTier, Prisma, type User } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";

export const AchievementTierEnum = builder.enumType(AchievementTier, { name: "AchievementTier" });

type Db = Prisma.TransactionClient;
type Rarity = { players: number; earners: Map<string, number> };

// A list's players are the users with a run of a release the list links to.
// Per achievement, how many of them ticked it in any run: distinct users, so a
// replay doesn't count twice. The Platinum is never ticked, so earning it means
// holding a trophy on one of those releases, and a trophy's run makes its
// holder a player. A list the viewer can't see has no players.
async function listRarity(db: Db, user: User | null, setId: string): Promise<Rarity> {
  const players = await db.user.count({
    where: { runs: { some: { release: { achievementSets: { some: { id: setId, AND: [visibleSetWhere(user)] } } } } } },
  });
  if (players === 0) return { players, earners: new Map() };
  const rows = await db.$queryRaw<{ id: string; n: number }[]>`
    SELECT ra."achievementId" AS id, count(DISTINCT r."userId")::int AS n
    FROM "RunAchievement" ra
    JOIN "Achievement" a ON a.id = ra."achievementId"
    JOIN "Run" r ON r.id = ra."runId"
    WHERE a."achievementSetId" = ${setId} AND a.tier <> 'PLATINUM'
      AND r."userId" IN (
        SELECT p."userId" FROM "Run" p JOIN "_AchievementSetReleases" l ON l."B" = p."releaseId" WHERE l."A" = ${setId}
      )
    GROUP BY ra."achievementId"
    UNION ALL
    SELECT a.id, (
      SELECT count(DISTINCT t."userId")::int FROM "Trophy" t JOIN "_AchievementSetReleases" l ON l."B" = t."releaseId" WHERE l."A" = ${setId}
    )
    FROM "Achievement" a WHERE a."achievementSetId" = ${setId} AND a.tier = 'PLATINUM'`;
  return { players, earners: new Map(rows.map((row) => [row.id, row.n])) };
}

// One listRarity per list for the achievements a request resolves in the same
// turn of the event loop. Dropped after it, so a later mutation in the same
// request reads fresh counts.
const rarities = new WeakMap<object, Map<string, Promise<Rarity>>>();

// Below this many players a share says more about who happened to play than
// about the trophy: with one player, every trophy reads 0% or 100%
export const RARITY_MIN_PLAYERS = 10;

/** Achievement.earnedPercent: null below RARITY_MIN_PLAYERS players, or when the viewer can't see the list. */
export async function loadEarnedPercent(
  ctx: { prisma: Db; user: User | null },
  achievement: { id: string; achievementSetId: string }
): Promise<number | null> {
  let lists = rarities.get(ctx);
  if (!lists) {
    lists = new Map();
    rarities.set(ctx, lists);
    setImmediate(() => rarities.delete(ctx));
  }
  let rarity = lists.get(achievement.achievementSetId);
  if (!rarity) {
    rarity = listRarity(ctx.prisma, ctx.user, achievement.achievementSetId);
    lists.set(achievement.achievementSetId, rarity);
  }
  const { players, earners } = await rarity;
  return players >= RARITY_MIN_PLAYERS ? (100 * (earners.get(achievement.id) ?? 0)) / players : null;
}

builder.prismaObject("Achievement", {
  fields: (t) => ({
    id: t.exposeID("id"),
    title: t.exposeString("title"),
    description: t.exposeString("description", { nullable: true }),
    iconUrl: t.exposeString("iconUrl", { nullable: true }),
    tier: t.expose("tier", { type: AchievementTierEnum }),
    // Every path to an achievement already passed its list's visibility
    achievementSet: t.relation("achievementSet", { nullable: false }),
    // The share of the list's players who ticked it, 0 to 100
    earnedPercent: t.float({
      nullable: true,
      description: "Percent, 0 to 100; null until 10 people have played a release the list links to",
      resolve: (achievement, _args, ctx) => loadEarnedPercent(ctx, achievement),
    }),
  }),
});
