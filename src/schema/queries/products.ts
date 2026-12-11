import { builder } from "../builder.js";
import { normalizeBarcode } from "../../lib/products.js";

builder.queryField("product", (t) =>
  t.prismaField({
    type: "Product",
    nullable: true,
    args: { id: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) => ctx.prisma.product.findUnique({ ...query, where: { id: String(args.id) } }),
  })
);

// A barcode only finds products already in the catalog
builder.queryField("productByBarcode", (t) =>
  t.prismaField({
    type: "Product",
    nullable: true,
    args: { barcode: t.arg.string({ required: true }) },
    resolve: (query, _root, args, ctx) => {
      const barcode = normalizeBarcode(args.barcode);
      if (!barcode) return null;
      return ctx.prisma.product.findFirst({ ...query, where: { barcode }, orderBy: { createdAt: "asc" } });
    },
  })
);

// Every product, or those holding one release, sold for one platform, or
// matching a search
builder.queryField("products", (t) =>
  t.prismaField({
    type: ["Product"],
    nullable: { list: false, items: false },
    args: {
      releaseId: t.arg.id(),
      // Part of the name, serial or barcode, in any case
      search: t.arg.string(),
      // The platform the product is sold for, not its releases'
      platformSlug: t.arg.string(),
      first: t.arg.int({ defaultValue: 50, description: "At most 100" }),
      after: t.arg.id(),
    },
    resolve: (query, _root, args, ctx) => {
      const search = args.search?.trim();
      return ctx.prisma.product.findMany({
        ...query,
        where: {
          releases: args.releaseId == null ? undefined : { some: { id: String(args.releaseId) } },
          platform: args.platformSlug ? { slug: args.platformSlug } : undefined,
          OR: search
            ? [
                { name: { contains: search, mode: "insensitive" } },
                { serial: { contains: search, mode: "insensitive" } },
                // Stored digits-only when numeric, so "0-45496" finds 045496...
                { barcode: { contains: normalizeBarcode(search) ?? search, mode: "insensitive" } },
              ]
            : undefined,
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: Math.min(Math.max(args.first ?? 50, 1), 100),
        ...(args.after == null ? {} : { cursor: { id: String(args.after) }, skip: 1 }),
      });
    },
  })
);
