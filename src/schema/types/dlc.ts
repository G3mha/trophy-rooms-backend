import { DLCType } from "@prisma/client";
import { builder } from "../builder.js";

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
  }),
});
