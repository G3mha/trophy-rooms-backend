/**
 * The pure rules of Steam sync: how Steam's achievements match ours, which
 * tier an achievement gets, and the device and status of a run it creates.
 */

import { AchievementTier, RunStatus } from "@prisma/client";
import type { OwnedGame, SchemaAchievement } from "./web-api.js";

/** Lowercase letters and digits only, accents folded, for matching titles. */
export function titleKey(title: string): string {
  return title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** By global unlock percent: under 10 GOLD, under 35 SILVER, else BRONZE. */
export function tierFor(percent: number | undefined): AchievementTier {
  if (percent === undefined) return AchievementTier.BRONZE;
  if (percent < 10) return AchievementTier.GOLD;
  if (percent < 35) return AchievementTier.SILVER;
  return AchievementTier.BRONZE;
}

/** The Steam Deck when most of the playtime was on it. */
export function deviceSlugFor(game: OwnedGame): "pc" | "steam-deck" {
  return game.deckMinutes * 2 > game.playtimeMinutes ? "steam-deck" : "pc";
}

/** Never played: BACKLOG. Played in the last two weeks: PLAYING. Otherwise PAUSED. */
export function statusFor(game: OwnedGame): RunStatus {
  if (game.playtimeMinutes === 0) return RunStatus.BACKLOG;
  return game.recentMinutes > 0 ? RunStatus.PLAYING : RunStatus.PAUSED;
}

/** Titles for a new list; a repeated display name gets its API name, since titles are unique per list. */
export function listTitles(steam: Array<Pick<SchemaAchievement, "apiName" | "displayName">>): string[] {
  const seen = new Set<string>();
  return steam.map(({ apiName, displayName }) => {
    const title = seen.has(displayName) ? `${displayName} (${apiName})` : displayName;
    seen.add(displayName);
    return title;
  });
}

/**
 * Steam API name → our achievement ID, by title key. When two of ours share a
 * key, the first wins, and each of ours takes one Steam achievement at most.
 * A title with no letters or digits (an all-Japanese one) never matches.
 */
export function matchByTitle(
  steam: Array<Pick<SchemaAchievement, "apiName" | "displayName">>,
  ours: Array<{ id: string; title: string }>
): { byApiName: Map<string, string>; unmatched: string[] } {
  const byKey = new Map<string, string>();
  for (const { id, title } of ours) {
    const key = titleKey(title);
    if (key && !byKey.has(key)) byKey.set(key, id);
  }
  const byApiName = new Map<string, string>();
  const unmatched: string[] = [];
  for (const { apiName, displayName } of steam) {
    const key = titleKey(displayName);
    const id = byKey.get(key);
    if (id) {
      byApiName.set(apiName, id);
      byKey.delete(key);
    } else {
      unmatched.push(apiName);
    }
  }
  return { byApiName, unmatched };
}
