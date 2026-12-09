import { AchievementTier } from "@prisma/client";
import { builder } from "../builder.js";

export const AchievementTierEnum = builder.enumType(AchievementTier, { name: "AchievementTier" });

builder.prismaObject("Achievement", {
  fields: (t) => ({
    id: t.exposeID("id"),
    title: t.exposeString("title"),
    description: t.exposeString("description", { nullable: true }),
    iconUrl: t.exposeString("iconUrl", { nullable: true }),
    tier: t.expose("tier", { type: AchievementTierEnum }),
  }),
});
