/**
 * Apply the official and completionist achievement lists in
 * scripts/data/achievement-lists/ (one file per game) through upsertList
 * (scripts/lib/achievement-lists.ts). Runs after the catalog import and
 * apply-curated-catalog.ts.
 *
 * - A list's Game is found by IGDB id (the Game's own, else one of its
 *   Releases'), then by slug. The id wins: a slug whose Game carries another
 *   IGDB id is a different game (an old or collision-suffixed slug), so it's
 *   never the fallback. A list whose Game isn't there is reported "missing
 *   game" and makes the run exit non-zero; the others still apply.
 * - Each list links to every Release of its Game. A DLC's list gets its DLC
 *   through findOrCreateDlc; whether it gates a Release is the trophy rule's
 *   call (the Release's Edition must include the DLC), so no Edition is linked
 *   to a DLC here.
 * - Every icon URL it would write (a new achievement's, or a changed one,
 *   R46) is checked (HEAD) before anything is written, unless
 *   --skip-url-check. A dead URL fails the run and nothing is written.
 * - An achievement the data drops or renames is deleted with its ticks. Each
 *   one that has ticks is named first with its tick count, and the run fails
 *   with nothing written unless --allow-tick-loss.
 *
 * The run is one transaction; a dry run rolls it back, so it reports exactly
 * what --apply does. A second --apply changes nothing.
 *
 * Usage:
 *   npx tsx scripts/import-achievement-lists.ts [--skip-url-check] [--allow-tick-loss] [--apply]
 */

import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PrismaClient, type Prisma } from "@prisma/client";
import { upsertList, type ListData } from "./lib/achievement-lists.js";

export type UrlCheck = (url: string) => Promise<boolean>;
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
// A Retry-After longer than this is a server asking for a pause no run should take
const MAX_RETRY_AFTER_MS = 60_000;
// No answer at all (DNS, a reset, the timeout): an outage that may pass, retried this long after its first failure, like
// the IGDB and RetroAchievements clients (R48)
const OUTAGE_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 30_000;

/**
 * A live icon answers a HEAD with an image within the timeout (30 s, R49); a CDN's 200 error page isn't one. A 429 or 5xx
 * is tried twice more, `backoffMs` then twice that apart, or after a 429's Retry-After when that's longer (R46). No answer
 * at all is retried, backing off up to 30 s, for about five minutes from the first failure (R48), before the icon counts
 * as dead. A 404 or a page that isn't an image is final.
 */
export async function headCheck(url: string, timeoutMs = 30_000, backoffMs = 2_000, clock: Clock = realClock): Promise<boolean> {
  let outageSince: number | null = null;
  let busy = 0;
  for (let attempt = 1; ; attempt++) {
    let retryAfterMs = 0;
    const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
    if (response && response.status !== 429 && response.status < 500) return response.ok && (response.headers.get("content-type") ?? "").startsWith("image/");
    if (response) {
      if (++busy === 3) return false;
      // Seconds, or an HTTP date
      const header = response.headers.get("retry-after") ?? "";
      retryAfterMs = /^\d+$/.test(header) ? Number(header) * 1000 : Math.max(0, (Date.parse(header) || 0) - Date.now());
    } else {
      outageSince ??= clock.now();
      if (clock.now() - outageSince >= OUTAGE_MS) return false;
    }
    await clock.sleep(Math.max(Math.min(backoffMs * 2 ** (attempt - 1), MAX_BACKOFF_MS), Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)));
  }
}

export interface ImportOptions {
  apply?: boolean;
  // null skips the check (--skip-url-check)
  urlCheck: UrlCheck | null;
  // Delete achievements the data drops or renames even when runs have ticked them (--allow-tick-loss)
  allowTickLoss?: boolean;
  log?: (line: string) => void;
}
export interface Entry {
  label: string;
  status: "created" | "updated" | "unchanged" | "missing game";
}
// lists: lists created or updated; created, updated, deleted: achievements; settled: releases
export interface Totals {
  lists: number;
  created: number;
  updated: number;
  deleted: number;
  settled: number;
}

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "data", "achievement-lists");
const ROLLBACK = new Error("dry run");

export async function loadLists(): Promise<ListData[]> {
  const files = readdirSync(DATA_DIR).filter((file) => file.endsWith(".ts")).sort();
  const lists: ListData[] = [];
  for (const file of files) lists.push(...((await import(pathToFileURL(join(DATA_DIR, file)).href)) as { lists: ListData[] }).lists);
  return lists;
}

/** Throws on a list given twice or an achievement title given twice in one list. */
export function validateLists(lists: ListData[]): void {
  const problems: string[] = [];
  const twice = (values: string[]) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
  const key = (list: ListData) => `${list.game.slug}: ${list.title} (${list.type})`;
  for (const dup of twice(lists.map(key))) problems.push(`list given twice: ${dup}`);
  for (const list of lists) {
    const titles = list.achievements.map((achievement) => achievement.title);
    for (const dup of twice(titles)) problems.push(`${key(list)}: "${dup}" given twice`);
    if (titles.length === 0) problems.push(`${key(list)}: no achievements`);
  }
  if (problems.length > 0) throw new Error(`Invalid achievement lists:\n${problems.join("\n")}`);
}

export async function findGame(tx: Prisma.TransactionClient, ref: ListData["game"]) {
  if (ref.igdbId !== undefined) {
    const own = await tx.game.findUnique({ where: { igdbId: ref.igdbId } });
    if (own) return own;
    const holders = await tx.game.findMany({ where: { editions: { some: { releases: { some: { igdbId: ref.igdbId } } } } }, take: 2 });
    if (holders.length === 1) return holders[0]!;
  }
  const bySlug = await tx.game.findUnique({ where: { slug: ref.slug } });
  // With the id not found above, a slug Game carrying an IGDB id carries another one
  if (ref.igdbId !== undefined && bySlug && bySlug.igdbId !== null) return null;
  return bySlug;
}

/**
 * The icon URLs a run would write (R46): a new achievement's, or one whose icon changes. A list whose Game isn't there
 * writes nothing, and a rerun that changes nothing has none.
 */
async function iconsToWrite(db: PrismaClient, lists: ListData[]): Promise<string[]> {
  const urls = new Set<string>();
  for (const list of lists) {
    const game = await findGame(db, list.game);
    if (!game) continue;
    const existing = await db.achievementSet.findFirst({
      where: { gameId: game.id, title: list.title, type: list.type, createdByUserId: null },
      select: { achievements: { select: { title: true, iconUrl: true } } },
    });
    const icons = new Map((existing?.achievements ?? []).map((achievement) => [achievement.title, achievement.iconUrl]));
    for (const { title, iconUrl } of list.achievements) if (iconUrl && icons.get(title) !== iconUrl) urls.add(iconUrl);
  }
  return [...urls];
}

/**
 * The achievements a run would delete that runs have ticked, as `<slug>: <list>: "<title>" (<n> ticks)`: titles the data
 * drops or renames (a rename is a delete and a create). Their ticks would go with them.
 */
async function ticksToLose(db: PrismaClient, lists: ListData[]): Promise<string[]> {
  const lost: string[] = [];
  for (const list of lists) {
    const game = await findGame(db, list.game);
    if (!game) continue;
    const doomed = await db.achievement.findMany({
      where: {
        achievementSet: { gameId: game.id, title: list.title, type: list.type, createdByUserId: null },
        title: { notIn: list.achievements.map((achievement) => achievement.title) },
        runs: { some: {} },
      },
      select: { title: true, _count: { select: { runs: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const { title, _count } of doomed) lost.push(`${list.game.slug}: ${list.title}: "${title}" (${_count.runs} tick${_count.runs === 1 ? "" : "s"})`);
  }
  return lost;
}

export async function importAchievementLists(db: PrismaClient, lists: ListData[], options: ImportOptions) {
  const log = options.log ?? console.log;
  validateLists(lists);
  const entries: Entry[] = [];
  const totals: Totals = { lists: 0, created: 0, updated: 0, deleted: 0, settled: 0 };

  const ticksLost = await ticksToLose(db, lists);
  for (const line of ticksLost) log(`TICK LOSS ${line}`);
  if (ticksLost.length > 0 && !options.allowTickLoss) return { entries, totals, failed: true, badUrls: [] as string[], ticksLost };

  const badUrls: string[] = [];
  if (options.urlCheck) {
    const urls = await iconsToWrite(db, lists);
    log(`Checking ${urls.length} icon URLs (new or changed)`);
    for (const url of urls) if (!(await options.urlCheck(url))) badUrls.push(url);
    for (const url of badUrls) log(`DEAD URL  ${url}`);
    if (badUrls.length > 0) return { entries, totals, failed: true, badUrls, ticksLost };
  } else log("Icon URLs not checked (--skip-url-check)");

  await db
    .$transaction(
      async (tx) => {
        for (const list of lists) {
          const label = `${list.game.slug}: ${list.title}`;
          const game = await findGame(tx, list.game);
          if (!game) {
            entries.push({ label, status: "missing game" });
            log(`MISSING   ${label}: no Game with ${list.game.igdbId !== undefined ? `IGDB id ${list.game.igdbId} or ` : ""}slug ${list.game.slug}`);
            continue;
          }
          const releases = (await tx.release.findMany({ where: { edition: { gameId: game.id } }, select: { id: true } })).map((release) => release.id);
          const result = await upsertList(tx, { ...list, game, releases });
          entries.push({ label, status: result.list });
          if (result.list !== "unchanged") totals.lists++;
          totals.created += result.created;
          totals.updated += result.updated;
          totals.deleted += result.deleted;
          totals.settled += result.settled;
          log(
            `${result.list.toUpperCase().padEnd(9)} ${label} (${list.achievements.length} achievements, ${list.countsTowardTrophy ? "gates" : "doesn't gate"}` +
              `${list.dlc ? `, DLC ${list.dlc.name}` : ""}, ${releases.length} releases): ` +
              `${result.created} created, ${result.updated} updated, ${result.deleted} deleted, ${result.settled} releases settled`
          );
        }
        if (!options.apply) throw ROLLBACK;
      },
      { timeout: 1_800_000, maxWait: 60_000 }
    )
    .catch((error) => {
      if (error !== ROLLBACK) throw error;
    });

  return { entries, totals, failed: entries.some((entry) => entry.status === "missing game"), badUrls, ticksLost };
}

// Printed when a run refuses to drop ticks. It isn't the "fix the data or the catalog and rerun" line, so
// rebuild-catalog.sh --keep-going stops here
export const TICK_LOSS_REFUSED =
  "The achievements above have ticks, and the data drops or renames them. Rerun with --allow-tick-loss to delete them with their ticks.";

export function parseArgs(args: string[]): { apply: boolean; urlCheck: UrlCheck | null; allowTickLoss: boolean } {
  const options = { apply: false, urlCheck: headCheck as UrlCheck | null, allowTickLoss: false };
  for (const arg of args) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--skip-url-check") options.urlCheck = null;
    else if (arg === "--allow-tick-loss") options.allowTickLoss = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prisma = new PrismaClient();
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2));
      console.log("=== Import Achievement Lists ===");
      console.log(`Mode: ${options.apply ? "apply" : "dry run"}`);
      if (process.env.DATABASE_URL) console.log(`Database host: ${new URL(process.env.DATABASE_URL).host}`);
      const lists = await loadLists();
      const { entries, totals, failed, ticksLost } = await importAchievementLists(prisma, lists, options);
      const count = (status: Entry["status"]) => entries.filter((entry) => entry.status === status).length;
      console.log(
        `\nLists: ${count("created")} created, ${count("updated")} updated, ${count("unchanged")} unchanged, ${count("missing game")} missing game` +
          `\nAchievements: ${totals.created} created, ${totals.updated} updated, ${totals.deleted} deleted; ${totals.settled} releases settled`
      );
      if (!options.apply) console.log("[DRY RUN] Nothing was written. Run with --apply to write.");
      if (ticksLost.length > 0 && !options.allowTickLoss) {
        console.log(TICK_LOSS_REFUSED);
        process.exitCode = 1;
      } else if (failed) {
        console.log("Missing games or dead icon URLs above: fix the data or the catalog and rerun.");
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
