import { AchievementSetType, UserRole, type Prisma, type User } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { hasRequiredRole } from "../../context.js";

// Every curation mutation answers with the id of the row it touched; clients
// read the row back through the catalog queries.
export type CatalogResult = {
  success: boolean;
  id: string | null;
  error: { code: ErrorCode; message: string; field: string | null } | null;
};

export const CatalogMutationResult = builder.objectRef<CatalogResult>("CatalogMutationResult");

CatalogMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    id: t.exposeID("id", { nullable: true }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

export const ok = (id: string): CatalogResult => ({ success: true, id, error: null });

export const fail = (code: ErrorCode, message: string, field: string | null = null): CatalogResult => ({
  success: false,
  id: null,
  error: { code, message, field },
});

export const notFound = (what: string, field: string | null = null) =>
  fail(ErrorCode.NOT_FOUND, `Couldn’t find that ${what.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}.`, field);

/** Null when the user may act, else the failure to return. */
export function needRole(user: User | null, role: UserRole, what: string): CatalogResult | null {
  if (!user) return fail(ErrorCode.UNAUTHORIZED, `Sign in to ${what}.`);
  if (!hasRequiredRole(user, role)) return fail(ErrorCode.FORBIDDEN, `You don’t have permission to ${what}.`);
  return null;
}

/** "1 run, 2 trophies" from [count, singular, plural] rows, leaving out zeros; null when all are zero. */
export function countsText(counts: [number, string, string][]): string | null {
  const parts = counts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return parts.length ? parts.join(", ") : null;
}

/**
 * The failure a catalog delete returns when user data hangs on the rows it
 * would remove or change, else null. `releaseIds` and `dlcIds` go away or
 * lose their links; `setIds` are lists that go away; `gameId` is a game that
 * goes away. A copy or buylist item of a product holding them counts, since
 * the product would lose what it held. Lists count when another user made a
 * CUSTOM one; curated lists are catalog.
 */
export async function refuseOnUserData(
  db: Prisma.TransactionClient,
  user: User,
  what: string,
  rows: { releaseIds?: string[]; dlcIds?: string[]; setIds?: string[]; gameId?: string }
): Promise<CatalogResult | null> {
  const releases = { id: { in: rows.releaseIds ?? [] } };
  const products = { OR: [{ releases: { some: releases } }, { includedDlcs: { some: { id: { in: rows.dlcIds ?? [] } } } }] };
  const [runs, trophies, copies, buylistItems, ticks, lists, pins] = await Promise.all([
    db.run.count({ where: { release: releases } }),
    db.trophy.count({ where: { release: releases } }),
    db.copy.count({ where: { product: products } }),
    db.buylistItem.count({ where: { OR: [{ release: releases }, { product: products }] } }),
    db.runAchievement.count({ where: { achievement: { achievementSetId: { in: rows.setIds ?? [] } } } }),
    db.achievementSet.count({
      where: {
        type: AchievementSetType.CUSTOM,
        NOT: { createdByUserId: user.id },
        OR: [{ id: { in: rows.setIds ?? [] } }, { releases: { some: releases } }],
      },
    }),
    rows.gameId ? db.profileShowcaseEntry.count({ where: { gameId: rows.gameId } }) : 0,
  ]);
  const text = countsText([
    [runs, "run", "runs"],
    [trophies, "trophy", "trophies"],
    [copies, "copy", "copies"],
    [buylistItems, "buylist item", "buylist items"],
    [ticks, "ticked achievement", "ticked achievements"],
    [lists, "custom list", "custom lists"],
    [pins, "profile pin", "profile pins"],
  ]);
  return text ? fail(ErrorCode.VALIDATION_ERROR, `User data still depends on this ${what}: ${text}.`) : null;
}

/**
 * The failure a catalog delete returns when a product would be left holding
 * nothing, else null. createProduct and updateProduct refuse a product with no
 * release; a DLC delete also refuses a product left with no DLC. A product
 * that keeps another release just loses the link.
 */
export async function refuseOnEmptyProducts(
  db: Prisma.TransactionClient,
  what: string,
  rows: { releaseIds?: string[]; dlcIds?: string[] }
): Promise<CatalogResult | null> {
  const releases = { id: { in: rows.releaseIds ?? [] } };
  const dlcs = { id: { in: rows.dlcIds ?? [] } };
  const emptied = await db.product.count({
    where: { releases: { every: releases }, OR: [{ releases: { some: releases } }, { includedDlcs: { some: dlcs, every: dlcs } }] },
  });
  const text = countsText([[emptied, "product holds", "products hold"]]);
  return text ? fail(ErrorCode.VALIDATION_ERROR, `${text} only this ${what}. Delete ${emptied === 1 ? "it" : "them"} first.`) : null;
}

export const slugify = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** A clean slug from an explicit one or the name, or null when nothing usable is left. */
export const slugFrom = (slug: string | null | undefined, name: string) => slugify(slug?.trim() || name) || null;

export const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";

// Shared by the personal mutations (copies, runs, lists)
export const NOTES_MAX_LENGTH = 2000;

/** A GraphQL id as a string, with blank and missing as null. */
export const idOrNull = (value: string | number | null | undefined) => String(value ?? "") || null;

/** Trimmed; blank stores null. */
export const cleanNotes = (value: string | null | undefined) => value?.trim() || null;

/** Null when the notes fit, else the failure. */
export const checkNotes = (notes: string | null | undefined): CatalogResult | null =>
  notes && notes.length > NOTES_MAX_LENGTH
    ? fail(ErrorCode.VALIDATION_ERROR, `Notes can be at most ${NOTES_MAX_LENGTH} characters.`, "notes")
    : null;

/** Null when the amount is absent or zero and up, else the failure. */
export const checkPrice = (price: number | null | undefined, field: string): CatalogResult | null =>
  price != null && !(price >= 0) ? fail(ErrorCode.VALIDATION_ERROR, "A price can’t be negative.", field) : null;
