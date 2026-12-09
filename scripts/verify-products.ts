/**
 * Check products: createProduct, updateProduct permissions (and that it keeps
 * releases a run plays from a copy of the product), productByBarcode,
 * products(releaseId), Release.products, setProductImage (path rule, replaced
 * and stray files deleted), mergeProducts, deleteProduct. Storage calls are
 * swapped for recorders, so nothing talks to Supabase.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev \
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

const creator = await prisma.user.create({ data: { supabaseId: "prod-creator" } });
const stranger = await prisma.user.create({ data: { supabaseId: "prod-stranger" } });
const trusted = await prisma.user.create({ data: { supabaseId: "prod-trusted", role: UserRole.TRUSTED } });
const admin = await prisma.user.create({ data: { supabaseId: "prod-admin", role: UserRole.ADMIN } });

type Result = { success: boolean; id: string | null; error: { code: string; field: string | null } | null };
const RESULT = "success id error { code field }";
const CREATE = `mutation($input: CreateProductInput!) { createProduct(input: $input) { ${RESULT} } }`;
const UPDATE = `mutation($id: ID!, $input: UpdateProductInput!) { updateProduct(id: $id, input: $input) { ${RESULT} } }`;
const SET_IMAGE = `mutation($id: ID!, $side: ProductImageSide!, $path: String!) { setProductImage(productId: $id, side: $side, path: $path) { ${RESULT} } }`;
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
check("nothing was created by the failures", await prisma.product.count(), 0);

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

await finish();
