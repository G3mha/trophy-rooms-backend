import type { PrismaClient, User } from "@prisma/client";
import { UserRole } from "@prisma/client";
import { prisma } from "./lib/prisma.js";
import {
  extractBearerToken,
  supabaseUserExists,
  verifySupabaseToken,
} from "./lib/supabase.js";
import { logger } from "./lib/logger.js";

export interface Context {
  prisma: PrismaClient;
  user: User | null;
  authUserId: string | null;
  /// The bearer token, only when verifySupabaseToken accepted it
  accessToken: string | null;
}

export async function createContext(request: Request): Promise<Context> {
  const authHeader = request.headers.get("authorization");
  const token = extractBearerToken(authHeader);

  let user: User | null = null;
  let authUserId: string | null = null;
  let accessToken: string | null = null;

  if (token) {
    const identity = await verifySupabaseToken(token);

    if (identity) {
      authUserId = identity.id;
      accessToken = token;

      user = await prisma.user.findUnique({
        where: { supabaseId: identity.id },
      });

      // The catalog restore makes a row with only the Supabase id: its first sign-in
      // fills the email and a missing name. Keyed on the email, so a name the user
      // clears later is never refilled
      if (user && !user.email && identity.email) {
        const found = user;
        const { name } = await prisma.sharedProfile.findUniqueOrThrow({ where: { supabaseId: identity.id } });
        user = await prisma.user
          .update({
            where: { id: found.id },
            data: { email: identity.email, profile: { update: { name: name ?? identity.name } } },
          })
          // Another row holds the email (it's unique): keep this one as it is
          .catch(() => found);
      }

      if (!user) {
        const supabaseId = identity.id;
        // Someone who came from Shiny Radar may have a shared profile already
        const hadProfile = Boolean(await prisma.sharedProfile.findUnique({ where: { supabaseId } }));
        // Create user on first authentication
        try {
          user = await prisma.user.create({
            data: {
              profile: hadProfile ? { connect: { supabaseId } } : { create: { supabaseId, name: identity.name } },
              // Steam sign-ins have no email; "" would collide on the unique index
              email: identity.email || null,
            },
          });
          logger.info({ userId: user.id }, "Created new user");
        } catch (error) {
          // Handle race condition - user might have been created by another request
          user = await prisma.user.findUnique({
            where: { supabaseId: identity.id },
          });
          if (!user) {
            logger.error(
              { error, authUserId: identity.id },
              "Failed to create user"
            );
          }
        }

        // A token outlives its identity until it expires, so a request made
        // around deleteMyAccount can land here. Checking after the insert
        // means either this sees the identity gone, or the mutation's second
        // pass sees this row. The row stays only if Supabase confirms the
        // identity, so an outage can't keep a deleted account either; a new
        // user's first request is then treated as signed out until it's back.
        if (user && !(await supabaseUserExists(identity.id))) {
          await prisma.user.deleteMany({ where: { id: user.id } });
          // Only the one made above: an outage mustn't cost a Shiny Radar user theirs
          if (!hadProfile) await prisma.sharedProfile.deleteMany({ where: { supabaseId, user: null } });
          user = null;
        }
      }
    }
  }

  return {
    prisma,
    user,
    authUserId,
    accessToken,
  };
}

// Helper to require authentication in resolvers
export function requireAuth(context: Context): User {
  if (!context.user) {
    throw new Error("Sign in to do that.");
  }
  return context.user;
}

const rolePriority: Record<UserRole, number> = {
  [UserRole.USER]: 1,
  [UserRole.TRUSTED]: 2,
  [UserRole.ADMIN]: 3,
};

export function hasRequiredRole(
  user: User | null,
  requiredRole: UserRole
): boolean {
  if (!user) return false;
  return rolePriority[user.role] >= rolePriority[requiredRole];
}
