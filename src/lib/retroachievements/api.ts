/**
 * The RetroAchievements web API for sync, read with our own key
 * (RETROACHIEVEMENTS_API_KEY). Any account's key reads anyone's public data,
 * so people only give us their username. The key only goes in the request
 * URL: errors name the call without it, and nothing logs the URL. Checks swap
 * the HTTP calls with setRaTransport.
 */

import { raDate } from "./rules.js";

export interface RaProfile {
  ulid: string;
  username: string;
  motto: string;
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

export interface RaApi {
  /** By username or ULID. Null when RA doesn't know the account. */
  profile(user: string): Promise<RaProfile | null>;
  games(ulid: string): Promise<RaUserGame[]>;
  game(ulid: string, gameId: number): Promise<RaAchievement[]>;
}

/** RA said slow down (429) or failed (5xx). Worth trying again later. */
export class RaBusyError extends Error {}
/** No key, a key RA refuses, or no answer at all. */
export class RaUnavailableError extends Error {}

export type RaTransport = (endpoint: string, params: Record<string, string>) => Promise<{ status: number; body: unknown }>;

const realTransport: RaTransport = async (endpoint, params) => {
  const key = process.env.RETROACHIEVEMENTS_API_KEY;
  if (!key) throw new RaUnavailableError("RETROACHIEVEMENTS_API_KEY is not set");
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
async function get(endpoint: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  const { status, body } = await transport(endpoint, params);
  if (status === 404) return null;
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
  async profile(user) {
    const body = await get("API_GetUserProfile.php", { u: user });
    if (!body?.ULID) return null;
    return { ulid: String(body.ULID), username: String(body.User ?? user), motto: typeof body.Motto === "string" ? body.Motto : "" };
  },

  async games(ulid) {
    const raw: RawGame[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get("API_GetUserCompletionProgress.php", { u: ulid, c: String(PAGE), o: String(page * PAGE) });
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

  async game(ulid, gameId) {
    const body = await get("API_GetGameInfoAndUserProgress.php", { u: ulid, g: String(gameId) });
    // RA sends [] for a game without achievements, else an object keyed by ID
    return Object.values((body?.Achievements ?? {}) as Record<string, RaAchievement>);
  },
};
