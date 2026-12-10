/**
 * The RetroAchievements web API for the list scripts: a replaceable transport
 * (the checks answer from scripts/fixtures/retroachievements/), the two calls
 * the finder and the importer make, and how an RA set becomes a list's
 * achievements.
 *
 * The key comes from RETROACHIEVEMENTS_API_KEY (RA_WEB_API_KEY is the old
 * name) and only ever goes into the request URL. Errors name the call without
 * it, and nothing logs the URL.
 */

import { AchievementTier } from "@prisma/client";
import type { AchievementData } from "./achievement-lists.js";

export const RA_LIST_TITLE = "RetroAchievements list";
export const MEDIA = "https://media.retroachievements.org";
// Where the API's BadgeName points: achievement icons no one writes by hand
export const BADGES = `${MEDIA}/Badge/`;

/** One row of scripts/data/retroachievements-games.ts, written by find-retroachievements-ids.ts. */
export interface RetroAchievementsGame {
  // Our Game: by IGDB id first, then slug (import-achievement-lists.ts' findGame)
  game: { slug: string; igdbId?: number };
  title: string;
  // RetroAchievements' console name for the set
  console: string;
  // null: no single match, pick one of the candidates
  raId: number | null;
  // The set's size when the finder ran
  expected: number | null;
  // RetroAchievements' game icon
  icon?: string;
  // A remake that takes its original's set (the 3DS Zelda games, as import-zelda-completionist.ts did)
  cloneOf?: string;
  candidates?: Array<{ id: number; title: string; achievements: number }>;
}

export interface PlatinumData {
  title: string;
  description: string;
  iconUrl: string;
}

export interface DescriptionOverride {
  slug: string;
  title: string;
  // Applied only while RetroAchievements still has this text
  from: string;
  to: string;
}

export interface RaGameListEntry {
  ID: number;
  Title: string;
  ConsoleName: string;
  ImageIcon: string;
  NumAchievements: number;
}
export interface RaAchievement {
  ID: number;
  Title?: string;
  Description?: string;
  Points?: number;
  BadgeName?: string;
  DisplayOrder?: number;
}
export interface RaGame {
  ID: number;
  Title: string;
  ConsoleName: string;
  ImageIcon: string;
  // RetroAchievements sends [] for a game without achievements
  Achievements?: Record<string, RaAchievement> | RaAchievement[];
}

export type RaTransport = (endpoint: string, params: Record<string, string>) => Promise<unknown>;

export interface RaClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
const realClock: RaClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
let clock = realClock;
let nextSlotAt = 0;
/** Swap the clock and sleep (checks). Pass null to restore the real ones. Resets the spacing. */
export function setRaClock(next: RaClock | null): void {
  clock = next ?? realClock;
  nextSlotAt = 0;
}

// RetroAchievements publishes no rate limit; two calls a second is gentle
const RA_MIN_INTERVAL_MS = 500;
const RA_MAX_TRIES = 3; // for a 429 or 5xx
const RA_BACKOFF_MS = 1000; // waits 1 s, then 2 s between tries, doubling up to the cap
const RA_MAX_BACKOFF_MS = 30_000;
// No answer at all (DNS, a reset): an outage that may pass, retried this long before the call fails (R48)
const RA_OUTAGE_MS = 5 * 60_000;

/** Waits for the next 500 ms slot. */
async function raSlot(): Promise<void> {
  const slot = Math.max(clock.now(), nextSlotAt);
  nextSlotAt = slot + RA_MIN_INTERVAL_MS;
  if (slot > clock.now()) await clock.sleep(slot - clock.now());
}

/** One call, spaced from the last, retried on 429, 5xx and network errors like the IGDB client (R48: an outage for about five minutes). */
export const httpTransport: RaTransport = async (endpoint, params) => {
  const key = process.env.RETROACHIEVEMENTS_API_KEY ?? process.env.RA_WEB_API_KEY;
  if (!key) throw new Error("RETROACHIEVEMENTS_API_KEY is required");
  const url = new URL(endpoint, "https://retroachievements.org/API/");
  for (const [name, value] of Object.entries({ ...params, y: key })) url.searchParams.set(name, value);
  // The URL carries the key, so an error names the call and its other params only, and drops the network error's text
  const call = `RetroAchievements ${endpoint}?${new URLSearchParams(params)}`;
  const start = clock.now();
  let busy = 0;
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await clock.sleep(Math.min(RA_BACKOFF_MS * 2 ** (attempt - 2), RA_MAX_BACKOFF_MS));
    await raSlot();
    const response = await fetch(url).catch(() => null);
    if (response?.ok) return response.json();
    if (response && response.status !== 429 && response.status < 500) throw new Error(`${call} answered ${response.status}`);
    // A busy server gets three tries; a network outage gets about five minutes
    if (response ? ++busy >= RA_MAX_TRIES : clock.now() - start >= RA_OUTAGE_MS) {
      throw new Error(`${call} ${response ? `answered ${response.status}` : "failed to connect"} after ${attempt} tries`);
    }
  }
};

let transport: RaTransport = httpTransport;
export function setRaTransport(next: RaTransport | null): void {
  transport = next ?? httpTransport;
}

// f=1: only games that have achievements
export const getGameList = async (consoleId: number) => (await transport("API_GetGameList.php", { i: String(consoleId), f: "1" })) as RaGameListEntry[];
export const getGameExtended = async (gameId: number) => (await transport("API_GetGameExtended.php", { i: String(gameId) })) as RaGame;

export const imageUrl = (path: string) => (path.startsWith("http") ? path : MEDIA + path);

export function tierForPoints(points: number): AchievementTier {
  if (points >= 25) return AchievementTier.GOLD;
  if (points >= 10) return AchievementTier.SILVER;
  return AchievementTier.BRONZE;
}

/**
 * An RA set as a list's achievements, the way the old imports built them:
 * RetroAchievements' display order (then id), titles trimmed and untitled ones
 * dropped, a repeated title suffixed " (2)", " (3)", tiers by points and the
 * badge as icon.
 */
export function achievementsOf(game: RaGame): AchievementData[] {
  const seen = new Map<string, number>();
  const last = Number.MAX_SAFE_INTEGER;
  return Object.values(game.Achievements ?? {})
    .filter((achievement) => achievement.Title?.trim())
    .sort((left, right) => (left.DisplayOrder ?? last) - (right.DisplayOrder ?? last) || left.ID - right.ID)
    .map((achievement) => {
      const title = achievement.Title!.trim();
      const count = (seen.get(title) ?? 0) + 1;
      seen.set(title, count);
      const badge = achievement.BadgeName?.trim();
      return {
        title: count === 1 ? title : `${title} (${count})`,
        description: achievement.Description?.trim() || null,
        tier: tierForPoints(achievement.Points ?? 0),
        iconUrl: badge ? `${BADGES}${badge}.png` : null,
      };
    });
}
