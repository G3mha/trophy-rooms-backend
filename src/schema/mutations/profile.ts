import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { SHOWCASE_MAX_GAMES, showcaseEligibleWhere } from "../../lib/profile.js";
import { saveSharedProfile } from "../../lib/shared-profile.js";
import { ShowcaseListEnum, SocialNetworkEnum } from "../types/profile.js";

type MutationError = { code: ErrorCode; message: string; field: string | null };

const ProfileMutationResult = builder.objectRef<{
  success: boolean;
  userId: string | null;
  error: MutationError | null;
}>("ProfileMutationResult");

ProfileMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    user: t.prismaField({
      type: "User",
      nullable: true,
      resolve: (query, result, _args, ctx) =>
        result.userId
          ? ctx.prisma.user.findUnique({ ...query, where: { id: result.userId } })
          : null,
    }),
    error: t.field({
      type: MutationErrorRef,
      nullable: true,
      resolve: (result) => result.error,
    }),
  }),
});

const fail = (code: ErrorCode, message: string, field: string | null = null) => ({
  success: false,
  userId: null,
  error: { code, message, field },
});

const unauthorized = () =>
  fail(ErrorCode.UNAUTHORIZED, "Sign in to edit your profile.");

const SocialLinkInput = builder.inputType("SocialLinkInput", {
  fields: (t) => ({
    network: t.field({ type: SocialNetworkEnum, required: true }),
    handle: t.string({ required: true }),
  }),
});

// Every field is optional: one left out stays as it is. Null clears name,
// bio and avatar; socialLinks replaces the whole set.
const UpdateMyProfileInput = builder.inputType("UpdateMyProfileInput", {
  fields: (t) => ({
    name: t.string(),
    bio: t.string(),
    // Key of a file the client uploaded to the avatars bucket, under its
    // own "<supabaseId>/" folder
    avatarPath: t.string(),
    // Null leaves it as it is
    linkShinyRadar: t.boolean(),
    socialLinks: t.field({ type: [SocialLinkInput] }),
  }),
});

builder.mutationField("updateMyProfile", (t) =>
  t.field({
    type: ProfileMutationResult,
    args: { input: t.arg({ type: UpdateMyProfileInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return unauthorized();
      const { id: userId, supabaseId, role } = ctx.user;
      const { linkShinyRadar, ...changes } = input;

      // The profile exists already: a User can't be without one
      const error = await saveSharedProfile(ctx.prisma, { supabaseId, role, signInName: null }, changes);
      if (error) return { success: false, userId: null, error: { ...error, field: error.field ?? null } };
      if (linkShinyRadar != null) await ctx.prisma.user.update({ where: { id: userId }, data: { linkShinyRadar } });

      return { success: true, userId, error: null };
    },
  })
);

// Replaces one profile list with these games, in this order
builder.mutationField("setProfileShowcase", (t) =>
  t.field({
    type: ProfileMutationResult,
    args: {
      list: t.arg({ type: ShowcaseListEnum, required: true }),
      gameIds: t.arg.idList({ required: true }),
    },
    resolve: async (_root, { list, gameIds }, ctx) => {
      if (!ctx.user) return unauthorized();
      const userId = ctx.user.id;
      const ids = gameIds.map(String);

      if (ids.length > SHOWCASE_MAX_GAMES) {
        return fail(ErrorCode.VALIDATION_ERROR, `Pick at most ${SHOWCASE_MAX_GAMES} games.`, "gameIds");
      }
      if (new Set(ids).size !== ids.length) {
        return fail(ErrorCode.VALIDATION_ERROR, "Each game can appear once.", "gameIds");
      }

      const eligible = await ctx.prisma.game.count({
        where: { id: { in: ids }, ...showcaseEligibleWhere(list, userId) },
      });
      if (eligible !== ids.length) {
        return fail(ErrorCode.VALIDATION_ERROR, "Some of those games can’t go in this list.", "gameIds");
      }

      await ctx.prisma.$transaction([
        ctx.prisma.profileShowcaseEntry.deleteMany({ where: { userId, list } }),
        ctx.prisma.profileShowcaseEntry.createMany({
          data: ids.map((gameId, position) => ({ userId, list, gameId, position })),
        }),
      ]);

      return { success: true, userId, error: null };
    },
  })
);
