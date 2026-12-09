import { builder, MutationErrorRef } from "../builder.js";
import { ErrorCode } from "../../lib/errors.js";
import { PlaySessionObject } from "../types/play-sessions.js";
import { checkNotes, cleanNotes, fail, idOrNull, notFound, ok, type CatalogResult } from "./catalog.js";

// Play sessions are a journal of time on a run. They never tick achievements or
// settle trophies; that stays with setRunAchievement.
const PlaySessionMutationResult = builder.objectRef<CatalogResult>("PlaySessionMutationResult");

PlaySessionMutationResult.implement({
  fields: (t) => ({
    success: t.exposeBoolean("success"),
    // Not a prismaField: failures return null, which would leave its query unused
    session: t.field({
      type: PlaySessionObject,
      nullable: true,
      resolve: (result, _args, ctx) =>
        result.id && ctx.user ? ctx.prisma.playSession.findFirst({ where: { id: result.id, run: { userId: ctx.user.id } } }) : null,
    }),
    error: t.field({ type: MutationErrorRef, nullable: true, resolve: (result) => result.error }),
  }),
});

const LogPlaySessionInput = builder.inputType("LogPlaySessionInput", {
  fields: (t) => ({
    runId: t.id({ required: true }),
    playedOn: t.field({ type: "DateTime", required: true }),
    minutes: t.int({ required: true }),
    notes: t.string(),
  }),
});

// The run stays: another run is another session. null clears the notes.
const UpdatePlaySessionInput = builder.inputType("UpdatePlaySessionInput", {
  fields: (t) => ({
    playedOn: t.field({ type: "DateTime" }),
    minutes: t.int(),
    notes: t.string(),
  }),
});

const signedOut = () => fail(ErrorCode.UNAUTHORIZED, "You must be logged in to log play sessions");
const MAX_MINUTES = 1440; // a day
const checkMinutes = (minutes: number | null | undefined) =>
  minutes != null && !(minutes >= 1 && minutes <= MAX_MINUTES)
    ? fail(ErrorCode.VALIDATION_ERROR, `Minutes must be between 1 and ${MAX_MINUTES}`, "minutes")
    : null;

// Another user's run reads as missing
builder.mutationField("logPlaySession", (t) =>
  t.field({
    type: PlaySessionMutationResult,
    args: { input: t.arg({ type: LogPlaySessionInput, required: true }) },
    resolve: async (_root, { input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkMinutes(input.minutes) ?? checkNotes(input.notes);
      if (invalid) return invalid;
      const runId = idOrNull(input.runId);
      if (!runId || !(await ctx.prisma.run.findFirst({ where: { id: runId, userId: ctx.user.id }, select: { id: true } }))) {
        return notFound("Run", "runId");
      }
      const session = await ctx.prisma.playSession.create({
        data: { runId, playedOn: input.playedOn, minutes: input.minutes, notes: cleanNotes(input.notes) },
      });
      return ok(session.id);
    },
  })
);

builder.mutationField("updatePlaySession", (t) =>
  t.field({
    type: PlaySessionMutationResult,
    args: { id: t.arg.id({ required: true }), input: t.arg({ type: UpdatePlaySessionInput, required: true }) },
    resolve: async (_root, { id, input }, ctx) => {
      if (!ctx.user) return signedOut();
      const invalid = checkMinutes(input.minutes) ?? checkNotes(input.notes);
      if (invalid) return invalid;
      const { count } = await ctx.prisma.playSession.updateMany({
        where: { id: String(id), run: { userId: ctx.user.id } },
        data: {
          playedOn: input.playedOn ?? undefined,
          minutes: input.minutes ?? undefined,
          notes: input.notes === undefined ? undefined : cleanNotes(input.notes),
        },
      });
      return count ? ok(String(id)) : notFound("Play session");
    },
  })
);

builder.mutationField("deletePlaySession", (t) =>
  t.field({
    type: PlaySessionMutationResult,
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_root, { id }, ctx) => {
      if (!ctx.user) return signedOut();
      const { count } = await ctx.prisma.playSession.deleteMany({ where: { id: String(id), run: { userId: ctx.user.id } } });
      return count ? { success: true, id: null, error: null } : notFound("Play session");
    },
  })
);
