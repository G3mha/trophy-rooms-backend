import { AchievementSetType, AchievementSetVisibility } from "@prisma/client";
import { builder } from "../builder.js";

export const AchievementSetTypeEnum = builder.enumType(AchievementSetType, { name: "AchievementSetType" });
export const AchievementSetVisibilityEnum = builder.enumType(AchievementSetVisibility, {
  name: "AchievementSetVisibility",
});

builder.prismaObject("AchievementSet", {
  fields: (t) => ({
    id: t.exposeID("id"),
    title: t.exposeString("title"),
    type: t.expose("type", { type: AchievementSetTypeEnum }),
    visibility: t.expose("visibility", { type: AchievementSetVisibilityEnum }),
    // Lets clients hide Report on the viewer's own custom lists
    createdByMe: t.boolean({
      select: { createdByUserId: true },
      resolve: (set, _args, ctx) => ctx.user != null && set.createdByUserId === ctx.user.id,
    }),
    // Read-only: clients work out trophy progress from the sets, so they need the server's answer
    countsTowardTrophy: t.exposeBoolean("countsTowardTrophy"),
    game: t.relation("game", { nullable: false }),
    dlc: t.relation("dlc", { nullable: true }),
    releases: t.relation("releases"),
    achievements: t.relation("achievements", { query: { orderBy: { title: "asc" } } }),
    achievementCount: t.relationCount("achievements"),
  }),
});
