import { builder } from "../builder.js";
import { AchievementTier, RunStatus, UserRole, type Prisma } from "@prisma/client";
import { hasRequiredRole } from "../../context.js";
import { signAvatarUrl } from "../../lib/supabase.js";
import { showcaseEligibleWhere } from "../../lib/profile.js";
import { publicSetWhere } from "../../lib/achievement-visibility.js";
import { isBlockedByMe } from "../../lib/moderation.js";
import { shinyRadarProfileUrl } from "../../lib/shiny-radar.js";
import { gatingSetsWhere, notPlatinum } from "../../lib/trophies.js";
import { ShowcaseListEnum, SocialLinkObject } from "./profile.js";

type Db = Prisma.TransactionClient;

// Distinct achievements ticked in any of the user's runs, one grouped count per
// tier. Stats are public, so lists anyone can see only (like the leaderboard),
// and never the derived Platinum.
const tickedByTier = (db: Db, userId: string) =>
  db.achievement.groupBy({
    by: ["tier"],
    where: { ...notPlatinum, achievementSet: publicSetWhere, runs: { some: { run: { userId } } } },
    _count: { _all: true },
  });

type Stats = { goldCount: number; silverCount: number; bronzeCount: number; completionRate: number };

// completionRate: trophies over the distinct releases the user has a run past
// the backlog of that have a gating list, as a percent. A trophy on a release
// whose lists stopped gating stays out of both sides, so it never passes 100.
async function userStats(db: Db, userId: string): Promise<Stats> {
  const [tiers, played] = await Promise.all([
    tickedByTier(db, userId),
    db.run.groupBy({ by: ["releaseId"], where: { userId, status: { not: RunStatus.BACKLOG } } }),
  ]);
  // shortcut: one OR branch per release played, the batchProgress pattern; move to SQL if a big library gets slow
  const gated = played.length
    ? await db.release.findMany({
        where: { OR: played.map(({ releaseId }) => ({ id: releaseId, achievementSets: { some: gatingSetsWhere(releaseId) } })) },
        select: { id: true },
      })
    : [];
  const trophies = gated.length ? await db.trophy.count({ where: { userId, releaseId: { in: gated.map(({ id }) => id) } } }) : 0;
  const count = (tier: AchievementTier) => tiers.find((row) => row.tier === tier)?._count._all ?? 0;
  return {
    goldCount: count(AchievementTier.GOLD),
    silverCount: count(AchievementTier.SILVER),
    bronzeCount: count(AchievementTier.BRONZE),
    completionRate: gated.length ? Math.round((1000 * trophies) / gated.length) / 10 : 0,
  };
}

const UserStats = builder.objectRef<Stats>("UserStats");

UserStats.implement({
  fields: (t) => ({
    goldCount: t.exposeInt("goldCount", { nullable: false }),
    silverCount: t.exposeInt("silverCount", { nullable: false }),
    bronzeCount: t.exposeInt("bronzeCount", { nullable: false }),
    completionRate: t.exposeFloat("completionRate", {
      nullable: false,
      description: "Percent, 0 to 100, one decimal; releases with only a backlog run don't count",
    }),
  }),
});

builder.enumType(UserRole, {
  name: "UserRole",
});

// Kept in SharedProfile, which Shiny Radar reads too
const profileName = { select: { profile: { select: { name: true } } } } as const;
const profilePicture = { select: { profile: { select: { avatarPath: true } } } } as const;
const avatarUrl = ({ profile }: { profile: { avatarPath: string | null } }) => (profile.avatarPath ? signAvatarUrl(profile.avatarPath) : null);

// Who holds a trophy, for public lists: no email or role to gate
export const PublicUserObject = builder.prismaObject("User", {
  variant: "PublicUser",
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.string({ nullable: true, ...profileName, resolve: (user) => user.profile.name }),
    avatarUrl: t.string({ nullable: true, ...profilePicture, resolve: avatarUrl }),
  }),
});

builder.prismaObject("User", {
  fields: (t) => ({
    id: t.exposeID("id"),
    // Email is PII. User is reachable from public queries (user(id:)) and
    // from public relations (Product.createdBy), so the field itself has to
    // be gated rather than the queries that lead to it.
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
    name: t.string({ nullable: true, ...profileName, resolve: (user) => user.profile.name }),
    bio: t.string({ nullable: true, select: { profile: { select: { bio: true } } }, resolve: (user) => user.profile.bio }),
    // Signed, short-lived URL into the private avatars bucket
    avatarUrl: t.string({ nullable: true, ...profilePicture, resolve: avatarUrl }),
    socialLinks: t.field({
      type: [SocialLinkObject],
      select: (_args, _ctx, nestedSelection) => ({
        profile: { select: { socialLinks: nestedSelection({ orderBy: { network: "asc" } }) } },
      }),
      resolve: (user) => user.profile.socialLinks,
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
    // Only for the user themself: when they sync is their business
    steamSyncedAt: t.field({
      type: "DateTime",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.steamSyncedAt : null),
    }),
    // Only for the user themself: the switch's state. Everyone else sees
    // shinyRadarUrl.
    linkShinyRadar: t.boolean({
      resolve: (user, _args, ctx) => ctx.user?.id === user.id && user.linkShinyRadar,
    }),
    // Public, but only when the person turned the link on and has a Shiny
    // Radar profile
    shinyRadarUrl: t.string({
      nullable: true,
      resolve: (user, _args, ctx) => (user.linkShinyRadar ? shinyRadarProfileUrl(ctx.prisma, user.supabaseId) : null),
    }),
    xboxSyncedAt: t.field({
      type: "DateTime",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.xboxSyncedAt : null),
    }),
    playStationOnlineId: t.field({
      type: "String",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.psnOnlineId : null),
    }),
    playStationSyncedAt: t.field({
      type: "DateTime",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.psnSyncedAt : null),
    }),
    retroAchievementsUsername: t.field({
      type: "String",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.raUsername : null),
    }),
    retroAchievementsSyncedAt: t.field({
      type: "DateTime",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id ? user.raSyncedAt : null),
    }),
    // Public, like the trophies and runs on a profile
    trophyCount: t.int({
      nullable: false,
      resolve: (user, _args, ctx) => ctx.prisma.trophy.count({ where: { userId: user.id } }),
    }),
    achievementCount: t.int({
      nullable: false,
      resolve: async (user, _args, ctx) =>
        (await tickedByTier(ctx.prisma, user.id)).reduce((sum, row) => sum + row._count._all, 0),
    }),
    gamesPlayedCount: t.int({
      nullable: false,
      description: "Distinct games with at least one run past the backlog; public like trophyCount",
      resolve: (user, _args, ctx) =>
        ctx.prisma.game.count({
          where: { editions: { some: { releases: { some: { runs: { some: { userId: user.id, status: { not: RunStatus.BACKLOG } } } } } } } },
        }),
    }),
    stats: t.field({ type: UserStats, nullable: false, resolve: (user, _args, ctx) => userStats(ctx.prisma, user.id) }),
    // Like email: the person and admins only
    suspendedAt: t.field({
      type: "DateTime",
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id || hasRequiredRole(ctx.user, UserRole.ADMIN) ? user.suspendedAt : null),
    }),
    suspensionReason: t.string({
      nullable: true,
      resolve: (user, _args, ctx) => (ctx.user?.id === user.id || hasRequiredRole(ctx.user, UserRole.ADMIN) ? user.suspensionReason : null),
    }),
    isBlockedByMe: t.boolean({
      nullable: false,
      description: "Whether the viewer blocked this person; false when signed out",
      resolve: (user, _args, ctx) => isBlockedByMe(ctx, user.id),
    }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
    updatedAt: t.expose("updatedAt", { type: "DateTime" }),
  }),
});
