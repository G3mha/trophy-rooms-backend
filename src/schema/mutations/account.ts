import { AchievementSetType } from "@prisma/client";
import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { PRODUCT_IMAGE_BUCKET, deleteSupabaseUser, pruneAvatars, pruneStorageFolder, signOutEverywhere } from "../../lib/supabase.js";
import { invalidateAchievementCaches } from "../../lib/cache.js";
import { settleReleaseTrophies } from "../../lib/trophies.js";
import { logger } from "../../lib/logger.js";
import { usesShinyRadar } from "../../lib/shiny-radar.js";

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
            message: "Sign in to delete your account.",
            field: null,
          },
        };
      }

      const { supabaseId } = ctx.user;

      // Shiny Radar shares this login and the profile, and its data goes with
      // the login. So someone who uses it keeps both. Never delete when unsure.
      let sharedLogin: boolean;
      try {
        sharedLogin = await usesShinyRadar(ctx.prisma, supabaseId);
      } catch (error) {
        logger.error({ supabaseId, error }, "Could not check whether the account uses Shiny Radar");
        return {
          success: false,
          error: {
            code: ErrorCode.INTERNAL_ERROR,
            message: "Couldn’t check your account, so nothing was deleted. Try again in a moment.",
            field: null,
          },
        };
      }

      // Keyed by supabaseId, not id, so the second pass also catches a row
      // recreated under a new id. Everything personal cascades with the user.
      // Products and catalog sets they created stay with no creator (the FK
      // is SET NULL), but their box art is an upload and goes with them.
      // Every custom list is theirs, public ones included. Returns what the
      // caller settles and purges once this commits.
      const deleteAppData = () =>
        ctx.prisma.$transaction(async (tx) => {
          const customSets = { type: AchievementSetType.CUSTOM, createdBy: { supabaseId } };
          const releases = await tx.release.findMany({
            where: { achievementSets: { some: customSets } },
            select: { id: true },
          });
          const products = await tx.product.findMany({
            where: { createdBy: { supabaseId } },
            select: { id: true, frontImagePath: true, backImagePath: true },
          });
          await tx.achievementSet.deleteMany({ where: customSets });
          await tx.product.updateMany({
            where: { id: { in: products.map((product) => product.id) }, OR: [{ frontImagePath: { not: null } }, { backImagePath: { not: null } }] },
            data: { frontImagePath: null, backImagePath: null },
          });
          await tx.user.deleteMany({ where: { supabaseId } });
          if (!sharedLogin) await tx.sharedProfile.deleteMany({ where: { supabaseId } });
          return {
            releaseIds: releases.map((release) => release.id),
            products,
          };
        });

      // Uploaded pictures first: nothing else is gone yet if this fails, so
      // the user can simply try again.
      if (!sharedLogin && !(await pruneAvatars(supabaseId, null))) {
        return {
          success: false,
          error: {
            code: ErrorCode.INTERNAL_ERROR,
            message: "Couldn’t delete your profile picture, so nothing was deleted. Try again in a moment.",
            field: null,
          },
        };
      }

      // App data first (cascades wipe collection, library, journal, etc.);
      // if the identity deletion then fails, the next authenticated request
      // recreates an empty user row and the deletion can be retried.
      const { releaseIds, products } = await deleteAppData();

      // Their products' whole image folders go, saved box art and unsaved
      // uploads alike. Rows are committed, so a failure only leaves files.
      for (const product of products) {
        if (!(await pruneStorageFolder(PRODUCT_IMAGE_BUCKET, product.id, []))) {
          const paths = [product.frontImagePath, product.backImagePath].filter(Boolean);
          logger.error({ productId: product.id, paths }, "Could not delete box art of a deleted account");
        }
      }

      // A deleted gating list lowers the bar for everyone else on its
      // releases. One failing release mustn't stop the others.
      for (const releaseId of releaseIds) {
        try {
          await settleReleaseTrophies(ctx.prisma, releaseId);
        } catch (error) {
          logger.error({ releaseId, error }, "Could not settle trophies after deleting an account");
        }
      }
      await invalidateAchievementCaches().catch(() => {});

      if (sharedLogin) {
        // Without the identity's deletion nothing ends their sessions, so
        // end them here. The second pass still runs for a racing request.
        const signedOut = ctx.accessToken ? await signOutEverywhere(ctx.accessToken) : false;
        await deleteAppData();
        if (!signedOut) {
          return {
            success: false,
            error: {
              code: ErrorCode.INTERNAL_ERROR,
              message: "Your Trophy Rooms data was removed, but your other devices couldn’t be signed out. Try again in a moment.",
              field: null,
            },
          };
        }
        return { success: true, error: null };
      }

      const identityDeleted = await deleteSupabaseUser(supabaseId);
      if (!identityDeleted) {
        return {
          success: false,
          error: {
            code: ErrorCode.INTERNAL_ERROR,
            message: "Your account data was removed, but your sign-in couldn’t be deleted. Try again in a moment.",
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
