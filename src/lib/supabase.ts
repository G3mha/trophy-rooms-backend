import { createRemoteJWKSet, jwtVerify } from "jose";
import { logger } from "./logger.js";
import { CachePrefix, getCachedOrCompute } from "./cache.js";

// A missing value silently breaks sign-in, so resolve both at boot: a
// misconfigured deploy fails its healthcheck instead.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

// A wrong project URL rejects every login against the wrong project.
const SUPABASE_URL = requireEnv("SUPABASE_URL");
// The service-role key. Without it no new identity can be confirmed, so
// createContext would never create an account.
const SUPABASE_SECRET_KEY = requireEnv("SUPABASE_SECRET_KEY");
const adminHeaders = {
  apikey: SUPABASE_SECRET_KEY,
  Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
};

export interface SupabaseUser {
  id: string;
  email: string;
  name: string | null;
}

// The project signs access tokens with an asymmetric key (ES256); the public
// half is served at the JWKS endpoint, so verification needs no shared secret.
const jwks = createRemoteJWKSet(
  new URL(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`)
);

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader?.startsWith("Bearer ")) {
    return null;
  }
  return authHeader.slice(7);
}

export async function verifySupabaseToken(
  token: string
): Promise<SupabaseUser | null> {
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `${SUPABASE_URL}/auth/v1`,
    });

    if (!payload.sub) return null;

    const metadata = (payload.user_metadata ?? {}) as Record<string, unknown>;
    const name =
      typeof metadata.full_name === "string"
        ? metadata.full_name
        : typeof metadata.name === "string"
          ? metadata.name
          : null;

    return {
      id: payload.sub,
      email: typeof payload.email === "string" ? payload.email : "",
      name,
    };
  } catch {
    return null;
  }
}

/// Whether Supabase confirms the Auth user exists. False when it's gone and
/// when Supabase can't be reached.
export async function supabaseUserExists(supabaseId: string): Promise<boolean> {
  try {
    const response = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/users/${supabaseId}`,
      { headers: adminHeaders }
    );
    if (response.ok) return true;
    if (response.status !== 404) {
      logger.warn({ status: response.status, supabaseId }, "Could not look up Supabase user");
    }
    return false;
  } catch (error) {
    logger.warn({ error, supabaseId }, "Could not look up Supabase user");
    return false;
  }
}

type Identities = Array<{ provider: string; identity_data?: { sub?: unknown } }> | undefined;

/// The `sub` of a user's identity with this provider when it fits `pattern`, else null.
function subFromIdentities(identities: Identities, provider: string, pattern: RegExp): string | null {
  const sub = identities?.find((identity) => identity.provider === provider)?.identity_data?.sub;
  return typeof sub === "string" && pattern.test(sub) ? sub : null;
}

/// The SteamID64 of a user's Steam identity ("custom:steam", whose `sub`
/// is the SteamID), or null when they have none.
export function steamIdFromIdentities(identities: Identities): string | null {
  return subFromIdentities(identities, "custom:steam", /^\d{17}$/);
}

/// The XUID of a user's Xbox identity ("custom:xbox", whose `sub` is the
/// XUID), or null when they have none.
export function xuidFromIdentities(identities: Identities): string | null {
  return subFromIdentities(identities, "custom:xbox", /^\d+$/);
}

/// A Supabase user's identities from the admin API, or null when Supabase can't answer.
async function identitiesFor(supabaseId: string): Promise<Identities | null> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${supabaseId}`, {
    headers: adminHeaders,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    logger.warn({ status: response.status, supabaseId }, "Could not read Supabase identities");
    return null;
  }
  return ((await response.json()) as { identities?: Identities }).identities;
}

/// The SteamID64 linked to a Supabase user, read from the admin API. Null
/// when they have no Steam identity or Supabase can't answer.
export async function steamIdFor(supabaseId: string): Promise<string | null> {
  return steamIdFromIdentities((await identitiesFor(supabaseId)) ?? undefined);
}

/// The XUID linked to a Supabase user, read from the admin API. Null when
/// they have no Xbox identity or Supabase can't answer.
export async function xuidFor(supabaseId: string): Promise<string | null> {
  return xuidFromIdentities((await identitiesFor(supabaseId)) ?? undefined);
}

/// Ends every session of the token's user, on all devices. False when
/// Supabase didn't confirm.
export async function signOutEverywhere(accessToken: string): Promise<boolean> {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=global`, {
      method: "POST",
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      logger.error({ status: response.status }, "Could not sign out everywhere");
      return false;
    }
    return true;
  } catch (error) {
    logger.error({ error }, "Could not sign out everywhere");
    return false;
  }
}

/// Permanently deletes a user from Supabase Auth via the admin API.
export async function deleteSupabaseUser(supabaseId: string): Promise<boolean> {
  try {
    const response = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/users/${supabaseId}`,
      {
        method: "DELETE",
        headers: adminHeaders,
      }
    );

    if (!response.ok) {
      logger.error(
        { status: response.status, supabaseId },
        "Failed to delete Supabase user"
      );
      return false;
    }
    return true;
  } catch (error) {
    logger.error({ error, supabaseId }, "Failed to delete Supabase user");
    return false;
  }
}

// Profile pictures and box art live in private buckets: clients upload into a
// folder named for the owner, and everyone reads through signed URLs the API
// hands out.
export const AVATAR_BUCKET = "avatars";
export const PRODUCT_IMAGE_BUCKET = "product-images";
const STORAGE_URL_TTL_SECONDS = 60 * 60;
// Shorter than the signature, so a cached URL still has 10+ minutes left when
// a client loads it. Each upload gets a new path, so keying on it never serves
// an old picture.
const STORAGE_URL_CACHE_SECONDS = 50 * 60;

/// A signed URL for a stored object, or null when it is missing or Supabase
/// can't be reached. The same path gets the same URL for a while, so browsers
/// and Kingfisher can cache the image.
export function signStorageUrl(bucket: string, path: string): Promise<string | null> {
  return getCachedOrCompute(
    `${CachePrefix.STORAGE_URL}${bucket}/${path}`,
    STORAGE_URL_CACHE_SECONDS,
    () => createSignedUrl(bucket, path)
  );
}

export const signAvatarUrl = (path: string) => signStorageUrl(AVATAR_BUCKET, path);

async function createSignedUrl(bucket: string, path: string): Promise<string | null> {
  try {
    const response = await fetch(
      `${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path}`,
      {
        method: "POST",
        headers: { ...adminHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: STORAGE_URL_TTL_SECONDS }),
      }
    );
    if (!response.ok) return null;
    const { signedURL } = (await response.json()) as { signedURL?: string };
    return signedURL ? `${SUPABASE_URL}/storage/v1${signedURL}` : null;
  } catch (error) {
    logger.warn({ error, bucket, path }, "Could not sign storage URL");
    return null;
  }
}

/// Deletes objects by full path. False when Supabase didn't confirm, so
/// callers can refuse to drop the reference.
export async function deleteStorageObjects(bucket: string, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  try {
    const deleted = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
      method: "DELETE",
      headers: { ...adminHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: paths }),
    });
    if (!deleted.ok) {
      logger.error({ status: deleted.status, bucket }, "Could not delete storage objects");
      return false;
    }
    return true;
  } catch (error) {
    logger.error({ error, bucket }, "Could not delete storage objects");
    return false;
  }
}

/// Full paths of the files in a folder, or null when Supabase didn't answer.
async function listStorageFolder(bucket: string, folder: string): Promise<string[] | null> {
  try {
    const listed = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${bucket}`, {
      method: "POST",
      headers: { ...adminHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: folder, limit: 1000 }),
    });
    if (!listed.ok) {
      logger.error({ status: listed.status, bucket, folder }, "Could not list storage folder");
      return null;
    }
    return ((await listed.json()) as { name: string }[]).map((object) => `${folder}/${object.name}`);
  } catch (error) {
    logger.error({ error, bucket, folder }, "Could not list storage folder");
    return null;
  }
}

/// The calls the API makes to Storage, behind one object so a check can swap
/// them and watch what gets deleted without Supabase.
export const storage = {
  deleteObjects: deleteStorageObjects,
  listFolder: listStorageFolder,
};

/// Deletes every file in a folder except `keepPaths`, which also clears
/// uploads that were never saved. False when Supabase didn't confirm.
export async function pruneStorageFolder(
  bucket: string,
  folder: string,
  keepPaths: (string | null)[]
): Promise<boolean> {
  const files = await storage.listFolder(bucket, folder);
  if (!files) return false;
  return storage.deleteObjects(bucket, files.filter((path) => !keepPaths.includes(path)));
}

export const pruneAvatars = (supabaseId: string, keepPath: string | null) =>
  pruneStorageFolder(AVATAR_BUCKET, supabaseId, [keepPath]);
