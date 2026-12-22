/**
 * Check the console sync core (src/lib/console-sync/): the preview store,
 * title matching, lists through ExternalAchievement, and importing runs and
 * ticks, with no Xbox or PlayStation in sight.
 *
 *   scripts/local-db.sh reset trophy_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx prisma migrate deploy
 *   DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-console-sync.ts
 *
 * It empties every table first. Exits non-zero if any check fails.
 */

import { AchievementSetType, AchievementSetVisibility, AchievementTier, ExternalSource, PlatformKind, PlayMethod, ProductFormat, Region, RunStatus } from "@prisma/client";
import { check, finish, prisma, resetDatabase, run as gql } from "./lib/verify.js";

const { memoryConsoleStore, previewGames } = await import("../src/lib/console-sync/store.js");
const { aliasedReleases, matchTitles, searchNamesFor } = await import("../src/lib/console-sync/match.js");
const { normalizeForSearch } = await import("../src/lib/normalize-search.js");
const { ensureExternalLists } = await import("../src/lib/console-sync/lists.js");
const { consoleStatusFor, importConsoleTitle, runConsoleBatch } = await import("../src/lib/console-sync/import.js");
type ConsoleEntry = import("../src/lib/console-sync/store.js").ConsoleEntry;
type ExternalList = import("../src/lib/console-sync/lists.js").ExternalList;

let counter = 0;
const n = () => ++counter;

const platforms = new Map<string, { id: string; name: string }>();
/** A platform by slug, created once. */
async function platform(slug: string) {
  if (!platforms.has(slug)) {
    const name = `Platform ${slug}`;
    platforms.set(slug, await prisma.platform.create({ data: { name, slug, kind: PlatformKind.CONSOLE }, select: { id: true, name: true } }));
  }
  return platforms.get(slug)!;
}

/** A Game titled `title` with a default Edition holding a release on each slug. */
async function gameOn(title: string, slugs: string[]) {
  const id = n();
  const game = await prisma.game.create({ data: { title, slug: `game-${id}`, searchTitle: normalizeForSearch(title) } });
  const edition = await prisma.edition.create({ data: { gameId: game.id, name: "Standard", slug: `standard-${id}`, isDefault: true } });
  const releases: Record<string, { id: string }> = {};
  for (const slug of slugs) {
    releases[slug] = await prisma.release.create({ data: { editionId: edition.id, platformId: (await platform(slug)).id } });
  }
  return { game, edition, releases };
}

/** Another, non-default Edition of `gameId` with a release on `slug`. */
async function otherEditionRelease(gameId: string, slug: string) {
  const id = n();
  const edition = await prisma.edition.create({ data: { gameId, name: `Deluxe ${id}`, slug: `deluxe-${id}` } });
  return prisma.release.create({ data: { editionId: edition.id, platformId: (await platform(slug)).id } });
}

/** An incoming achievement. */
const ach = (externalId: string, title: string, tier: AchievementTier = AchievementTier.BRONZE) => ({
  externalId, title, description: `About ${title}`, iconUrl: `https://img.example/${externalId}.png`, tier,
});
/** An incoming list titled `title`, its IDs `<titleId>:1`, `<titleId>:2`… */
const incoming = (titleId: string, titles: string[], title = "Xbox Achievements", countsTowardTrophy = true): ExternalList => ({
  title, countsTowardTrophy, achievements: titles.map((t, i) => ach(`${titleId}:${i + 1}`, t)),
});
/** The release as ensureExternalLists takes it. */
const target = (g: Awaited<ReturnType<typeof gameOn>>, slug: string) => ({ id: g.releases[slug]!.id, gameId: g.game.id, platformName: `Platform ${slug}` });

/** A curated OFFICIAL list on these releases, plus a Platinum on request. */
async function curated(gameId: string, releaseIds: string[], titles: string[], opts: { title?: string; platinum?: string; steam?: boolean } = {}) {
  return prisma.achievementSet.create({
    data: {
      title: opts.title ?? `Curated ${n()}`,
      gameId,
      type: AchievementSetType.OFFICIAL,
      visibility: AchievementSetVisibility.PUBLIC,
      releases: { connect: releaseIds.map((id) => ({ id })) },
      achievements: {
        create: [
          ...titles.map((title, i) => ({ title, steamApiName: opts.steam ? `STEAM_${i}` : undefined })),
          ...(opts.platinum ? [{ title: opts.platinum, tier: AchievementTier.PLATINUM }] : []),
        ],
      },
    },
  });
}

/** Every list of a Game with its achievements and their external IDs, sorted for comparing. */
async function listsOf(gameId: string) {
  const sets = await prisma.achievementSet.findMany({
    where: { gameId },
    orderBy: { createdAt: "asc" },
    select: {
      title: true,
      type: true,
      visibility: true,
      countsTowardTrophy: true,
      createdByUserId: true,
      releases: { select: { id: true } },
      achievements: { select: { title: true, tier: true, externalIds: { select: { source: true, externalId: true } } }, orderBy: { title: "asc" } },
    },
  });
  return sets.map((set) => ({
    ...set,
    achievements: set.achievements.map((a) => ({ title: a.title, tier: a.tier, ids: a.externalIds.map((x) => `${x.source} ${x.externalId}`).sort() })),
  }));
}

const entry = (id: string, releaseId: string, lastPlayedAt: string | null): ConsoleEntry => ({
  id, name: `Title ${id}`, releaseId, lastPlayedAt, earned: 1, total: 10,
});

try {
  await resetDatabase();

  console.log("Preview store");
  {
    const store = memoryConsoleStore();
    await store.savePreview("xbox", "u1", [entry("a", "r1", null)]);
    check("store keeps previews per source", [(await store.loadPreview("xbox", "u1"))?.length, await store.loadPreview("psn", "u1")], [1, null]);
    await store.markSynced("xbox", "u1", "a", new Date("2026-01-02T00:00:00Z"));
    check("store keeps sync times per source", [(await store.lastSyncs("xbox", "u1")).get("a"), (await store.lastSyncs("psn", "u1")).size], [Date.parse("2026-01-02T00:00:00Z"), 0]);

    await store.markSynced("xbox", "u2", "played-before", new Date("2026-03-01T00:00:00Z"));
    await store.markSynced("xbox", "u2", "played-after", new Date("2026-03-01T00:00:00Z"));
    const games = await previewGames(store, "xbox", "u2", [
      { ...entry("new", "r1", "2026-04-01T00:00:00Z"), npServiceName: "trophy" },
      entry("played-before", "r2", "2026-02-01T00:00:00Z"),
      entry("played-after", "r3", "2026-04-01T00:00:00Z"),
    ]);
    check(
      "previewGames flags synced and played since",
      games.map((g) => [g.id, g.synced, g.playedSinceSync, "npServiceName" in g]),
      [["new", false, false, false], ["played-before", true, false, false], ["played-after", true, true, false]]
    );
    check("previewGames saves the preview", (await store.loadPreview("xbox", "u2"))?.map((e) => e.id), ["new", "played-before", "played-after"]);
  }

  console.log("Title matching");
  {
    const halo = await gameOn("Halo Infinite", []);
    await otherEditionRelease(halo.game.id, "xbox-series");
    const haloDefault = await prisma.release.create({ data: { editionId: halo.edition.id, platformId: (await platform("xbox-series")).id } });
    const forza = await gameOn("Forza Horizon 5", ["xbox-one", "xbox-series"]);
    await gameOn("Doom", ["xbox-one"]);
    await gameOn("DOOM", ["xbox-one"]);
    await gameOn("Gears 5", ["pc"]);

    const matched = await matchTitles(prisma, [
      { id: "halo", name: "Halo Infinite™", platforms: ["xbox-series", "xbox-one"] },
      { id: "forza", name: "Forza Horizon 5", platforms: ["xbox-series", "xbox-one"] },
      { id: "forza-pc-first", name: "Forza Horizon 5", platforms: ["pc", "xbox-one"] },
      { id: "doom", name: "Doom", platforms: ["xbox-one"] },
      { id: "gears", name: "Gears 5", platforms: ["xbox-one"] },
      { id: "nowhere", name: "Forza Horizon 5", platforms: [] },
      { id: "unknown", name: "Not In The Catalog", platforms: ["xbox-one"] },
    ]);
    check("match: one Game wins, default Edition first, trademark ignored", matched.get("halo"), haloDefault.id);
    check("match: first candidate platform with a release", matched.get("forza"), forza.releases["xbox-series"].id);
    check("match: skips a candidate the Game has no release on", matched.get("forza-pc-first"), forza.releases["xbox-one"].id);
    check("match: two Games with one title never guess", matched.has("doom"), false);
    check("match: no release on a candidate platform", matched.has("gears"), false);
    check("match: no candidate platforms", matched.has("nowhere"), false);
    check("match: unknown title", matched.has("unknown"), false);

    const original = await gameOn("Resident Evil 2", ["pc"]);
    const remake = await gameOn("Resident Evil 2", ["pc", "xbox-series"]);
    const fifa = await gameOn("FIFA 21", ["xbox-one"]);
    const re3 = await gameOn("Resident Evil 3", ["pc"]);
    const both = await gameOn("Spider Game", ["ps4", "ps5"]);
    const walked = await matchTitles(prisma, [
      { id: "re2-xbox", name: "RESIDENT EVIL 2", platforms: ["xbox-series", "xbox-one", "pc"] },
      { id: "re2-pc", name: "RESIDENT EVIL 2", platforms: ["pc"] },
      { id: "fifa", name: "FIFA 21 Xbox One", platforms: ["xbox-series", "xbox-one"] },
      { id: "re3", name: "RESIDENT EVIL 3 for Windows", platforms: ["pc"] },
      { id: "spider", name: "Spider Game PS4 & PS5", platforms: ["ps5", "ps4"] },
      { id: "spider-paren", name: "Spider Game (PS4)", platforms: ["ps4"] },
    ]);
    check("match: platforms are walked in order, and the only Game on the first one wins", walked.get("re2-xbox"), remake.releases["xbox-series"]!.id);
    check("match: two Games on the same platform still never guess", [walked.has("re2-pc"), original.releases.pc !== undefined], [false, true]);
    const mk = await gameOn("Mortal Kombat 11", ["ps4"]);
    const bf = await gameOn("Star Wars Battlefront", ["ps4"]);
    const suffixed = await matchTitles(prisma, [
      { id: "mk", name: "Mortal Kombat 11 Trophies", platforms: ["ps4"] },
      { id: "bf", name: "STAR WARS™ Battlefront™ Trophies\n", platforms: ["ps4"] },
    ]);
    check("match: a trophy list named \"<game> Trophies\" matches the game", [suffixed.get("mk"), suffixed.get("bf")], [mk.releases.ps4!.id, bf.releases.ps4!.id]);
    check("match: a platform tag on the name is ignored", [walked.get("fifa"), walked.get("re3"), walked.get("spider"), walked.get("spider-paren")], [
      fifa.releases["xbox-one"]!.id, re3.releases.pc!.id, both.releases.ps5!.id, both.releases.ps4!.id,
    ]);
  }

  console.log("Matching by IGDB names");
  {
    const named = (releaseId: string, names: string[]) => prisma.release.update({ where: { id: releaseId }, data: { searchNames: searchNamesFor(names) } });
    const tlou = await gameOn("The Last of Us", ["ps3"]);
    const remastered = await otherEditionRelease(tlou.game.id, "ps4");
    await named(remastered.id, ["The Last of Us Remastered", "TLoU"]);
    const siege = await gameOn("Rainbow Six Siege", ["ps4"]);
    await named(siege.releases.ps4!.id, ["Rainbow Six Siege", "Tom Clancy's Rainbow Six Siege"]);
    await named((await otherEditionRelease(siege.game.id, "ps4")).id, ["Tom Clancy's Rainbow Six Siege"]);
    const dcuo = await gameOn("DC Universe Online", ["ps4"]);
    await named(dcuo.releases.ps4!.id, ["DC Universe Online", "DCUO"]);
    await named((await gameOn("Alpha One", ["ps4"])).releases.ps4!.id, ["Shared Name"]);
    await named((await gameOn("Beta Two", ["ps4"])).releases.ps4!.id, ["Shared Name"]);
    const own = await gameOn("Crash Course", ["ps4"]);
    await named((await gameOn("Other Course", ["ps4"])).releases.ps4!.id, ["Crash Course"]);
    await named((await gameOn("Doom Clone", ["xbox-one"])).releases["xbox-one"]!.id, ["Doom"]);

    const matched = await matchTitles(prisma, [
      { id: "tlou", name: "The Last of Us™ Remastered", platforms: ["ps4"] },
      { id: "tlou-ps3", name: "The Last of Us Remastered", platforms: ["ps3"] },
      { id: "siege", name: "Tom Clancy’s Rainbow Six® Siege", platforms: ["ps4"] },
      { id: "dcuo", name: "DCUO Trophies", platforms: ["ps4"] },
      { id: "shared", name: "Shared Name", platforms: ["ps4"] },
      { id: "crash", name: "Crash Course", platforms: ["ps4"] },
      { id: "doom", name: "Doom", platforms: ["xbox-one"] },
    ]);
    check("names: a release's IGDB name matches that release", matched.get("tlou"), remastered.id);
    check("names: only releases on the title's platforms", matched.has("tlou-ps3"), false);
    check("names: the default Edition wins among one Game's named releases", matched.get("siege"), siege.releases.ps4!.id);
    check("names: a \"<name> Trophies\" list matches the name", matched.get("dcuo"), dcuo.releases.ps4!.id);
    check("names: two Games with one name never guess", matched.has("shared"), false);
    check("names: a Game's own title beats another Game's IGDB name", matched.get("crash"), own.releases.ps4!.id);
    check("names: a title two Games share stays unmatched", matched.has("doom"), false);
    check("names: keys are Latin names only, once each", searchNamesFor(["Witcher 3", "巫师3：狂猎", "WITCHER 3", "", "Ведьмак 3"]), ["witcher3"]);
  }

  console.log("Matching by when a title was last played");
  {
    const dated = async (title: string, date: string) => {
      const made = await gameOn(title, ["ps4"]);
      await prisma.releaseDate.create({ data: { releaseId: made.releases.ps4!.id, region: Region.NORTH_AMERICA, date: new Date(date) } });
      return made;
    };
    const remake = await dated("Twin Horror", "2019-01-25");
    await dated("Twin Horror", "2025-08-19");
    const played = (id: string, playedAt?: Date) => ({ id, name: "TWIN HORROR", platforms: ["ps4"], playedAt });
    const matched = await matchTitles(prisma, [played("before-port", new Date("2021-06-22")), played("after-both", new Date("2026-01-01")), played("unknown")]);
    check("played: a release out after the title was last played can't be the one played", matched.get("before-port"), remake.releases.ps4!.id);
    check("played: two Games that both fit the date never guess", [matched.has("after-both"), matched.has("unknown")], [false, false]);
  }

  console.log("Aliases");
  {
    const aliased = await gameOn("Some Other Name", ["ps4", "vita"]);
    await prisma.release.update({ where: { id: aliased.releases.vita!.id }, data: { igdbId: 777 } });
    const found = await aliasedReleases(prisma, { "T-1": { igdbId: 777, platform: "vita" }, "T-2": { igdbId: 778, platform: "vita" } }, ["T-1", "T-2", "T-3"]);
    check("aliases: a title's alias names a release by IGDB id and platform", [...found], [["T-1", aliased.releases.vita!.id]]);
  }

  console.log("Lists");
  {
    const created = await gameOn("Created", ["xbox-series"]);
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(created, "xbox-series"), [incoming("100", ["Alpha", "Same", "Same"])]);
    const [list] = await listsOf(created.game.id);
    check(
      "lists: create",
      { ...list, releases: list?.releases.map((r) => r.id) },
      {
        title: "Xbox Achievements",
        type: AchievementSetType.OFFICIAL,
        visibility: AchievementSetVisibility.PUBLIC,
        countsTowardTrophy: true,
        createdByUserId: null,
        releases: [created.releases["xbox-series"]!.id],
        achievements: [
          { title: "Alpha", tier: AchievementTier.BRONZE, ids: ["XBOX 100:1"] },
          { title: "Same", tier: AchievementTier.BRONZE, ids: ["XBOX 100:2"] },
          { title: "Same (100:3)", tier: AchievementTier.BRONZE, ids: ["XBOX 100:3"] },
        ],
      }
    );

    await ensureExternalLists(prisma, ExternalSource.XBOX, target(created, "xbox-series"), [incoming("100", ["Alpha", "Same", "Same", "Delta"])]);
    check("lists: append to a sync-created list", (await listsOf(created.game.id)).map((l) => l.achievements.map((a) => a.ids[0])), [["XBOX 100:1", "XBOX 100:4", "XBOX 100:2", "XBOX 100:3"]]);

    const ps = await gameOn("Grouped", ["ps5"]);
    await ensureExternalLists(prisma, ExternalSource.PSN, target(ps, "ps5"), [
      { title: "PlayStation Trophies", countsTowardTrophy: true, achievements: [ach("NPWR1_00:0", "Everything", AchievementTier.PLATINUM), ach("NPWR1_00:1", "Start", AchievementTier.GOLD)] },
      { title: "The Expansion", countsTowardTrophy: false, achievements: [ach("NPWR1_00:2", "Extra")] },
    ]);
    check(
      "lists: PlayStation groups",
      (await listsOf(ps.game.id)).map((l) => [l.title, l.countsTowardTrophy, l.achievements.map((a) => `${a.title} ${a.tier} ${a.ids.join()}`)]),
      [
        ["PlayStation Trophies", true, ["Everything PLATINUM PSN NPWR1_00:0", "Start GOLD PSN NPWR1_00:1"]],
        ["The Expansion", false, ["Extra BRONZE PSN NPWR1_00:2"]],
      ]
    );

    const mapped = await gameOn("Mapped", ["xbox-one"]);
    await curated(mapped.game.id, [mapped.releases["xbox-one"]!.id], ["One", "Two", "Three", "Four"], { title: "Curated", platinum: "Platinum" });
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(mapped, "xbox-one"), [incoming("200", ["One", "Two", "Three", "Zed"])]);
    check(
      "lists: map when at least half match",
      (await listsOf(mapped.game.id)).map((l) => [l.title, l.achievements.map((a) => `${a.title}=${a.ids.join()}`)]),
      [["Curated", ["Four=", "One=XBOX 200:1", "Platinum=", "Three=XBOX 200:3", "Two=XBOX 200:2"]]]
    );
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(mapped, "xbox-one"), [incoming("200", ["One", "Two", "Three", "Zed", "Five"])]);
    check("lists: a mapped curated list only logs what's missing", (await listsOf(mapped.game.id)).map((l) => l.achievements.length), [5]);

    const few = await gameOn("Few", ["xbox-one"]);
    await curated(few.game.id, [few.releases["xbox-one"]!.id], ["One", "Two", "Three", "Four"], { title: "Curated" });
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(few, "xbox-one"), [incoming("300", ["One", "X", "Y", "Z"])]);
    check("lists: create when under half match", (await listsOf(few.game.id)).map((l) => l.title), ["Curated", "Xbox Achievements"]);

    const plat = await gameOn("Plat", ["xbox-one"]);
    await curated(plat.game.id, [plat.releases["xbox-one"]!.id], ["Alpha", "Beta"], { title: "Curated", platinum: "Master" });
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(plat, "xbox-one"), [incoming("400", ["Alpha", "Beta", "Master"])]);
    check(
      "lists: our Platinum is never mapped",
      (await listsOf(plat.game.id)).map((l) => l.achievements.map((a) => `${a.title}=${a.ids.join()}`)),
      [["Alpha=XBOX 400:1", "Beta=XBOX 400:2", "Master="]]
    );

    const twice = await gameOn("Twice", ["ps4", "ps5"]);
    await ensureExternalLists(prisma, ExternalSource.PSN, target(twice, "ps4"), [incoming("NPWR4_00", ["Old A", "Old B"], "PlayStation Trophies")]);
    await ensureExternalLists(prisma, ExternalSource.PSN, target(twice, "ps5"), [incoming("NPWR5_00", ["New A", "New B"], "PlayStation Trophies")]);
    await ensureExternalLists(prisma, ExternalSource.PSN, target(twice, "ps5"), [incoming("NPWR5_00", ["New A", "New B", "New C"], "PlayStation Trophies")]);
    check(
      "lists: a second release gets the platform in the title, and appends to it",
      (await listsOf(twice.game.id)).map((l) => [l.title, l.achievements.length]),
      [["PlayStation Trophies", 2], ["PlayStation Trophies (Platform ps5)", 3]]
    );

    const cross = await gameOn("Cross", ["ps4", "ps5"]);
    await curated(cross.game.id, [cross.releases.ps4!.id, cross.releases.ps5!.id], ["One", "Two", "Three"], { title: "Curated" });
    await ensureExternalLists(prisma, ExternalSource.PSN, target(cross, "ps4"), [incoming("NPWR6_00", ["One", "Two", "Three"], "PlayStation Trophies")]);
    await ensureExternalLists(prisma, ExternalSource.PSN, target(cross, "ps5"), [incoming("NPWR7_00", ["One", "Two", "Three"], "PlayStation Trophies")]);
    check(
      "lists: cross-gen maps both versions onto one curated list",
      (await listsOf(cross.game.id)).map((l) => [l.title, l.achievements.map((a) => `${a.title}=${a.ids.join()}`)]),
      [["Curated", ["One=PSN NPWR6_00:1,PSN NPWR7_00:1", "Three=PSN NPWR6_00:3,PSN NPWR7_00:3", "Two=PSN NPWR6_00:2,PSN NPWR7_00:2"]]]
    );

    const steam = await gameOn("Both Stores", ["pc"]);
    await curated(steam.game.id, [steam.releases.pc!.id], ["Alpha", "Beta", "Gamma"], { title: "Steam Achievements", steam: true });
    await ensureExternalLists(prisma, ExternalSource.XBOX, target(steam, "pc"), [incoming("500", ["Alpha", "Beta", "Gamma"])]);
    check("lists: an Xbox PC title maps onto the Steam list", (await listsOf(steam.game.id)).map((l) => [l.title, l.achievements.filter((a) => a.ids.length).length]), [["Steam Achievements", 3]]);

    const racing = await gameOn("Racing", ["xbox-series"]);
    await Promise.all([1, 2].map(() => ensureExternalLists(prisma, ExternalSource.XBOX, target(racing, "xbox-series"), [incoming("600", ["Lap", "Win"])])));
    check("lists: two calls at once make one list", (await listsOf(racing.game.id)).map((l) => l.achievements.length), [2]);
  }

  console.log("Import");
  {
    const now = new Date("2026-06-15T12:00:00Z");
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
    check("status: played in the last 14 days", [consoleStatusFor(daysAgo(3), now), consoleStatusFor(daysAgo(20), now), consoleStatusFor(null, now)], [
      RunStatus.PLAYING, RunStatus.PAUSED, RunStatus.PAUSED,
    ]);

    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `console-${n()}` } } } });
    const fresh = await gameOn("Fresh", ["xbox-series"]);
    const release = fresh.releases["xbox-series"]!;
    const made = await importConsoleTitle(prisma, u.id, { source: ExternalSource.XBOX, releaseId: release.id, lastPlayedAt: daysAgo(3), tag: { xboxTitleId: "700" }, unlocks: [] }, now);
    const newRun = await prisma.run.findUniqueOrThrow({ where: { id: made.runId } });
    check(
      "import: a new run has no copy, the release's platform, NATIVE, the tag and a status",
      [newRun.copyId, newRun.deviceId, newRun.method, newRun.xboxTitleId, newRun.status, made.ticked, made.trophyEarned],
      [null, (await platform("xbox-series")).id, PlayMethod.NATIVE, "700", RunStatus.PLAYING, 0, false]
    );

    const owned = await gameOn("Owned", ["xbox-one"]);
    const ownedRelease = owned.releases["xbox-one"]!;
    const product = await prisma.product.create({
      data: { name: "Owned", platformId: (await platform("xbox-one")).id, format: ProductFormat.DISC, region: Region.WORLDWIDE, releases: { connect: { id: ownedRelease.id } } },
    });
    const copy = await prisma.copy.create({ data: { userId: u.id, productId: product.id } });
    await prisma.run.create({ data: { userId: u.id, releaseId: ownedRelease.id, status: RunStatus.PAUSED, createdAt: daysAgo(100) } });
    const latest = await prisma.run.create({
      data: { userId: u.id, releaseId: ownedRelease.id, status: RunStatus.COMPLETED, copyId: copy.id, method: PlayMethod.BACKWARD_COMPATIBLE, createdAt: daysAgo(10) },
    });
    const reused = await importConsoleTitle(prisma, u.id, { source: ExternalSource.XBOX, releaseId: ownedRelease.id, lastPlayedAt: daysAgo(1), tag: { xboxTitleId: "701" }, unlocks: [] }, now);
    const after = await prisma.run.findUniqueOrThrow({ where: { id: latest.id } });
    check("import: reuses the latest run whatever its copy, and leaves it as it is", [reused.runId, after.status, after.copyId, after.method, after.xboxTitleId], [
      latest.id, RunStatus.COMPLETED, copy.id, PlayMethod.BACKWARD_COMPATIBLE, null,
    ]);

    const ticks = await gameOn("Ticks", ["ps5"]);
    const ticksRelease = ticks.releases.ps5!;
    await ensureExternalLists(prisma, ExternalSource.PSN, target(ticks, "ps5"), [
      { title: "PlayStation Trophies", countsTowardTrophy: true, achievements: [ach("NPWR9_00:0", "All", AchievementTier.PLATINUM), ach("NPWR9_00:1", "First"), ach("NPWR9_00:2", "Second")] },
      { title: "Extra", countsTowardTrophy: false, achievements: [ach("NPWR9_00:3", "Bonus")] },
    ]);
    const t1 = new Date("2026-01-01T00:00:00Z");
    const t2 = new Date("2026-02-01T00:00:00Z");
    const unlocks = [
      { externalId: "NPWR9_00:0", unlockedAt: t2 },
      { externalId: "NPWR9_00:1", unlockedAt: t1 },
      { externalId: "NPWR9_00:2", unlockedAt: t2 },
    ];
    const tag = { xboxTitleId: "unused" };
    const bonusOnly = await importConsoleTitle(prisma, u.id, { source: ExternalSource.PSN, releaseId: ticksRelease.id, lastPlayedAt: null, tag, unlocks: [{ externalId: "NPWR9_00:3", unlockedAt: t1 }] }, now);
    check("import: a tick in a non-gating list earns no trophy", [bonusOnly.ticked, bonusOnly.trophyEarned], [1, false]);
    const full = await importConsoleTitle(prisma, u.id, { source: ExternalSource.PSN, releaseId: ticksRelease.id, lastPlayedAt: null, tag, unlocks }, now);
    const ticked = await prisma.runAchievement.findMany({ where: { runId: full.runId }, select: { earnedAt: true, achievement: { select: { title: true } } }, orderBy: { achievement: { title: "asc" } } });
    const fullRun = await prisma.run.findUniqueOrThrow({ where: { id: full.runId } });
    check("import: ticks dated by unlock, the Platinum never ticked", ticked.map((t) => [t.achievement.title, t.earnedAt.toISOString()]), [
      ["Bonus", t1.toISOString()], ["First", t1.toISOString()], ["Second", t2.toISOString()],
    ]);
    check("import: the trophy is dated at the last gating unlock", [full.ticked, full.trophyEarned, fullRun.completedAt?.toISOString()], [2, true, t2.toISOString()]);
    const again = await importConsoleTitle(prisma, u.id, { source: ExternalSource.PSN, releaseId: ticksRelease.id, lastPlayedAt: null, tag, unlocks }, now);
    check("import: a second import ticks nothing", [again.runId, again.ticked, again.trophyEarned], [full.runId, 0, false]);
  }

  console.log("Batch");
  {
    const store = memoryConsoleStore();
    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `console-${n()}` } } } });
    await store.savePreview("xbox", u.id, ["a", "b", "c"].map((id) => entry(id, `r-${id}`, null)));
    const imported: string[] = [];
    const batch = (ids: string[], failOn: string | null = null, stopsBatch = false) =>
      runConsoleBatch(prisma, store, "xbox", u.id, ids, {
        refresh: "Open Xbox sync again to refresh your games.",
        syncedAtField: "xboxSyncedAt",
        importOne: async (e) => {
          imported.push(e.id);
          if (e.id === failOn) throw new Error("boom");
          return { runId: `run-${e.id}`, ticked: 1, trophyEarned: false };
        },
        errorFor: () => ({ message: "Nope.", stopsBatch }),
      });
    const refused = async (ids: string[]) => {
      const result = await batch(ids);
      return "error" in result ? result.error.message : null;
    };
    check("batch: 0 or 11 IDs are refused", [await refused([]), await refused(Array.from({ length: 11 }, (_, i) => `x${i}`))], [
      "Pick between 1 and 10 games.", "Pick between 1 and 10 games.",
    ]);
    check("batch: an ID missing from the preview is refused", await refused(["a", "zzz"]), "Open Xbox sync again to refresh your games.");
    check("batch: all failing leaves the synced time alone", [await batch(["a"], "a").then((r) => ("games" in r ? r.games[0]?.error : null)), (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).xboxSyncedAt], ["Nope.", null]);
    imported.length = 0;
    const once = await batch(["a", "a"]);
    check("batch: a repeated ID is imported once", [imported, "games" in once ? once.games.length : -1], [["a"], 1]);

    imported.length = 0;
    const oneFails = await batch(["a", "b", "c"], "b");
    check("batch: one failure, the others import", "games" in oneFails ? oneFails.games.map((g) => [g.id, g.runId, g.error]) : null, [
      ["a", "run-a", null], ["b", null, "Nope."], ["c", "run-c", null],
    ]);
    check("batch: the user's synced time is set", (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).xboxSyncedAt !== null, true);
    check("batch: successes are marked synced", [...(await store.lastSyncs("xbox", u.id)).keys()].sort(), ["a", "c"]);

    imported.length = 0;
    const stopped = await batch(["a", "b", "c"], "b", true);
    check("batch: a failure that stops the batch skips the rest", ["games" in stopped ? stopped.games.map((g) => [g.id, g.error]) : null, imported], [
      [["a", null], ["b", "Nope."], ["c", "Nope."]], ["a", "b"],
    ]);
  }

  console.log("Activity feed");
  {
    const fed = await gameOn("Fed", ["xbox-one"]);
    const u = await prisma.user.create({ data: { profile: { create: { supabaseId: `console-${n()}` } } } });
    const manual = await prisma.run.create({ data: { userId: u.id, releaseId: fed.releases["xbox-one"]!.id, status: RunStatus.PLAYING } });
    const synced = await prisma.run.create({ data: { userId: u.id, releaseId: fed.releases["xbox-one"]!.id, status: RunStatus.PLAYING, xboxTitleId: "800" } });
    const ids = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
    check("feed: a manual run's start is in it", ids.includes(`run-${manual.id}-started`), true);
    check("feed: a run Xbox sync created isn't", ids.includes(`run-${synced.id}-started`), false);
    const psn = await prisma.run.create({ data: { userId: u.id, releaseId: fed.releases["xbox-one"]!.id, status: RunStatus.PLAYING, psnCommunicationId: "NPWR1_00" } });
    const again = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
    check("feed: a run PlayStation sync created isn't", again.includes(`run-${psn.id}-started`), false);
    const ra = await prisma.run.create({ data: { userId: u.id, releaseId: fed.releases["xbox-one"]!.id, status: RunStatus.PLAYING, raGameId: 1446 } });
    const third = (await gql<{ recentRunActivity: { id: string }[] }>(null, `{ recentRunActivity(limit: 50) { id } }`)).recentRunActivity.map((e) => e.id);
    check("feed: a run RetroAchievements sync created isn't", third.includes(`run-${ra.id}-started`), false);
  }
} finally {
  await finish();
}
