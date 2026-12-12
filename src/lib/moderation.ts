import { UserRole, type Prisma, type PrismaClient, type User } from "@prisma/client";
import { defaultFieldResolver, type GraphQLSchema } from "graphql";
import type { Context } from "../context.js";
import { builder, MutationErrorRef } from "../schema/builder.js";
import { ErrorCode, ForbiddenError, type MutationError } from "./errors.js";

type Viewer = {
  // People the viewer can't see: both directions of their blocks, plus
  // suspended people unless the viewer is an admin. Never the viewer.
  hidden: string[];
  blockedByMe: Set<string>;
  blockedMe: Set<string>;
  suspended: Set<string>;
};

// One request asks many times (every row's creator, every board), so it's
// loaded once per context
const viewers = new WeakMap<Context, Promise<Viewer>>();

async function loadViewer({ prisma, user }: Context): Promise<Viewer> {
  const [suspended, blocks] = await Promise.all([
    user?.role === UserRole.ADMIN ? [] : prisma.user.findMany({ where: { suspendedAt: { not: null } }, select: { id: true } }),
    user
      ? prisma.block.findMany({ where: { OR: [{ blockerId: user.id }, { blockedId: user.id }] }, select: { blockerId: true, blockedId: true } })
      : [],
  ]);
  const blockedByMe = new Set(blocks.filter((block) => block.blockerId === user?.id).map((block) => block.blockedId));
  const blockedMe = new Set(blocks.filter((block) => block.blockedId === user?.id).map((block) => block.blockerId));
  const suspendedIds = new Set(suspended.map(({ id }) => id));
  const hidden = new Set([...blockedByMe, ...blockedMe, ...suspendedIds]);
  // A suspended person still sees their own things
  if (user) hidden.delete(user.id);
  return { hidden: [...hidden], blockedByMe, blockedMe, suspended: suspendedIds };
}

function viewer(ctx: Context): Promise<Viewer> {
  let loaded = viewers.get(ctx);
  if (!loaded) {
    loaded = loadViewer(ctx);
    viewers.set(ctx, loaded);
  }
  return loaded;
}

/**
 * Ids of the people the viewer can't see: suspended people (unless the viewer
 * is an admin) and both directions of the viewer's blocks. Every public query
 * that returns people or their content leaves these out. Separate from
 * visibleSetWhere, and never part of trophy settling.
 */
export async function hiddenUserIds(ctx: Context): Promise<string[]> {
  return (await viewer(ctx)).hidden;
}

/** A Prisma where on userId leaving out hidden people; empty when nobody is. */
export const notHidden = (hidden: string[]) => (hidden.length ? { userId: { notIn: hidden } } : {});

/**
 * How the viewer may see a profile. "blockedByMe": they blocked this person,
 * who didn't block back and isn't suspended, so the profile shows only who it
 * is and an Unblock. "hidden": it reads as missing.
 */
export async function profileAccess(ctx: Context, userId: string): Promise<"visible" | "blockedByMe" | "hidden"> {
  const { hidden, blockedByMe, blockedMe, suspended } = await viewer(ctx);
  if (!hidden.includes(userId)) return "visible";
  return blockedByMe.has(userId) && !blockedMe.has(userId) && !suspended.has(userId) ? "blockedByMe" : "hidden";
}

/** Whether the viewer blocked this person; false when signed out. */
export async function isBlockedByMe(ctx: Context, userId: string): Promise<boolean> {
  return ctx.user ? (await viewer(ctx)).blockedByMe.has(userId) : false;
}

type Result = { success: boolean; error: MutationError | null };

// The answer to every moderation mutation
export const ModerationResult = builder.objectRef<Result>("ModerationResult");

ModerationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success", { nullable: false }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

export const done = (): Result => ({ success: true, error: null });

export const refuse = (code: ErrorCode, message: string, field?: string): Result => ({
  success: false,
  error: { code, message, field: field ?? null },
});

export type ReportTarget = "USER" | "PRODUCT" | "LIST";

/** The Report where for one reported item; Task 5's queue and resolve use it too. */
export function reportTargetWhere(target: ReportTarget, targetId: string): Prisma.ReportWhereInput {
  if (target === "USER") return { userId: targetId };
  if (target === "PRODUCT") return { productId: targetId };
  return { achievementSetId: targetId };
}

export const SUSPENSION_REASON_MAX = 300;

/**
 * Wraps every mutation except deleteMyAccount so a suspended person's writes
 * are refused. Done on the built schema so no mutation can forget the check.
 * The context user is loaded per request, so a suspension bites at once.
 */
export function guardSuspendedWrites(schema: GraphQLSchema): GraphQLSchema {
  for (const [name, field] of Object.entries(schema.getMutationType()?.getFields() ?? {})) {
    if (name === "deleteMyAccount") continue;
    const resolve = field.resolve ?? defaultFieldResolver;
    field.resolve = (source, args, ctx: Context, info) => {
      if (ctx.user?.suspendedAt) throw new ForbiddenError("Your account is suspended.");
      return resolve(source, args, ctx, info);
    };
  }
  return schema;
}

/** Suspends someone; null when done, else why not. Admins can't be suspended, nor suspend themselves. */
export async function suspendPerson(prisma: PrismaClient, admin: User, userId: string, reason: string | null): Promise<MutationError | null> {
  const fail = (code: ErrorCode, message: string, field: string): MutationError => ({ code, message, field });
  const text = reason?.trim() || null;
  if (text && text.length > SUSPENSION_REASON_MAX) {
    return fail(ErrorCode.VALIDATION_ERROR, `The reason can be up to ${SUSPENSION_REASON_MAX} characters.`, "reason");
  }
  if (userId === admin.id) return fail(ErrorCode.VALIDATION_ERROR, "You can’t suspend yourself.", "userId");
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, suspendedAt: true } });
  if (!target) return fail(ErrorCode.NOT_FOUND, "Couldn’t find that user.", "userId");
  if (target.role === UserRole.ADMIN) return fail(ErrorCode.FORBIDDEN, "You can’t suspend an admin.", "userId");
  await prisma.user.update({ where: { id: userId }, data: { suspendedAt: target.suspendedAt ?? new Date(), suspensionReason: text } });
  return null;
}
