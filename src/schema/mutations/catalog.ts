import { UserRole, type User } from "@prisma/client";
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
  fail(ErrorCode.NOT_FOUND, `${what} not found`, field);

/** Null when the user may act, else the failure to return. */
export function needRole(user: User | null, role: UserRole, what: string): CatalogResult | null {
  if (!user) return fail(ErrorCode.UNAUTHORIZED, `You must be logged in to ${what}`);
  if (!hasRequiredRole(user, role)) return fail(ErrorCode.FORBIDDEN, `You do not have permission to ${what}`);
  return null;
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
    ? fail(ErrorCode.VALIDATION_ERROR, `Notes can be at most ${NOTES_MAX_LENGTH} characters`, "notes")
    : null;

/** Null when the amount is absent or zero and up, else the failure. */
export const checkPrice = (price: number | null | undefined, field: string): CatalogResult | null =>
  price != null && !(price >= 0) ? fail(ErrorCode.VALIDATION_ERROR, "A price can't be negative", field) : null;
