import { ProductFormat } from "@prisma/client";
import { builder } from "../builder.js";
import { PRODUCT_IMAGE_BUCKET, signStorageUrl } from "../../lib/supabase.js";
import { hiddenUserIds } from "../../lib/moderation.js";
import { RegionEnum } from "./release.js";

export const ProductFormatEnum = builder.enumType(ProductFormat, { name: "ProductFormat" });

builder.prismaObject("Product", {
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    platform: t.relation("platform"),
    format: t.expose("format", { type: ProductFormatEnum }),
    storefront: t.exposeString("storefront", { nullable: true }),
    region: t.expose("region", { type: RegionEnum }),
    variant: t.exposeString("variant", { nullable: true }),
    serial: t.exposeString("serial", { nullable: true }),
    barcode: t.exposeString("barcode", { nullable: true }),
    releaseDate: t.expose("releaseDate", { type: "DateTime", nullable: true }),
    mediaCount: t.exposeInt("mediaCount"),
    contents: t.exposeStringList("contents"),
    releases: t.relation("releases"),
    includedDlcs: t.relation("includedDlcs"),
    // Signed, short-lived URLs into the private product-images bucket
    frontImageUrl: t.string({
      nullable: true,
      resolve: (product) => (product.frontImagePath ? signStorageUrl(PRODUCT_IMAGE_BUCKET, product.frontImagePath) : null),
    }),
    backImageUrl: t.string({
      nullable: true,
      resolve: (product) => (product.backImagePath ? signStorageUrl(PRODUCT_IMAGE_BUCKET, product.backImagePath) : null),
    }),
    // Null when the creator is someone the viewer can't see; the product stays
    createdBy: t.prismaField({
      type: "User",
      nullable: true,
      resolve: async (query, product, _args, ctx) =>
        product.createdByUserId && !(await hiddenUserIds(ctx)).includes(product.createdByUserId)
          ? ctx.prisma.user.findUnique({ ...query, where: { id: product.createdByUserId } })
          : null,
    }),
  }),
});
