import { SocialNetwork, type PrismaClient, type User } from "@prisma/client";
import { ErrorCode, type MutationError } from "./errors.js";
import { BIO_MAX_LENGTH, NAME_MAX_LENGTH, isOwnAvatarPath, normalizeHandle } from "./profile.js";
import { shinyRadarProfileUrl } from "./shiny-radar.js";
import { pruneAvatars, signAvatarUrl, supabaseUserExists } from "./supabase.js";
import { OFFENSIVE_MESSAGE, offensiveField } from "./word-filter.js";

// The name, bio, picture and social handles a login shows in Trophy Rooms and
// Shiny Radar. Both apps read and write them through here, so their limits,
// the word filter and picture cleanup exist once.

/// Whose profile it is. `signInName` starts a profile that doesn't exist yet;
/// people with no Trophy Rooms account are plain USERs.
export type ProfileOwner = Pick<User, "supabaseId" | "role"> & { signInName: string | null };

/// Every field is optional: one left out stays as it is. Null clears name, bio
/// and picture; socialLinks replaces the whole set.
export type SharedProfileChanges = {
  name?: string | null;
  bio?: string | null;
  // Key of a file the person uploaded to their own folder in the avatars bucket
  avatarPath?: string | null;
  socialLinks?: { network: SocialNetwork; handle: string }[] | null;
};

const invalid = (message: string, field: string): MutationError => ({ code: ErrorCode.VALIDATION_ERROR, message, field });

/// Saves the changes and creates the profile if the login has none. Null when done, else why not.
export async function saveSharedProfile(
  prisma: PrismaClient,
  owner: ProfileOwner,
  changes: SharedProfileChanges
): Promise<MutationError | null> {
  const { supabaseId } = owner;
  const current = await prisma.sharedProfile.findUnique({
    where: { supabaseId },
    include: { socialLinks: { select: { handle: true } } },
  });
  const offensive = offensiveField(
    owner,
    { name: changes.name, bio: changes.bio, socialLinks: changes.socialLinks?.map((link) => link.handle) },
    {
      name: current ? current.name : owner.signInName,
      bio: current?.bio,
      socialLinks: current?.socialLinks.map((link) => link.handle) ?? [],
    }
  );
  if (offensive) return invalid(OFFENSIVE_MESSAGE, offensive);

  const data: { name?: string | null; bio?: string | null; avatarPath?: string | null } = {};

  if (changes.name !== undefined) {
    data.name = changes.name?.trim() || null;
    if (data.name && data.name.length > NAME_MAX_LENGTH) {
      return invalid(`Name can be at most ${NAME_MAX_LENGTH} characters.`, "name");
    }
  }

  if (changes.bio !== undefined) {
    data.bio = changes.bio?.trim() || null;
    if (data.bio && data.bio.length > BIO_MAX_LENGTH) {
      return invalid(`Bio can be at most ${BIO_MAX_LENGTH} characters.`, "bio");
    }
  }

  const links: { network: SocialNetwork; handle: string }[] = [];
  for (const link of changes.socialLinks ?? []) {
    if (!link.handle.trim()) continue;
    const handle = normalizeHandle(link.handle);
    if (!handle) return invalid(`That ${link.network} handle isn’t valid.`, "socialLinks");
    if (links.some((existing) => existing.network === link.network)) {
      return invalid(`Add ${link.network} only once.`, "socialLinks");
    }
    links.push({ network: link.network, handle });
  }

  // Last, because it deletes files: nothing after it can turn the save down
  if (changes.avatarPath !== undefined) {
    if (changes.avatarPath !== null && !isOwnAvatarPath(changes.avatarPath, supabaseId)) {
      return invalid("That picture isn’t one you uploaded.", "avatarPath");
    }
    // Old files go before the reference changes, so a failed delete
    // leaves the profile as it was instead of orphaning a file
    if (!(await pruneAvatars(supabaseId, changes.avatarPath))) {
      return { code: ErrorCode.INTERNAL_ERROR, message: "Couldn’t update your picture. Try again in a moment.", field: "avatarPath" };
    }
    data.avatarPath = changes.avatarPath;
  }

  await prisma.$transaction([
    prisma.sharedProfile.upsert({
      where: { supabaseId },
      update: data,
      create: { supabaseId, name: owner.signInName, ...data },
    }),
    ...(changes.socialLinks
      ? [
          prisma.sharedProfileLink.deleteMany({ where: { supabaseId } }),
          prisma.sharedProfileLink.createMany({ data: links.map((link) => ({ ...link, supabaseId })) }),
        ]
      : []),
  ]);

  // A token outlives its login until it expires, so a tab left open could bring
  // a deleted person's profile back. As createContext does, a new row stays only
  // if Supabase confirms the login.
  if (!current && !(await supabaseUserExists(supabaseId))) {
    await prisma.sharedProfile.deleteMany({ where: { supabaseId, user: null } });
    return { code: ErrorCode.INTERNAL_ERROR, message: "Couldn’t save your profile. Try again in a moment.", field: null };
  }
  return null;
}

/// What the owner sees and edits. A login with no profile yet has its sign-in name.
export async function ownSharedProfile(prisma: PrismaClient, { supabaseId, signInName }: Omit<ProfileOwner, "role">) {
  const profile = await prisma.sharedProfile.findUnique({
    where: { supabaseId },
    include: { socialLinks: { select: { network: true, handle: true }, orderBy: { network: "asc" } } },
  });
  return {
    name: profile ? profile.name : signInName,
    bio: profile?.bio ?? null,
    avatarUrl: profile?.avatarPath ? await signAvatarUrl(profile.avatarPath) : null,
    socialLinks: profile?.socialLinks ?? [],
  };
}

/// What a login's public Shiny Radar profile shows. Null unless the login has a
/// public page: a Trophy Rooms account that isn't suspended, or a published
/// Shiny Radar profile.
export async function publicSharedProfile(prisma: PrismaClient, supabaseId: string) {
  const profile = await prisma.sharedProfile.findUnique({
    where: { supabaseId },
    include: { user: { select: { suspendedAt: true } } },
  });
  if (!profile || profile.user?.suspendedAt) return null;
  if (!profile.user && !(await shinyRadarProfileUrl(prisma, supabaseId))) return null;
  return { bio: profile.bio, avatarUrl: profile.avatarPath ? await signAvatarUrl(profile.avatarPath) : null };
}

/// Deletes the profile and its pictures, unless Trophy Rooms still uses them.
/// Throws when the pictures couldn't be deleted, and then the profile stays.
export async function deleteSharedProfile(prisma: PrismaClient, supabaseId: string): Promise<boolean> {
  if (await prisma.user.findUnique({ where: { supabaseId }, select: { id: true } })) return false;
  if (!(await pruneAvatars(supabaseId, null))) throw new Error("Could not delete the profile pictures");
  await prisma.sharedProfile.deleteMany({ where: { supabaseId, user: null } });
  return true;
}
