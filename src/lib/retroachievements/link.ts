/**
 * Linking a RetroAchievements account: the user gives their username and
 * their own web API key, and we keep the key sealed to read their progress
 * with it, as RA asks of other sites. RA has no call that says whose a key is,
 * so one RA account can be linked to more than one Trophy Rooms account;
 * whatever they import is theirs alone.
 */

import type { PrismaClient, User } from "@prisma/client";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { RaBusyError, RaKeyError, RaUnavailableError, type RaApi } from "./api.js";
import { sealRaKey } from "./key.js";

type LinkUser = Pick<User, "id">;
type Refusal = { error: MutationError };

// RA usernames are letters and digits; older accounts can be shorter than today's 4
const USERNAME = /^[A-Za-z0-9_]{2,32}$/;
// Keys are 32 letters and digits today; the shortened "abcd…wxyz" form RA's settings page shows isn't one
const API_KEY = /^[A-Za-z0-9]{20,64}$/;

const refuse = (code: ErrorCode, message: string, field?: string): Refusal => ({ error: createMutationError(code, message, field) });

/** Checks the key against the username with RA, then keeps both. Linking again replaces them. */
export async function linkRetroAchievements(
  db: PrismaClient,
  deps: { ra: RaApi },
  user: LinkUser,
  username: string,
  apiKey: string
): Promise<Refusal | { username: string }> {
  const name = username.trim();
  const key = apiKey.trim();
  if (!USERNAME.test(name)) return refuse(ErrorCode.VALIDATION_ERROR, "Enter your RetroAchievements username.", "username");
  if (!API_KEY.test(key)) return refuse(ErrorCode.VALIDATION_ERROR, "Paste your whole web API key from your RetroAchievements settings.", "apiKey");
  let profile;
  try {
    profile = await deps.ra.profile(key, name);
  } catch (error) {
    if (error instanceof RaKeyError) return refuse(ErrorCode.VALIDATION_ERROR, "RetroAchievements didn’t accept that API key. Copy it again from your settings.", "apiKey");
    if (error instanceof RaBusyError || error instanceof RaUnavailableError) return refuse(ErrorCode.INTERNAL_ERROR, "Couldn’t reach RetroAchievements. Try again in a few minutes.");
    throw error;
  }
  if (!profile) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that RetroAchievements user.", "username");
  await db.user.update({ where: { id: user.id }, data: { raUlid: profile.ulid, raUsername: profile.username, raApiKey: sealRaKey(key) } });
  return { username: profile.username };
}

/** Forgets the RetroAchievements account and its key. Imported runs and ticks stay. */
export async function unlinkRetroAchievements(db: PrismaClient, user: LinkUser): Promise<void> {
  await db.user.update({ where: { id: user.id }, data: { raUlid: null, raUsername: null, raApiKey: null } });
}
