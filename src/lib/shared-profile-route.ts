import { SocialNetwork, UserRole } from "@prisma/client";
import { z } from "zod";
import { json } from "./bridge-helpers.js";
import { ErrorCode } from "./errors.js";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";
import { deleteSharedProfile, ownSharedProfile, publicSharedProfile, saveSharedProfile } from "./shared-profile.js";
import { extractBearerToken, verifySupabaseToken } from "./supabase.js";

// The shared profile over plain HTTP, for Shiny Radar and the account screen
// both websites share. It's apart from /graphql because a signed-in GraphQL
// request creates a Trophy Rooms account, and these must not.
//
//   GET    /shared-profile             the caller's own
//   PATCH  /shared-profile             changes it
//   DELETE /shared-profile             deletes it, unless Trophy Rooms uses it
//   GET    /shared-profile/<login id>  what a public Shiny Radar profile shows

const PATH = "/shared-profile";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const Changes = z
  .object({
    name: z.string().nullable(),
    bio: z.string().nullable(),
    avatarPath: z.string().nullable(),
    socialLinks: z.array(z.object({ network: z.nativeEnum(SocialNetwork), handle: z.string() })),
  })
  .partial();

const refuse = (status: number, message: string, field: string | null = null) => json({ message, field }, status);

async function own(request: Request): Promise<Response> {
  const token = extractBearerToken(request.headers.get("authorization"));
  const identity = token ? await verifySupabaseToken(token) : null;
  if (!identity) return refuse(401, "Sign in to see your profile.");
  const { id: supabaseId, name: signInName } = identity;

  if (request.method === "PATCH") {
    const body = Changes.safeParse(await request.json().catch(() => null));
    if (!body.success) return refuse(400, "That profile can’t be read.");
    const user = await prisma.user.findUnique({ where: { supabaseId }, select: { role: true, suspendedAt: true } });
    if (user?.suspendedAt) return refuse(403, "Your account is suspended.");
    const error = await saveSharedProfile(prisma, { supabaseId, signInName, role: user?.role ?? UserRole.USER }, body.data);
    if (error) return refuse(error.code === ErrorCode.VALIDATION_ERROR ? 400 : 503, error.message, error.field);
  } else if (request.method === "DELETE") {
    return json({ deleted: await deleteSharedProfile(prisma, supabaseId) });
  } else if (request.method !== "GET") {
    return refuse(405, "That isn’t something a profile can do.");
  }
  return json(await ownSharedProfile(prisma, { supabaseId, signInName }));
}

/// Answers the shared profile's routes, and null for every other path. OPTIONS
/// is left to Yoga, which answers CORS preflights.
export async function handleSharedProfile(request: Request, url: URL): Promise<Response | null> {
  if (request.method === "OPTIONS") return null;
  try {
    if (url.pathname === PATH) return await own(request);
    if (request.method === "GET" && url.pathname.startsWith(`${PATH}/`)) {
      const id = url.pathname.slice(PATH.length + 1);
      const profile = UUID.test(id) ? await publicSharedProfile(prisma, id) : null;
      return profile ? json(profile) : refuse(404, "Couldn’t find that profile.");
    }
    return null;
  } catch (error) {
    logger.error({ err: error, method: request.method }, "Shared profile request failed");
    return refuse(503, "Couldn’t reach your profile. Try again in a moment.");
  }
}
