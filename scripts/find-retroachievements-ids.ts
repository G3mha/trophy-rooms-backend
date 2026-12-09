/**
 * Find the RetroAchievements set behind each RetroAchievements list and write
 * scripts/data/retroachievements-games.ts, which import-retroachievements-lists.ts
 * reads. The games are the ones import-platinum-capstones.ts named, plus New
 * Super Mario Bros. and Mario Kart: Double Dash!!.
 *
 * For each game it reads RetroAchievements' list of that console's games with
 * achievements and keeps the ones whose title (or one of its " | "
 * alternatives) matches ours, ignoring case, punctuation and "the". Hacks,
 * prototypes and the like ("~Hack~ ...") and subsets ("[Subset - ...]") never
 * match. One match is the set. Several, or none, leave the row unresolved
 * with its candidates (for none: the titles sharing all their words) for a
 * person to pick: put the chosen id in TARGETS as `raId` and rerun, or set
 * `raId` and `expected` in the data file by hand.
 *
 * A target with a known `raId` keeps it. A clone (the 3DS Zelda remakes, as
 * import-zelda-completionist.ts made them) takes its original's set.
 *
 * Live: it needs RETROACHIEVEMENTS_API_KEY (from the environment or .env) and
 * the network. It runs when the data is authored, not in checks.
 *
 *   npx tsx scripts/find-retroachievements-ids.ts
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getGameList, imageUrl, type RaGameListEntry, type RetroAchievementsGame } from "./lib/retroachievements.js";

export interface Target {
  slug: string;
  igdbId?: number;
  // Where the IGDB id comes from, or why there's none
  igdbSource?: string;
  title: string;
  // RetroAchievements' console id
  console: number;
  raId?: number;
  cloneOf?: string;
}

const NES = 7;
const GAME_BOY = 4;
const GENESIS = 1;
const N64 = 2;
const GBA = 5;
const NDS = 18;
const GAMECUBE = 16;
const WII = 19;
const PS1 = 12;
const PS2 = 21;

// IGDB ids are the ones the repo's data already has: curated-catalog.ts, and the
// "slug #id" notes in the data files at 8979e21 (the old catalog's snapshots).
// Slugs are the old game family slugs the Platinum data was keyed by.
const AT = "at 8979e21";
const NO_ID = "no IGDB id in the repo's data: found by slug";
export const TARGETS: Target[] = [
  { slug: "advance-wars", igdbId: 1691, igdbSource: `release-dates-2026-10-06.json and family-dates-2026-10-06.json ${AT}`, title: "Advance Wars", console: GBA },
  { slug: "advance-wars-2-black-hole-rising", igdbSource: NO_ID, title: "Advance Wars 2: Black Hole Rising", console: GBA },
  { slug: "advance-wars-dual-strike", igdbSource: NO_ID, title: "Advance Wars: Dual Strike", console: NDS },
  { slug: "advance-wars-days-of-ruin", igdbSource: NO_ID, title: "Advance Wars: Days of Ruin", console: NDS },
  { slug: "castlevania", igdbId: 1114, igdbSource: `curated-catalog.ts (Castlevania Anniversary Collection) and release-dates-2026-10-06.json ${AT}`, title: "Castlevania", console: NES },
  { slug: "castlevania-ii-simon-s-quest", igdbSource: NO_ID, title: "Castlevania II: Simon's Quest", console: NES },
  { slug: "castlevania-the-adventure", igdbId: 1118, igdbSource: `curated-catalog.ts (Castlevania Anniversary Collection) and release-dates-2026-10-06.json ${AT}`, title: "Castlevania: The Adventure", console: GAME_BOY },
  { slug: "castlevania-ii-belmont-s-revenge", igdbSource: NO_ID, title: "Castlevania II: Belmont's Revenge", console: GAME_BOY },
  { slug: "castlevania-legends", igdbSource: NO_ID, title: "Castlevania Legends", console: GAME_BOY },
  { slug: "castlevania-bloodlines", igdbSource: NO_ID, title: "Castlevania: Bloodlines", console: GENESIS },
  { slug: "castlevania-symphony-of-the-night", igdbId: 1128, igdbSource: `curated-catalog.ts (games) and family-dates-2026-10-06.json ${AT}`, title: "Castlevania: Symphony of the Night", console: PS1 },
  { slug: "castlevania-circle-of-the-moon", igdbSource: NO_ID, title: "Castlevania: Circle of the Moon", console: GBA },
  { slug: "castlevania-harmony-of-dissonance", igdbSource: NO_ID, title: "Castlevania: Harmony of Dissonance", console: GBA },
  { slug: "castlevania-aria-of-sorrow", igdbSource: NO_ID, title: "Castlevania: Aria of Sorrow", console: GBA },
  { slug: "castlevania-dawn-of-sorrow", igdbId: 1136, igdbSource: `curated-catalog.ts (Castlevania Dominus Collection) and release-dates-leftovers-2026-10-07.json ${AT}`, title: "Castlevania: Dawn of Sorrow", console: NDS },
  { slug: "castlevania-portrait-of-ruin", igdbSource: NO_ID, title: "Castlevania: Portrait of Ruin", console: NDS },
  { slug: "castlevania-order-of-ecclesia", igdbSource: NO_ID, title: "Castlevania: Order of Ecclesia", console: NDS },
  { slug: "castlevania-lament-of-innocence", igdbId: 1135, igdbSource: `release-dates-2026-10-06.json ${AT}`, title: "Castlevania: Lament of Innocence", console: PS2 },
  { slug: "castlevania-curse-of-darkness", igdbSource: NO_ID, title: "Castlevania: Curse of Darkness", console: PS2 },
  { slug: "castlevania-judgment", igdbSource: NO_ID, title: "Castlevania Judgment", console: WII },
  { slug: "mario-kart-ds", igdbId: 2345, igdbSource: `release-dates-2026-10-06.json ${AT}`, title: "Mario Kart DS", console: NDS },
  { slug: "resident-evil", igdbId: 424, igdbSource: `curated-catalog.ts (the 2002 remake's REMAKE_OF) and ambiguous-families-2026-10-06.csv ${AT}`, title: "Resident Evil", console: PS1 },
  { slug: "resident-evil-2-3", igdbId: 880, igdbSource: "curated-catalog.ts (games)", title: "Resident Evil 2", console: PS1 },
  { slug: "resident-evil-3-nemesis", igdbId: 966, igdbSource: "curated-catalog.ts (games)", title: "Resident Evil 3: Nemesis", console: PS1 },
  { slug: "silent-hill", igdbId: 480, igdbSource: `release-dates-2026-10-06.json ${AT}`, title: "Silent Hill", console: PS1 },
  { slug: "silent-hill-2", igdbId: 481, igdbSource: `curated-catalog.ts (the 2024 remake's REMAKE_OF) and ambiguous-families-2026-10-06.csv ${AT}`, title: "Silent Hill 2", console: PS2 },
  { slug: "silent-hill-3", igdbId: 482, igdbSource: "curated-catalog.ts (games)", title: "Silent Hill 3", console: PS2 },
  { slug: "silent-hill-4-the-room", igdbSource: NO_ID, title: "Silent Hill 4: The Room", console: PS2 },
  // Known ids: import-zelda-completionist.ts
  { slug: "the-legend-of-zelda-ocarina-of-time", igdbId: 1029, igdbSource: `release-dates-2026-10-06.json ${AT}`, title: "The Legend of Zelda: Ocarina of Time", console: N64, raId: 10113 },
  { slug: "the-legend-of-zelda-ocarina-of-time-3d", igdbId: 1039, igdbSource: `family-dates-2026-10-06.json and release-dates-2026-10-06.json ${AT}`, title: "The Legend of Zelda: Ocarina of Time 3D", console: N64, cloneOf: "the-legend-of-zelda-ocarina-of-time" },
  { slug: "the-legend-of-zelda-majora-s-mask", igdbId: 1030, igdbSource: `release-dates-2026-10-06.json ${AT}`, title: "The Legend of Zelda: Majora's Mask", console: N64, raId: 10679 },
  { slug: "the-legend-of-zelda-majoras-mask-3d", igdbSource: NO_ID, title: "The Legend of Zelda: Majora's Mask 3D", console: N64, cloneOf: "the-legend-of-zelda-majora-s-mask" },
  { slug: "new-super-mario-bros", igdbId: 1076, igdbSource: `family-dates-2026-10-06.json and release-dates-2026-10-06.json ${AT}`, title: "New Super Mario Bros.", console: NDS },
  // Known id: populate-achievement-icons.ts
  { slug: "mario-kart-double-dash", igdbId: 2344, igdbSource: `family-dates-2026-10-06.json and release-dates-2026-10-06.json ${AT}`, title: "Mario Kart: Double Dash!!", console: GAMECUBE, raId: 7693 },
];

const words = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/'/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word && word !== "the");
const names = (entry: RaGameListEntry) => entry.Title.split(" | ");
// "~Hack~", "~Prototype~" and the like, and subsets, are never the game's own set
const ownSet = (entry: RaGameListEntry) => !entry.Title.startsWith("~") && !entry.Title.includes("[Subset");
const candidate = (entry: RaGameListEntry) => ({ id: entry.ID, title: entry.Title, achievements: entry.NumAchievements });

function matches(title: string, list: RaGameListEntry[]) {
  const key = words(title).join(" ");
  const exact = list.filter((entry) => ownSet(entry) && names(entry).some((name) => words(name).join(" ") === key));
  if (exact.length > 0) return { exact, near: [] };
  // Titles sharing all their words, one way or the other
  const ours = new Set(words(title));
  const near = list.filter((entry) => {
    if (!ownSet(entry)) return false;
    return names(entry).some((name) => {
      const theirs = words(name);
      return theirs.every((word) => ours.has(word)) || [...ours].every((word) => theirs.includes(word));
    });
  });
  return { exact, near: near.slice(0, 10) };
}

export async function findIds(targets: Target[]): Promise<RetroAchievementsGame[]> {
  const lists = new Map<number, RaGameListEntry[]>();
  const rows = new Map<string, RetroAchievementsGame>();
  const found = (target: Target, entry: RaGameListEntry | undefined, raId: number): RetroAchievementsGame => ({
    game: target.igdbId === undefined ? { slug: target.slug } : { slug: target.slug, igdbId: target.igdbId },
    title: target.title,
    console: entry?.ConsoleName ?? "",
    raId,
    expected: entry?.NumAchievements ?? null,
    ...(entry ? { icon: imageUrl(entry.ImageIcon) } : {}),
  });

  for (const target of targets.filter((candidateTarget) => !candidateTarget.cloneOf)) {
    let list = lists.get(target.console);
    if (!list) lists.set(target.console, (list = await getGameList(target.console)));
    if (target.raId !== undefined) {
      rows.set(target.slug, found(target, list.find((entry) => entry.ID === target.raId), target.raId));
      continue;
    }
    const { exact, near } = matches(target.title, list);
    if (exact.length === 1) {
      rows.set(target.slug, found(target, exact[0], exact[0]!.ID));
      continue;
    }
    rows.set(target.slug, {
      ...found(target, undefined, 0),
      console: list[0]?.ConsoleName ?? "",
      raId: null,
      candidates: (exact.length > 0 ? exact : near).map(candidate),
    });
  }
  for (const target of targets.filter((cloneTarget) => cloneTarget.cloneOf)) {
    const original = rows.get(target.cloneOf!);
    if (!original) throw new Error(`${target.slug} clones ${target.cloneOf}, which isn't a target`);
    const { game: _game, title: _title, ...set } = original;
    rows.set(target.slug, { ...found(target, undefined, 0), ...set, cloneOf: target.cloneOf! });
  }
  return targets.map((target) => rows.get(target.slug)!);
}

const str = JSON.stringify;
function renderRow(row: RetroAchievementsGame, target: Target): string {
  const game = row.game.igdbId === undefined ? `{ slug: ${str(row.game.slug)} }` : `{ slug: ${str(row.game.slug)}, igdbId: ${row.game.igdbId} }`;
  const fields = [`game: ${game}`, `title: ${str(row.title)}`, `console: ${str(row.console)}`, `raId: ${row.raId}`, `expected: ${row.expected}`];
  if (row.icon) fields.push(`icon: ${str(row.icon)}`);
  if (row.cloneOf) fields.push(`cloneOf: ${str(row.cloneOf)}`);
  const lines = [`  // ${target.igdbSource ? (target.igdbId === undefined ? target.igdbSource : `IGDB id from ${target.igdbSource}`) : "no IGDB id"}`];
  if (!row.candidates) return [...lines, `  { ${fields.join(", ")} },`].join("\n");
  return [
    ...lines,
    `  // UNRESOLVED: pick one of the candidates`,
    `  {`,
    ...fields.map((field) => `    ${field},`),
    `    candidates: [`,
    ...row.candidates.map((entry) => `      { id: ${entry.id}, title: ${str(entry.title)}, achievements: ${entry.achievements} },`),
    `    ],`,
    `  },`,
  ].join("\n");
}

export function renderGames(rows: RetroAchievementsGame[], targets: Target[], date: string): string {
  return `/**
 * The RetroAchievements set behind each RetroAchievements list. Written by
 * scripts/find-retroachievements-ids.ts on ${date}; import-retroachievements-lists.ts
 * reads it.
 *
 * \`expected\` is the set's size and \`icon\` its game icon as RetroAchievements
 * reported them then. A row with \`raId: null\` is skipped and reported until
 * someone picks one of its candidates (see the finder's header).
 */

import type { RetroAchievementsGame } from "../lib/retroachievements.js";

export const games: RetroAchievementsGame[] = [
${rows.map((row, index) => renderRow(row, targets[index]!)).join("\n")}
];
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile?.();
  } catch {
    // No .env: the key must be in the environment
  }
  findIds(TARGETS)
    .then((rows) => {
      const out = fileURLToPath(new URL("./data/retroachievements-games.ts", import.meta.url));
      writeFileSync(out, renderGames(rows, TARGETS, new Date().toISOString().slice(0, 10)));
      for (const row of rows) {
        const status = row.raId === null ? `UNRESOLVED (${row.candidates?.length ?? 0} candidates)` : `${row.raId}, ${row.expected ?? "?"} achievements`;
        console.log(`${row.game.slug}: ${status}${row.cloneOf ? ` (clone of ${row.cloneOf})` : ""} [${row.console}]`);
        for (const entry of row.candidates ?? []) console.log(`    ${entry.id} ${entry.title} (${entry.achievements})`);
      }
      const unresolved = rows.filter((row) => row.raId === null).length;
      console.log(`\n${rows.length - unresolved} resolved, ${unresolved} unresolved. Wrote ${out}`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
