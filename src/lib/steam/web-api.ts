/**
 * The Steam Web API calls Steam sync needs: a user's owned games, their
 * achievement unlocks, an app's achievement schema and its global unlock
 * percentages. The key goes in the x-webapi-key header, never the URL.
 * Checks swap the transport with setSteamTransport.
 */

export interface OwnedGame {
  appId: number;
  name: string;
  playtimeMinutes: number;
  deckMinutes: number;
  recentMinutes: number;
  lastPlayedAt: Date | null;
  hasStats: boolean;
}

/** `unlockedAt` is null while locked, and for unlocks Steam has no time for (unlocktime 0). */
export interface PlayerAchievement {
  apiName: string;
  achieved: boolean;
  unlockedAt: Date | null;
}

export interface SchemaAchievement {
  apiName: string;
  displayName: string;
  description: string | null;
  iconUrl: string | null;
  hidden: boolean;
}

export interface SteamApi {
  /** Null when Steam returns no games list: a private or empty library. */
  ownedGames(steamId: string): Promise<OwnedGame[] | null>;
  /** Every achievement of the app, locked ones too. */
  playerAchievements(steamId: string, appId: number): Promise<PlayerAchievement[]>;
  /** Empty when the app has no achievements. */
  schema(appId: number): Promise<SchemaAchievement[]>;
  globalPercentages(appId: number): Promise<Map<string, number>>;
}

export interface SteamTransport {
  get(path: string, params: Record<string, string>, withKey: boolean): Promise<{ status: number; body: unknown }>;
}

const realTransport: SteamTransport = {
  async get(path, params, withKey) {
    const headers: Record<string, string> = {};
    if (withKey) {
      const key = process.env.STEAM_WEB_API_KEY;
      if (!key) throw new Error("STEAM_WEB_API_KEY isn't set");
      headers["x-webapi-key"] = key;
    }
    const url = `https://api.steampowered.com/${path}?${new URLSearchParams(params)}`;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: response.ok ? await response.json() : null };
  },
};

let transport = realTransport;

/** Swaps the transport; null restores the real one. */
export function setSteamTransport(next: SteamTransport | null): void {
  transport = next ?? realTransport;
}

async function get<T>(path: string, params: Record<string, string>, withKey = true): Promise<T> {
  const { status, body } = await transport.get(path, params, withKey);
  if (status !== 200) throw new Error(`Steam ${path} answered ${status}`);
  return body as T;
}

const dateFromSeconds = (seconds: number | undefined) => (seconds ? new Date(seconds * 1000) : null);

type OwnedGamesBody = {
  response?: {
    games?: Array<{
      appid: number;
      name?: string;
      playtime_forever?: number;
      playtime_deck_forever?: number;
      playtime_2weeks?: number;
      rtime_last_played?: number;
      has_community_visible_stats?: boolean;
    }>;
  };
};
type PlayerAchievementsBody = { playerstats?: { achievements?: Array<{ apiname: string; achieved: number; unlocktime?: number }> } };
type SchemaBody = {
  game?: { availableGameStats?: { achievements?: Array<{ name: string; displayName?: string; description?: string; hidden?: number; icon?: string }> } };
};
type PercentagesBody = { achievementpercentages?: { achievements?: Array<{ name: string; percent: string | number }> } };

export const steamApi: SteamApi = {
  async ownedGames(steamId) {
    const body = await get<OwnedGamesBody>("IPlayerService/GetOwnedGames/v1/", {
      steamid: steamId,
      include_appinfo: "1",
      include_played_free_games: "1",
    });
    const games = body?.response?.games;
    if (!games) return null;
    return games.map((game) => ({
      appId: game.appid,
      name: game.name ?? `App ${game.appid}`,
      playtimeMinutes: game.playtime_forever ?? 0,
      deckMinutes: game.playtime_deck_forever ?? 0,
      recentMinutes: game.playtime_2weeks ?? 0,
      lastPlayedAt: dateFromSeconds(game.rtime_last_played),
      hasStats: game.has_community_visible_stats ?? false,
    }));
  },

  async playerAchievements(steamId, appId) {
    const body = await get<PlayerAchievementsBody>("ISteamUserStats/GetPlayerAchievements/v1/", {
      steamid: steamId,
      appid: String(appId),
    });
    return (body?.playerstats?.achievements ?? []).map((a) => ({
      apiName: a.apiname,
      achieved: a.achieved === 1,
      unlockedAt: a.achieved === 1 ? dateFromSeconds(a.unlocktime) : null,
    }));
  },

  async schema(appId) {
    const body = await get<SchemaBody>("ISteamUserStats/GetSchemaForGame/v2/", { appid: String(appId), l: "english" });
    return (body?.game?.availableGameStats?.achievements ?? []).map((a) => ({
      apiName: a.name,
      displayName: a.displayName || a.name,
      description: a.description || null,
      iconUrl: a.icon || null,
      hidden: a.hidden === 1,
    }));
  },

  async globalPercentages(appId) {
    const body = await get<PercentagesBody>(
      "ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/",
      { gameid: String(appId) },
      false
    );
    return new Map((body?.achievementpercentages?.achievements ?? []).map((a) => [a.name, Number(a.percent)]));
  },
};
