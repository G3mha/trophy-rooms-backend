import {
  AchievementSetType,
  AchievementSetVisibility,
  AchievementTier,
  type Prisma,
} from "@prisma/client";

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
