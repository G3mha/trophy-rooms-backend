import { builder } from "../builder.js";

builder.prismaObject("Edition", {
  fields: (t) => ({
    id: t.exposeID("id"),
    slug: t.exposeString("slug"),
    name: t.exposeString("name"),
    description: t.exposeString("description", { nullable: true }),
    isDefault: t.exposeBoolean("isDefault"),
    game: t.relation("game"),
    includedDlcs: t.relation("includedDlcs", { query: { orderBy: { name: "asc" } } }),
    releases: t.relation("releases", { query: { orderBy: { platform: { name: "asc" } } } }),
  }),
});
