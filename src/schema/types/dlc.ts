import { DLCType } from "@prisma/client";
import { builder } from "../builder.js";
import { visibleSetWhere } from "../../lib/achievement-visibility.js";
import { trophySetsFirstOrderBy } from "../../lib/trophies.js";

export const DLCTypeEnum = builder.enumType(DLCType, { name: "DLCType" });

builder.prismaObject("DLC", {
  fields: (t) => ({
    id: t.exposeID("id"),
    slug: t.exposeString("slug"),
    name: t.exposeString("name"),
    type: t.expose("type", { type: DLCTypeEnum }),
    description: t.exposeString("description", { nullable: true }),
    coverUrl: t.exposeString("coverUrl", { nullable: true }),
    game: t.relation("game"),
    // Where the DLC applies: releases it's sold for, releases whose Edition
    // includes it, and releases one of its lists the viewer can see links to
    releases: t.prismaField({
      type: ["Release"],
      nullable: { list: false, items: false },
      resolve: (query, dlc, _args, ctx) =>
        ctx.prisma.release.findMany({
          ...query,
          where: {
            OR: [
              { dlcs: { some: { id: dlc.id } } },
              { edition: { includedDlcs: { some: { id: dlc.id } } } },
              { achievementSets: { some: { dlcId: dlc.id, AND: [visibleSetWhere(ctx.user)] } } },
            ],
          },
          orderBy: [{ platform: { name: "asc" } }, { edition: { name: "asc" } }],
        }),
    }),
    // Only the releases linked through the DLC's own relation, which createDlc and updateDlc write
    soldForReleases: t.prismaField({
      type: ["Release"],
      nullable: { list: false, items: false },
      description: "Releases linked directly to this DLC, without the ones that reach it through an Edition or a list.",
      resolve: (query, dlc, _args, ctx) =>
        ctx.prisma.release.findMany({
          ...query,
          where: { dlcs: { some: { id: dlc.id } } },
          orderBy: [{ platform: { name: "asc" } }, { edition: { name: "asc" } }],
        }),
    }),
    achievementSets: t.relation("achievementSets", {
      nullable: false,
      query: (_args, ctx) => ({ where: visibleSetWhere(ctx.user), orderBy: trophySetsFirstOrderBy }),
    }),
  }),
});
