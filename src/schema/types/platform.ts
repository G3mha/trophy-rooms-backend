import { PlatformKind, PlayMethod } from "@prisma/client";
import { builder } from "../builder.js";

export const PlatformKindEnum = builder.enumType(PlatformKind, { name: "PlatformKind" });
export const PlayMethodEnum = builder.enumType(PlayMethod, { name: "PlayMethod" });

// What a device can play, and how: the other platform is the one it plays
builder.prismaObject("PlatformCompatibility", {
  fields: (t) => ({
    platform: t.relation("plays"),
    method: t.expose("method", { type: PlayMethodEnum }),
    note: t.exposeString("note", { nullable: true }),
  }),
});

// When a platform launched in a region ("NA", "EU", "JP", "AU", "WW", "OTHER")
builder.prismaObject("PlatformRelease", {
  fields: (t) => ({
    id: t.exposeID("id"),
    region: t.exposeString("region"),
    date: t.expose("releaseDate", { type: "DateTime" }),
  }),
});

export const PlatformObject = builder.prismaObject("Platform", {
  fields: (t) => ({
    id: t.exposeID("id"),
    slug: t.exposeString("slug"),
    name: t.exposeString("name"),
    kind: t.expose("kind", { type: PlatformKindEnum }),
    // False for devices that only play other platforms' releases
    hasReleases: t.exposeBoolean("hasReleases"),
    description: t.exposeString("description", { nullable: true }),
    consolePictureUrl: t.exposeString("consolePictureUrl", { nullable: true }),
    promotionalPictures: t.exposeStringList("promotionalPictures"),
    launchDates: t.relation("launchDates", { query: { orderBy: [{ releaseDate: "asc" }, { region: "asc" }] } }),
    compatibleWith: t.relation("plays", {
      query: { orderBy: [{ plays: { name: "asc" } }, { method: "asc" }] },
    }),
  }),
});
