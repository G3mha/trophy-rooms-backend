import { builder } from "../builder.js";

// The 100% award for a release, on the user's earliest complete run
export const TrophyObject = builder.prismaObject("Trophy", {
  fields: (t) => ({
    id: t.exposeID("id"),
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
