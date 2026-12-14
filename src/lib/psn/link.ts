/**
 * Linking a PlayStation account: the user names their Online ID, puts the
 * code we give them in their About Me, and we read it back with our own
 * account. Nobody gives us a password or a token, and nobody can link an
 * account whose profile they can't edit.
 */

import { randomInt } from "node:crypto";
import { Prisma, type PrismaClient, type User } from "@prisma/client";
import { createMutationError, ErrorCode, type MutationError } from "../errors.js";
import { getRedis } from "../redis.js";
import { PsnBusyError, PsnUnavailableError, type PsnApi } from "./api.js";

/** A code waiting to show up on a profile. RetroAchievements keeps its ULID and username in accountId and onlineId. */
export interface PendingLink {
  accountId: string;
  onlineId: string;
  code: string;
  checks: number;
  /** Epoch ms. */
  expiresAt: number;
}

export interface LinkStore {
  load(userId: string): Promise<PendingLink | null>;
  save(userId: string, link: PendingLink): Promise<void>;
  drop(userId: string): Promise<void>;
}

export const LINK_MS = 30 * 60 * 1000;
export const MAX_CHECKS = 10;

/** The Redis store under `prefix`, or null without Redis. A save keeps the code's own expiry. */
export function redisLinkStore(prefix = "psn-link"): LinkStore | null {
  const redis = getRedis();
  if (!redis) return null;
  const linkKey = (userId: string) => `${prefix}:${userId}`;
  return {
    async load(userId) {
      const raw = await redis.get(linkKey(userId));
      return raw ? (JSON.parse(raw) as PendingLink) : null;
    },
    async save(userId, link) {
      const ms = link.expiresAt - Date.now();
      if (ms > 0) await redis.set(linkKey(userId), JSON.stringify(link), "PX", ms);
    },
    async drop(userId) {
      await redis.del(linkKey(userId));
    },
  };
}

/** An in-memory store for checks and local servers. */
export function memoryLinkStore(): LinkStore {
  const links = new Map<string, PendingLink>();
  return {
    async load(userId) {
      const link = links.get(userId);
      return link && link.expiresAt > Date.now() ? link : null;
    },
    async save(userId, link) {
      links.set(userId, link);
    },
    async drop(userId) {
      links.delete(userId);
    },
  };
}

// No 0, O, 1 or I: people type this on a controller
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A code like TR-4F9K2Q. */
export function linkCode(): string {
  return `TR-${Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("")}`;
}

// Sony's rule for Online IDs: 3 to 16 letters, digits, hyphens and underscores, starting with a letter
const ONLINE_ID = /^[A-Za-z][A-Za-z0-9_-]{2,15}$/;

type LinkDeps = { psn: PsnApi; links: LinkStore };
type LinkUser = Pick<User, "id">;
type Refusal = { error: MutationError };

const refuse = (code: ErrorCode, message: string, field?: string): Refusal => ({ error: createMutationError(code, message, field) });
const TAKEN = "That PlayStation account is already linked to another Trophy Rooms account.";
const UNREACHABLE = "Couldn’t reach PlayStation. Try again in a few minutes.";

/** Sony being down or busy is a refusal people can retry; anything else is a bug and throws. */
async function reachSony<T>(call: () => Promise<T>): Promise<T | Refusal> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof PsnUnavailableError || error instanceof PsnBusyError) return refuse(ErrorCode.INTERNAL_ERROR, UNREACHABLE);
    throw error;
  }
}

const refused = (value: unknown): value is Refusal => typeof value === "object" && value !== null && "error" in value;

/** Looks the Online ID up and gives the user a code to put in their About Me. A new start replaces the pending one. */
export async function startPlayStationLink(db: PrismaClient, deps: LinkDeps, user: LinkUser, onlineId: string): Promise<Refusal | { code: string; onlineId: string }> {
  const wanted = onlineId.trim();
  if (!ONLINE_ID.test(wanted)) return refuse(ErrorCode.VALIDATION_ERROR, "Enter your PlayStation Online ID.", "onlineId");
  const profile = await reachSony(() => deps.psn.profileByOnlineId(wanted));
  if (refused(profile)) return profile;
  if (!profile) return refuse(ErrorCode.NOT_FOUND, "Couldn’t find that PlayStation Online ID.", "onlineId");
  const owner = await db.user.findUnique({ where: { psnAccountId: profile.accountId }, select: { id: true } });
  if (owner && owner.id !== user.id) return refuse(ErrorCode.ALREADY_EXISTS, TAKEN, "onlineId");

  const code = linkCode();
  await deps.links.save(user.id, { accountId: profile.accountId, onlineId: profile.onlineId, code, checks: 0, expiresAt: Date.now() + LINK_MS });
  return { code, onlineId: profile.onlineId };
}

/** Reads the profile again and links the account when its About Me holds the code. Ten checks per code. */
export async function verifyPlayStationLink(db: PrismaClient, deps: LinkDeps, user: LinkUser): Promise<Refusal | { ok: true }> {
  const pending = await deps.links.load(user.id);
  if (!pending) return refuse(ErrorCode.VALIDATION_ERROR, "Your code expired. Start linking again.");
  if (pending.checks >= MAX_CHECKS) {
    await deps.links.drop(user.id);
    return refuse(ErrorCode.VALIDATION_ERROR, "Too many checks. Start linking again.");
  }
  await deps.links.save(user.id, { ...pending, checks: pending.checks + 1 });

  // Only the Online ID lookup returns About Me (the account-ID one leaves it
  // empty), so read that and check the Online ID still names the same account
  const profile = await reachSony(() => deps.psn.profileByOnlineId(pending.onlineId));
  if (refused(profile)) return profile;
  if (profile?.accountId !== pending.accountId || !profile.aboutMe.toUpperCase().includes(pending.code)) {
    return refuse(ErrorCode.VALIDATION_ERROR, "Couldn’t find the code in your About Me. Save it on PlayStation, then check again in a minute.");
  }
  try {
    await db.user.update({ where: { id: user.id }, data: { psnAccountId: pending.accountId, psnOnlineId: profile.onlineId } });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    await deps.links.drop(user.id);
    return refuse(ErrorCode.ALREADY_EXISTS, TAKEN);
  }
  await deps.links.drop(user.id);
  return { ok: true };
}

/** Forgets the PlayStation account. Imported runs and ticks stay. */
export async function unlinkPlayStation(db: PrismaClient, user: LinkUser): Promise<void> {
  await db.user.update({ where: { id: user.id }, data: { psnAccountId: null, psnOnlineId: null } });
}
