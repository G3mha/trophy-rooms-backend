/**
 * Xbox's title history and achievements, read with a user's own XSTS token
 * (contract version 2). Checks swap the HTTP calls with setXboxTransport.
 */

import type { FetchLike, XboxToken } from "./auth.js";

export interface XboxTitle {
  titleId: string;
  name: string;
  /** "Game", "App"… */
  type: string;
  /** "XboxSeries", "XboxOne", "PC", "Xbox360"… */
  devices: string[];
  lastPlayedAt: Date | null;
  earned: number;
  total: number;
}

export interface XboxAchievement {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  achieved: boolean;
  unlockedAt: Date | null;
  gamerscore: number;
  rarityPercent: number | null;
}

export interface XboxApi {
  titleHistory(token: XboxToken): Promise<XboxTitle[]>;
  achievements(token: XboxToken, titleId: string): Promise<XboxAchievement[]>;
}

/** Xbox answered something other than 200. A 401 means the token expired. */
export class XboxApiError extends Error {
  constructor(readonly status: number, what: string) {
    super(`Xbox ${what} answered ${status}`);
  }
}

const realTransport: FetchLike = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
let transport: FetchLike = realTransport;

/** Swaps the HTTP calls (checks). Null restores fetch. */
export function setXboxTransport(next: FetchLike | null): void {
  transport = next ?? realTransport;
}

async function get(token: XboxToken, url: string, what: string): Promise<Record<string, unknown>> {
  const response = await transport(url, {
    headers: {
      Authorization: `XBL3.0 x=${token.uhs};${token.xsts}`,
      "x-xbl-contract-version": "2",
      "Accept-Language": "en-US",
      Accept: "application/json",
    },
  });
  if (response.status !== 200) throw new XboxApiError(response.status, what);
  return (await response.json()) as Record<string, unknown>;
}

const MAX_PAGES = 20;

/** A real date, or null for Xbox's "0001-01-01" placeholder and anything unreadable. */
function dateOrNull(value: unknown): Date | null {
  const date = typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) && date.getUTCFullYear() > 2000 ? date : null;
}

type RawTitle = {
  titleId?: unknown;
  name?: unknown;
  type?: unknown;
  devices?: unknown;
  achievement?: { currentAchievements?: number; totalAchievements?: number };
  titleHistory?: { lastTimePlayed?: unknown };
};

type RawAchievement = {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  progressState?: unknown;
  progression?: { timeUnlocked?: unknown };
  mediaAssets?: Array<{ type?: string; url?: string }>;
  rewards?: Array<{ type?: string; value?: string }>;
  rarity?: { currentPercentage?: unknown };
};

export const xboxApi: XboxApi = {
  async titleHistory(token) {
    const body = await get(
      token,
      `https://titlehub.xboxlive.com/users/xuid(${token.xuid})/titles/titlehistory/decoration/achievement,image,productId?maxItems=1000`,
      "title history"
    );
    return ((body.titles ?? []) as RawTitle[]).map((title) => ({
      titleId: String(title.titleId),
      name: String(title.name ?? ""),
      type: String(title.type ?? ""),
      devices: Array.isArray(title.devices) ? title.devices.map(String) : [],
      lastPlayedAt: dateOrNull(title.titleHistory?.lastTimePlayed),
      earned: title.achievement?.currentAchievements ?? 0,
      total: title.achievement?.totalAchievements ?? 0,
    }));
  },

  async achievements(token, titleId) {
    const base = `https://achievements.xboxlive.com/users/xuid(${token.xuid})/achievements?titleId=${encodeURIComponent(titleId)}&maxItems=1000`;
    const raw: RawAchievement[] = [];
    let continuation: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = await get(token, continuation ? `${base}&continuationToken=${encodeURIComponent(continuation)}` : base, "achievements");
      raw.push(...((body.achievements ?? []) as RawAchievement[]));
      continuation = (body.pagingInfo as { continuationToken?: string | null } | undefined)?.continuationToken ?? null;
      if (!continuation) break;
    }
    return raw.map((a) => {
      const achieved = a.progressState === "Achieved";
      const percent = Number(a.rarity?.currentPercentage);
      return {
        id: String(a.id),
        name: String(a.name ?? ""),
        description: typeof a.description === "string" && a.description ? a.description : null,
        iconUrl: a.mediaAssets?.find((asset) => asset.type === "Icon")?.url ?? null,
        achieved,
        unlockedAt: achieved ? dateOrNull(a.progression?.timeUnlocked) : null,
        gamerscore: Number(a.rewards?.find((reward) => reward.type === "Gamerscore")?.value ?? 0),
        rarityPercent: a.rarity && Number.isFinite(percent) ? percent : null,
      };
    });
  },
};
