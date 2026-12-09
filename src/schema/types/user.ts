import { builder } from "../builder.js";
import { UserRole } from "@prisma/client";
import { hasRequiredRole } from "../../context.js";
import { signAvatarUrl } from "../../lib/supabase.js";
import { showcaseEligibleWhere } from "../../lib/profile.js";
import { ShowcaseListEnum } from "./profile.js";

builder.enumType(UserRole, {
  name: "UserRole",
});

builder.prismaObject("User", {
  fields: (t) => ({
    id: t.exposeID("id"),
    // Email is PII. User is reachable from public queries (user(id:)) and
    // from public relations (Trophy.user, UserAchievement.user, ...), so the
    // field itself has to be gated rather than the queries that lead to it.
    //
    // Unauthorised callers, and accounts with no email (Steam), get "" rather
    // than null: shipped iOS builds decode this into a non-optional String, and
    // a null fails the whole decode.
    email: t.string({
      nullable: true,
      resolve: (user, _args, ctx) =>
        ctx.user?.id === user.id ||
        hasRequiredRole(ctx.user, UserRole.ADMIN)
          ? (user.email ?? "")
          : "",
    }),
    name: t.exposeString("name", { nullable: true }),
    bio: t.exposeString("bio", { nullable: true }),
    // Signed, short-lived URL into the private avatars bucket
    avatarUrl: t.string({
      nullable: true,
      resolve: (user) => (user.avatarPath ? signAvatarUrl(user.avatarPath) : null),
    }),
    socialLinks: t.relation("socialLinks", {
      query: { orderBy: { network: "asc" } },
    }),
    // A pinned profile list in the order the user chose. Platinum and
    // collection entries whose trophy or copy is gone are left out.
    showcase: t.prismaField({
      type: ["Game"],
      args: { list: t.arg({ type: ShowcaseListEnum, required: true }) },
      resolve: async (query, user, { list }, ctx) => {
        const entries = await ctx.prisma.profileShowcaseEntry.findMany({
          where: { userId: user.id, list, game: showcaseEligibleWhere(list, user.id) },
          orderBy: { position: "asc" },
          select: { gameId: true },
        });
        const ids = entries.map((entry) => entry.gameId);
        const games = await ctx.prisma.game.findMany({ ...query, where: { id: { in: ids } } });
        return ids.flatMap((id) => games.find((game) => game.id === id) ?? []);
      },
    }),
    // Role tells a caller which accounts are worth attacking, so it is gated
    // the same way email is, and for the same reason: User is reachable from
    // the public user(id:) query and from public relations, so the field has
    // to carry the check rather than the queries leading to it.
    //
    // Unauthorised callers get USER rather than null. Both shipped clients
    // decode this into a non-optional enum (Models.swift declares
    // `let role: UserRole` twice), so null would fail the whole decode.
    // USER is the least-privileged value and is what most accounts are.
    role: t.field({
      type: UserRole,
      resolve: (user, _args, ctx) =>
        ctx.user?.id === user.id || hasRequiredRole(ctx.user, UserRole.ADMIN)
          ? user.role
          : UserRole.USER,
    }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    updatedAt: t.expose("updatedAt", { type: "DateTime" }),
  }),
});
