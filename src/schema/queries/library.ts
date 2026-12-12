import { builder } from "../builder.js";
import { hiddenUserIds } from "../../lib/moderation.js";
import { RunStatusEnum } from "../types/run.js";

// The signed-in user's runs, optionally of one status, game or release; empty when signed out
builder.queryField("myRuns", (t) =>
  t.prismaField({
    type: ["Run"],
    args: { status: t.arg({ type: RunStatusEnum }), gameId: t.arg.id(), releaseId: t.arg.id() },
    resolve: (query, _root, args, ctx) =>
      ctx.user
        ? ctx.prisma.run.findMany({
            ...query,
            where: {
              userId: ctx.user.id,
              status: args.status ?? undefined,
              releaseId: args.releaseId == null ? undefined : String(args.releaseId),
              release: args.gameId == null ? undefined : { edition: { gameId: String(args.gameId) } },
            },
            orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          })
        : [],
  })
);

// Anyone's runs, for profiles. Run keeps notes, copy, subscription, device and
// method to the owner, so another viewer gets status, release, dates and progress.
builder.queryField("userRuns", (t) =>
  t.prismaField({
    type: ["Run"],
    nullable: { list: false, items: false },
    args: {
      userId: t.arg.id({ required: true }),
      status: t.arg({ type: RunStatusEnum }),
      first: t.arg.int({ defaultValue: 50, description: "At most 100" }),
      after: t.arg.id(),
    },
    resolve: async (query, _root, args, ctx) =>
      (await hiddenUserIds(ctx)).includes(String(args.userId))
        ? []
        : ctx.prisma.run.findMany({
            ...query,
            where: { userId: String(args.userId), status: args.status ?? undefined },
            // Not updatedAt: that would show when the owner last edited a private field
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            take: Math.min(Math.max(args.first ?? 50, 1), 100),
            ...(args.after == null ? {} : { cursor: { id: String(args.after) }, skip: 1 }),
          }),
  })
);

// Mine only; anyone else's id reads as missing, like an unknown one
builder.queryField("run", (t) =>
  t.prismaField({
    type: "Run",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.user ? ctx.prisma.run.findFirst({ ...query, where: { id: String(args.id), userId: ctx.user.id } }) : null,
  })
);
