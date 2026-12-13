interface IGDBToken {
  access_token: string;
  expires_in: number;
  token_type: string;
}

try {
  process.loadEnvFile?.();
} catch {
  // Production environments inject secrets directly; local scripts can rely on .env.
}

export interface IGDBGame {
  id: number;
  name: string;
  slug?: string;
  summary?: string;
  cover?: {
    id: number;
    image_id: string;
  };
  first_release_date?: number;
  genres?: { id: number; name: string }[];
  rating?: number;
  rating_count?: number;
  total_rating?: number;
  total_rating_count?: number;
  game_type?: number;
  keywords?: { id: number; name: string }[];
  websites?: { id: number; url: string }[];
  platforms?: { id: number; name: string }[];
}

export interface IGDBReleaseDate {
  platform?: number;
  date?: number;
  human?: string;
  release_region?: number;
  status?: { name: string };
}

// IGDB release regions the catalog dates editions by: Europe, North America,
// Australia, New Zealand, Worldwide and Brazil
export const WESTERN_RELEASE_REGION_IDS = [1, 2, 3, 4, 8, 10];

export function isWesternRelease(release: IGDBReleaseDate): boolean {
  return release.release_region !== undefined && WESTERN_RELEASE_REGION_IDS.includes(release.release_region);
}

// Release statuses that don't put a new edition on sale on the platform: the
// release never shipped (Alpha, Beta, Cancelled), or an existing game got a
// next-gen patch, which CLAUDE.md doesn't count as a release. "Digital
// Compatibility Release" is not here: IGDB uses it for store re-releases you
// buy separately (PS one Classics on PS3, Wii games on the Wii U eShop), which
// the catalog carries as editions. Names are IGDB's release_date_statuses as
// of 2026-10-05.
const NON_RELEASE_STATUSES = new Set([
  "Alpha",
  "Beta",
  "Cancelled",
  "Next-Gen Optimization Patch Release",
]);

const DIGITAL_COMPATIBILITY_RELEASE = "Digital Compatibility Release";

// Xbox One and Xbox Series X|S, where a Digital Compatibility Release is an
// Xbox 360 or original Xbox game running through backward compatibility (the
// store sells it as an "Xbox360BackwardCompatibil" package), which CLAUDE.md
// doesn't count as a release: NieR and Otogi on Xbox One, 2021-11-15.
const BACKWARD_COMPATIBILITY_PLATFORM_IDS = new Set([49, 169]);

/**
 * Whether an IGDB release date marks the game going on sale on its platform.
 * Most release dates carry no status, and those count.
 */
export function isShippedRelease<T extends IGDBReleaseDate>(
  release: T
): release is T & { platform: number; date: number } {
  const status = release.status?.name ?? "";
  return (
    release.platform !== undefined &&
    release.date !== undefined &&
    !NON_RELEASE_STATUSES.has(status) &&
    !(status === DIGITAL_COMPATIBILITY_RELEASE && BACKWARD_COMPATIBILITY_PLATFORM_IDS.has(release.platform))
  );
}

// Platforms where IGDB lists a lot of shovelware, so a game there needs this
// many ratings to be catalogued. "windows" is the database's slug for PC.
export const HIGH_SHOVELWARE_PLATFORM_SLUGS = [
  "pc",
  "windows",
  "android",
  "ios",
  "linux",
  "macos",
];
export const MIN_RATING_COUNT_ON_HIGH_SHOVELWARE_PLATFORMS = 25;

/**
 * The catalog's quality bar, which import-platform-games.ts skips games below:
 * on a high-shovelware platform a game needs 25+ IGDB ratings; elsewhere it
 * needs a cover or at least one rating.
 */
export function meetsCatalogQualityBar(
  game: Pick<IGDBGame, "rating_count" | "cover">,
  platformSlug: string | null
): { ok: boolean; reason: string } {
  const ratingCount = game.rating_count ?? 0;
  if (platformSlug && HIGH_SHOVELWARE_PLATFORM_SLUGS.includes(platformSlug)) {
    return ratingCount >= MIN_RATING_COUNT_ON_HIGH_SHOVELWARE_PLATFORMS
      ? { ok: true, reason: "Meets quality criteria" }
      : {
          ok: false,
          reason: `High-shovelware platform (${platformSlug}) with only ${ratingCount} reviews (< ${MIN_RATING_COUNT_ON_HIGH_SHOVELWARE_PLATFORMS})`,
        };
  }
  return game.cover?.image_id || ratingCount > 0
    ? { ok: true, reason: "Meets quality criteria" }
    : { ok: false, reason: "No cover image and no ratings" };
}

// IGDB Platform IDs mapped to our slugs
export const IGDB_PLATFORM_MAP: Record<string, number[]> = {
  // Nintendo Consoles
  "nes": [18],
  "snes": [19],
  "n64": [4],
  "gamecube": [21],
  "wii": [5],
  "wii-u": [41],
  "switch": [130],
  "switch-2": [508],

  // Nintendo Handhelds
  "game-boy": [33],
  "game-boy-color": [22],
  "gba": [24],
  "nds": [20],
  "3ds": [37],

  // PlayStation
  "ps1": [7],
  "ps2": [8],
  "ps3": [9],
  // PlayStation VR and VR2 games are PS4 and PS5 games; the console comes first
  "ps4": [48, 165],
  "ps5": [167, 390],
  "psp": [38],
  "vita": [46],

  // Xbox
  "xbox": [11],
  "xbox-360": [12],
  "xbox-one": [49],
  "xbox-series": [169],

  // Sega
  "master-system": [64],
  "genesis": [29], // Mega Drive
  "saturn": [32],
  "dreamcast": [23],
  "game-gear": [35],

  // PC - all map to PC platform in IGDB
  "pc": [6],
  "macos": [14],
  "linux": [3],

  // Mobile & Other
  "ios": [39],
  "android": [34],
  "atari-2600": [59],
  "atari-7800": [60],
  "neo-geo": [80],
  "turbografx-16": [86],
};

export const PRIMARY_PLATFORM_SLUG_BY_IGDB_ID: Record<number, string> = {
  18: "nes",
  19: "snes",
  4: "n64",
  21: "gamecube",
  5: "wii",
  41: "wii-u",
  130: "switch",
  508: "switch-2",
  33: "game-boy",
  22: "game-boy-color",
  24: "gba",
  20: "nds",
  37: "3ds",
  7: "ps1",
  8: "ps2",
  9: "ps3",
  48: "ps4",
  167: "ps5",
  38: "psp",
  46: "vita",
  11: "xbox",
  12: "xbox-360",
  49: "xbox-one",
  169: "xbox-series",
  64: "master-system",
  29: "genesis",
  32: "saturn",
  23: "dreamcast",
  35: "game-gear",
  6: "pc",
  14: "macos",
  3: "linux",
  39: "ios",
  34: "android",
  59: "atari-2600",
  60: "atari-7800",
  80: "neo-geo",
  86: "turbografx-16",
};

// Game category enum from IGDB
export enum IGDBGameCategory {
  MainGame = 0,
  DLCAddon = 1,
  Expansion = 2,
  Bundle = 3,
  StandaloneExpansion = 4,
  Mod = 5,
  Episode = 6,
  Season = 7,
  Remake = 8,
  Remaster = 9,
  ExpandedGame = 10,
  Port = 11,
  Fork = 12,
  Pack = 13,
  Update = 14,
}

// Missing credentials won't appear on a retry
function getTwitchClientId(): string {
  const clientId = process.env.TWITCH_CLIENT_ID;
  if (!clientId) {
    throw new IgdbFatalError("TWITCH_CLIENT_ID is required");
  }
  return clientId;
}

function getTwitchClientSecret(): string {
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientSecret) {
    throw new IgdbFatalError("TWITCH_CLIENT_SECRET is required");
  }
  return clientSecret;
}

// ---------------------------------------------------------------------------
// Client: replaceable transport, token cache, 4 requests/second limiter, a
// 30 s timeout per request and retries with exponential backoff. Every IGDB
// call in the repo goes through igdb.request (igdbRequest is the old name for it).
// ---------------------------------------------------------------------------

export interface IgdbTransport {
  /** Twitch client_credentials token. */
  fetchToken(): Promise<{ access_token: string; expires_in: number }>;
  /** POST a query to https://api.igdb.com/v4/<endpoint>. Throws only when no answer comes (network errors, the timeout). */
  post(endpoint: string, body: string, token: string): Promise<{ status: number; text: string }>;
}

export interface IgdbClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const IGDB_MIN_INTERVAL_MS = 250; // 4 requests per second
const IGDB_MAX_TRIES = 3; // for a 429, 5xx or 401
const IGDB_BACKOFF_MS = 1000; // waits 1 s, then 2 s between tries, doubling up to the cap
const IGDB_MAX_BACKOFF_MS = 30_000;
// No answer at all (DNS, a reset, a timeout): an outage that may pass, retried this long after its first failure
const IGDB_OUTAGE_MS = 5 * 60_000;
// Each request's own limit, so a silent server is a failed try, not the whole outage window (R49)
const IGDB_REQUEST_TIMEOUT_MS = 30_000;

const realClock: IgdbClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const defaultTransport: IgdbTransport = {
  async fetchToken() {
    const response = await fetch(
      `https://id.twitch.tv/oauth2/token?client_id=${getTwitchClientId()}&client_secret=${getTwitchClientSecret()}&grant_type=client_credentials`,
      { method: "POST", signal: AbortSignal.timeout(IGDB_REQUEST_TIMEOUT_MS) }
    );
    if (!response.ok) {
      // Bad credentials won't get better with retries
      const fatal = response.status >= 400 && response.status < 500 && response.status !== 429;
      throw new (fatal ? IgdbFatalError : Error)(`Failed to get IGDB token: ${response.statusText}`);
    }
    return parseJson<IGDBToken>(await response.text(), "Twitch's token answer");
  },
  async post(endpoint, body, token) {
    const response = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: "POST",
      headers: {
        "Client-ID": getTwitchClientId(),
        Authorization: `Bearer ${token}`,
        "Content-Type": "text/plain",
      },
      body,
      signal: AbortSignal.timeout(IGDB_REQUEST_TIMEOUT_MS),
    });
    return { status: response.status, text: await response.text() };
  },
};

let transport: IgdbTransport = defaultTransport;
let clock: IgdbClock = realClock;
let cachedToken: { token: string; expiresAt: number } | null = null;
let nextSlotAt = 0;

/** Swap the HTTP layer (tests). Pass null to restore the real one. Resets the token cache. */
export function setIgdbTransport(next: IgdbTransport | null): void {
  transport = next ?? defaultTransport;
  cachedToken = null;
  pendingToken = null;
}

/** Swap the clock and sleep (tests). Pass null to restore the real ones. Resets the limiter. */
export function setIgdbClock(next: IgdbClock | null): void {
  clock = next ?? realClock;
  nextSlotAt = 0;
}

let pendingToken: Promise<string> | null = null;

export async function getIGDBToken(): Promise<string> {
  if (cachedToken && clock.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }
  // Concurrent first callers share one fetch; a failed fetch is dropped so the next call retries.
  pendingToken ??= transport
    .fetchToken()
    .then((data) => {
      cachedToken = {
        token: data.access_token,
        expiresAt: clock.now() + (data.expires_in - 60) * 1000,
      };
      return cachedToken.token;
    })
    .finally(() => {
      pendingToken = null;
    });
  return pendingToken;
}

// Reserves the next 250 ms slot synchronously, so concurrent callers queue up.
async function waitForSlot(): Promise<void> {
  const slot = Math.max(clock.now(), nextSlotAt);
  nextSlotAt = slot + IGDB_MIN_INTERVAL_MS;
  const wait = slot - clock.now();
  if (wait > 0) await clock.sleep(wait);
}

// A body that isn't JSON won't parse on a retry either
function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new IgdbFatalError(`${what} isn't JSON`);
  }
}

async function request<T>(endpoint: string, body: string): Promise<T> {
  let outageSince: number | null = null;
  let lastProblem = "";
  let answeredFailures = 0;
  for (let attempt = 1; ; attempt++) {
    if (attempt > 1) await clock.sleep(Math.min(IGDB_BACKOFF_MS * 2 ** (attempt - 2), IGDB_MAX_BACKOFF_MS));
    await waitForSlot();
    let answered = false;
    try {
      const token = await getIGDBToken();
      const { status, text } = await transport.post(endpoint, body, token);
      if (status >= 200 && status < 300) {
        return parseJson<T>(text, `IGDB's answer to ${endpoint}`);
      }
      // An expired or revoked token: drop it and let the next try fetch a new one.
      if (status === 401) cachedToken = null;
      if (status !== 429 && status !== 401 && status < 500) {
        throw new IgdbFatalError(`IGDB API error: ${status} - ${text}`);
      }
      lastProblem = `${status} - ${text}`;
      answered = true;
    } catch (error) {
      if (error instanceof IgdbFatalError) throw error;
      lastProblem = error instanceof Error ? error.message : String(error);
    }
    // A server that answers gets three tries. Anything else that reaches here is fetch's own failure (all else is fatal
    // above): a network outage, which gets about five minutes from its first failure (R48, R49)
    let giveUp: boolean;
    if (answered) giveUp = ++answeredFailures >= IGDB_MAX_TRIES;
    else {
      outageSince ??= clock.now();
      giveUp = clock.now() - outageSince >= IGDB_OUTAGE_MS;
    }
    if (giveUp) throw new Error(`IGDB request to ${endpoint} failed after ${attempt} tries: ${lastProblem}`);
  }
}

class IgdbFatalError extends Error {}

export const igdb = { request };

/** The old name; same throttling and retries. */
export function igdbRequest<T>(endpoint: string, query: string): Promise<T> {
  return request<T>(endpoint, query);
}

// ---------------------------------------------------------------------------
// Typed fetchers for the catalog import
// ---------------------------------------------------------------------------

const IGDB_PAGE = 500;

function chunk<T>(items: T[], size = IGDB_PAGE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Pages through an endpoint until a short page; `query(offset)` builds the body.
async function pageAll<T>(endpoint: string, query: (offset: number) => string): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += IGDB_PAGE) {
    const page = await request<T[]>(endpoint, query(offset));
    all.push(...page);
    if (page.length < IGDB_PAGE) return all;
  }
}

/** Steam app ID → IGDB game ID, from IGDB's external games (source 1 is Steam). Apps IGDB doesn't know are missing. */
export async function igdbIdsForSteamApps(appIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  // Half a page of apps per request, so apps with several IGDB rows still fit in one page
  for (const part of chunk(appIds, IGDB_PAGE / 2)) {
    const uids = part.map((id) => `"${id}"`).join(",");
    const rows = await request<Array<{ game?: number; uid?: string }>>(
      "external_games",
      `fields game, uid; where external_game_source = 1 & uid = (${uids}); limit ${IGDB_PAGE};`
    );
    for (const { game, uid } of rows) {
      const appId = Number(uid);
      if (game && Number.isInteger(appId) && !out.has(appId)) out.set(appId, game);
    }
  }
  return out;
}

export interface IgdbCandidateGame extends IGDBGame {
  ports?: number[];
  involved_companies?: { company: { id: number; name: string }; developer?: boolean; publisher?: boolean }[];
}

export const PLATFORM_GAME_FIELDS =
  "id, name, slug, summary, cover.image_id, first_release_date, game_type, rating_count, keywords.name, websites.url, ports, involved_companies.company.name, involved_companies.developer, involved_companies.publisher, genres.name";

/** One page (500) of main games on a platform that are not editions of another game. */
export function fetchPlatformGames(
  platformIgdbId: number,
  { offset = 0 }: { offset?: number } = {}
): Promise<IgdbCandidateGame[]> {
  return request<IgdbCandidateGame[]>(
    "games",
    `fields ${PLATFORM_GAME_FIELDS};
where platforms = (${platformIgdbId}) & game_type = 0 & version_parent = null;
sort name asc;
offset ${offset};
limit ${IGDB_PAGE};`
  );
}

export async function fetchGamesByIds<T = IGDBGame>(ids: number[], fields: string): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunk(ids)) {
    out.push(...(await request<T[]>("games", `fields ${fields};\nwhere id = (${part.join(",")});\nlimit ${part.length};`)));
  }
  return out;
}

export interface IgdbReleaseDateRow {
  game: number;
  date?: number;
  platform?: number;
  release_region?: number;
  status?: { name: string };
}

export async function fetchReleaseDates(gameIds: number[]): Promise<IgdbReleaseDateRow[]> {
  const out: IgdbReleaseDateRow[] = [];
  for (const part of chunk(gameIds)) {
    out.push(
      ...(await pageAll<IgdbReleaseDateRow>(
        "release_dates",
        (offset) => `fields game, date, platform, release_region, status.name;
where game = (${part.join(",")});
sort id asc;
offset ${offset};
limit ${IGDB_PAGE};`
      ))
    );
  }
  return out;
}

export interface IgdbEditionRow {
  id: number;
  name: string;
  slug?: string;
  version_parent: number;
  version_title?: string;
  cover?: { id: number; image_id: string };
  first_release_date?: number;
  platforms?: number[];
}

/** Games whose version_parent is one of parentIds (Deluxe, GOTY, Director's Cut ...). */
export async function fetchEditionsOf(parentIds: number[]): Promise<IgdbEditionRow[]> {
  const out: IgdbEditionRow[] = [];
  for (const part of chunk(parentIds)) {
    out.push(
      ...(await pageAll<IgdbEditionRow>(
        "games",
        (offset) => `fields id, name, slug, version_parent, version_title, cover.image_id, first_release_date, platforms;
where version_parent = (${part.join(",")});
sort id asc;
offset ${offset};
limit ${IGDB_PAGE};`
      ))
    );
  }
  return out;
}

export interface IgdbRelatedRow {
  id: number;
  remakes?: number[];
  remasters?: number[];
  ports?: number[];
  dlcs?: number[];
  expansions?: number[];
  standalone_expansions?: number[];
  expanded_games?: number[];
}

export function fetchRelatedGames(ids: number[]): Promise<IgdbRelatedRow[]> {
  return fetchGamesByIds<IgdbRelatedRow>(ids, "id, remakes, remasters, ports, dlcs, expansions, standalone_expansions, expanded_games");
}

/** The game a cover image belongs to, or null when IGDB has no such cover. */
export async function fetchGameByCoverImageId(imageId: string): Promise<number | null> {
  if (!/^[A-Za-z0-9_-]+$/.test(imageId)) throw new Error(`Invalid IGDB image id: ${imageId}`);
  const rows = await request<{ image_id: string; game?: number }[]>(
    "covers",
    `fields image_id, game;\nwhere image_id = "${imageId}";\nlimit 1;`
  );
  return rows[0]?.game ?? null;
}

export interface IgdbPlatformVersionRow {
  id: number;
  name: string;
  slug?: string;
  versions?: {
    id: number;
    name: string;
    platform_version_release_dates?: { date?: number; release_region?: number; human?: string }[];
  }[];
}

export async function fetchPlatformVersions(platformIgdbIds: number[]): Promise<IgdbPlatformVersionRow[]> {
  const out: IgdbPlatformVersionRow[] = [];
  for (const part of chunk(platformIgdbIds)) {
    out.push(
      ...(await request<IgdbPlatformVersionRow[]>(
        "platforms",
        `fields id, name, slug, versions.name, versions.platform_version_release_dates.date, versions.platform_version_release_dates.release_region, versions.platform_version_release_dates.human;
where id = (${part.join(",")});
limit ${part.length};`
      ))
    );
  }
  return out;
}

export function getCoverUrl(
  imageId: string,
  size: "cover_big" | "cover_small" | "720p" | "1080p" = "cover_big"
): string {
  return `https://images.igdb.com/igdb/image/upload/t_${size}/${imageId}.jpg`;
}

/**
 * Search for a game by title on IGDB
 * Returns the best match or null if not found
 */
export async function searchGameByTitle(
  title: string,
  platformIds?: number[]
): Promise<IGDBGame | null> {
  // Escape special characters in title for IGDB search
  const escapedTitle = title.replace(/"/g, '\\"');

  let whereClause = `name ~ "${escapedTitle}"`;
  if (platformIds && platformIds.length > 0) {
    whereClause += ` & platforms = (${platformIds.join(", ")})`;
  }

  const query = `
    fields id, name, slug, summary, cover.image_id, first_release_date, rating, rating_count,
           total_rating, total_rating_count, platforms.id, platforms.name;
    search "${escapedTitle}";
    where ${whereClause};
    limit 1;
  `;

  try {
    const results = await igdbRequest<IGDBGame[]>("games", query);
    return results[0] ?? null;
  } catch {
    return null;
  }
}

export function extractIGDBGameSlug(urlString: string): string | null {
  try {
    const url = new URL(urlString);
    const hostname = url.hostname.toLowerCase();
    if (!hostname.endsWith("igdb.com")) {
      return null;
    }

    const segments = url.pathname
      .split("/")
      .map((segment) => segment.trim())
      .filter(Boolean);

    const gamesIndex = segments.findIndex((segment) => segment === "games");
    if (gamesIndex === -1 || gamesIndex + 1 >= segments.length) {
      return null;
    }

    const slugSegmentIndex = gamesIndex + 1;
    if (slugSegmentIndex >= segments.length) {
      return null;
    }

    const slugSegment = segments[slugSegmentIndex];
    if (slugSegment === undefined) {
      return null;
    }

    return decodeURIComponent(slugSegment).toLowerCase();
  } catch {
    return null;
  }
}

export async function fetchGameBySlug(slug: string): Promise<IGDBGame | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug) {
    return null;
  }

  const escapedSlug = normalizedSlug.replace(/"/g, '\\"');
  const query = `
    fields id, name, slug, summary, cover.image_id, first_release_date, platforms.id, platforms.name;
    where slug = "${escapedSlug}";
    limit 1;
  `;

  try {
    const results = await igdbRequest<IGDBGame[]>("games", query);
    return results[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Batch search for multiple games by title
 * More efficient than individual searches
 */
export async function searchGamesByTitles(
  titles: string[]
): Promise<Map<string, IGDBGame | null>> {
  const results = new Map<string, IGDBGame | null>();

  // IGDB doesn't support true batch search, so we search one at a time
  // with rate limiting
  for (const title of titles) {
    const game = await searchGameByTitle(title);
    results.set(title.toLowerCase(), game);
    // Rate limit: 250ms between requests
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return results;
}
