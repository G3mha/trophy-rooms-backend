import { builder } from "../builder.js";
import { idOrNull } from "../mutations/catalog.js";
import { PlayStats } from "../types/play-sessions.js";

// Journal queries read the signed-in user's sessions: those on their own runs
builder.queryField("myPlaySessions", (t) =>
  t.prismaField({
    type: ["PlaySession"],
    args: {
      from: t.arg({ type: "DateTime" }),
      to: t.arg({ type: "DateTime" }),
      runId: t.arg.id(),
      limit: t.arg.int({ defaultValue: 200 }),
    },
    resolve: (query, _root, args, ctx) => {
      if (!ctx.user) return [];
      const runId = idOrNull(args.runId);
      return ctx.prisma.playSession.findMany({
        ...query,
        where: {
          run: { userId: ctx.user.id },
          ...(runId ? { runId } : {}),
          ...(args.from || args.to ? { playedOn: { ...(args.from ? { gte: args.from } : {}), ...(args.to ? { lte: args.to } : {}) } } : {}),
        },
        orderBy: [{ playedOn: "desc" }, { createdAt: "desc" }, { id: "asc" }],
        take: Math.min(Math.max(args.limit ?? 200, 1), 500),
      });
    },
  })
);

builder.queryField("myPlayStats", (t) =>
  t.field({
    type: PlayStats,
    resolve: async (_root, _args, ctx) => {
      const sessions = ctx.user
        ? await ctx.prisma.playSession.findMany({ where: { run: { userId: ctx.user.id } }, select: { minutes: true, playedOn: true } })
        : [];
      const iso = (date: Date) => date.toISOString().slice(0, 10);
      const days = new Set(sessions.map((session) => iso(session.playedOn)));

      const now = new Date();
      const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

      // Streak: consecutive days with a session. Not having played today yet
      // doesn't break it; it then counts back from yesterday.
      let streak = 0;
      const cursor = new Date(today);
      if (!days.has(iso(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
      while (days.has(iso(cursor))) {
        streak++;
        cursor.setUTCDate(cursor.getUTCDate() - 1);
      }

      const weekStart = new Date(today);
      weekStart.setUTCDate(weekStart.getUTCDate() - 6);
      return {
        totalMinutes: sessions.reduce((sum, session) => sum + session.minutes, 0),
        sessionCount: sessions.length,
        daysLogged: days.size,
        currentStreakDays: streak,
        thisWeekMinutes: sessions.filter((session) => session.playedOn >= weekStart).reduce((sum, session) => sum + session.minutes, 0),
      };
    },
  })
);
