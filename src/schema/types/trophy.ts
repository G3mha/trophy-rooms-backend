import { builder } from "../builder.js";
import { PublicUserObject } from "./user.js";

export const trophiesNewestFirst = [{ earnedAt: "desc" as const }, { id: "asc" as const }];

// Holder lists take `first`, kept to a page
export const holdersTake = (first: number | null | undefined) => Math.min(Math.max(first ?? 20, 0), 50);

// The 100% award for a release, on the user's earliest complete run
export const TrophyObject = builder.prismaObject("Trophy", {
  fields: (t) => ({
    id: t.exposeID("id"),
    // Trophies are public, so only the holder's public fields
    user: t.relation("user", { type: PublicUserObject, nullable: false }),
    release: t.relation("release"),
    run: t.relation("run"),
    earnedAt: t.expose("earnedAt", { type: "DateTime" }),
    // Every run of the release that reached 100%, earliest first
    history: t.prismaField({
      type: ["Run"],
      resolve: (query, trophy, _args, ctx) =>
        ctx.prisma.run.findMany({
          ...query,
          where: { userId: trophy.userId, releaseId: trophy.releaseId, completedAt: { not: null } },
          orderBy: [{ completedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        }),
    }),
  }),
});
