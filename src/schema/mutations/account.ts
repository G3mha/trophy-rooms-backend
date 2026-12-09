import { AchievementSetType, AchievementSetVisibility } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { deleteSupabaseUser, pruneAvatars } from "../../lib/supabase.js";

const DeleteMyAccountResult = builder.objectRef<{
  success: boolean;
  error: { code: ErrorCode; message: string; field: string | null } | null;
}>("DeleteMyAccountResult");

DeleteMyAccountResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    error: t.field({
      type: MutationErrorRef,
      nullable: true,
      resolve: (result) => result.error,
    }),
  }),
});

// Permanently deletes the authenticated user's account: all personal data
// via cascading deletes, then the Supabase identity. Required by App Store
// guideline 5.1.1(v) (in-app account deletion).
builder.mutationField("deleteMyAccount", (t) =>
  t.field({
    type: DeleteMyAccountResult,
    resolve: async (_root, _args, ctx) => {
      if (!ctx.user) {
        return {
          success: false,
          error: {
            code: ErrorCode.UNAUTHORIZED,
            message: "You must be logged in to delete your account",
            field: null,
          },
        };
      }

      const { supabaseId } = ctx.user;

      // Keyed by supabaseId, not id, so the second pass also catches a row
      // recreated under a new id. Everything personal cascades with the user.
      // Products and sets they created keep existing with no creator (the FK
      // is SET NULL), and so do their published custom lists, which other
      // users may have ticked. Private custom lists were only theirs, so
      // they're removed here.
      const deleteAppData = () =>
        ctx.prisma.$transaction([
          ctx.prisma.achievementSet.deleteMany({
            where: {
              type: AchievementSetType.CUSTOM,
              visibility: AchievementSetVisibility.PRIVATE,
              createdBy: { supabaseId },
            },
          }),
          ctx.prisma.user.deleteMany({ where: { supabaseId } }),
        ]);

      // Uploaded pictures first: nothing else is gone yet if this fails, so
      // the user can simply try again.
      if (!(await pruneAvatars(supabaseId, null))) {
        return {
          success: false,
          error: {
            code: ErrorCode.INTERNAL_ERROR,
            message: "Couldn't delete your profile picture, so nothing was deleted. Please try again.",
            field: null,
          },
        };
      }

      // App data first (cascades wipe collection, library, journal, etc.);
      // if the identity deletion then fails, the next authenticated request
      // recreates an empty user row and the deletion can be retried.
      await deleteAppData();

      const identityDeleted = await deleteSupabaseUser(supabaseId);
      if (!identityDeleted) {
        return {
          success: false,
          error: {
            code: ErrorCode.INTERNAL_ERROR,
            message: "Account data was removed but the sign-in identity could not be deleted. Please try again.",
            field: null,
          },
        };
      }

      // A request that landed between the two deletes could have recreated
      // the row while the identity still existed. createContext drops any row
      // it creates once Supabase reports the identity gone, so this pass and
      // that check together leave nothing behind.
      await deleteAppData();

      return { success: true, error: null };
    },
  })
);
