/**
 * The RetroAchievements web API for sync, read with each user's own web API
 * key, as RA asks of other sites (never one shared key). The key only goes in
 * the request URL: errors name the call without it, and nothing logs the URL.
 * Checks swap the HTTP calls with setRaTransport.
 */

import { raDate } from "./rules.js";

export interface RaProfile {
  ulid: string;
  username: string;
}

/** A game the user has started, from their completion progress. */
export interface RaUserGame {
  gameId: number;
  title: string;
  consoleId: number;
  /** Achievements in the set. */
  total: number;
  /** Unlocked, hardcore or softcore. */
  earned: number;
  lastUnlockAt: Date | null;
}

/** One achievement of a set as RA sends it; the dates only when the user has it. */
export interface RaAchievement {
  ID: number;
  Title?: string;
  Description?: string;
  Points?: number;
  BadgeName?: string;
  DisplayOrder?: number;
  /** The first unlock, hardcore or softcore. */
  DateEarned?: string;
  DateEarnedHardcore?: string;
}

/** Every call takes the web API key of the user it's for. */
export interface RaApi {
  /** By username or ULID. Null when RA doesn't know the account. */
  profile(key: string, user: string): Promise<RaProfile | null>;
  games(key: string, ulid: string): Promise<RaUserGame[]>;
  game(key: string, ulid: string, gameId: number): Promise<RaAchievement[]>;
}

/** RA said slow down (429) or failed (5xx). Worth trying again later. */
export class RaBusyError extends Error {}
/** RA refused the key (401, 403): wrong, or reset since. */
export class RaKeyError extends Error {}
/** No answer at all, or one that makes no sense. */
export class RaUnavailableError extends Error {}

export type RaTransport = (endpoint: string, params: Record<string, string>, key: string) => Promise<{ status: number; body: unknown }>;

const realTransport: RaTransport = async (endpoint, params, key) => {
  const url = new URL(endpoint, "https://retroachievements.org/API/");
  for (const [name, value] of Object.entries({ ...params, y: key })) url.searchParams.set(name, value);
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new RaUnavailableError(`RetroAchievements ${endpoint} didn’t answer`);
  }
  return { status: response.status, body: await response.json().catch(() => null) };
};

let transport: RaTransport = realTransport;

/** Swaps the HTTP calls (checks). Null restores fetch. */
export function setRaTransport(next: RaTransport | null): void {
  transport = next ?? realTransport;
}

/** The body of a 200, or null for a 404. */
async function get(key: string, endpoint: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  const { status, body } = await transport(endpoint, params, key);
  if (status === 404) return null;
  if (status === 401 || status === 403) throw new RaKeyError(`RetroAchievements ${endpoint} answered ${status}`);
  if (status === 429 || status >= 500) throw new RaBusyError(`RetroAchievements ${endpoint} answered ${status}`);
  if (status !== 200 || typeof body !== "object" || body === null) throw new RaUnavailableError(`RetroAchievements ${endpoint} answered ${status}`);
  return body as Record<string, unknown>;
}

const PAGE = 500;
const MAX_PAGES = 20;

type RawGame = {
  GameID?: unknown;
  Title?: unknown;
  ConsoleID?: unknown;
  MaxPossible?: unknown;
  NumAwarded?: unknown;
  MostRecentAwardedDate?: unknown;
};

export const raApi: RaApi = {
  async profile(key, user) {
    const body = await get(key, "API_GetUserProfile.php", { u: user });
    if (!body?.ULID) return null;
    return { ulid: String(body.ULID), username: String(body.User ?? user) };
  },

  async games(key, ulid) {
    const raw: RawGame[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(key, "API_GetUserCompletionProgress.php", { u: ulid, c: String(PAGE), o: String(page * PAGE) });
      const results = (body?.Results ?? []) as RawGame[];
      raw.push(...results);
      if (results.length < PAGE || raw.length >= Number(body?.Total ?? 0)) break;
    }
    return raw.map((game) => ({
      gameId: Number(game.GameID),
      title: String(game.Title ?? ""),
      consoleId: Number(game.ConsoleID),
      total: Number(game.MaxPossible ?? 0),
      earned: Number(game.NumAwarded ?? 0),
      lastUnlockAt: raDate(game.MostRecentAwardedDate),
    }));
  },

  async game(key, ulid, gameId) {
    const body = await get(key, "API_GetGameInfoAndUserProgress.php", { u: ulid, g: String(gameId) });
    // RA sends [] for a game without achievements, else an object keyed by ID
    return Object.values((body?.Achievements ?? {}) as Record<string, RaAchievement>);
  },
};
