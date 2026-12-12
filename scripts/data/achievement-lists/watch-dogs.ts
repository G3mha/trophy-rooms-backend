/**
 * Watch Dogs: the PSN Trophy List, the Online trophies and Bad Blood.
 *
 * Transcribed from import-watch-dogs-trophies.ts (titles, descriptions, tiers,
 * order, gating flags), fix-watch-dogs-achievement-icons.ts (icons),
 * fix-cup-platinum-icons.ts (the Platinum's redrawn icon) and
 * import-dlcs-for-trophy-lists.ts (Bad Blood's DLC).
 *
 * The PS4 list (NPWR05212_00) has 50 trophies: the base game's 40 (1 Platinum
 * / 2 Gold / 19 Silver / 18 Bronze) and the Bad Blood DLC's 10 Bronze in their
 * own group outside the Platinum. Steam ships the same 49 without the
 * Platinum (GetGlobalAchievementPercentagesForApp reports 49 for app 243470),
 * so the PSN list is the superset. Titles are PSN's own, typos included
 * ("Second Amendement").
 *
 * Online is never required for a Trophy Rooms trophy, so the five base
 * trophies that need other players (Online Hacking, Online Tailing, Online
 * Races, and being tailed by invaders) go in their own list that doesn't gate
 * the trophy. Bad Blood doesn't gate it either, matching PSN, which also keeps
 * its one co-op trophy (Tag Team) optional.
 */

import { AchievementSetType, AchievementTier, DLCType } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// PSN list order, less the five online trophies.
const BASE_SET: SetSeed = {
  title: "PSN Trophy List",
  countsTowardTrophy: true,
  achievements: [
    {
      title: "100% Clear",
      description: "This is the platinum trophy and is unlocked automatically when all the trophies have been unlocked.",
      tier: PLATINUM,
    },
    { title: "Hello World", description: "Take down Maurice.", tier: BRONZE },
    { title: "End of Line", description: "Complete 40 Fixer Contracts.", tier: SILVER },
    { title: "Basest Base", description: "Complete every Gang Hideout.", tier: SILVER },
    { title: "They Call Him The Vigilante", description: "Complete every Investigation.", tier: SILVER },
    { title: "Peephole", description: "Complete every Privacy Invasion.", tier: SILVER },
    { title: "Road Rage", description: "Complete every Criminal Convoy.", tier: SILVER },
    { title: "Enforcer", description: "Use the Crime Detection System to take down 20 confirmed criminals.", tier: BRONZE },
    { title: "Family Man", description: "Complete Act 1.", tier: BRONZE },
    { title: "Who Is Raymond Kenney?", description: "Complete Act 2.", tier: BRONZE },
    { title: "One Down, One to Go", description: "Complete Act 3.", tier: BRONZE },
    { title: "Vengeance", description: "Complete Act 4.", tier: SILVER },
    { title: "Log Off", description: "Complete Act 5.", tier: GOLD },
    { title: "Hard Crash", description: "Perform 10 vehicle take downs.", tier: BRONZE },
    {
      title: "Communication Fail",
      description: "Using non-lethal takedown, stop 10 civilians from calling to report you.",
      tier: BRONZE,
    },
    { title: "Bookmarked", description: "Tag 100 enemies.", tier: SILVER },
    { title: "Power Cycle", description: "Participate in 5 different City Games.", tier: BRONZE },
    { title: "Magic Smoke", description: "Kill 4 enemies within a single instance of Focus.", tier: BRONZE },
    { title: "Escape Loop", description: "Escape 15 police chases.", tier: BRONZE },
    { title: "Free Radical", description: "Escape a level 5 police chase.", tier: SILVER },
    { title: "White Rabbit Object", description: "Escape 15 police scans.", tier: SILVER },
    { title: "Scanproof", description: "Escape a level 5 police scan.", tier: SILVER },
    { title: "Hardware Fail", description: "Shoot out a tire on 15 different vehicles.", tier: SILVER },
    { title: "Black Hat Trick", description: "Kill 3 enemies with a single IED.", tier: SILVER },
    {
      title: "Revoking Client Privileges",
      description: "Complete the final mission in the Human Traffic Investigation.",
      tier: BRONZE,
    },
    {
      title: "Saturday Night Special",
      description: "Complete the final mission in the Weapons Trade Investigation.",
      tier: BRONZE,
    },
    { title: "Sanity Check", description: "Collect all 8 Burner Phones.", tier: BRONZE },
    { title: "Read-only", description: "Complete the final mission in the QR Code Investigation.", tier: BRONZE },
    {
      title: "Darkness Looms",
      description: "Complete the final mission of the Missing Persons Investigation.",
      tier: BRONZE,
    },
    { title: "Geolocated", description: "Check in at every Hotspot.", tier: SILVER },
    { title: "Disk Space Full", description: "Unlock every song with the SongSneak app.", tier: SILVER },
    { title: "Social Lubricant", description: "Complete level 10 against all 3 Drinking Game opponents.", tier: BRONZE },
    { title: "System Mangler", description: "Complete every ctOS Breach.", tier: SILVER },
    { title: "Freeware", description: "Unlock every Skill in the Skills Tree.", tier: GOLD },
    { title: "Clear Signals", description: "Unlock every ctOS Tower.", tier: SILVER },
  ],
};

const ONLINE_SET: SetSeed = {
  title: "Online trophies",
  countsTowardTrophy: false,
  achievements: [
    {
      title: "Hackification",
      description: "Invade and successfully hack 10 enemy Fixers in Online Hacking.",
      tier: SILVER,
    },
    {
      title: "Piggyback",
      description: "Invade and successfully observe 10 enemy Fixers in Online Tailing.",
      tier: SILVER,
    },
    { title: "Superhighway", description: "Complete 10 Public Online Races.", tier: BRONZE },
    { title: "Stealth Cookie", description: "Complete an Online Tailing without being detected.", tier: SILVER },
    { title: "Traced", description: "Get tailed 5 times.", tier: BRONZE },
  ],
};

const BAD_BLOOD_SET: SetSeed = {
  title: "Bad Blood",
  countsTowardTrophy: false,
  achievements: [
    { title: "T-Bone: Friends in Need", description: "Complete Act 1.", tier: BRONZE },
    { title: "T-Bone: No Easy Fix", description: "Complete Act 2.", tier: BRONZE },
    { title: "T-Bone: Pest Control", description: "Complete Act 3.", tier: BRONZE },
    { title: "T-Bone: Mob Ruled", description: "Complete 20 Chicago South Club contracts.", tier: BRONZE },
    { title: "T-Bone: Second Amendement", description: "Complete 20 Militia contracts.", tier: BRONZE },
    { title: "T-Bone: Unfixable", description: "Complete 20 Fixer contracts.", tier: BRONZE },
    { title: "T-Bone: Full Circuit", description: "Complete 29 driving missions.", tier: BRONZE },
    { title: "T-Bone: Tag Team", description: "Complete 10 coop missions.", tier: BRONZE },
    { title: "T-Bone: Looking For Trouble", description: "Complete all side investigations.", tier: BRONZE },
    { title: "T-Bone: Negative Eugenics", description: "Kill 4 enemies at once by blowing up the RC Car.", tier: BRONZE },
  ],
};

// These are the game's own PS4 trophy icons (NPWR05212_00), taken from
// Sony's trophy image server, flattened onto black where the corners are
// transparent and scaled from 240 to 256px. They're hosted on the Cloudflare
// R2 bucket behind assets.trophyrooms.org. File names carry a content hash,
// so a replaced icon gets a new URL instead of a stale cache.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/watch-dogs/";

const ICONS: Record<string, string> = {
  // fix-cup-platinum-icons.ts: PSN's own Platinum (100-clear-bcc39bdf.webp) is a cup. This is the series'
  // fox emblem in white line work inside a wire ring
  "100% Clear": "100-clear-ae406fa6.webp",
  "Hello World": "hello-world-cf14d4b4.webp",
  "End of Line": "end-of-line-8dff26f6.webp",
  "Basest Base": "basest-base-e3e3c52b.webp",
  "They Call Him The Vigilante": "they-call-him-the-vigilante-a4e1cc00.webp",
  "Peephole": "peephole-b795c808.webp",
  "Road Rage": "road-rage-c09f04e4.webp",
  "Enforcer": "enforcer-4f729a64.webp",
  "Family Man": "family-man-e0607f5b.webp",
  "Who Is Raymond Kenney?": "who-is-raymond-kenney-29bf35bf.webp",
  "One Down, One to Go": "one-down-one-to-go-de83a6df.webp",
  "Vengeance": "vengeance-068fc9c1.webp",
  "Log Off": "log-off-99039c10.webp",
  "Hard Crash": "hard-crash-32eec60f.webp",
  "Communication Fail": "communication-fail-9970a4bf.webp",
  "Bookmarked": "bookmarked-18a94746.webp",
  "Power Cycle": "power-cycle-23acadfb.webp",
  "Magic Smoke": "magic-smoke-7edd081a.webp",
  "Escape Loop": "escape-loop-288cc464.webp",
  "Free Radical": "free-radical-efb64ecf.webp",
  "White Rabbit Object": "white-rabbit-object-2542688c.webp",
  "Scanproof": "scanproof-f7366111.webp",
  "Hardware Fail": "hardware-fail-31b712c9.webp",
  "Black Hat Trick": "black-hat-trick-3be7ff9f.webp",
  "Revoking Client Privileges": "revoking-client-privileges-98f2a21f.webp",
  "Saturday Night Special": "saturday-night-special-ecddbcd5.webp",
  "Sanity Check": "sanity-check-f7fcbbbd.webp",
  "Read-only": "read-only-7dab2837.webp",
  "Darkness Looms": "darkness-looms-90469c6d.webp",
  "Geolocated": "geolocated-738dae51.webp",
  "Disk Space Full": "disk-space-full-eb784030.webp",
  "Social Lubricant": "social-lubricant-539ad0f6.webp",
  "Hackification": "hackification-9fb4d745.webp",
  "Piggyback": "piggyback-3ca19fd6.webp",
  "Superhighway": "superhighway-9802d1a4.webp",
  "System Mangler": "system-mangler-f71055fc.webp",
  "Stealth Cookie": "stealth-cookie-d0bac5b4.webp",
  "Freeware": "freeware-5f803578.webp",
  "Traced": "traced-62ded1bb.webp",
  "Clear Signals": "clear-signals-7f021cd6.webp",
  "T-Bone: Friends in Need": "t-bone-friends-in-need-6c5a831d.webp",
  "T-Bone: No Easy Fix": "t-bone-no-easy-fix-653e221a.webp",
  "T-Bone: Pest Control": "t-bone-pest-control-d95a761b.webp",
  "T-Bone: Mob Ruled": "t-bone-mob-ruled-1f618b26.webp",
  "T-Bone: Second Amendement": "t-bone-second-amendement-d52039f7.webp",
  "T-Bone: Unfixable": "t-bone-unfixable-1258db30.webp",
  "T-Bone: Full Circuit": "t-bone-full-circuit-77001286.webp",
  "T-Bone: Tag Team": "t-bone-tag-team-8b0ef1b0.webp",
  "T-Bone: Looking For Trouble": "t-bone-looking-for-trouble-4aad1d0b.webp",
  "T-Bone: Negative Eugenics": "t-bone-negative-eugenics-ad97336a.webp",
};

// import-dlcs-for-trophy-lists.ts: IGDB 17473. Its date (2014-09-29) has no column now.
const BAD_BLOOD = {
  name: "Bad Blood",
  type: DLCType.DLC,
  description: "A new story as T-Bone Grady, on the run from Blume in Chicago.",
};

// No IGDB id for this game anywhere in the repo, so the slug finds it
const GAME = { slug: "watch-dogs" };

export const lists: ListData[] = withIcons(
  [
    { game: GAME, type: AchievementSetType.OFFICIAL, ...BASE_SET },
    { game: GAME, type: AchievementSetType.OFFICIAL, ...ONLINE_SET },
    { game: GAME, type: AchievementSetType.OFFICIAL, ...BAD_BLOOD_SET, dlc: BAD_BLOOD },
  ],
  ICONS,
  ICON_BASE
);
