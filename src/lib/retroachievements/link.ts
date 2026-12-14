/**
 * Linking a RetroAchievements account the way PlayStation links: the user
 * names their account, puts the code we give them in their RA Motto, and we
 * read it back with our own key. Nobody gives us a password or a key, and
 * nobody can link an account whose profile they can't edit.
 */

import { Prisma, type PrismaClient, type User } from "@prisma/client";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { linkCode, LINK_MS, MAX_CHECKS, type LinkStore } from "../psn/link.js";
import { RaBusyError, RaUnavailableError, type RaApi } from "./api.js";

type LinkDeps = { ra: RaApi; links: LinkStore };
type LinkUser = Pick<User, "id">;
type Refusal = { error: MutationError };

// RA usernames are letters and digits; older accounts can be shorter than today's 4
const USERNAME = /^[A-Za-z0-9_]{2,32}$/;

const refuse = (code: ErrorCode, message: string, field?: string): Refusal => ({ error: createMutationError(code, message, field) });
const TAKEN = "That RetroAchievements account is already linked to another Trophy Rooms account.";
const UNREACHABLE = "Couldn’t reach RetroAchievements. Try again in a few minutes.";

/** RA being down or busy is a refusal people can retry; anything else is a bug and throws. */
async function reachRa<T>(call: () => Promise<T>): Promise<T | Refusal> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof RaUnavailableError || error instanceof RaBusyError) return refuse(ErrorCode.INTERNAL_ERROR, UNREACHABLE);
    throw error;
  }
}

const refused = (value: unknown): value is Refusal => typeof value === "object" && value !== null && "error" in value;

/** Looks the username up and gives the user a code to put in their Motto. A new start replaces the pending one. */
export async function startRetroAchievementsLink(
  db: PrismaClient,
  deps: LinkDeps,
  user: LinkUser,
  username: string
): Promise<Refusal | { code: string; username: string }> {
  const wanted = username.trim();
  if (!USERNAME.test(wanted)) return refuse(ErrorCode.VALIDATION_ERROR, "Enter your RetroAchievements username.", "username");
  const profile = await reachRa(() => deps.ra.profile(wanted));
  if (refused(profile)) return profile;
  if (!profile) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that RetroAchievements user.", "username");
  const owner = await db.user.findUnique({ where: { raUlid: profile.ulid }, select: { id: true } });
  if (owner && owner.id !== user.id) return refuse(ErrorCode.ALREADY_EXISTS, TAKEN, "username");

  const code = linkCode();
  await deps.links.save(user.id, { accountId: profile.ulid, onlineId: profile.username, code, checks: 0, expiresAt: Date.now() + LINK_MS });
  return { code, username: profile.username };
}

/** Reads the profile again by its ULID and links the account when its Motto holds the code. Ten checks per code. */
export async function verifyRetroAchievementsLink(db: PrismaClient, deps: LinkDeps, user: LinkUser): Promise<Refusal | { ok: true }> {
  const pending = await deps.links.load(user.id);
  if (!pending) return refuse(ErrorCode.VALIDATION_ERROR, "Your code expired. Start linking again.");
  if (pending.checks >= MAX_CHECKS) {
    await deps.links.drop(user.id);
    return refuse(ErrorCode.VALIDATION_ERROR, "Too many checks. Start linking again.");
  }
  await deps.links.save(user.id, { ...pending, checks: pending.checks + 1 });

  const profile = await reachRa(() => deps.ra.profile(pending.accountId));
  if (refused(profile)) return profile;
  if (profile?.ulid !== pending.accountId || !profile.motto.toUpperCase().includes(pending.code)) {
    return refuse(ErrorCode.VALIDATION_ERROR, "Couldn’t find the code in your Motto. Save it on RetroAchievements, then check again in a minute.");
  }
  try {
    await db.user.update({ where: { id: user.id }, data: { raUlid: profile.ulid, raUsername: profile.username } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    await deps.links.drop(user.id);
    return refuse(ErrorCode.ALREADY_EXISTS, TAKEN);
  }
  await deps.links.drop(user.id);
  return { ok: true };
}

/** Forgets the RetroAchievements account. Imported runs and ticks stay. */
export async function unlinkRetroAchievements(db: PrismaClient, user: LinkUser): Promise<void> {
  await db.user.update({ where: { id: user.id }, data: { raUlid: null, raUsername: null } });
}
