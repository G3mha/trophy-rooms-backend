/**
 * Apply scripts/data/curated-catalog.ts: special and Switch 2 editions,
 * covers, dates, platform moves, removals of releases that aren't releases,
 * DLC, and games the IGDB import lacks. Runs after import-platform-games.ts
 * and import-game-relations.ts. The data file says how each kind of entry is
 * matched; in short:
 *
 * - Games by slug, else IGDB id (the Game's own, else a Release's), else title.
 * - Editions by slug, else alias, else a Release with the entry's IGDB id on
 *   its platform; one found under another name is renamed, never duplicated,
 *   and "Standard" is always the default Edition.
 * - Releases by platform under the Edition, else by IGDB id and platform under
 *   another Edition of the Game, else under `moveFrom`; both are moved here.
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
 * removal with nothing to remove), unmatched or needs review. Any unmatched entry makes the
 * run exit non-zero; the others still apply. A change to an Edition's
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
import { DLCType, GameType, PrismaClient, Region, type Prisma } from "@prisma/client";
import { getCoverUrl, igdb } from "../src/lib/igdb.js";
import { normalizeForSearch } from "../src/lib/normalize-search.js";
import { settleReleaseTrophies } from "../src/lib/trophies.js";
import { editionName, slugify } from "./lib/catalog-import.js";
import { dlcName, findOrCreateDlc } from "./lib/dlc.js";
import { readReviewSheet } from "./lib/review-sheet.js";
import type { Cover, CuratedCatalog, CuratedRelease, GameRef } from "./data/curated-catalog.js";

// "needs review": a Switch 2 plan row nobody has reviewed yet, written to the review CSV; it doesn't fail the run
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
type IgdbGame = { id: number; summary?: string; cover?: string };
interface Context {
  tx: Tx;
  platformIds: Map<string, string>;
  igdbGames: Map<string, IgdbGame>;
}

// Storefronts, not platforms (seed-platforms.ts)
const STOREFRONTS: Record<string, string> = { steam: "pc", epic: "pc", gog: "pc" };
const platformSlug = (slug: string) => STOREFRONTS[slug] ?? slug;
const STANDARD = "standard";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IGDB_SLUG = /^[a-z0-9-]+$/;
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
    }
  };
  for (const entry of catalog.games) {
    const label = `game ${entry.game}`;
    releases(label, entry.releases);
    date(label, entry.firstReleaseDate);
    cover(label, entry.cover);
    if (entry.igdbSlug && !IGDB_SLUG.test(entry.igdbSlug)) problems.push(`${label}: bad IGDB slug`);
  }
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
      platform(label, fix.from);
      platform(label, fix.to);
      date(label, fix.date);
    } else platform(label, fix.platform);
  }
  for (const row of catalog.switch2Editions) {
    const label = `switch-2 ${row.game}`;
    once(label);
    date(label, row.date);
    if (row.decision === "added" && !slugify(row.name ?? "")) problems.push(`${label}: added without an edition name`);
  }
  return problems;
}

// IGDB's id, summary and cover per slug, in batches of 500
async function fetchIgdbGames(slugs: string[]): Promise<Map<string, IgdbGame>> {
  const found = new Map<string, IgdbGame>();
  for (let start = 0; start < slugs.length; start += 500) {
    const part = slugs.slice(start, start + 500);
    const rows = await igdb.request<Array<{ id: number; slug: string; summary?: string; cover?: { image_id: string } }>>(
      "games",
      `fields id, slug, summary, cover.image_id;\nwhere slug = (${part.map((slug) => `"${slug}"`).join(",")});\nlimit ${part.length};`
    );
    for (const row of rows) {
      found.set(row.slug, {
        id: row.id,
        summary: row.summary?.trim() || undefined,
        cover: row.cover?.image_id ? getCoverUrl(row.cover.image_id, "cover_big") : undefined,
      });
    }
  }
  return found;
}

/** What one entry did: a status from what it created, changed or couldn't find, and why. */
class Outcome {
  private created = false;
  private updated = false;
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
  problem(note: string) {
    this.problems.push(note);
  }
  get failed() {
    return this.problems.length > 0;
  }
  result(label: string): EntryResult {
    const status: Status = this.problems.length ? "unmatched" : this.created ? "created" : this.updated ? "updated" : "unchanged";
    const detail = (this.problems.length ? this.problems : this.notes).join("; ");
    return detail ? { label, status, detail } : { label, status };
  }
}

async function findGame(tx: Tx, ref: GameRef) {
  const bySlug = await tx.game.findUnique({ where: { slug: ref.game } });
  if (bySlug) return bySlug;
  if (ref.igdbId !== undefined) {
    const own = await tx.game.findUnique({ where: { igdbId: ref.igdbId } });
    if (own) return own;
    const owners = await tx.game.findMany({ where: { editions: { some: { releases: { some: { igdbId: ref.igdbId } } } } }, take: 2 });
    if (owners.length === 1) return owners[0]!;
  }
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

// The curated date, unless the Release already has a ReleaseDate on that day
async function setDate(tx: Tx, release: Release, curated: { date?: string; region?: Region }, out: Outcome, what: string) {
  if (!curated.date || release.releaseDates.some((row) => day(row.date) === curated.date)) return;
  await tx.releaseDate.deleteMany({ where: { releaseId: release.id } });
  const row = await tx.releaseDate.create({ data: { releaseId: release.id, region: curated.region ?? Region.WORLDWIDE, date: utc(curated.date) } });
  release.releaseDates = [row];
  out.update(`${what} dated ${curated.date}`);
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
    const rival = edition?.releases.some((row) => row.platformId === id) ? undefined : await rivalGame(tx, game, slug, id);
    if (rival) out.problem(`the import made ${rival} its own Game with a ${platformSlug(curated.platform)} Release; fold it into ${game.slug} first`);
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
    let release = target.releases.find((row) => row.platformId === id) ?? (spec.anyEdition ? editions.flatMap((row) => row.releases).find((row) => row.platformId === id) : undefined);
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
            releaseDates: curated.date ? { create: { region: curated.region ?? Region.WORLDWIDE, date: utc(curated.date) } } : undefined,
          },
          include: { releaseDates: true },
        });
        release = created;
        target.releases.push(created);
        out.create(`${what} created`);
      }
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
  ]);
  const igdbGames = slugs.size > 0 ? await fetchIgdbGames([...slugs].sort()) : new Map<string, IgdbGame>();

  const entries: EntryResult[] = [];
  const run = async (tx: Tx) => {
    const ctx: Context = { tx, platformIds: new Map(platforms.map((row) => [row.slug, row.id])), igdbGames };
    const record = async (label: string, work: (out: Outcome) => Promise<EntryResult | void>) => {
      const out = new Outcome();
      const result = (await work(out)) ?? out.result(label);
      for (const releaseId of out.settle) await settleReleaseTrophies(tx, releaseId);
      entries.push(result);
      if (result.status !== "unchanged") log(`  ${result.status.padEnd(9)} ${label}${result.detail ? `: ${result.detail}` : ""}`);
    };

    log("\nGames");
    for (const entry of catalog.games) {
      await record(`game ${entry.game}`, async (out) => {
        const fromIgdb = entry.igdbSlug ? igdbGames.get(entry.igdbSlug) : undefined;
        const igdbId = entry.igdbId ?? fromIgdb?.id;
        let game = await findGame(tx, { ...entry, igdbId });
        const cover = entry.cover ? coverUrl(ctx, entry.cover, out) : null;
        if (!game) {
          if (!entry.title || !entry.releases?.length) return out.problem("not in the catalog, and a title and a release are needed to create it");
          const first = entry.firstReleaseDate ?? entry.releases.map((release) => release.date).filter((date): date is string => !!date).sort()[0];
          game = await tx.game.create({
            data: {
              title: entry.title,
              slug: entry.game,
              searchTitle: normalizeForSearch(entry.title),
              igdbId: igdbId ?? null,
              description: entry.description ?? fromIgdb?.summary ?? null,
              coverUrl: cover ?? fromIgdb?.cover ?? null,
              firstReleaseDate: first ? utc(first) : null,
              type: GameType.BASE_GAME,
              editions: { create: { name: "Standard", slug: STANDARD, isDefault: true } },
            },
          });
          out.create("Game created");
        } else {
          const data: Prisma.GameUpdateInput = {};
          if (entry.firstReleaseDate && (game.firstReleaseDate && day(game.firstReleaseDate)) !== entry.firstReleaseDate) data.firstReleaseDate = utc(entry.firstReleaseDate);
          if (entry.description !== undefined && game.description !== entry.description) data.description = entry.description;
          if (cover && game.coverUrl !== cover) data.coverUrl = cover;
          if (Object.keys(data).length > 0) {
            game = await tx.game.update({ where: { id: game.id }, data });
            out.update(`set ${Object.keys(data).join(", ")}`);
          }
        }
        if (entry.releases?.length) await applyEdition(ctx, game, { name: "Standard", releases: entry.releases, anyEdition: true }, out);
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
          const game = await findGame(tx, fix);
          if (!game) return out.problem("no such game");
          const [from, to] = await Promise.all([fix.from, fix.to].map((slug) => releasesOn(tx, game.id, ctx.platformIds.get(platformSlug(slug))!)));
          if (from!.length === 0) {
            if (to!.length !== 1) return out.problem(to!.length ? `${to!.length} Releases on ${fix.to}` : `no Release on ${fix.from} or ${fix.to}`);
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
          const doomed = game ? await releasesOn(tx, game.id, ctx.platformIds.get(platformSlug(fix.platform))!) : [];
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
    for (const { values } of plan) {
      await record(`switch-2 ${values.family_slug}`, async (out) => {
        const igdbId = Number(/#(\d+)/.exec(values.igdb_game)?.[1]) || undefined;
        const reviewed =
          catalog.switch2Editions.find((row) => row.game === values.family_slug) ??
          (igdbId !== undefined ? catalog.switch2Editions.find((row) => row.igdbId === igdbId) : undefined);
        const game = await findGame(tx, { game: values.family_slug, igdbId, title: values.game });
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
