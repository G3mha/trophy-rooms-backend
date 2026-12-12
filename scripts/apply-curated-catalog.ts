/**
 * Apply scripts/data/curated-catalog.ts: special and Switch 2 editions,
 * covers, dates, platform moves, removals of releases that aren't releases,
 * DLC, and games the IGDB import lacks. Runs after import-platform-games.ts
 * and import-game-relations.ts. The data file says how each kind of entry is
 * matched; in short:
 *
 * - Games by slug, else IGDB id (the Game's own, else a Release's), else title.
 * - Relations (REMAKE_OF, BASED_ON) between two Games, made once.
 * - Editions by slug, else alias, else a Release with the entry's IGDB id on
 *   its platform; one found under another name is renamed, never duplicated,
 *   and "Standard" is always the default Edition.
 * - Releases by platform under the Edition, else by IGDB id and platform under
 *   another Edition of the Game, else under `moveFrom`; both are moved here.
 * - Compilations as Products (no creator) by name, platform, region, format and
 *   variant, holding their members' Releases. A compilation's pieces (IGDB
 *   games that are a member as the compilation holds it) fold into the member
 *   Game before the editions apply; the Products are built last. A Game the
 *   import made of the compilation itself is then removed, unless it has data.
 *
 * With --switch2-plan (import-platform-games.ts --plan-out), each
 * needs-edition-name row is named from the reviewed switch2Editions rows: an
 * "added" row is an Edition entry with one Switch 2 Release; a "skip" row adds
 * nothing. A row nobody reviewed is new IGDB data, not a failed entry: it's
 * reported "needs review" and written, in the reviewed sheet's columns with the
 * decision blank, to --switch2-review-out (default: switch-2-editions-to-review.csv
 * next to the plan), unless the Game already has a Switch 2 Release.
 *
 * Every entry is reported created, updated, removed, unchanged, absent (a
 * removal with nothing to remove), unmatched or needs review. A games entry
 * whose date or cover would go on another Edition's Release leaves it to that
 * Edition and needs review. Any unmatched entry makes the run exit non-zero;
 * the others still apply. A change to an Edition's
 * included DLC, a Release moved between Editions and a removal settle the
 * Releases' trophies (settleReleaseTrophies). The whole run is one
 * transaction; a dry run rolls it back, so it reports exactly what --apply
 * does. A second --apply changes nothing.
 *
 * Usage:
 *   npx tsx scripts/apply-curated-catalog.ts [--switch2-plan plan.csv [--switch2-review-out review.csv]] [--apply]
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DLCType, GameRelationKind, GameType, PrismaClient, ProductFormat, Region, type Prisma } from "@prisma/client";
import { fetchGamesByIds, getCoverUrl, igdb, type IgdbCandidateGame } from "../src/lib/igdb.js";
import { normalizeForSearch } from "../src/lib/normalize-search.js";
import { settleReleaseTrophies } from "../src/lib/trophies.js";
import { editionName, gameCredits, gameSlug, slugify } from "./lib/catalog-import.js";
import { dlcName, findOrCreateDlc } from "./lib/dlc.js";
import { readReviewSheet } from "./lib/review-sheet.js";
import { foldBlocker, foldInto, gamesWithData } from "./import-game-relations.js";
import type { CompilationMember, Cover, CuratedCatalog, CuratedCompilation, CuratedGame, CuratedRelease, GameRef, Switch2Edition } from "./data/curated-catalog.js";

// "needs review": a Switch 2 plan row nobody has reviewed yet, written to the review CSV, or a games entry's date or cover
// left out because another Edition holds the platform's Release; neither fails the run
export type Status = "created" | "updated" | "removed" | "unchanged" | "absent" | "unmatched" | "needs review";
export interface EntryResult {
  label: string;
  status: Status;
  detail?: string;
}
export interface ApplyOptions {
  apply?: boolean;
  switch2Plan?: string;
  // Where the unreviewed plan rows go; <plan file dir>/switch-2-editions-to-review.csv by default
  switch2ReviewOut?: string;
}

// The columns of the reviewed sheet scripts/data/curated-catalog.ts's switch2Editions came from
const REVIEW_COLUMNS = ["decision", "game", "family_slug", "family_date", "switch_2_release", "igdb_game", "edition_name", "switch_2_cover", "notes"] as const;
const csvCell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

type Tx = Prisma.TransactionClient;
type IgdbGame = { id: number; summary?: string; cover?: string; date?: string };
interface Context {
  tx: Tx;
  platformIds: Map<string, string>;
  igdbGames: Map<string, IgdbGame>;
  // Developer, publisher and genre by IGDB id, for the Games the entries may create
  credits: Map<number, ReturnType<typeof gameCredits>>;
}

// Storefronts, not platforms (seed-platforms.ts)
const STOREFRONTS: Record<string, string> = { steam: "pc", epic: "pc", gog: "pc" };
const platformSlug = (slug: string) => STOREFRONTS[slug] ?? slug;
const STANDARD = "standard";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IGDB_SLUG = /^[a-z0-9-]+$/;
const CREDIT_FIELDS = "involved_companies.company.name, involved_companies.developer, involved_companies.publisher, genres.name";
const day = (date: Date) => date.toISOString().slice(0, 10);
const utc = (date: string) => new Date(`${date}T00:00:00.000Z`);
const ROLLBACK = new Error("dry run");

/** What's wrong with the data, before anything is written: unknown platforms, bad dates, nameless editions, entries listed twice. */
export function validateCatalog(catalog: CuratedCatalog, platforms: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const once = (label: string) => {
    if (seen.has(label)) problems.push(`${label}: listed twice`);
    seen.add(label);
  };
  const platform = (label: string, slug: string) => {
    if (!platforms.has(platformSlug(slug))) problems.push(`${label}: unknown platform ${slug}`);
  };
  const date = (label: string, value: string | undefined) => {
    if (value !== undefined && !(DATE.test(value) && !Number.isNaN(utc(value).getTime()) && day(utc(value)) === value)) problems.push(`${label}: date ${value} isn't YYYY-MM-DD`);
  };
  const cover = (label: string, value: Cover | undefined) => {
    if (value && "igdbSlugs" in value && !value.igdbSlugs.every((slug) => IGDB_SLUG.test(slug))) problems.push(`${label}: bad IGDB slug`);
  };
  const releases = (label: string, list: CuratedRelease[] | undefined) => {
    for (const release of list ?? []) {
      platform(label, release.platform);
      date(label, release.date);
      cover(label, release.cover);
      for (const [region, value] of Object.entries(release.dates ?? {})) {
        if (!(region in Region)) problems.push(`${label}: unknown region ${region}`);
        date(label, value);
      }
    }
  };
  for (const merge of catalog.merges) {
    const label = `merge ${merge.game}`;
    once(label);
    if (merge.sources.length === 0 || merge.sources.includes(merge.target)) problems.push(`${label}: needs sources other than its target`);
    for (const slug of merge.sameReleases ?? []) platform(label, slug);
  }
  for (const entry of catalog.games) {
    const label = `game ${entry.game}`;
    releases(label, entry.releases);
    date(label, entry.firstReleaseDate);
    cover(label, entry.cover);
    if (entry.igdbSlug && !IGDB_SLUG.test(entry.igdbSlug)) problems.push(`${label}: bad IGDB slug`);
  }
  for (const relation of catalog.relations) once(`relation ${relation.game} ${relation.kind} ${relation.of.game}`);
  for (const entry of catalog.editions) {
    const label = `edition ${entry.game} / ${entry.name}`;
    once(label);
    if (!slugify(entry.name)) problems.push(`${label}: the name makes no slug`);
    releases(label, entry.releases);
    cover(label, entry.cover);
  }
  for (const fix of catalog.releaseFixes) {
    const label = fix.kind === "move" ? `move ${fix.game} ${fix.from} -> ${fix.to}` : `remove ${fix.game} / ${fix.platform}`;
    once(label);
    if (fix.kind === "move") {
      if (fix.igdbSlug && !IGDB_SLUG.test(fix.igdbSlug)) problems.push(`${label}: bad IGDB slug`);
      platform(label, fix.from);
      platform(label, fix.to);
      date(label, fix.date);
    } else {
      platform(label, fix.platform);
      if (fix.editions?.some((name) => !slugify(name))) problems.push(`${label}: an Edition name makes no slug`);
    }
  }
  for (const row of catalog.switch2Editions) {
    const label = `switch-2 ${row.game}`;
    once(label);
    date(label, row.date);
    if (row.decision === "added" && !slugify(row.name ?? "")) problems.push(`${label}: added without an edition name`);
  }
  for (const entry of catalog.compilations) {
    const label = `compilation ${entry.name}`;
    once(label);
    date(label, entry.date);
    cover(label, entry.igdbSlugs && { igdbSlugs: entry.igdbSlugs });
    if (entry.members.length === 0 || entry.products.length === 0) problems.push(`${label}: needs members and products`);
    const productKeys = new Set<string>();
    for (const product of entry.products) {
      platform(label, product.platform);
      if (product.releasesOn) platform(label, product.releasesOn);
      date(label, product.date);
      if (!(product.format in ProductFormat)) problems.push(`${label}: unknown format ${product.format}`);
      if (product.region && !(product.region in Region)) problems.push(`${label}: unknown region ${product.region}`);
      const key = [platformSlug(product.platform), product.region ?? Region.WORLDWIDE, product.format, product.variant ?? ""].join(" ");
      if (productKeys.has(key)) problems.push(`${label}: product ${key} listed twice`);
      productKeys.add(key);
    }
    const onPlatforms = new Set(entry.products.map((product) => platformSlug(product.platform)));
    for (const member of entry.members) {
      if (member.platform) platform(label, member.platform);
      if (member.platform && member.only) problems.push(`${label}: ${member.game} is an emulated original, not only inside it`);
      for (const slug of member.only ?? []) if (!onPlatforms.has(platformSlug(slug))) problems.push(`${label}: ${member.game} only on ${slug}, which no product is on`);
    }
  }
  return problems;
}

// IGDB's id, summary, cover and first release date per slug, in batches of 500
async function fetchIgdbGames(slugs: string[]): Promise<Map<string, IgdbGame>> {
  const found = new Map<string, IgdbGame>();
  for (let start = 0; start < slugs.length; start += 500) {
    const part = slugs.slice(start, start + 500);
    const rows = await igdb.request<Array<{ id: number; slug: string; summary?: string; cover?: { image_id: string }; first_release_date?: number }>>(
      "games",
      `fields id, slug, summary, cover.image_id, first_release_date;\nwhere slug = (${part.map((slug) => `"${slug}"`).join(",")});\nlimit ${part.length};`
    );
    for (const row of rows) {
      found.set(row.slug, {
        id: row.id,
        summary: row.summary?.trim() || undefined,
        cover: row.cover?.image_id ? getCoverUrl(row.cover.image_id, "cover_big") : undefined,
        date: row.first_release_date ? day(new Date(row.first_release_date * 1000)) : undefined,
      });
    }
  }
  return found;
}

/** What one entry did: a status from what it created, changed or couldn't find, and why. */
class Outcome {
  private created = false;
  private updated = false;
  private unlanded = false;
  private problems: string[] = [];
  readonly notes: string[] = [];
  readonly settle = new Set<string>();
  create(note: string) {
    this.created = true;
    this.notes.push(note);
  }
  update(note: string) {
    this.updated = true;
    this.notes.push(note);
  }
  // Curated data that didn't land and isn't a failure: the entry needs review, so it shows in the totals
  review(note: string) {
    this.unlanded = true;
    this.notes.push(note);
  }
  problem(note: string) {
    // Once: a compilation's missing cover would otherwise be listed per Release
    if (!this.problems.includes(note)) this.problems.push(note);
  }
  get failed() {
    return this.problems.length > 0;
  }
  result(label: string): EntryResult {
    const status: Status = this.problems.length ? "unmatched" : this.unlanded ? "needs review" : this.created ? "created" : this.updated ? "updated" : "unchanged";
    const detail = (this.problems.length ? this.problems : this.notes).join("; ");
    return detail ? { label, status, detail } : { label, status };
  }
}

// The Game with this IGDB id, else the one Game holding a Release with it
async function gameByIgdbId(tx: Tx, igdbId: number) {
  const own = await tx.game.findUnique({ where: { igdbId } });
  if (own) return own;
  const owners = await tx.game.findMany({ where: { editions: { some: { releases: { some: { igdbId } } } } }, take: 2 });
  return owners.length === 1 ? owners[0]! : null;
}

const holds = async (tx: Tx, game: { id: string; igdbId: number | null }, igdbId: number) =>
  game.igdbId === igdbId || (await tx.release.count({ where: { igdbId, edition: { gameId: game.id } } })) > 0;

async function findGame(tx: Tx, ref: GameRef) {
  const bySlug = await tx.game.findUnique({ where: { slug: ref.game } });
  if (ref.igdbId !== undefined) {
    // Old slugs with collision suffixes (3d-minigolf-1) followed import order, so in this
    // catalog the slug can be another game's: the IGDB id decides
    if (bySlug && (await holds(tx, bySlug, ref.igdbId))) return bySlug;
    return gameByIgdbId(tx, ref.igdbId);
  }
  if (bySlug) return bySlug;
  if (ref.title) {
    const titled = await tx.game.findMany({ where: { title: { equals: ref.title, mode: "insensitive" } }, take: 2 });
    if (titled.length === 1) return titled[0]!;
  }
  return null;
}
type Game = NonNullable<Awaited<ReturnType<typeof findGame>>>;

const editionsOf = (tx: Tx, gameId: string) =>
  tx.edition.findMany({
    where: { gameId },
    include: { includedDlcs: { select: { id: true } }, releases: { include: { releaseDates: true } } },
    orderBy: { createdAt: "asc" },
  });
type Edition = Awaited<ReturnType<typeof editionsOf>>[number];
type Release = Edition["releases"][number];

function coverUrl(ctx: Context, cover: Cover, out: Outcome): string | null {
  if ("url" in cover) return cover.url;
  const url = cover.igdbSlugs.map((slug) => ctx.igdbGames.get(slug)?.cover).find(Boolean);
  if (!url) out.problem(`no IGDB cover for ${cover.igdbSlugs.join(", ")}`);
  return url ?? null;
}

/**
 * A `date` without a region is the old catalog's one date: unless a ReleaseDate is already on
 * that day, it replaces them all with a WORLDWIDE row. A date with its region (`date` +
 * `region`, or `dates`) is only that region's row; the other regions stay as they are.
 */
async function setDate(tx: Tx, release: Release, curated: Pick<CuratedRelease, "date" | "region" | "dates">, out: Outcome, what: string) {
  if (curated.date && !curated.region && !release.releaseDates.some((row) => day(row.date) === curated.date)) {
    await tx.releaseDate.deleteMany({ where: { releaseId: release.id } });
    release.releaseDates = [await tx.releaseDate.create({ data: { releaseId: release.id, region: Region.WORLDWIDE, date: utc(curated.date) } })];
    out.update(`${what} dated ${curated.date}`);
  }
  const regional = { ...(curated.date && curated.region ? { [curated.region]: curated.date } : {}), ...curated.dates };
  for (const [region, date] of Object.entries(regional) as Array<[Region, string]>) {
    const row = release.releaseDates.find((existing) => existing.region === region);
    if (row && day(row.date) === date) continue;
    const saved = await tx.releaseDate.upsert({
      where: { releaseId_region: { releaseId: release.id, region } },
      create: { releaseId: release.id, region, date: utc(date) },
      update: { date: utc(date) },
    });
    release.releaseDates = [...release.releaseDates.filter((existing) => existing.region !== region), saved];
    out.update(`${what} dated ${date} in ${region}`);
  }
}

async function setCover(tx: Tx, release: Release, url: string | null, out: Outcome, what: string) {
  if (!url || release.coverUrl === url) return;
  await tx.release.update({ where: { id: release.id }, data: { coverUrl: url } });
  release.coverUrl = url;
  out.update(`${what} cover set`);
}

async function ensureDlc(tx: Tx, game: Game, name: string, type: DLCType, out: Outcome, description?: string) {
  const slug = slugify(dlcName(name, game.title));
  const existing = await tx.dLC.findUnique({ where: { gameId_slug: { gameId: game.id, slug } } });
  if (existing) return existing;
  out.create(`DLC ${dlcName(name, game.title)} created`);
  return findOrCreateDlc(tx, { gameId: game.id, gameTitle: game.title, name, type, description });
}

interface EditionSpec {
  name: string;
  aliases?: string[];
  description?: string;
  cover?: Cover;
  releases?: CuratedRelease[];
  includedDlcs?: string[];
  // A Release on the platform under any Edition will do (games entries: the old scripts added one only when the family had none)
  anyEdition?: boolean;
  // A games entry's IGDB id: its Release on a platform is the one with this id, under any Edition
  igdbId?: number;
  // The Game was found through a Release with igdbId, so its Standard Release on a platform is another IGDB entry's
  viaRelease?: boolean;
}

async function applyEdition(ctx: Context, game: Game, spec: EditionSpec, out: Outcome) {
  const { tx } = ctx;
  const editions = await editionsOf(tx, game.id);
  const slug = slugify(spec.name);
  const standard = slug === STANDARD;
  const releases = spec.releases ?? [];
  const platformId = (slug: string) => ctx.platformIds.get(platformSlug(slug))!;
  const defaultEdition = () => editions.find((edition) => edition.isDefault) ?? editions.find((edition) => edition.slug === STANDARD);

  let edition = standard ? defaultEdition() : editions.find((row) => row.slug === slug);
  if (!edition && !standard) {
    const aliases = new Set((spec.aliases ?? []).map(slugify));
    edition =
      editions.find((row) => !row.isDefault && aliases.has(row.slug)) ??
      editions.find(
        (row) =>
          !row.isDefault &&
          row.releases.some((release) =>
            releases.some((curated) => curated.igdbId !== undefined && curated.igdbId === release.igdbId && platformId(curated.platform) === release.platformId)
          )
      );
    if (edition) {
      await tx.edition.update({ where: { id: edition.id }, data: { name: spec.name, slug } });
      out.update(`Edition "${edition.name}" renamed`);
      Object.assign(edition, { name: spec.name, slug });
    }
  }
  // Releases this Edition lacks that another Game holds as this Edition would be made twice
  for (const curated of standard ? [] : releases) {
    const id = platformId(curated.platform);
    if (edition?.releases.some((row) => row.platformId === id)) continue;
    const rival = await rivalGame(tx, game, slug, id);
    if (rival) out.problem(`the import made ${rival} its own Game with a ${platformSlug(curated.platform)} Release; fold it into ${game.slug} first`);
    // The IGDB entry this Release is, kept by the import as another Game under any title
    const holder =
      curated.igdbId === undefined
        ? null
        : await tx.game.findFirst({ where: { id: { not: game.id }, editions: { some: { releases: { some: { igdbId: curated.igdbId, platformId: id } } } } } });
    if (holder) out.problem(`IGDB #${curated.igdbId} on ${platformSlug(curated.platform)} is a Release of ${holder.slug}; fold it into ${game.slug} first`);
  }
  if (out.failed) return;
  if (!edition) {
    if (releases.length === 0) return out.problem(`no ${spec.name} Edition`);
    const created = await tx.edition.create({
      data: { gameId: game.id, name: standard ? "Standard" : spec.name, slug, isDefault: standard, description: spec.description },
    });
    edition = { ...created, includedDlcs: [], releases: [] };
    editions.push(edition);
    out.create(`Edition ${edition.name} created`);
  }
  const target = edition;

  if (spec.description !== undefined && target.description !== spec.description) {
    await tx.edition.update({ where: { id: target.id }, data: { description: spec.description } });
    out.update("description set");
  }

  const editionCover = spec.cover ? coverUrl(ctx, spec.cover, out) : null;
  for (const curated of releases) {
    const what = `${platformSlug(curated.platform)} Release`;
    const id = platformId(curated.platform);
    const url = curated.cover ? coverUrl(ctx, curated.cover, out) : editionCover;
    const moveFrom =
      curated.moveFrom === undefined ? undefined : slugify(curated.moveFrom) === STANDARD ? defaultEdition() : editions.find((row) => row.slug === slugify(curated.moveFrom!));
    // A games entry's own Release is the one with its IGDB id, under any Edition
    const own =
      spec.anyEdition && spec.igdbId !== undefined ? editions.flatMap((row) => row.releases).find((row) => row.platformId === id && row.igdbId === spec.igdbId) : undefined;
    let release = own ?? (spec.viaRelease ? undefined : target.releases.find((row) => row.platformId === id));
    // Another IGDB entry's Release on the platform (a GOTY Edition's, or the original's) is left to that entry
    const other = !release && spec.anyEdition ? editions.find((row) => row.releases.some((r) => r.platformId === id)) : undefined;
    if (other) {
      if (curated.date || curated.dates || curated.cover) out.review(`${what} is under ${other.name} and isn't this entry's IGDB game; not dated`);
      continue;
    }
    const duplicate = release && moveFrom && moveFrom !== target ? moveFrom.releases.find((row) => row.platformId === id) : undefined;
    if (duplicate) {
      // The import made this Edition's Release and kept the one it was moved from: the same release twice
      const used = await usedBy(tx, duplicate.id);
      if (used.length > 0) {
        out.problem(`the ${what} under ${moveFrom!.name} duplicates this one and has ${used.join(", ")}`);
      } else {
        await tx.release.delete({ where: { id: duplicate.id } });
        moveFrom!.releases.splice(moveFrom!.releases.indexOf(duplicate), 1);
        out.settle.add(duplicate.id);
        out.update(`duplicate ${what} under ${moveFrom!.name} removed`);
      }
    }
    if (!release) {
      const others = editions.filter((row) => row !== target);
      const owner =
        (curated.igdbId !== undefined ? others.find((row) => row.releases.some((r) => r.igdbId === curated.igdbId && r.platformId === id)) : undefined) ??
        (moveFrom && moveFrom !== target && moveFrom.releases.some((r) => r.platformId === id) ? moveFrom : undefined);
      if (owner) {
        // An Edition has one Release per platform
        release = owner.releases.find((row) => row.platformId === id)!;
        await tx.release.update({ where: { id: release.id }, data: { editionId: target.id } });
        owner.releases.splice(owner.releases.indexOf(release), 1);
        target.releases.push(release);
        out.settle.add(release.id);
        out.update(`${what} moved from ${owner.name}`);
      } else {
        const created = await tx.release.create({
          data: {
            editionId: target.id,
            platformId: id,
            igdbId: curated.igdbId ?? null,
            coverUrl: url,
          },
          include: { releaseDates: true },
        });
        release = created;
        target.releases.push(created);
        out.create(`${what} created`);
      }
    }
    if (curated.igdbId !== undefined && release.igdbId === null) {
      // Made before the entry named its IGDB entry (an expanded game no import makes): the restore finds it by this id
      await tx.release.update({ where: { id: release.id }, data: { igdbId: curated.igdbId } });
      release.igdbId = curated.igdbId;
      out.update(`${what} IGDB id set`);
    }
    await setDate(tx, release, curated, out, what);
    await setCover(tx, release, url, out, what);
  }
  if (releases.length === 0 && editionCover) {
    for (const release of target.releases) await setCover(tx, release, editionCover, out, "Release");
  }

  let dlcChanged = false;
  for (const name of spec.includedDlcs ?? []) {
    const dlc = await ensureDlc(tx, game, name, DLCType.DLC, out);
    if (target.includedDlcs.some((row) => row.id === dlc.id)) continue;
    await tx.edition.update({ where: { id: target.id }, data: { includedDlcs: { connect: { id: dlc.id } } } });
    target.includedDlcs.push({ id: dlc.id });
    out.update(`includes ${dlc.name}`);
    dlcChanged = true;
  }
  if (dlcChanged) for (const release of target.releases) out.settle.add(release.id);
}

/** A games entry: the Game found (fields set, releases made sure of) or created from its title and releases. */
async function applyGame(ctx: Context, entry: CuratedGame, out: Outcome) {
  const { tx } = ctx;
  const fromIgdb = entry.igdbSlug ? ctx.igdbGames.get(entry.igdbSlug) : undefined;
  const igdbId = entry.igdbId ?? fromIgdb?.id;
  let game = await findGame(tx, { ...entry, igdbId });
  const cover = entry.cover ? coverUrl(ctx, entry.cover, out) : null;
  let releases = entry.releases;
  if (!game) {
    if (!entry.title || !entry.releases?.length) return out.problem("not in the catalog, and a title and a release are needed to create it");
    const first = entry.firstReleaseDate ?? entry.releases.map((release) => release.date).filter((date): date is string => !!date).sort()[0];
    // The global rule: IGDB's slug without its UUID, -1, -2 while taken
    const igdbGame = { id: igdbId ?? 0, slug: entry.igdbSlug ?? entry.game };
    const base = gameSlug(igdbGame, entry.title, new Set());
    const taken = new Set((await tx.game.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((row) => row.slug));
    game = await tx.game.create({
      data: {
        title: entry.title,
        slug: gameSlug(igdbGame, entry.title, taken),
        searchTitle: normalizeForSearch(entry.title),
        igdbId: igdbId ?? null,
        description: entry.description ?? fromIgdb?.summary ?? null,
        coverUrl: cover ?? fromIgdb?.cover ?? null,
        firstReleaseDate: first ? utc(first) : null,
        ...(igdbId !== undefined ? ctx.credits.get(igdbId) : undefined),
        type: GameType.BASE_GAME,
        editions: { create: { name: "Standard", slug: STANDARD, isDefault: true } },
      },
    });
    out.create(`Game ${game.slug} created`);
    // Its Releases carry the entry's IGDB id, so the Game is still found after import-game-relations.ts folds it into its original
    if (igdbId !== undefined) releases = entry.releases.map((release) => ({ ...release, igdbId: release.igdbId ?? igdbId }));
  } else {
    const data: Prisma.GameUpdateInput = {};
    if (entry.firstReleaseDate && (game.firstReleaseDate && day(game.firstReleaseDate)) !== entry.firstReleaseDate) data.firstReleaseDate = utc(entry.firstReleaseDate);
    if (entry.description !== undefined && game.description !== entry.description) data.description = entry.description;
    if (cover && game.coverUrl !== cover) data.coverUrl = cover;
    // R36: IGDB's name for the Game isn't the one it's known by (Final Fantasy VI, which IGDB calls Final Fantasy III)
    if (entry.retitle && entry.title && game.title !== entry.title) Object.assign(data, { title: entry.title, searchTitle: normalizeForSearch(entry.title) });
    if (entry.retitle && game.slug !== entry.game && !(await tx.game.findUnique({ where: { slug: entry.game } }))) data.slug = entry.game;
    if (Object.keys(data).length > 0) {
      game = await tx.game.update({ where: { id: game.id }, data });
      out.update(`set ${Object.keys(data).join(", ")}`);
    }
  }
  if (releases?.length) {
    const viaRelease = igdbId !== undefined && game.igdbId !== igdbId;
    await applyEdition(ctx, game, { name: "Standard", releases, anyEdition: true, igdbId, viaRelease }, out);
  }
}

// A Game the import kept apart that is this Edition of `game` ("Mario Kart 8 Deluxe" for
// Mario Kart 8's Deluxe), with a Release on the platform
async function rivalGame(tx: Tx, game: Game, editionSlug: string, platformId: string) {
  const candidates = await tx.game.findMany({
    where: { id: { not: game.id }, title: { startsWith: game.title, mode: "insensitive" }, editions: { some: { releases: { some: { platformId } } } } },
    select: { slug: true, title: true },
  });
  return candidates.find((candidate) => slugify(editionName(candidate.title, game.title)) === editionSlug)?.slug;
}

// Anything that uses a Release, which a move or removal would change or lose
async function usedBy(tx: Tx, releaseId: string): Promise<string[]> {
  const { _count } = await tx.release.findUniqueOrThrow({
    where: { id: releaseId },
    select: { _count: { select: { runs: true, products: true, trophies: true, buylistItems: true, achievementSets: true } } },
  });
  return Object.entries(_count)
    .filter(([, n]) => n > 0)
    .map(([what, n]) => `${n} ${what}`);
}

async function releasesOn(tx: Tx, gameId: string, platformId: string) {
  return tx.release.findMany({ where: { platformId, edition: { gameId } }, include: { releaseDates: true, edition: true } });
}

/**
 * Folds the Games of these IGDB ids into `original` the way import-game-relations.ts folds a port, under the Edition
 * `edition` names for each (Standard for ""). A source folded already or never made a Game is skipped and a remake is
 * kept apart; a Release of a Game outside `ids`, or a fold Task 5's checks block, is a problem. True when anything was folded
 * or kept apart.
 */
async function foldGames(tx: Tx, original: Game, ids: number[], edition: (source: Game) => string, out: Outcome, sameReleases: Array<{ id: string; slug: string }> = []) {
  let touched = false;
  for (const id of ids) {
    const source = await tx.game.findUnique({ where: { igdbId: id } });
    if (!source || source.id === original.id) {
      // Folded already or never made a Game: absent. A Release of a third Game isn't, unless that Game is another of
      // these sources, which takes the Release with it whatever the order (R35)
      const owner = source ? null : await gameByIgdbId(tx, id);
      if (owner && owner.id !== original.id && !(owner.igdbId !== null && ids.includes(owner.igdbId))) out.problem(`IGDB #${id} is a Release of ${owner.slug}`);
      continue;
    }
    // import-game-relations.ts linked it from IGDB's remakes: a remake is its own Game
    const remake = await tx.gameRelation.count({
      where: { kind: GameRelationKind.REMAKE_OF, OR: [{ fromGameId: source.id, toGameId: original.id }, { fromGameId: original.id, toGameId: source.id }] },
    });
    if (remake > 0) {
      out.notes.push(`IGDB #${id} (${source.slug}): remake, kept apart`);
      touched = true;
      continue;
    }
    const name = edition(source);
    const editions = await editionsOf(tx, original.id);
    const kept = (name ? editions.find((row) => row.slug === slugify(name)) : editions.find((row) => row.isDefault))?.releases ?? [];
    // The target's own Release, which IGDB lists under the source too: the source's copy goes, unless something uses it
    for (const platform of sameReleases) {
      if (!kept.some((row) => row.platformId === platform.id)) continue;
      for (const copy of await tx.release.findMany({ where: { platformId: platform.id, edition: { gameId: source.id } } })) {
        if ((await usedBy(tx, copy.id)).length > 0) continue;
        await tx.release.delete({ where: { id: copy.id } });
        out.update(`duplicate ${platform.slug} Release of ${source.slug} removed`);
      }
    }
    const fold = {
      source: { ...source, first: source.firstReleaseDate },
      original: { ...original, first: original.firstReleaseDate },
      name,
      target: name ? editions.find((row) => row.slug === slugify(name)) : editions.find((row) => row.isDefault),
      moving: await tx.release.findMany({ where: { edition: { gameId: source.id } }, select: { id: true, platformId: true, coverUrl: true } }),
      hasData: (await gamesWithData(tx, [source.id])).size > 0,
    };
    const blocker = foldBlocker(fold);
    if (blocker) {
      out.problem(`IGDB #${id} (${source.slug}): ${blocker}`);
      continue;
    }
    await foldInto(tx, fold);
    for (const release of fold.moving) out.settle.add(release.id);
    out.update(`folded ${source.slug} (${name || "Standard"})`);
    touched = true;
  }
  return touched;
}

// A member's Release a Product holds: under its Edition on the Product's platform (made there when missing,
// R24), or the emulated original on its own platform (R24a). With no Edition named, the one Release another Edition
// has there will do, as for games entries. Null after reporting why there's none.
async function memberRelease(ctx: Context, game: Game, member: CompilationMember, platform: string, made: { date?: string; region?: Region; cover?: Cover }, out: Outcome) {
  const { tx } = ctx;
  const platformId = ctx.platformIds.get(platform)!;
  const editions = await editionsOf(tx, game.id);
  const named = member.edition && slugify(member.edition) !== STANDARD ? member.edition : undefined;
  let edition = named ? editions.find((row) => row.slug === slugify(named)) : editions.find((row) => row.isDefault);
  const found = edition?.releases.find((row) => row.platformId === platformId);
  if (found) return found;
  const elsewhere = named ? [] : editions.flatMap((row) => row.releases).filter((row) => row.platformId === platformId);
  if (elsewhere.length > 1) return void out.problem(`${elsewhere.length} ${platform} Releases of ${game.slug}; name the Edition`);
  if (elsewhere.length === 1) return elsewhere[0]!;
  if (member.platform) return void out.problem(`no ${platform} Release of ${game.slug}`);
  // A piece the fold couldn't take still holds this Release: making it here would be a second copy
  const holder = member.pieces?.length
    ? await tx.release.findFirst({ where: { igdbId: { in: member.pieces }, platformId, edition: { gameId: { not: game.id } } }, include: { edition: { include: { game: true } } } })
    : null;
  if (holder) return void out.problem(`IGDB #${holder.igdbId} on ${platform} is a Release of ${holder.edition.game.slug}; fold it into ${game.slug} first`);
  const url = made.cover ? coverUrl(ctx, made.cover, out) : null;
  if (made.cover && !url) return null;
  edition ??= { ...(await tx.edition.create({ data: { gameId: game.id, name: named!, slug: slugify(named!) } })), includedDlcs: [], releases: [] };
  const release = await tx.release.create({ data: { editionId: edition.id, platformId, coverUrl: url }, include: { releaseDates: true } });
  out.create(`${game.slug} ${platform} Release created`);
  await setDate(tx, release, made, out, `${game.slug} ${platform} Release`);
  return release;
}

/** A compilation's Products, built or brought in line with the entry, then the Game the import made of it removed (R25). */
async function applyCompilation(ctx: Context, entry: CuratedCompilation, out: Outcome) {
  const { tx } = ctx;
  const igdbGame = entry.igdbSlugs?.map((slug) => ctx.igdbGames.get(slug)).find(Boolean);
  const cover: Cover | undefined = entry.igdbSlugs && { igdbSlugs: entry.igdbSlugs };
  const games: Game[] = [];
  for (const member of entry.members) {
    const game = await findGame(tx, member);
    if (game) games.push(game);
    else out.problem(`no such game: ${member.game}`);
  }
  if (out.failed) return;
  const dlcIds: string[] = [];
  for (const [index, member] of entry.members.entries()) {
    for (const name of member.dlcs ?? []) dlcIds.push((await ensureDlc(tx, games[index]!, name, DLCType.DLC, out)).id);
  }

  let built = true;
  for (const product of entry.products) {
    const platform = platformSlug(product.platform);
    const platformId = ctx.platformIds.get(platform)!;
    const region = product.region ?? Region.WORLDWIDE;
    const date = product.date ?? entry.date ?? igdbGame?.date;
    // A Release's date for this Product: that region's only, unless the Product is sold worldwide
    const made = { date, region: region === Region.WORLDWIDE ? undefined : region, cover };
    const releaseIds = new Set<string>();
    let complete = true;
    for (const [index, member] of entry.members.entries()) {
      const game = games[index]!;
      const releasePlatform = platformSlug(member.platform ?? product.releasesOn ?? product.platform);
      const release = await memberRelease(ctx, game, member, releasePlatform, made, out);
      if (!release) {
        complete = false;
        continue;
      }
      if (member.only?.map(platformSlug).includes(platform)) {
        await setDate(tx, release, made, out, `${game.slug} ${releasePlatform} Release`);
        await setCover(tx, release, cover ? coverUrl(ctx, cover, out) : null, out, `${game.slug} ${releasePlatform} Release`);
      }
      releaseIds.add(release.id);
    }
    // A Product missing a member isn't the compilation
    if (!complete) {
      built = false;
      continue;
    }

    const what = `${platform} ${region} Product`;
    const key = { name: entry.name, platformId, region, format: product.format, variant: product.variant ?? null, createdByUserId: null };
    const existing = await tx.product.findFirst({ where: key, include: { releases: { select: { id: true } }, includedDlcs: { select: { id: true } } } });
    if (!existing) {
      await tx.product.create({
        data: {
          ...key,
          storefront: product.storefront ?? null,
          releaseDate: date ? utc(date) : null,
          releases: { connect: [...releaseIds].map((id) => ({ id })) },
          includedDlcs: { connect: dlcIds.map((id) => ({ id })) },
        },
      });
      out.create(`${what} created`);
      continue;
    }
    const data: Prisma.ProductUncheckedUpdateInput = {};
    if (existing.storefront !== (product.storefront ?? null)) data.storefront = product.storefront ?? null;
    if (date && (existing.releaseDate && day(existing.releaseDate)) !== date) data.releaseDate = utc(date);
    const held = new Set(existing.releases.map((release) => release.id));
    const link = [...releaseIds].filter((id) => !held.has(id));
    const stale = [...held].filter((id) => !releaseIds.has(id));
    // A Run's copy must be a Copy of a Product holding the Run's Release: those stay linked
    const played = new Set(
      stale.length === 0
        ? []
        : (await tx.run.findMany({ where: { releaseId: { in: stale }, copy: { productId: existing.id } }, select: { releaseId: true } })).map((run) => run.releaseId)
    );
    if (played.size > 0) out.problem(`${what}: ${played.size} Release${played.size > 1 ? "s" : ""} it no longer names has runs from its copies; not unlinked`);
    const unlink = stale.filter((id) => !played.has(id));
    if (link.length || unlink.length) data.releases = { connect: link.map((id) => ({ id })), disconnect: unlink.map((id) => ({ id })) };
    const missingDlcs = dlcIds.filter((id) => !existing.includedDlcs.some((dlc) => dlc.id === id));
    if (missingDlcs.length) data.includedDlcs = { connect: missingDlcs.map((id) => ({ id })) };
    if (Object.keys(data).length === 0) continue;
    await tx.product.update({ where: { id: existing.id }, data });
    out.update(`${what}: ${[...Object.keys(data).filter((field) => field !== "releases"), ...(link.length ? [`${link.length} linked`] : []), ...(unlink.length ? [`${unlink.length} unlinked`] : [])].join(", ")}`);
  }

  // A guessed slug IGDB doesn't know would otherwise go unnoticed wherever no cover is needed
  if (entry.igdbSlugs && !igdbGame) return out.problem(`no IGDB game for ${entry.igdbSlugs.join(", ")}`);
  // A compilation is a Product, not a Game: one the import made of it goes once the Products are there, unless
  // someone uses it
  const imported = built && igdbGame && (await tx.game.findUnique({ where: { igdbId: igdbGame.id } }));
  if (!imported) return;
  if (games.some((game) => game.id === imported.id)) return out.problem(`IGDB #${igdbGame.id} is the member ${imported.slug}, not the compilation`);
  if ((await gamesWithData(tx, [imported.id])).size > 0) return out.problem(`the import made ${imported.slug} of this compilation, and it has user or catalog data`);
  await tx.game.delete({ where: { id: imported.id } });
  out.update(`compilation game ${imported.slug} removed`);
}

/** Applies the curated catalog. Returns each entry's status and the counts; `failed` when any entry is unmatched. */
export async function applyCuratedCatalog(db: PrismaClient, catalog: CuratedCatalog, options: ApplyOptions = {}, log: (line: string) => void = () => {}) {
  const platforms = await db.platform.findMany({ select: { id: true, slug: true } });
  const problems = validateCatalog(catalog, new Set(platforms.map((row) => row.slug)));
  if (problems.length > 0) throw new Error(`The curated data has problems, nothing was applied:\n  ${problems.join("\n  ")}`);
  const plan = options.switch2Plan
    ? readReviewSheet(options.switch2Plan, ["platform", "action", "game", "family_slug", "family_date", "switch_2_release", "igdb_game", "notes"], []).filter(
        (row) => row.values.action === "needs-edition-name"
      )
    : [];
  const toReview: Array<(typeof plan)[number]["values"]> = [];

  const coverSlugs = (cover?: Cover) => (cover && "igdbSlugs" in cover ? cover.igdbSlugs : []);
  const releaseSlugs = (releases?: CuratedRelease[]) => (releases ?? []).flatMap((release) => coverSlugs(release.cover));
  const slugs = new Set([
    ...catalog.games.flatMap((entry) => [...(entry.igdbSlug ? [entry.igdbSlug] : []), ...coverSlugs(entry.cover), ...releaseSlugs(entry.releases)]),
    ...catalog.editions.flatMap((entry) => [...coverSlugs(entry.cover), ...releaseSlugs(entry.releases)]),
    ...catalog.compilations.flatMap((entry) => entry.igdbSlugs ?? []),
  ]);
  const igdbGames = slugs.size > 0 ? await fetchIgdbGames([...slugs].sort()) : new Map<string, IgdbGame>();
  // Credits as the platform import fills them, fetched up front so the transaction waits on no network call
  const creditIds = [
    ...catalog.games.map((entry) => entry.igdbId ?? (entry.igdbSlug ? igdbGames.get(entry.igdbSlug)?.id : undefined)),
    ...catalog.releaseFixes.map((fix) => (fix.kind === "move" ? fix.igdbId : undefined)),
  ].filter((id): id is number => id !== undefined);
  const credits = new Map((await fetchGamesByIds<IgdbCandidateGame>([...new Set(creditIds)], CREDIT_FIELDS)).map((row) => [row.id, gameCredits(row)]));

  const entries: EntryResult[] = [];
  const run = async (tx: Tx) => {
    const ctx: Context = { tx, platformIds: new Map(platforms.map((row) => [row.slug, row.id])), igdbGames, credits };
    const record = async (label: string, work: (out: Outcome) => Promise<EntryResult | void>) => {
      const out = new Outcome();
      const result = (await work(out)) ?? out.result(label);
      for (const releaseId of out.settle) await settleReleaseTrophies(tx, releaseId);
      entries.push(result);
      if (result.status !== "unchanged" || result.detail) log(`  ${result.status.padEnd(9)} ${label}${result.detail ? `: ${result.detail}` : ""}`);
    };

    // First, so the entries below find the folded Games
    log("\nMerges");
    for (const merge of catalog.merges) {
      await record(`merge ${merge.game}`, async (out) => {
        const original = await gameByIgdbId(tx, merge.target);
        if (!original) return out.problem(`no Game for IGDB #${merge.target}`);
        // Task 5's rule for a port: Standard when the titles match, else the name past the target's
        const sameReleases = (merge.sameReleases ?? []).map((slug) => ({ slug, id: ctx.platformIds.get(platformSlug(slug))! }));
        const touched = await foldGames(tx, original, merge.sources, (source) => editionName(source.title, original.title), out, sameReleases);
        if (!touched && !out.failed) return { label: `merge ${merge.game}`, status: "absent" };
      });
    }

    log("\nGames");
    for (const entry of catalog.games) await record(`game ${entry.game}`, (out) => applyGame(ctx, entry, out));

    log("\nRelations");
    for (const relation of catalog.relations) {
      await record(`relation ${relation.game} ${relation.kind} ${relation.of.game}`, async (out) => {
        const [from, to] = await Promise.all([findGame(tx, relation), findGame(tx, relation.of)]);
        if (!from || !to) return out.problem(`no such game: ${[!from && relation.game, !to && relation.of.game].filter(Boolean).join(", ")}`);
        if (from.id === to.id) return out.problem(`${relation.game} and ${relation.of.game} are one Game`);
        const link = { fromGameId: from.id, toGameId: to.id, kind: GameRelationKind[relation.kind] };
        if (await tx.gameRelation.findUnique({ where: { fromGameId_toGameId_kind: link } })) return;
        await tx.gameRelation.create({ data: link });
        out.create(`${from.slug} ${relation.kind} ${to.slug}`);
      });
    }

    log("\nDLC");
    for (const entry of catalog.dlcs) {
      await record(`dlc ${entry.game} / ${entry.name}`, async (out) => {
        const game = await findGame(tx, entry);
        if (!game) return out.problem("no such game");
        await ensureDlc(tx, game, entry.name, entry.type, out, entry.description);
      });
    }

    // Before the editions, which may name an Edition a piece folds into
    log("\nCompilation pieces");
    for (const entry of catalog.compilations) {
      if (!entry.members.some((member) => member.pieces?.length)) continue;
      await record(`pieces ${entry.name}`, async (out) => {
        let touched = false;
        for (const member of entry.members) {
          if (!member.pieces?.length) continue;
          const game = await findGame(tx, member);
          if (!game) {
            out.problem(`no such game: ${member.game}`);
            continue;
          }
          touched = (await foldGames(tx, game, member.pieces, () => member.edition ?? "", out)) || touched;
        }
        return !touched && !out.failed ? { label: `pieces ${entry.name}`, status: "absent" } : undefined;
      });
    }

    log("\nEditions");
    for (const entry of catalog.editions) {
      await record(`edition ${entry.game} / ${entry.name}`, async (out) => {
        const game = await findGame(tx, entry);
        if (!game) return out.problem("no such game");
        await applyEdition(ctx, game, entry, out);
      });
    }

    log("\nRelease fixes");
    for (const fix of catalog.releaseFixes) {
      if (fix.kind === "move") {
        await record(`move ${fix.game} ${fix.from} -> ${fix.to}`, async (out) => {
          // The import drops a release IGDB has undated, so the moved one may be on neither platform
          const target: CuratedRelease = { platform: fix.to, igdbId: fix.igdbId, date: fix.date };
          const game = await findGame(tx, fix);
          if (!game) return applyGame(ctx, { game: fix.game, igdbId: fix.igdbId, igdbSlug: fix.igdbSlug, title: fix.title, releases: [target] }, out);
          const [from, to] = await Promise.all([fix.from, fix.to].map((slug) => releasesOn(tx, game.id, ctx.platformIds.get(platformSlug(slug))!)));
          if (from!.length === 0) {
            if (to!.length === 0) return applyEdition(ctx, game, { name: "Standard", releases: [target] }, out);
            if (to!.length > 1) return out.problem(`${to!.length} Releases on ${fix.to}`);
            return setDate(tx, to![0]!, fix, out, `${fix.to} Release`);
          }
          const release = from![0]!;
          if (from!.length > 1 || to!.some((row) => row.editionId === release.editionId)) return out.problem(`Releases on both ${fix.from} and ${fix.to}`);
          const used = await usedBy(tx, release.id);
          if (used.length > 0) return out.problem(`the ${fix.from} Release has ${used.join(", ")}`);
          await tx.release.update({ where: { id: release.id }, data: { platformId: ctx.platformIds.get(platformSlug(fix.to))! } });
          out.update(`moved to ${fix.to}`);
          await setDate(tx, release, fix, out, `${fix.to} Release`);
        });
      } else {
        await record(`remove ${fix.game} / ${fix.platform}`, async (out) => {
          const game = await findGame(tx, fix);
          const scope = fix.editions && new Set(fix.editions.map(slugify));
          const doomed = (game ? await releasesOn(tx, game.id, ctx.platformIds.get(platformSlug(fix.platform))!) : []).filter(
            (release) => !scope || scope.has(release.edition.isDefault ? STANDARD : release.edition.slug)
          );
          // Not failing: the Release isn't there to remove. The log says when the Game wasn't found either, in case its slug changed
          if (doomed.length === 0) return { label: `remove ${fix.game} / ${fix.platform}`, status: "absent", ...(game ? {} : { detail: "no such game" }) };
          let blocked = false;
          for (const release of doomed) {
            const used = await usedBy(tx, release.id);
            if (used.length > 0) out.problem(`the Release under ${release.edition.name} has ${used.join(", ")}`);
            blocked ||= used.length > 0;
          }
          if (blocked) return;
          for (const release of doomed) {
            await tx.release.delete({ where: { id: release.id } });
            out.settle.add(release.id);
            // An Edition that only had this Release goes with it
            if (!release.edition.isDefault && (await tx.release.count({ where: { editionId: release.editionId } })) === 0) {
              await tx.edition.delete({ where: { id: release.editionId } });
            }
          }
          return { label: `remove ${fix.game} / ${fix.platform}`, status: "removed", detail: `${doomed.length} Release${doomed.length > 1 ? "s" : ""}` };
        });
      }
    }

    if (options.switch2Plan) log(`\nSwitch 2 plan (${plan.length} rows to name)`);
    const switch2 = ctx.platformIds.get("switch-2")!;
    const named = new Set<Switch2Edition>();
    for (const { values } of plan) {
      await record(`switch-2 ${values.family_slug}`, async (out) => {
        const igdbId = Number(/#(\d+)/.exec(values.igdb_game)?.[1]) || undefined;
        // The plan's slug is this catalog's
        const game = await findGame(tx, { game: values.family_slug });
        // A reviewed row by IGDB id, else by slug if the Game holds its IGDB id: an old slug can be another game's now
        const bySlug = catalog.switch2Editions.find((row) => row.game === values.family_slug);
        const reviewed =
          (igdbId !== undefined ? catalog.switch2Editions.find((row) => row.igdbId === igdbId) : undefined) ??
          (bySlug && (bySlug.igdbId === undefined || (game && (await holds(tx, game, bySlug.igdbId)))) ? bySlug : undefined);
        if (reviewed) named.add(reviewed);
        const editions = game ? await editionsOf(tx, game.id) : [];
        const holder = editions.find((edition) => edition.releases.some((release) => release.platformId === switch2));
        if (!reviewed) {
          // New IGDB data, not a curated entry: listed for review, unless the Game already has its Switch 2 Release
          if (holder) return;
          toReview.push(values);
          return { label: `switch-2 ${values.family_slug}`, status: "needs review", detail: "no reviewed row; listed for review" };
        }
        if (!game) return out.problem("no such game");
        if (reviewed.decision === "skip") return;
        // A Switch 2 Release the import already made is the one being named
        const onlySwitch2 = holder && !holder.isDefault && holder.releases.every((release) => release.platformId === switch2);
        await applyEdition(
          ctx,
          game,
          {
            name: reviewed.name!,
            aliases: onlySwitch2 ? [holder.name] : undefined,
            releases: [
              {
                platform: "switch-2",
                igdbId: reviewed.igdbId,
                date: reviewed.date,
                cover: reviewed.cover ? { url: reviewed.cover } : undefined,
                moveFrom: holder?.isDefault ? "Standard" : holder?.name,
              },
            ],
          },
          out
        );
      });
    }
    // Reviewed rows no plan row names would otherwise never apply
    if (!options.switch2Plan) log("\nNo --switch2-plan: the reviewed Switch 2 rows can't be applied");
    for (const row of catalog.switch2Editions) {
      if (row.decision !== "added" || named.has(row)) continue;
      await record(`switch-2 ${row.game}`, async (out) => {
        // Named on an earlier run, or made by the import: the plan only lists Switch 2 games without a Release. That Release
        // carries the row's IGDB id, or a version child's (R42), under the row's Edition
        if (row.igdbId !== undefined && (await tx.release.count({ where: { igdbId: row.igdbId, platformId: switch2 } })) > 0) return;
        const game = await findGame(tx, row);
        const edition = game && (await editionsOf(tx, game.id)).find((e) => (slugify(row.name!) === STANDARD ? e.isDefault : e.slug === slugify(row.name!)));
        if (edition?.releases.some((release) => release.platformId === switch2)) return;
        out.problem(options.switch2Plan ? "not in the Switch 2 plan" : "no --switch2-plan given");
      });
    }

    // Last, so every member Release the entries above make or name is there
    log("\nCompilations");
    for (const entry of catalog.compilations) await record(`compilation ${entry.name}`, (out) => applyCompilation(ctx, entry, out));
    if (!options.apply) throw ROLLBACK;
  };
  await db.$transaction(run, { timeout: 1_800_000, maxWait: 60_000 }).catch((error) => {
    if (error !== ROLLBACK) throw error;
  });

  // Written in a dry run too: it's for a person, not the database
  const switch2ReviewOut = options.switch2Plan ? (options.switch2ReviewOut ?? join(dirname(options.switch2Plan), "switch-2-editions-to-review.csv")) : undefined;
  if (switch2ReviewOut) {
    const rows = toReview.map((values) => REVIEW_COLUMNS.map((column) => csvCell(column in values ? values[column as keyof typeof values] : "")).join(","));
    writeFileSync(switch2ReviewOut, `${[REVIEW_COLUMNS.join(","), ...rows].join("\n")}\n`);
    log(`\nSwitch 2 rows needing review: ${toReview.length}, written to ${switch2ReviewOut}`);
  }

  const counts = Object.fromEntries(
    (["created", "updated", "removed", "unchanged", "absent", "unmatched", "needs review"] as const).map((status) => [status, entries.filter((entry) => entry.status === status).length])
  ) as Record<Status, number>;
  return { entries, counts, failed: counts.unmatched > 0, switch2ReviewOut };
}

function parseArgs(args: string[]): ApplyOptions {
  const options: ApplyOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--apply") options.apply = true;
    else if (arg === "--switch2-plan") {
      const value = args[++i];
      if (value === undefined) throw new Error("--switch2-plan needs a file");
      options.switch2Plan = value.trim();
    } else if (arg === "--switch2-review-out") {
      const value = args[++i];
      if (value === undefined) throw new Error("--switch2-review-out needs a file");
      options.switch2ReviewOut = value.trim();
    } else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Apply Curated Catalog ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      if (!options.switch2Plan) console.log("No --switch2-plan: the Switch 2 rows aren't named");
      const catalog = await import("./data/curated-catalog.js");
      const result = await applyCuratedCatalog(prisma, catalog, options, console.log);
      console.log(`\n${Object.entries(result.counts).map(([status, n]) => `${status} ${n}`).join(", ")}`);
      if (!options.apply) console.log("[DRY RUN] Nothing was written. Run with --apply to write.");
      if (result.failed) {
        console.log("Unmatched entries above: fix the data or the catalog and rerun.");
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
