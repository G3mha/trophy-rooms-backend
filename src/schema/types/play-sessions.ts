import { builder } from "../builder.js";

// Reached only through the owner's queries; the run's trophies are the public part
export const PlaySessionObject = builder.prismaObject("PlaySession", {
  fields: (t) => ({
    id: t.exposeID("id"),
    run: t.relation("run"),
    playedOn: t.expose("playedOn", { type: "DateTime" }),
    minutes: t.exposeInt("minutes"),
    notes: t.exposeString("notes", { nullable: true }),
    createdAt: t.expose("createdAt", { type: "DateTime" }),
  }),
});

export const PlayStats = builder.objectRef<Record<string, number>>("PlayStats");

PlayStats.implement({
  fields: (t) => ({
    totalMinutes: t.exposeInt("totalMinutes"),
    sessionCount: t.exposeInt("sessionCount"),
    daysLogged: t.exposeInt("daysLogged"),
    currentStreakDays: t.exposeInt("currentStreakDays"),
    thisWeekMinutes: t.exposeInt("thisWeekMinutes"),
  }),
});
