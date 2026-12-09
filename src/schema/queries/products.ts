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

builder.queryField("products", (t) =>
  t.prismaField({
    type: ["Product"],
    args: { releaseId: t.arg.id({ required: true }) },
    resolve: (query, _root, args, ctx) =>
      ctx.prisma.product.findMany({
        ...query,
        where: { releases: { some: { id: String(args.releaseId) } } },
        orderBy: [{ name: "asc" }, { createdAt: "asc" }],
      }),
  })
);
