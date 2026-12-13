/**
 * PlayStation profiles and trophies, read with our own reading account
 * through psn-api, which follows Sony's mobile API. The account's NPSSO
 * (PSN_NPSSO on Railway) becomes tokens, kept in Redis and refreshed. Users
 * never give us a token: we read what their privacy settings show anyone.
 * Checks swap psn-api with setPsnClient.
 */

import * as psn from "psn-api";
import { logger } from "../logger.js";
import { getRedis } from "../redis.js";

export type PsnClient = Pick<
  typeof psn,
  | "exchangeNpssoForAccessCode"
  | "exchangeAccessCodeForAuthTokens"
  | "exchangeRefreshTokenForAuthTokens"
  | "getProfileFromUserName"
  | "getProfileFromAccountId"
  | "getUserTitles"
  | "getTitleTrophyGroups"
  | "getTitleTrophies"
  | "getUserTrophiesEarnedForTitle"
>;

export type TrophyService = "trophy" | "trophy2";

export interface PsnTitle {
  npCommunicationId: string;
  name: string;
  /** "PS5", "PS4", "PS3", "PSVITA", "PSPC"… */
  platforms: string[];
  npServiceName: TrophyService;
  lastPlayedAt: Date | null;
  earned: number;
  total: number;
}

export interface PsnTrophy {
  trophyId: number;
  /** "default" is the base game; others are DLC. */
  groupId: string;
  name: string;
  detail: string | null;
  iconUrl: string | null;
  type: "bronze" | "silver" | "gold" | "platinum";
}

export interface PsnApi {
  profileByOnlineId(onlineId: string): Promise<{ accountId: string; onlineId: string; aboutMe: string } | null>;
  /** Sony leaves About Me empty here: read it with profileByOnlineId. */
  profileByAccountId(accountId: string): Promise<{ onlineId: string; aboutMe: string } | null>;
  /** "PRIVATE" when the user's trophies aren't visible to us. */
  titles(accountId: string): Promise<PsnTitle[] | "PRIVATE">;
  groups(npCommunicationId: string, service: TrophyService): Promise<Array<{ groupId: string; name: string }>>;
  trophies(npCommunicationId: string, service: TrophyService): Promise<PsnTrophy[]>;
  earned(accountId: string, npCommunicationId: string, service: TrophyService): Promise<Array<{ trophyId: number; earned: boolean; earnedAt: Date | null }>>;
}

/** Our reading account can't sign in: the owner needs to set a fresh PSN_NPSSO. */
export class PsnUnavailableError extends Error {}

/** Sony asked us to slow down. */
export class PsnBusyError extends Error {}

interface Tokens {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
  refreshExpiresAt: number;
}

interface TokenStore {
  load(): Promise<Tokens | null>;
  save(tokens: Tokens): Promise<void>;
}

const TOKEN_KEY = "psn-reader:tokens";

function memoryTokens(): TokenStore {
  let held: Tokens | null = null;
  return {
    load: async () => held,
    save: async (tokens) => void (held = tokens),
  };
}

let localTokens = memoryTokens();

function tokenStore(): TokenStore {
  const redis = getRedis();
  if (!redis) return localTokens;
  return {
    load: async () => {
      const raw = await redis.get(TOKEN_KEY);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    },
    save: async (tokens) => {
      await redis.set(TOKEN_KEY, JSON.stringify(tokens), "PX", Math.max(1, tokens.refreshExpiresAt - Date.now()));
    },
  };
}

let client: PsnClient = psn;

/** Swaps psn-api (checks) and forgets in-memory tokens. Null restores psn-api. */
export function setPsnClient(next: PsnClient | null): void {
  client = next ?? psn;
  localTokens = memoryTokens();
}

const MARGIN_MS = 60_000;

function fromResponse(response: Awaited<ReturnType<typeof psn.exchangeRefreshTokenForAuthTokens>>, now: number): Tokens {
  return {
    accessToken: response.accessToken,
    accessExpiresAt: now + response.expiresIn * 1000,
    refreshToken: response.refreshToken,
    refreshExpiresAt: now + response.refreshTokenExpiresIn * 1000,
  };
}

/** A working access token: the stored one, else a refreshed one, else a fresh sign-in with PSN_NPSSO. */
async function authorization(): Promise<{ accessToken: string }> {
  const store = tokenStore();
  const now = Date.now();
  const held = await store.load();
  if (held && held.accessExpiresAt - MARGIN_MS > now) return { accessToken: held.accessToken };
  if (held && held.refreshExpiresAt - MARGIN_MS > now) {
    try {
      const tokens = fromResponse(await client.exchangeRefreshTokenForAuthTokens(held.refreshToken), now);
      await store.save(tokens);
      return { accessToken: tokens.accessToken };
    } catch (error) {
      logger.warn({ error: error instanceof Error ? error.message : String(error) }, "PlayStation token refresh failed; signing in again");
    }
  }
  const npsso = process.env.PSN_NPSSO;
  if (!npsso) throw new PsnUnavailableError("PSN_NPSSO is not set");
  try {
    const tokens = fromResponse(await client.exchangeAccessCodeForAuthTokens(await client.exchangeNpssoForAccessCode(npsso)), now);
    await store.save(tokens);
    return { accessToken: tokens.accessToken };
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, "The PlayStation reading account can't sign in. Set a fresh PSN_NPSSO.");
    throw new PsnUnavailableError("PlayStation sign-in failed");
  }
}

// shortcut: one queue per process, fine with one Railway replica; share it through Redis if we scale out
let queue: Promise<unknown> = Promise.resolve();

/** Runs Sony calls one at a time: one reading account serves every user, and Sony's limits are unknown. */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

type SonyError = { code?: number; message?: string };

const isBusy = (error: SonyError) => /too many|rate limit/i.test(error.message ?? "");
const isPrivate = (error: SonyError) => error.code === 2240526 || /access control|private/i.test(error.message ?? "");
const isNotFound = (error: SonyError) => /not found|not exist/i.test(error.message ?? "");

/** A Sony call with our token, one at a time, with its failure as one of our errors. */
async function call<T>(what: string, run: (auth: { accessToken: string }) => Promise<T>): Promise<T> {
  return serial(async () => {
    const auth = await authorization();
    try {
      return await run(auth);
    } catch (error) {
      const sony = { message: error instanceof Error ? error.message : String(error) };
      if (isBusy(sony)) throw new PsnBusyError(`PlayStation ${what}: ${sony.message}`);
      throw error;
    }
  });
}

const sum = (counts: { bronze: number; silver: number; gold: number; platinum: number }) => counts.bronze + counts.silver + counts.gold + counts.platinum;

export const psnApi: PsnApi = {
  async profileByOnlineId(onlineId) {
    try {
      const { profile } = await call("profile", (auth) => client.getProfileFromUserName(auth, onlineId));
      return { accountId: profile.accountId, onlineId: profile.onlineId, aboutMe: profile.aboutMe ?? "" };
    } catch (error) {
      if (!(error instanceof PsnBusyError) && !(error instanceof PsnUnavailableError) && isNotFound({ message: (error as Error).message })) return null;
      throw error;
    }
  },

  async profileByAccountId(accountId) {
    try {
      const profile = await call("profile", (auth) => client.getProfileFromAccountId(auth, accountId));
      return { onlineId: profile.onlineId, aboutMe: profile.aboutMe ?? "" };
    } catch (error) {
      if (!(error instanceof PsnBusyError) && !(error instanceof PsnUnavailableError) && isNotFound({ message: (error as Error).message })) return null;
      throw error;
    }
  },

  async titles(accountId) {
    const titles: PsnTitle[] = [];
    let offset: number | undefined;
    for (let page = 0; page < 20; page++) {
      const response = await call("titles", (auth) => client.getUserTitles(auth, accountId, { limit: 800, ...(offset ? { offset } : {}) }));
      // getUserTitles answers Sony's errors in the body instead of throwing
      const error = (response as { error?: SonyError }).error;
      if (error) {
        if (isPrivate(error)) return "PRIVATE";
        if (isBusy(error)) throw new PsnBusyError(`PlayStation titles: ${error.message}`);
        throw new Error(`PlayStation titles: ${error.message ?? "unknown error"}`);
      }
      for (const title of response.trophyTitles ?? []) {
        titles.push({
          npCommunicationId: title.npCommunicationId,
          name: title.trophyTitleName,
          platforms: title.trophyTitlePlatform.split(","),
          npServiceName: title.npServiceName,
          lastPlayedAt: title.lastUpdatedDateTime ? new Date(title.lastUpdatedDateTime) : null,
          earned: sum(title.earnedTrophies),
          total: sum(title.definedTrophies),
        });
      }
      offset = response.nextOffset;
      if (!offset) break;
    }
    return titles;
  },

  async groups(npCommunicationId, service) {
    const response = await call("groups", (auth) => client.getTitleTrophyGroups(auth, npCommunicationId, { npServiceName: service }));
    return response.trophyGroups.map((group) => ({ groupId: group.trophyGroupId, name: group.trophyGroupName }));
  },

  async trophies(npCommunicationId, service) {
    const response = await call("trophies", (auth) => client.getTitleTrophies(auth, npCommunicationId, "all", { npServiceName: service }));
    return response.trophies.map((trophy) => ({
      trophyId: trophy.trophyId,
      groupId: trophy.trophyGroupId ?? "default",
      name: trophy.trophyName ?? "",
      detail: trophy.trophyDetail || null,
      iconUrl: trophy.trophyIconUrl ?? null,
      type: trophy.trophyType,
    }));
  },

  async earned(accountId, npCommunicationId, service) {
    const response = await call("earned trophies", (auth) => client.getUserTrophiesEarnedForTitle(auth, accountId, npCommunicationId, "all", { npServiceName: service }));
    return response.trophies.map((trophy) => ({
      trophyId: trophy.trophyId,
      earned: trophy.earned === true,
      earnedAt: trophy.earned && trophy.earnedDateTime ? new Date(trophy.earnedDateTime) : null,
    }));
  },
};
