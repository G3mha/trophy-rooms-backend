/**
 * Check products: createProduct, updateProduct permissions (and that it keeps
 * releases a run plays from a copy of the product), product(id),
 * productByBarcode, products (by release, search, platform, paged),
 * Release.products, setProductImage (path rule, replaced and stray files
 * deleted, null removes a side), mergeProducts, deleteProduct, the buylist, and
 * DLC.releases and DLC.achievementSets under list visibility. Storage calls are
 * swapped for recorders, so nothing talks to Supabase.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-products.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { Region, UserRole } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run } from "./lib/verify.js";

const { storage } = await import("../src/lib/supabase.js");

// What the bucket holds, and every delete call
let bucketFiles: string[] = [];
let deleted: { bucket: string; paths: string[] }[] = [];
storage.listFolder = async (_bucket, folder) => bucketFiles.filter((path) => path.startsWith(`${folder}/`));
storage.deleteObjects = async (bucket, paths) => {
  deleted.push({ bucket, paths });
  bucketFiles = bucketFiles.filter((path) => !paths.includes(path));
  return true;
};
const resetStorage = (files: string[] = []) => {
  bucketFiles = files;
  deleted = [];
};

await resetDatabase();

const game = await prisma.game.create({ data: { title: "Zelda", slug: "zelda", searchTitle: "zelda" } });
const other = await prisma.game.create({ data: { title: "Mario", slug: "mario", searchTitle: "mario" } });
const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: "standard", isDefault: true } });
const otherEdition = await prisma.edition.create({ data: { gameId: other.id, name: "Standard", slug: "standard", isDefault: true } });
const gc = await prisma.platform.create({ data: { name: "GameCube", slug: "gamecube" } });
const wii = await prisma.platform.create({ data: { name: "Wii", slug: "wii" } });
const rGC = await prisma.release.create({ data: { editionId: edition.id, platformId: gc.id } });
const rWii = await prisma.release.create({ data: { editionId: edition.id, platformId: wii.id } });
const rOther = await prisma.release.create({ data: { editionId: otherEdition.id, platformId: gc.id } });
const dlc = await prisma.dLC.create({ data: { gameId: game.id, name: "Bonus", slug: "bonus" } });
const otherDlc = await prisma.dLC.create({ data: { gameId: other.id, name: "Other bonus", slug: "other-bonus" } });

const creator = await prisma.user.create({ data: { profile: { create: { supabaseId: "prod-creator" } } } });
const stranger = await prisma.user.create({ data: { profile: { create: { supabaseId: "prod-stranger" } } } });
const trusted = await prisma.user.create({ data: { profile: { create: { supabaseId: "prod-trusted" } }, role: UserRole.TRUSTED } });
const admin = await prisma.user.create({ data: { profile: { create: { supabaseId: "prod-admin" } }, role: UserRole.ADMIN } });

type Result = { success: boolean; id: string | null; error: { code: string; field: string | null } | null };
const RESULT = "success id error { code field }";
const CREATE = `mutation($input: CreateProductInput!) { createProduct(input: $input) { ${RESULT} } }`;
const UPDATE = `mutation($id: ID!, $input: UpdateProductInput!) { updateProduct(id: $id, input: $input) { ${RESULT} } }`;
const SET_IMAGE = `mutation($id: ID!, $side: ProductImageSide!, $path: String) { setProductImage(productId: $id, side: $side, path: $path) { ${RESULT} } }`;
const MERGE = `mutation($keep: ID!, $merge: ID!) { mergeProducts(keepId: $keep, mergeId: $merge) { ${RESULT} } }`;
const DELETE = `mutation($id: ID!) { deleteProduct(id: $id) { ${RESULT} } }`;
const mutate = async (user: typeof creator | null, source: string, variables: Record<string, unknown>) =>
  Object.values(await run<Record<string, Result>>(user, source, variables))[0];
const code = (result: Result) => (result.success ? "OK" : result.error?.code);

const base = { name: "Zelda Collector's Edition", platformId: gc.id, format: "DISC", region: "NORTH_AMERICA" };

console.log("createProduct");
check("signed out is refused", code(await mutate(null, CREATE, { input: { ...base, releaseIds: [rGC.id] } })), "UNAUTHORIZED");
check("no releases fails", code(await mutate(creator, CREATE, { input: { ...base, releaseIds: [] } })), "VALIDATION_ERROR");
check("unknown release fails", code(await mutate(creator, CREATE, { input: { ...base, releaseIds: ["nope"] } })), "NOT_FOUND");
check(
  "DLC of another game fails",
  code(await mutate(creator, CREATE, { input: { ...base, releaseIds: [rGC.id], includedDlcIds: [otherDlc.id] } })),
  "VALIDATION_ERROR"
);
check(
  "a storefront on a physical format fails",
  code(await mutate(creator, CREATE, { input: { ...base, storefront: "Steam", releaseIds: [rGC.id] } })),
  "VALIDATION_ERROR"
);
check("nothing was created by the failures", await prisma.product.count(), 0);
const digital = await mutate(creator, CREATE, { input: { ...base, name: "Zelda eShop", format: "DIGITAL", storefront: " eShop ", releaseIds: [rGC.id] } });
check("a DIGITAL product keeps its storefront", (await prisma.product.findUniqueOrThrow({ where: { id: digital.id! } })).storefront, "eShop");
check(
  "updateProduct refuses a storefront on a physical product, or a physical format that keeps one",
  [
    code(await mutate(creator, UPDATE, { id: digital.id, input: { format: "DISC" } })),
    code(await mutate(creator, UPDATE, { id: digital.id, input: { format: "DISC", storefront: null } })),
    code(await mutate(creator, UPDATE, { id: digital.id, input: { storefront: "GOG" } })),
  ],
  ["VALIDATION_ERROR", "OK", "VALIDATION_ERROR"]
);
await prisma.product.delete({ where: { id: digital.id! } });

const created = await mutate(creator, CREATE, {
  input: {
    ...base,
    variant: " Collector's ",
    barcode: " 0-45496 39123 ",
    releaseIds: [rGC.id, rWii.id],
    includedDlcIds: [dlc.id],
  },
});
check("a USER creates a product", created.success, true);
const product = await prisma.product.findUniqueOrThrow({
  where: { id: created.id! },
  include: { releases: true, includedDlcs: true },
});
check("barcode is stored digits-only", product.barcode, "04549639123");
check("variant is trimmed", product.variant, "Collector's");
check("creator is recorded", product.createdByUserId, creator.id);
check("holds both releases", product.releases.map((release) => release.id).sort(), [rGC.id, rWii.id].sort());
check("holds the DLC", product.includedDlcs.map((row) => row.id), [dlc.id]);

const lettered = await mutate(creator, CREATE, { input: { ...base, name: "Import", barcode: " AB-123 ", releaseIds: [rGC.id] } });
check("a non-numeric barcode is kept as entered", (await prisma.product.findUniqueOrThrow({ where: { id: lettered.id! } })).barcode, "AB-123");

console.log("updateProduct");
check("a stranger can't edit", code(await mutate(stranger, UPDATE, { id: product.id, input: { variant: "Hacked" } })), "FORBIDDEN");
check("signed out can't edit", code(await mutate(null, UPDATE, { id: product.id, input: { variant: "Hacked" } })), "UNAUTHORIZED");
check("variant is unchanged after refusals", (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).variant, "Collector's");
check("the creator edits", code(await mutate(creator, UPDATE, { id: product.id, input: { variant: "Player's Choice" } })), "OK");
check("a TRUSTED user edits", code(await mutate(trusted, UPDATE, { id: product.id, input: { serial: "DL-DOL-GZLE-USA" } })), "OK");
const edited = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
check("edits saved", [edited.variant, edited.serial], ["Player's Choice", "DL-DOL-GZLE-USA"]);
check("barcode edits are normalized", code(await mutate(creator, UPDATE, { id: product.id, input: { barcode: "0 45496-39124" } })), "OK");
check("barcode saved digits-only", (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).barcode, "04549639124");
check("emptying releases fails", code(await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [] } })), "VALIDATION_ERROR");
check(
  "dropping the release that anchors the DLC fails",
  code(await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [rOther.id] } })),
  "VALIDATION_ERROR"
);
check("releases can change", code(await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [rGC.id] } })), "OK");

// A run's copy must be a copy of a product holding the run's release
const ownedCopy = await prisma.copy.create({ data: { userId: stranger.id, productId: product.id } });
const playedRun = await prisma.run.create({ data: { userId: stranger.id, releaseId: rGC.id, copyId: ownedCopy.id, status: "PLAYING" } });
const blocked = await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [rWii.id] } });
check("dropping a release a run plays from a copy of this product fails", [blocked.error?.code, blocked.error?.field], ["VALIDATION_ERROR", "releaseIds"]);
check("adding a release while keeping the played one works", code(await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [rGC.id, rWii.id] } })), "OK");
check("dropping a release no run uses works", code(await mutate(creator, UPDATE, { id: product.id, input: { releaseIds: [rGC.id] } })), "OK");
await prisma.run.delete({ where: { id: playedRun.id } });
await prisma.copy.delete({ where: { id: ownedCopy.id } });

console.log("queries");
const found = await run<{ productByBarcode: { id: string; region: string; platform: { slug: string }; releases: { id: string }[] } | null }>(
  null,
  `{ productByBarcode(barcode: "04549639124") { id region platform { slug } releases { id } } }`
);
check("barcode finds the product", found.productByBarcode?.id, product.id);
check("product fields", [found.productByBarcode?.region, found.productByBarcode?.platform.slug], ["NORTH_AMERICA", "gamecube"]);
check(
  "a scanned barcode with spaces matches too",
  (await run<{ productByBarcode: { id: string } | null }>(null, `{ productByBarcode(barcode: " 0 4549639124 ") { id } }`)).productByBarcode?.id,
  product.id
);
check(
  "a partial barcode finds nothing",
  (await run<{ productByBarcode: unknown }>(null, `{ productByBarcode(barcode: "045496") { id } }`)).productByBarcode,
  null
);
check(
  "product(id) reads back what createProduct made",
  (await run<{ product: { name: string; variant: string; releases: { id: string }[] } | null }>(
    null,
    `query($id: ID!) { product(id: $id) { name variant releases { id } } }`,
    { id: product.id }
  )).product,
  { name: "Zelda Collector's Edition", variant: "Player's Choice", releases: [{ id: rGC.id }] }
);
check("an unknown product is null", (await run<{ product: null }>(null, `{ product(id: "nope") { id } }`)).product, null);
check(
  "products(releaseId) lists products holding the release",
  (await run<{ products: { id: string }[] }>(null, `{ products(releaseId: "${rGC.id}") { id } }`)).products.map((row) => row.id).sort(),
  [product.id, lettered.id!].sort()
);
check(
  "products(releaseId) skips other releases",
  (await run<{ products: { id: string }[] }>(null, `{ products(releaseId: "${rWii.id}") { id } }`)).products,
  []
);
check(
  "Release.products",
  (await run<{ release: { products: { id: string }[] } }>(null, `{ release(id: "${rGC.id}") { products { id } } }`)).release.products
    .map((row) => row.id)
    .sort(),
  [product.id, lettered.id!].sort()
);

console.log("products without a release");
{
  const another = await prisma.product.create({
    data: { name: "Another Zelda", platformId: wii.id, format: "DISC", region: Region.EUROPE, releases: { connect: { id: rWii.id } } },
  });
  const names = async (args: string) =>
    (await run<{ products: { name: string }[] }>(null, `{ products${args} { name } }`)).products.map((row) => row.name);
  const all = ["Another Zelda", "Import", "Zelda Collector's Edition"];
  check("no arguments lists every product by name", await names(""), all);
  check("a blank search filters nothing", await names(`(search: "  ")`), all);
  check("search matches the name in any case", await names(`(search: "ANOTHER")`), ["Another Zelda"]);
  check("search matches part of a serial in any case", await names(`(search: "gzle")`), ["Zelda Collector's Edition"]);
  check("search matches part of a barcode typed with dashes", await names(`(search: "4549-6391")`), ["Zelda Collector's Edition"]);
  check("search matches a lettered barcode in any case", await names(`(search: "ab-12")`), ["Import"]);
  check(
    "platformSlug filters by the product's own platform, and combines with search",
    [await names(`(platformSlug: "wii")`), await names(`(platformSlug: "gamecube", search: "import")`)],
    [["Another Zelda"], ["Import"]]
  );
  check("the releaseId-only call still lists that release's products, by name", await names(`(releaseId: "${rGC.id}")`), ["Import", "Zelda Collector's Edition"]);
  check(
    "first and after page in name order, and first is at least 1",
    [await names(`(first: 1)`), await names(`(first: 1, after: "${another.id}")`), await names(`(first: 0)`)],
    [["Another Zelda"], ["Import"], ["Another Zelda"]]
  );
  await prisma.product.delete({ where: { id: another.id } });
}

console.log("setProductImage");
const old = `${product.id}/old-front.jpg`;
const fresh = `${product.id}/new-front.jpg`;
const back = `${product.id}/back.jpg`;
const stray = `${product.id}/never-saved.jpg`;
check("a path outside the product's folder is rejected", code(await mutate(creator, SET_IMAGE, { id: product.id, side: "FRONT", path: `${lettered.id}/x.jpg` })), "VALIDATION_ERROR");
check("a bare folder path is rejected", code(await mutate(creator, SET_IMAGE, { id: product.id, side: "FRONT", path: `${product.id}/` })), "VALIDATION_ERROR");
check("a stranger can't set an image", code(await mutate(stranger, SET_IMAGE, { id: product.id, side: "FRONT", path: old })), "FORBIDDEN");
check("nothing was deleted by the refusals", deleted, []);

// Saving one side prunes uploads nothing references, so a client uploads and saves one side at a time
resetStorage([old, stray]);
check("the creator sets the front", code(await mutate(creator, SET_IMAGE, { id: product.id, side: "FRONT", path: old })), "OK");
check("the stray upload was pruned", bucketFiles, [old]);
bucketFiles.push(back);
check("a TRUSTED user sets the back", code(await mutate(trusted, SET_IMAGE, { id: product.id, side: "BACK", path: back })), "OK");
check("setting the back keeps the front", bucketFiles.sort(), [back, old].sort());
resetStorage([old, back, fresh]);
check("replacing the front succeeds", code(await mutate(creator, SET_IMAGE, { id: product.id, side: "FRONT", path: fresh })), "OK");
check("the replaced front was deleted from the product-images bucket", deleted, [{ bucket: "product-images", paths: [old] }]);
const withImages = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
check("both sides are saved", [withImages.frontImagePath, withImages.backImagePath], [fresh, back]);

// null removes one side, its file and any stray upload, and keeps the other side
check("a stranger can't remove an image", code(await mutate(stranger, SET_IMAGE, { id: product.id, side: "BACK", path: null })), "FORBIDDEN");
resetStorage([fresh, back, stray]);
check("the creator removes the back", code(await mutate(creator, SET_IMAGE, { id: product.id, side: "BACK", path: null })), "OK");
check("the back's file and the stray upload were deleted", deleted.flatMap((call) => call.paths).sort(), [back, stray].sort());
const backRemoved = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
check("the back is cleared, the front kept", [backRemoved.frontImagePath, backRemoved.backImagePath, bucketFiles], [fresh, null, [fresh]]);
resetStorage([fresh, back]);
await prisma.product.update({ where: { id: product.id }, data: { backImagePath: back } });

const signed = await run<{ productByBarcode: { frontImageUrl: string | null; backImageUrl: string | null } }>(
  null,
  `{ productByBarcode(barcode: "04549639124") { frontImageUrl backImageUrl } }`
);
check("image URLs resolve (null without Supabase)", signed.productByBarcode, { frontImageUrl: null, backImageUrl: null });

console.log("mergeProducts and deleteProduct");
const keep = await prisma.product.create({
  data: { name: "Keep", platformId: gc.id, format: "DISC", region: Region.NORTH_AMERICA, releases: { connect: [{ id: rGC.id }] } },
});
const mergeAway = await prisma.product.create({
  data: {
    name: "Duplicate",
    platformId: gc.id,
    format: "DISC",
    region: Region.NORTH_AMERICA,
    releases: { connect: [{ id: rWii.id }] },
    includedDlcs: { connect: [{ id: dlc.id }] },
  },
});
await prisma.product.update({ where: { id: mergeAway.id }, data: { frontImagePath: `${mergeAway.id}/front.jpg`, backImagePath: `${mergeAway.id}/back.jpg` } });
const copyA = await prisma.copy.create({ data: { userId: creator.id, productId: mergeAway.id } });
const copyB = await prisma.copy.create({ data: { userId: stranger.id, productId: mergeAway.id } });
const wantMerged = await prisma.buylistItem.create({ data: { userId: creator.id, productId: mergeAway.id } });
// Both products on one user's buylist: the merge keeps one row
await prisma.buylistItem.create({ data: { userId: stranger.id, productId: mergeAway.id } });
const strangerKeeps = await prisma.buylistItem.create({ data: { userId: stranger.id, productId: keep.id } });

check("a USER can't merge", code(await mutate(creator, MERGE, { keep: keep.id, merge: mergeAway.id })), "FORBIDDEN");
check("a TRUSTED user can't merge", code(await mutate(trusted, MERGE, { keep: keep.id, merge: mergeAway.id })), "FORBIDDEN");
check("merging a product into itself fails", code(await mutate(admin, MERGE, { keep: keep.id, merge: keep.id })), "VALIDATION_ERROR");
check("an unknown product fails", code(await mutate(admin, MERGE, { keep: keep.id, merge: "nope" })), "NOT_FOUND");
check("the refusals changed nothing", await prisma.copy.count({ where: { productId: mergeAway.id } }), 2);

resetStorage([`${mergeAway.id}/front.jpg`, `${mergeAway.id}/back.jpg`]);
check("an ADMIN merges", code(await mutate(admin, MERGE, { keep: keep.id, merge: mergeAway.id })), "OK");
check("the merged product is gone", await prisma.product.findUnique({ where: { id: mergeAway.id } }), null);
check(
  "both copies moved to the survivor",
  (await prisma.copy.findMany({ where: { id: { in: [copyA.id, copyB.id] } }, select: { productId: true } })).map((row) => row.productId),
  [keep.id, keep.id]
);
check("the buylist item moved", (await prisma.buylistItem.findUniqueOrThrow({ where: { id: wantMerged.id } })).productId, keep.id);
check(
  "a user who had both keeps one buylist row",
  (await prisma.buylistItem.findMany({ where: { userId: stranger.id }, select: { id: true } })).map((row) => row.id),
  [strangerKeeps.id]
);
const survivor = await prisma.product.findUniqueOrThrow({ where: { id: keep.id }, include: { releases: true, includedDlcs: true } });
check("the survivor gained the releases", survivor.releases.map((release) => release.id).sort(), [rGC.id, rWii.id].sort());
check("the survivor gained the DLC", survivor.includedDlcs.map((row) => row.id), [dlc.id]);
check("the merged product's images were deleted", deleted.flatMap((call) => call.paths).sort(), [`${mergeAway.id}/back.jpg`, `${mergeAway.id}/front.jpg`]);
check("deleted from the product-images bucket", [...new Set(deleted.map((call) => call.bucket))], ["product-images"]);

check("a USER can't delete", code(await mutate(creator, DELETE, { id: lettered.id! })), "FORBIDDEN");
check("a product with copies can't be deleted", code(await mutate(admin, DELETE, { id: keep.id })), "VALIDATION_ERROR");
await prisma.copy.deleteMany({ where: { productId: keep.id } });
check("a product on a buylist can't be deleted", code(await mutate(admin, DELETE, { id: keep.id })), "VALIDATION_ERROR");
check("the product is still there", (await prisma.product.findUnique({ where: { id: keep.id } }))?.id, keep.id);
await prisma.buylistItem.deleteMany({ where: { productId: keep.id } });

resetStorage([`${keep.id}/front.jpg`]);
await prisma.product.update({ where: { id: keep.id }, data: { frontImagePath: `${keep.id}/front.jpg` } });
check("an ADMIN deletes an unused product", code(await mutate(admin, DELETE, { id: keep.id })), "OK");
check("it is gone", await prisma.product.findUnique({ where: { id: keep.id } }), null);
check("its images were deleted", deleted.flatMap((call) => call.paths), [`${keep.id}/front.jpg`]);
check("an unknown id is NOT_FOUND", code(await mutate(admin, DELETE, { id: keep.id })), "NOT_FOUND");

console.log("Buylist");
{
  type Item = { id: string; priority: string; targetPrice: number | null; notes: string | null; product: { id: string } | null; release: { id: string } | null };
  type ListResult = { success: boolean; item: Item | null; copy: { id: string; purchasePrice: number | null; product: { id: string } } | null; error: { code: string; field: string | null } | null };
  const ITEM = "id priority targetPrice notes product { id } release { id }";
  const R = `success error { code field } item { ${ITEM} } copy { id purchasePrice product { id } }`;
  const ADD = `mutation($input: AddToBuylistInput!) { addToBuylist(input: $input) { ${R} } }`;
  const UPDATE_ITEM = `mutation($id: ID!, $input: UpdateBuylistItemInput!) { updateBuylistItem(id: $id, input: $input) { ${R} } }`;
  const REMOVE = `mutation($id: ID!) { removeFromBuylist(id: $id) { ${R} } }`;
  const PURCHASED = `mutation($id: ID!, $input: MarkAsPurchasedInput!) { markAsPurchased(id: $id, input: $input) { ${R} } }`;
  const call = async (user: typeof creator | null, source: string, variables: Record<string, unknown>) =>
    Object.values(await run<Record<string, ListResult>>(user, source, variables))[0];
  const verdict = (result: ListResult) => (result.success ? "OK" : result.error?.code);

  const wanted = await prisma.product.create({
    data: { name: "Wanted", platformId: gc.id, format: "DISC", region: "NORTH_AMERICA", releases: { connect: { id: rGC.id } } },
  });
  check("signed out is refused", verdict(await call(null, ADD, { input: { productId: wanted.id } })), "UNAUTHORIZED");
  check("neither product nor release is rejected", verdict(await call(creator, ADD, { input: {} })), "VALIDATION_ERROR");
  check("both product and release are rejected", verdict(await call(creator, ADD, { input: { productId: wanted.id, releaseId: rGC.id } })), "VALIDATION_ERROR");
  check("empty-string ids count as missing", verdict(await call(creator, ADD, { input: { productId: wanted.id, releaseId: "" } })), "OK");
  await prisma.buylistItem.deleteMany({ where: { userId: creator.id } });
  check("an unknown product is NOT_FOUND", verdict(await call(creator, ADD, { input: { productId: "nope" } })), "NOT_FOUND");
  check("an unknown release is NOT_FOUND", verdict(await call(creator, ADD, { input: { releaseId: "nope" } })), "NOT_FOUND");
  check("a negative target price is rejected", verdict(await call(creator, ADD, { input: { productId: wanted.id, targetPrice: -1 } })), "VALIDATION_ERROR");
  check("overlong notes are rejected", verdict(await call(creator, ADD, { input: { productId: wanted.id, notes: "x".repeat(2001) } })), "VALIDATION_ERROR");
  check("nothing was saved by the refusals", await prisma.buylistItem.count({ where: { userId: creator.id } }), 0);

  const byProduct = await call(creator, ADD, { input: { productId: wanted.id, priority: "HIGH", targetPrice: 30, notes: " gift " } });
  check(
    "a product item keeps priority, price and trimmed notes",
    [byProduct.item?.product?.id, byProduct.item?.release, byProduct.item?.priority, byProduct.item?.targetPrice, byProduct.item?.notes],
    [wanted.id, null, "HIGH", 30, "gift"]
  );
  const byRelease = await call(creator, ADD, { input: { releaseId: rWii.id } });
  check("a release item defaults to MEDIUM", [byRelease.item?.release?.id, byRelease.item?.product, byRelease.item?.priority], [rWii.id, null, "MEDIUM"]);
  const again = await call(creator, ADD, { input: { productId: wanted.id } });
  check("adding the same product twice is ALREADY_EXISTS", verdict(again), "ALREADY_EXISTS");
  check("adding the same release twice is ALREADY_EXISTS", verdict(await call(creator, ADD, { input: { releaseId: rWii.id } })), "ALREADY_EXISTS");
  check("a second user may want the same product", verdict(await call(stranger, ADD, { input: { productId: wanted.id } })), "OK");

  const mine = await run<{ myBuylist: Array<{ id: string }>; buylistStats: Record<string, number> }>(
    creator,
    `{ myBuylist { id } buylistStats { totalItems totalTargetCost highPriorityCount mediumPriorityCount lowPriorityCount productCount releaseCount } }`,
    {}
  );
  check("myBuylist lists only my items", mine.myBuylist.map((row) => row.id).sort(), [byProduct.item!.id, byRelease.item!.id].sort());
  check(
    "buylistStats counts them",
    mine.buylistStats,
    { totalItems: 2, totalTargetCost: 30, highPriorityCount: 1, mediumPriorityCount: 1, lowPriorityCount: 0, productCount: 1, releaseCount: 1 }
  );
  check(
    "priority order puts HIGH first",
    (await run<{ myBuylist: Array<{ id: string }> }>(creator, `{ myBuylist(orderBy: PRIORITY_DESC) { id } }`, {})).myBuylist.map((row) => row.id),
    [byProduct.item!.id, byRelease.item!.id]
  );
  check(
    "isInBuylist sees a release item",
    (await run<{ isInBuylist: boolean }>(creator, `{ isInBuylist(releaseId: "${rWii.id}") }`, {})).isInBuylist,
    true
  );
  const seenByStranger = await run<{ userBuylist: Array<{ id: string; notes: string | null }> }>(
    stranger,
    `query($id: ID!) { userBuylist(userId: $id) { id notes } }`,
    { id: creator.id }
  );
  check("another user sees the list without the notes", seenByStranger.userBuylist.map((row) => row.notes).sort(), [null, null]);
  check(
    "buylistItem is the owner's only",
    [
      (await run<{ buylistItem: unknown }>(stranger, `{ buylistItem(id: "${byProduct.item!.id}") { id } }`, {})).buylistItem,
      (await run<{ buylistItem: { id: string } }>(creator, `{ buylistItem(id: "${byProduct.item!.id}") { id } }`, {})).buylistItem?.id,
    ],
    [null, byProduct.item!.id]
  );

  check("another user can't update it", verdict(await call(stranger, UPDATE_ITEM, { id: byProduct.item!.id, input: { priority: "LOW" } })), "NOT_FOUND");
  check("another user can't remove it", verdict(await call(stranger, REMOVE, { id: byProduct.item!.id })), "NOT_FOUND");
  check("a negative price on update is rejected", verdict(await call(creator, UPDATE_ITEM, { id: byProduct.item!.id, input: { targetPrice: -5 } })), "VALIDATION_ERROR");
  const updated = await call(creator, UPDATE_ITEM, { id: byProduct.item!.id, input: { priority: "LOW", targetPrice: null, notes: "" } });
  check("update changes, clears and keeps fields", [updated.item?.priority, updated.item?.targetPrice, updated.item?.notes, updated.item?.product?.id], ["LOW", null, null, wanted.id]);

  check("markAsPurchased on a release item needs the product", verdict(await call(creator, PURCHASED, { id: byRelease.item!.id, input: {} })), "VALIDATION_ERROR");
  check("markAsPurchased refuses a product that doesn't hold the release", verdict(await call(creator, PURCHASED, { id: byRelease.item!.id, input: { productId: wanted.id } })), "VALIDATION_ERROR");
  check("another user can't mark it purchased", verdict(await call(stranger, PURCHASED, { id: byProduct.item!.id, input: {} })), "NOT_FOUND");
  const otherProduct = await prisma.product.create({
    data: { name: "Other variant", platformId: gc.id, format: "DISC", region: "NORTH_AMERICA", releases: { connect: { id: rGC.id } } },
  });
  const mismatch = await call(creator, PURCHASED, { id: byProduct.item!.id, input: { productId: otherProduct.id } });
  check("markAsPurchased refuses a different product than the item's", [mismatch.error?.code, mismatch.error?.field], ["VALIDATION_ERROR", "productId"]);
  await prisma.product.delete({ where: { id: otherProduct.id } });
  // Naming the item's own product is fine
  const bought = await call(creator, PURCHASED, { id: byProduct.item!.id, input: { productId: wanted.id, purchasePrice: 25 } });
  check("markAsPurchased makes a copy", [bought.success, bought.copy?.product.id, bought.copy?.purchasePrice], [true, wanted.id, 25]);
  check(
    "and takes the item off the buylist",
    [await prisma.buylistItem.count({ where: { id: byProduct.item!.id } }), await prisma.copy.count({ where: { userId: creator.id, productId: wanted.id } })],
    [0, 1]
  );
  check("removeFromBuylist removes my item", verdict(await call(creator, REMOVE, { id: byRelease.item!.id })), "OK");
  check("removing it again is NOT_FOUND", verdict(await call(creator, REMOVE, { id: byRelease.item!.id })), "NOT_FOUND");
  check("the other user's item stayed", await prisma.buylistItem.count({ where: { userId: stranger.id } }), 1);
  await prisma.copy.deleteMany({ where: { userId: creator.id } });
  await prisma.buylistItem.deleteMany({ where: { userId: stranger.id } });
}

console.log("DLC releases and lists");
{
  const sw = await prisma.platform.create({ data: { name: "Switch", slug: "switch" } });
  const goty = await prisma.edition.create({
    data: { gameId: game.id, name: "Game of the Year", slug: "goty", includedDlcs: { connect: { id: dlc.id } } },
  });
  const rGoty = await prisma.release.create({ data: { editionId: goty.id, platformId: wii.id } });
  const rSwitch = await prisma.release.create({ data: { editionId: edition.id, platformId: sw.id } });
  // Sold for the GameCube release, which its public list links to as well
  await prisma.dLC.update({ where: { id: dlc.id }, data: { releases: { connect: { id: rGC.id } } } });
  const publicList = await prisma.achievementSet.create({
    data: { gameId: game.id, dlcId: dlc.id, title: "Bonus trophies", releases: { connect: [{ id: rGC.id }, { id: rWii.id }] } },
  });
  // A private draft is the only thing linking the Switch release
  const draft = await prisma.achievementSet.create({
    data: { gameId: game.id, dlcId: dlc.id, title: "Bonus draft", type: "CUSTOM", createdByUserId: creator.id, releases: { connect: { id: rSwitch.id } } },
  });
  await prisma.achievementSet.create({ data: { gameId: game.id, title: "Main", releases: { connect: { id: rGC.id } } } });

  type Seen = { releases: { id: string }[]; achievementSets: { id: string }[] };
  const seen = async (user: typeof creator | null) => {
    const { dlc: row } = await run<{ dlc: Seen }>(user, `query($id: ID!) { dlc(id: $id) { releases { id } achievementSets { id } } }`, { id: dlc.id });
    return [row.releases.map((release) => release.id), row.achievementSets.map((set) => set.id)];
  };
  const publicView = [[rGC.id, rGoty.id, rWii.id], [publicList.id]];
  check("DLC.releases joins the direct link, the including Edition and a public list, once each, by platform then edition", await seen(null), publicView);
  const { dlc: sold } = await run<{ dlc: { soldForReleases: { id: string }[]; releases: { id: string }[] } }>(
    null,
    `query($id: ID!) { dlc(id: $id) { soldForReleases { id } releases { id } } }`,
    { id: dlc.id }
  );
  check("DLC.soldForReleases is the direct link alone while releases keeps all three", [sold.soldForReleases.map((r) => r.id), sold.releases.map((r) => r.id)], [[rGC.id], [rGC.id, rGoty.id, rWii.id]]);
  check("a stranger sees neither the draft nor the release only it links", await seen(stranger), publicView);
  const fullView = [[rGC.id, rSwitch.id, rGoty.id, rWii.id], [draft.id, publicList.id]];
  check("the draft's creator sees it and the release it links", await seen(creator), fullView);
  check("a TRUSTED user sees them too", await seen(trusted), fullView);
}

await finish();
