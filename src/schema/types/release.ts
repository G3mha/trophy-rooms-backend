import { Region } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { hiddenUserIds, notHidden } from "../../lib/moderation.js";
import { gatingSetsWhere, trophySetsFirstOrderBy } from "../../lib/trophies.js";
import { holdersTake, trophiesNewestFirst } from "./trophy.js";

export const RegionEnum = builder.enumType(Region, { name: "Region" });

builder.prismaObject("ReleaseDate", {
  fields: (t) => ({
    region: t.expose("region", { type: RegionEnum }),
    date: t.expose("date", { type: "DateTime" }),
  }),
});

export const ReleaseRef = builder.prismaObject("Release", {
  // The cover and description fall back to the game's
  select: {
    id: true,
    coverUrl: true,
    description: true,
    edition: { select: { game: { select: { coverUrl: true, description: true } } } },
  },
  fields: (t) => ({
    id: t.exposeID("id"),
    edition: t.relation("edition"),
    platform: t.relation("platform"),
    coverUrl: t.string({
      nullable: true,
      resolve: (release) => release.coverUrl ?? release.edition.game.coverUrl,
    }),
    description: t.string({
      nullable: true,
      resolve: (release) => release.description ?? release.edition.game.description,
    }),
    // Things that were sold holding this release
    products: t.relation("products", { query: { orderBy: { name: "asc" } } }),
    releaseDates: t.relation("releaseDates", { query: { orderBy: { date: "asc" } } }),
    // Every list the viewer can see, including ones that don't gate the trophy
    achievementSets: t.relation("achievementSets", {
      query: (_args, ctx) => ({ where: visibleSetWhere(ctx.user), orderBy: trophySetsFirstOrderBy }),
    }),
    // Who holds the release's trophy, newest first, less the people the viewer can't see
    trophies: t.prismaField({
      type: ["Trophy"],
      nullable: { list: false, items: false },
      args: { first: t.arg.int({ defaultValue: 20, description: "At most 50" }) },
      resolve: async (query, release, args, ctx) =>
        ctx.prisma.trophy.findMany({
          ...query,
          where: { releaseId: release.id, ...notHidden(await hiddenUserIds(ctx)) },
          orderBy: trophiesNewestFirst,
          take: holdersTake(args.first),
        }),
    }),
    myTrophy: t.prismaField({
      type: "Trophy",
      nullable: true,
      description: "The signed-in viewer's trophy for this release, or null when signed out or they don't hold one.",
      resolve: (query, release, _args, ctx) =>
        ctx.user
          ? ctx.prisma.trophy.findUnique({
              ...query,
              where: { userId_releaseId: { userId: ctx.user.id, releaseId: release.id } },
            })
          : null,
    }),
    // The lists the release's trophy asks for
    gatingAchievementSets: t.prismaField({
      type: ["AchievementSet"],
      resolve: (query, release, _args, ctx) =>
        ctx.prisma.achievementSet.findMany({
          ...query,
          where: gatingSetsWhere(release.id),
          orderBy: trophySetsFirstOrderBy,
        }),
    }),
  }),
});
