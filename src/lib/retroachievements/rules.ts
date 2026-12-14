/**
 * The pure rules of RetroAchievements, shared by sync and the list scripts:
 * tiers by points, how a set becomes a list's achievements (built the same
 * way everywhere, so a synced set maps onto the lists the scripts imported by
 * title), RA's dates, how RA's game titles and subsets become names our
 * catalog might use, and RA's consoles as our platforms.
 */

import { AchievementTier } from "@prisma/client";
import type { ExternalAchievementInput } from "../console-sync/lists.js";
import type { RaAchievement } from "./api.js";

export const RA_LIST_TITLE = "RetroAchievements list";
export const MEDIA = "https://media.retroachievements.org";
// Where the API's BadgeName points: achievement icons no one writes by hand
export const BADGES = `${MEDIA}/Badge/`;

export function tierForPoints(points: number): AchievementTier {
  if (points >= 25) return AchievementTier.GOLD;
  if (points >= 10) return AchievementTier.SILVER;
  return AchievementTier.BRONZE;
}

/**
 * An RA set as a list's achievements: RetroAchievements' display order (then
 * id), titles trimmed and untitled ones dropped, a repeated title suffixed
 * " (2)", " (3)", tiers by points and the badge as icon. The external ID is
 * "<gameId>:<achievementId>".
 */
export function raAchievements(gameId: number, achievements: RaAchievement[]): ExternalAchievementInput[] {
  const seen = new Map<string, number>();
  const last = Number.MAX_SAFE_INTEGER;
  return achievements
    .filter((achievement) => achievement.Title?.trim())
    .sort((left, right) => (left.DisplayOrder ?? last) - (right.DisplayOrder ?? last) || left.ID - right.ID)
    .map((achievement) => {
      const title = achievement.Title!.trim();
      const count = (seen.get(title) ?? 0) + 1;
      seen.set(title, count);
      const badge = achievement.BadgeName?.trim();
      return {
        externalId: `${gameId}:${achievement.ID}`,
        title: count === 1 ? title : `${title} (${count})`,
        description: achievement.Description?.trim() || null,
        tier: tierForPoints(achievement.Points ?? 0),
        iconUrl: badge ? `${BADGES}${badge}.png` : null,
      };
    });
}

/** A date RA sent, or null. RA writes most as "2016-03-12 17:47:29", in UTC without an offset. */
export function raDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(/(?:z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * How an RA title might be named in our catalog: each " | " alternative, with
 * a trailing article moved back ("Legend of Zelda, The: A Link to the Past").
 * A subset ("Breath of Fire III [Subset - Challenge Runs]") gives its base
 * game's names and the subset's own name. Null for hacks, homebrew,
 * prototypes and the like ("~Hack~ …"), which are never a catalog game's set.
 */
export function raTitle(title: string): { names: string[]; subset: string | null } | null {
  if (title.startsWith("~")) return null;
  const subset = /\s*\[Subset\s*-\s*([^\]]+)\]\s*$/i.exec(title);
  const base = subset ? title.slice(0, subset.index) : title;
  return {
    names: base.split(" | ").map((name) => name.trim().replace(/^(.+?), (The|A|An)(?=$|:| - )/i, "$2 $1")),
    subset: subset?.[1]?.trim() ?? null,
  };
}

/** A subset's list: optional, so it never gates the trophy. */
export const subsetListTitle = (subset: string) => `Optional: ${subset}`;

/** RetroAchievements console ID → platform slug, for the consoles our catalog has. */
export const RA_PLATFORMS: Record<number, string> = {
  1: "genesis",
  2: "n64",
  3: "snes",
  4: "game-boy",
  5: "gba",
  6: "game-boy-color",
  7: "nes",
  8: "turbografx-16",
  11: "master-system",
  12: "ps1",
  15: "game-gear",
  16: "gamecube",
  18: "nds",
  19: "wii",
  21: "ps2",
  25: "atari-2600",
  39: "saturn",
  40: "dreamcast",
  41: "psp",
  51: "atari-7800",
  78: "nds", // Nintendo DSi
};
