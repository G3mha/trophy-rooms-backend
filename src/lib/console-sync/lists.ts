/**
 * Makes sure a console title's achievements exist on the release, the first
 * time anyone syncs it, and ties each to its platform ID with an
 * ExternalAchievement row. Works like Steam's lists (ensureSteamList), with
 * the IDs in their own table.
 */

import { AchievementSetType, AchievementSetVisibility, AchievementTier, type ExternalSource, type Prisma, type PrismaClient } from "@prisma/client";
import { logger } from "../logger.js";
import { listTitles, matchByTitle } from "../steam/rules.js";
import { lockRelease } from "../steam/sync.js";
import { notPlatinum } from "../trophies.js";

export interface ExternalAchievementInput {
  externalId: string;
  title: string;
  description: string | null;
  iconUrl: string | null;
  tier: AchievementTier;
}

export interface ExternalList {
  title: string;
  countsTowardTrophy: boolean;
  achievements: ExternalAchievementInput[];
}

type Db = PrismaClient | Prisma.TransactionClient;

/** OFFICIAL lists linked to the release: the only lists platform IDs go on. */
const officialOn = (releaseId: string) => ({ type: AchievementSetType.OFFICIAL, releases: { some: { id: releaseId } } }) satisfies Prisma.AchievementSetWhereInput;

/** The platform title an external ID belongs to: everything before its last colon. */
const titleIdOf = (externalId: string) => externalId.slice(0, externalId.lastIndexOf(":"));

const asSteam = (achievements: ExternalAchievementInput[]) => achievements.map((a) => ({ apiName: a.externalId, displayName: a.title }));

/** External IDs of this source already on an achievement in an OFFICIAL list linked to the release. */
export async function knownExternalIds(db: Db, source: ExternalSource, releaseId: string): Promise<Set<string>> {
  const rows = await db.externalAchievement.findMany({
    where: { source, achievement: { achievementSet: officialOn(releaseId) } },
    select: { externalId: true },
  });
  return new Set(rows.map((row) => row.externalId));
}

/**
 * For each incoming list, under the release's sync lock:
 * - every ID known: nothing to do;
 * - none known: map onto the release's OFFICIAL lists by title when at least
 *   half match (never onto a Platinum), else create the list;
 * - some known: append the rest to the list sync created, or only log them
 *   when they sit on a curated list.
 */
export async function ensureExternalLists(
  db: PrismaClient,
  source: ExternalSource,
  release: { id: string; gameId: string; platformName: string },
  lists: ExternalList[]
): Promise<void> {
  await db.$transaction(
    async (tx) => {
      await lockRelease(tx, release.id);
      const known = await knownExternalIds(tx, source, release.id);
      for (const list of lists) {
        const unknown = list.achievements.filter((a) => !known.has(a.externalId));
        if (unknown.length === 0) continue;
        if (unknown.length < list.achievements.length) {
          await appendToSyncList(tx, source, release, list, unknown);
        } else if (!(await mapOntoOurs(tx, source, release.id, list))) {
          await createList(tx, source, release, list);
        }
      }
    },
    { timeout: 30_000 }
  );
}

/** Writes a row per title match and returns true, or returns false when under half of the list matches. */
async function mapOntoOurs(tx: Prisma.TransactionClient, source: ExternalSource, releaseId: string, list: ExternalList): Promise<boolean> {
  const incoming = list.achievements.filter((a) => a.tier !== AchievementTier.PLATINUM);
  if (incoming.length === 0) return false;
  const prefix = `${titleIdOf(incoming[0]!.externalId)}:`;
  const ours = await tx.achievement.findMany({
    // An achievement another list of this same platform title already took is out
    where: { achievementSet: officialOn(releaseId), ...notPlatinum, NOT: { externalIds: { some: { source, externalId: { startsWith: prefix } } } } },
    select: { id: true, title: true },
    orderBy: [{ achievementSet: { countsTowardTrophy: "desc" } }, { achievementSet: { createdAt: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
  });
  const { byApiName, unmatched } = matchByTitle(asSteam(incoming), ours);
  if (byApiName.size * 2 < incoming.length) return false;
  await tx.externalAchievement.createMany({
    data: [...byApiName].map(([externalId, achievementId]) => ({ achievementId, source, externalId })),
    skipDuplicates: true,
  });
  if (unmatched.length) logger.info({ releaseId, source, unmatched }, "Console achievements with no match in the mapped lists");
  return true;
}

async function createList(
  tx: Prisma.TransactionClient,
  source: ExternalSource,
  release: { id: string; gameId: string; platformName: string },
  list: ExternalList
): Promise<void> {
  // Two releases of one Game each get a list; the platform tells them apart
  const taken = await tx.achievementSet.findFirst({ where: { gameId: release.gameId, title: list.title }, select: { id: true } });
  const titles = listTitles(asSteam(list.achievements));
  await tx.achievementSet.create({
    data: {
      title: taken ? `${list.title} (${release.platformName})` : list.title,
      type: AchievementSetType.OFFICIAL,
      visibility: AchievementSetVisibility.PUBLIC,
      countsTowardTrophy: list.countsTowardTrophy,
      gameId: release.gameId,
      releases: { connect: { id: release.id } },
      achievements: {
        create: list.achievements.map((a, i) => ({
          title: titles[i] ?? a.title,
          description: a.description,
          iconUrl: a.iconUrl,
          tier: a.tier,
          externalIds: { create: { source, externalId: a.externalId } },
        })),
      },
    },
  });
}

async function appendToSyncList(
  tx: Prisma.TransactionClient,
  source: ExternalSource,
  release: { id: string; platformName: string },
  list: ExternalList,
  unknown: ExternalAchievementInput[]
): Promise<void> {
  const ids = list.achievements.map((a) => a.externalId);
  const syncList = await tx.achievementSet.findFirst({
    where: {
      ...officialOn(release.id),
      createdByUserId: null,
      title: { in: [list.title, `${list.title} (${release.platformName})`] },
      achievements: { some: { externalIds: { some: { source, externalId: { in: ids } } } } },
    },
    select: { id: true, achievements: { select: { title: true } } },
  });
  if (!syncList) {
    logger.info({ releaseId: release.id, source, unknown: unknown.map((a) => a.externalId) }, "Console achievements missing from a mapped list");
    return;
  }
  const taken = new Set(syncList.achievements.map((a) => a.title));
  const fresh = listTitles(asSteam(unknown));
  for (const [i, a] of unknown.entries()) {
    let title = fresh[i] ?? a.title;
    if (taken.has(title)) title = `${a.title} (${a.externalId})`;
    taken.add(title);
    await tx.achievement.create({
      data: {
        achievementSetId: syncList.id,
        title,
        description: a.description,
        iconUrl: a.iconUrl,
        tier: a.tier,
        externalIds: { create: { source, externalId: a.externalId } },
      },
    });
  }
}
