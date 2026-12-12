/**
 * Official and completionist achievement lists as data, and the one write
 * path for them (upsertList). The lists live in scripts/data/achievement-lists/,
 * one file per game; scripts/import-achievement-lists.ts applies them.
 */

import { AchievementSetVisibility, type AchievementSetType, type AchievementTier, type DLCType, type Prisma } from "@prisma/client";
import { settleReleaseTrophies } from "../../src/lib/trophies.js";
import { findOrCreateDlc } from "./dlc.js";

export interface AchievementData {
  title: string;
  // RetroAchievements has a few without one
  description: string | null;
  tier: AchievementTier;
  iconUrl: string | null;
}

export interface ListData {
  // Found by IGDB id first (the Game's own, else one of its Releases'), then by slug
  game: { slug: string; igdbId?: number };
  title: string;
  type: AchievementSetType;
  countsTowardTrophy: boolean;
  // A DLC's list; findOrCreateDlc names it without the game's title
  dlc?: { name: string; type: DLCType; description?: string };
  achievements: AchievementData[];
}

// A game's lists as the old import scripts wrote them, before their icons
export type AchievementSeed = Omit<AchievementData, "iconUrl">;
export interface SetSeed {
  title: string;
  countsTowardTrophy: boolean;
  achievements: AchievementSeed[];
}

/**
 * A game's lists with icons from one title -> file map, as the old
 * fix-*-achievement-icons scripts kept them. Like those scripts, it refuses
 * an icon for a title none of the lists has.
 */
export function withIcons(lists: Array<Omit<ListData, "achievements"> & SetSeed>, icons: Record<string, string>, base = ""): ListData[] {
  const titles = new Set(lists.flatMap((list) => list.achievements.map((achievement) => achievement.title)));
  const stray = Object.keys(icons).filter((title) => !titles.has(title));
  if (stray.length > 0) throw new Error(`Icons for titles no list has: ${stray.join(", ")}`);
  return lists.map((list) => ({
    ...list,
    achievements: list.achievements.map(({ title, description, tier }) => ({ title, description, tier, iconUrl: icons[title] ? base + icons[title] : null })),
  }));
}

export interface UpsertListInput extends Omit<ListData, "game"> {
  game: { id: string; title: string };
  // Every Release of the Game
  releases: string[];
}

export interface UpsertListResult {
  list: "created" | "updated" | "unchanged";
  created: number;
  updated: number;
  deleted: number;
  // Releases whose trophies were settled
  settled: number;
}

/**
 * Creates or updates the list with this (game, title, type) and no creator,
 * public, linked to exactly `releases`. Achievements are matched by title:
 * changed ones are updated, missing ones created in the data's order, and
 * ones the data no longer has are deleted with their ticks. When anything was
 * edited or removed, every release the list was or is linked to is settled
 * (settleReleaseTrophies); a brand-new list or a pure addition needs none.
 */
export async function upsertList(db: Prisma.TransactionClient, input: UpsertListInput): Promise<UpsertListResult> {
  const { game, title, type, countsTowardTrophy, dlc, releases, achievements } = input;
  const dlcId = dlc ? (await findOrCreateDlc(db, { gameId: game.id, gameTitle: game.title, ...dlc })).id : null;
  const result: UpsertListResult = { list: "unchanged", created: 0, updated: 0, deleted: 0, settled: 0 };

  const existing = await db.achievementSet.findFirst({
    where: { gameId: game.id, title, type, createdByUserId: null },
    include: { achievements: true, releases: { select: { id: true } } },
  });
  if (!existing) {
    const set = await db.achievementSet.create({
      data: {
        gameId: game.id,
        title,
        type,
        visibility: AchievementSetVisibility.PUBLIC,
        countsTowardTrophy,
        dlcId,
        releases: { connect: releases.map((id) => ({ id })) },
      },
    });
    // One at a time, so creation order is the data's
    for (const achievement of achievements) await db.achievement.create({ data: { ...achievement, achievementSetId: set.id } });
    return { ...result, list: "created", created: achievements.length };
  }

  const linked = existing.releases.map((release) => release.id);
  // A changed flag or DLC changes what gates, and so does a dropped release link for that release
  const regated = existing.countsTowardTrophy !== countsTowardTrophy || existing.dlcId !== dlcId || linked.some((id) => !releases.includes(id));
  const setChanged = regated || releases.some((id) => !linked.includes(id)) || existing.visibility !== AchievementSetVisibility.PUBLIC;
  if (setChanged) {
    await db.achievementSet.update({
      where: { id: existing.id },
      data: { countsTowardTrophy, dlcId, visibility: AchievementSetVisibility.PUBLIC, releases: { set: releases.map((id) => ({ id })) } },
    });
  }

  const byTitle = new Map(existing.achievements.map((achievement) => [achievement.title, achievement]));
  for (const achievement of achievements) {
    const row = byTitle.get(achievement.title);
    byTitle.delete(achievement.title);
    if (!row) {
      await db.achievement.create({ data: { ...achievement, achievementSetId: existing.id } });
      result.created++;
    } else if (row.description !== achievement.description || row.tier !== achievement.tier || row.iconUrl !== achievement.iconUrl) {
      await db.achievement.update({ where: { id: row.id }, data: achievement });
      result.updated++;
    }
  }
  // Left over: the data no longer has them. Their ticks cascade; settling below handles the runs
  if (byTitle.size > 0) {
    result.deleted = (await db.achievement.deleteMany({ where: { id: { in: [...byTitle.values()].map((row) => row.id) } } })).count;
  }

  if (regated || result.updated > 0 || result.deleted > 0) {
    const touched = [...new Set([...linked, ...releases])];
    for (const releaseId of touched) await settleReleaseTrophies(db, releaseId);
    result.settled = touched.length;
  }
  if (setChanged || result.created + result.updated + result.deleted > 0) result.list = "updated";
  return result;
}
