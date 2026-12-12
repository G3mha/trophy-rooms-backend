/**
 * Watch Dogs 2: the PSN Trophy List, the Online trophies and the two story DLC lists.
 *
 * Transcribed from import-watch-dogs-2-trophies.ts (titles, descriptions, tiers,
 * order, gating flags), fix-watch-dogs-2-achievement-icons.ts (icons),
 * fix-cup-platinum-icons.ts (the Platinum's redrawn icon) and
 * fix-watch-dogs-2-story-dlc-split.ts (the Story DLC list split into one list
 * per DLC, with their DLC rows).
 *
 * The PS4 list (NPWR10664_00) has 56 trophies: the base game's 50 (1 Platinum
 * / 1 Gold / 14 Silver / 34 Bronze) and three DLC groups outside the
 * Platinum, each Silver: Human Conditions (4), No Compromise (1) and the free
 * Showd0wn mode (1). Steam ships the same 55 without the Platinum
 * (GetGlobalAchievementPercentagesForApp reports 55 for app 447040), so the
 * PSN list is the superset. Titles are PSN's own.
 *
 * Online is never required for a Trophy Rooms trophy, so the five base
 * trophies that need other players (DedSec Events, Bounty Hunter, online
 * co-op and Hacking Invasion) and Showd0wn's PvP trophy go in their own list
 * that doesn't gate the trophy. Human Conditions and No Compromise share one
 * story DLC list that doesn't gate it either, matching PSN. That keeps Prize
 * Catch, whose Off the Hook mission is co-op, optional too. (That shared list
 * is now one list per DLC, below.)
 */

import { AchievementSetType, AchievementTier, DLCType } from "@prisma/client";
import { withIcons, type ListData, type SetSeed } from "../../lib/achievement-lists.js";

const { BRONZE, SILVER, GOLD, PLATINUM } = AchievementTier;

// PSN list order, less the five online trophies.
const BASE_SET: SetSeed = {
  title: "PSN Trophy List",
  countsTowardTrophy: true,
  achievements: [
    { title: "Graduation Day", description: "Win every trophy.", tier: PLATINUM },
    { title: "Who Am I", description: "Erase your past identity in the Blume servers.", tier: BRONZE },
    { title: "Put Your Damn Pants On", description: "Buy some pants after the party.", tier: BRONZE },
    { title: "Menace", description: "Buy a two handed weapon at the 3D printer.", tier: BRONZE },
    { title: "In Style", description: "Buy the Gatorfeet Whine Country footwear.", tier: BRONZE },
    { title: "DedSec-A-Roni", description: "Ride a cable car.", tier: BRONZE },
    { title: "Only God Can Judge Me", description: "Buy a shirt in the Nudle vending machine.", tier: BRONZE },
    { title: "Doggyland", description: "Pet 10 dogs.", tier: BRONZE },
    { title: "Photobombed!", description: "Get photobombed in a selfie.", tier: BRONZE },
    { title: "A Ride to Remember", description: "Drive one of the Unique Vehicles.", tier: BRONZE },
    { title: "Bad Boys", description: "Hijack a boat.", tier: BRONZE },
    { title: "Something To Ride", description: "Hijack a bus.", tier: BRONZE },
    { title: "Researcher", description: "Collect all the Key Data hidden in the world.", tier: SILVER },
    { title: "Smooth Felon", description: "Escape a Level 5 felony.", tier: BRONZE },
    {
      title: "Miniroadtrip!",
      description: "Drive 4 km in the world while driving the Merengue from Elek Motors.",
      tier: BRONZE,
    },
    { title: "Knock You Out", description: "Do a stealth takedown on 30 enemies.", tier: BRONZE },
    { title: "Jump Around", description: "Do a 140 meters long jump while driving a vehicle.", tier: BRONZE },
    { title: "Earn your Sea Legs", description: "Do a sailboat race.", tier: BRONZE },
    { title: "Roboteer", description: "Hack a robot.", tier: BRONZE },
    { title: "Third Time's the Charm", description: "Make 3 jumps in a row aboard a vehicle.", tier: BRONZE },
    { title: "Hold My Hair", description: "Take a picture of someone vomiting.", tier: BRONZE },
    { title: "Let Me Ride", description: "Travel 200 meters on top of a car by hacking it.", tier: BRONZE },
    {
      title: "Feeding Frenzy",
      description: "Use the \"Call the cops\" hack on the donut-disguised man in Haight-Ashbury.",
      tier: BRONZE,
    },
    { title: "Got The Shutterbug", description: "Take 25 ScoutX location pictures.", tier: BRONZE },
    { title: "One-Man Garage", description: "Buy 25 cars in car dealerships.", tier: BRONZE },
    { title: "Pimp My eKart", description: "Get all the eKart upgrades.", tier: BRONZE },
    { title: "App'ing Around", description: "Buy all the apps in the App Shop.", tier: BRONZE },
    { title: "I Get Around", description: "Do a drone race.", tier: BRONZE },
    { title: "Ain't No Stopping", description: "Do a bike race.", tier: BRONZE },
    { title: "The Fox", description: "Finish Operation: Shadow.", tier: BRONZE },
    { title: "Joined the Mile High Club", description: "Finish Operation: Hack teh World.", tier: SILVER },
    { title: "Picking Up the Pieces", description: "Finish Operation: Looking Glass.", tier: SILVER },
    { title: "Baby, I Got Your Money", description: "Finish Operation: False Profits.", tier: SILVER },
    { title: "Knight Ridden", description: "Finish Operation: Cyber Driver.", tier: SILVER },
    { title: "No Place Like Haum", description: "Finish Operation: Haum Sweet Haum.", tier: SILVER },
    { title: "Informer", description: "Finish Operation: Limp Nudle.", tier: SILVER },
    { title: "100% Legit", description: "Finish Operation: $911.", tier: SILVER },
    { title: "Hypnotize", description: "Finish Operation: W4tched.", tier: SILVER },
    { title: "Old School Justice", description: "Finish Operation: Eye for An Eye.", tier: SILVER },
    { title: "Sabotage", description: "Finish Operation: Hacker War.", tier: SILVER },
    { title: "Make Every Voice Count", description: "Finish Operation: Power to the Sheeple.", tier: SILVER },
    { title: "The Itsy Bitsy Spider", description: "Finish Operation: Robot Wars.", tier: SILVER },
    { title: "You're On A Boat!", description: "Finish Operation: Shanghaied.", tier: SILVER },
    { title: "Leaks and Leaks", description: "Finish Operation: Ubistolen.", tier: BRONZE },
    { title: "Hack the World", description: "Trigger the hack of the century.", tier: GOLD },
  ],
};

// The base game's five, then Showd0wn's.
const ONLINE_SET: SetSeed = {
  title: "Online trophies",
  countsTowardTrophy: false,
  achievements: [
    { title: "One of the Gang", description: "Complete 5 DedSec Events.", tier: BRONZE },
    { title: "Natural Born Killer", description: "Neutralize 1 Hunter in Bounty Hunter mode.", tier: BRONZE },
    {
      title: "Please Marcus, Don't Hurt Them",
      description: "Successfully neutralize 5 fugitives in Bounty Hunter.",
      tier: BRONZE,
    },
    { title: "Hold My Hand", description: "Successfully complete an online Co-op Operation.", tier: BRONZE },
    { title: "Troll'r", description: "Successfully invade another hacker.", tier: BRONZE },
    { title: "It's the Final Showd0wn", description: "Reach the maximum win streak bonus in Showd0wn.", tier: SILVER },
  ],
};

// Human Conditions, then No Compromise.
const STORY_DLC_SET: SetSeed = {
  title: "Story DLC",
  countsTowardTrophy: false,
  achievements: [
    { title: "Not the Pizza Guy", description: "Finish Operation: Bad Medicine.", tier: SILVER },
    { title: "The Score of Your Life", description: "Finish Operation: Automata.", tier: SILVER },
    { title: "Nanotriumph", description: "Finish Operation: Caustic Progress.", tier: SILVER },
    { title: "Prize Catch", description: "Finish Operation: Off the Hook.", tier: SILVER },
    { title: "That Escalated Quickly", description: "Finish Operation: Moscow Gambit.", tier: SILVER },
  ],
};

// These are the game's own PS4 trophy icons (NPWR10664_00), taken from
// Sony's trophy image server. All but the Platinum draw a dotted ring near
// the edge, which doubled up with the card's tier ring, so those 55 are
// cropped to the 196px square inside it. Everything is scaled to 256px and
// hosted on the Cloudflare R2 bucket behind assets.trophyrooms.org. File
// names carry a content hash, so a replaced icon gets a new URL instead of a
// stale cache.
const ICON_BASE = "https://assets.trophyrooms.org/achievements/watch-dogs-2/";

const ICONS: Record<string, string> = {
  // fix-cup-platinum-icons.ts: PSN's own Platinum (graduation-day-19845696.webp) is a cup. This is the
  // series' emblem as a dot matrix inside the dotted ring, traced from the official "magnifier" trophy icon
  "Graduation Day": "graduation-day-0ed66eb0.webp",
  "Who Am I": "who-am-i-dc4c1a27.webp",
  "Put Your Damn Pants On": "put-your-damn-pants-on-2c06250b.webp",
  "Menace": "menace-c2d65bfd.webp",
  "In Style": "in-style-bb6e1632.webp",
  "DedSec-A-Roni": "dedsec-a-roni-4bf4a3be.webp",
  "Only God Can Judge Me": "only-god-can-judge-me-c7d52038.webp",
  "Doggyland": "doggyland-e25ae085.webp",
  "Photobombed!": "photobombed-f47fc69e.webp",
  "A Ride to Remember": "a-ride-to-remember-5c7bfb43.webp",
  "Bad Boys": "bad-boys-6a07816a.webp",
  "Something To Ride": "something-to-ride-a0c23ea4.webp",
  "Researcher": "researcher-83336b3f.webp",
  "Smooth Felon": "smooth-felon-5ba6d954.webp",
  "Miniroadtrip!": "miniroadtrip-4547c320.webp",
  "Knock You Out": "knock-you-out-d018db09.webp",
  "Jump Around": "jump-around-ab7fbc5e.webp",
  "Earn your Sea Legs": "earn-your-sea-legs-140c0d6e.webp",
  "Roboteer": "roboteer-1f87ff6f.webp",
  "Third Time's the Charm": "third-times-the-charm-60c71354.webp",
  "Hold My Hair": "hold-my-hair-d969019e.webp",
  "Let Me Ride": "let-me-ride-0be411b8.webp",
  "One of the Gang": "one-of-the-gang-360728e1.webp",
  "Natural Born Killer": "natural-born-killer-20ec7c29.webp",
  "Please Marcus, Don't Hurt Them": "please-marcus-dont-hurt-them-b84b561e.webp",
  "Hold My Hand": "hold-my-hand-60d71295.webp",
  "Feeding Frenzy": "feeding-frenzy-5a06cab8.webp",
  "Troll'r": "trollr-9fd9afdc.webp",
  "Got The Shutterbug": "got-the-shutterbug-004058fb.webp",
  "One-Man Garage": "one-man-garage-8d158d4c.webp",
  "Pimp My eKart": "pimp-my-ekart-3ff3a315.webp",
  "App'ing Around": "apping-around-dae9a9d9.webp",
  "I Get Around": "i-get-around-2b3fc23a.webp",
  "Ain't No Stopping": "aint-no-stopping-0b4f831b.webp",
  "The Fox": "the-fox-3673d0f7.webp",
  "Joined the Mile High Club": "joined-the-mile-high-club-28a86186.webp",
  "Picking Up the Pieces": "picking-up-the-pieces-5b1b5672.webp",
  "Baby, I Got Your Money": "baby-i-got-your-money-5c180f86.webp",
  "Knight Ridden": "knight-ridden-eb5e9dfc.webp",
  "No Place Like Haum": "no-place-like-haum-37908a23.webp",
  "Informer": "informer-f5392bc0.webp",
  "100% Legit": "100-legit-5c799925.webp",
  "Hypnotize": "hypnotize-fe07f0b2.webp",
  "Old School Justice": "old-school-justice-ae9cb0ff.webp",
  "Sabotage": "sabotage-27d099c4.webp",
  "Make Every Voice Count": "make-every-voice-count-cc329f95.webp",
  "The Itsy Bitsy Spider": "the-itsy-bitsy-spider-03761bad.webp",
  "You're On A Boat!": "youre-on-a-boat-597be4a5.webp",
  "Leaks and Leaks": "leaks-and-leaks-45df0eaf.webp",
  "Hack the World": "hack-the-world-272b8b97.webp",
  "Not the Pizza Guy": "not-the-pizza-guy-663976f8.webp",
  "The Score of Your Life": "the-score-of-your-life-f7af30cd.webp",
  "Nanotriumph": "nanotriumph-49651cbd.webp",
  "Prize Catch": "prize-catch-c4818643.webp",
  "That Escalated Quickly": "that-escalated-quickly-28840d2c.webp",
  "It's the Final Showd0wn": "its-the-final-showd0wn-b47a0227.webp",
};

// fix-watch-dogs-2-story-dlc-split.ts: a list links to one DLC, so the Story DLC list became one list per
// pack, each trophy in the pack whose operation it names, with the old list's flags. IGDB 27349 and 28377;
// their dates (2017-02-21, 2017-05-18) have no column now.
const PACKS = [
  {
    name: "Human Conditions",
    description: "Three World Stories about biotech, medicine and the scandals behind them in San Francisco.",
    trophies: ["Not the Pizza Guy", "The Score of Your Life", "Nanotriumph"],
  },
  {
    name: "No Compromise",
    description: "A new operation where a DedSec job goes wrong and the Russian mafia gets involved.",
    trophies: ["Prize Catch", "That Escalated Quickly"],
  },
];

// No IGDB id for this game anywhere in the repo, so the slug finds it
const GAME = { slug: "watch-dogs-2" };

export const lists: ListData[] = withIcons(
  [
    { game: GAME, type: AchievementSetType.OFFICIAL, ...BASE_SET },
    { game: GAME, type: AchievementSetType.OFFICIAL, ...ONLINE_SET },
    ...PACKS.map((pack) => ({
      game: GAME,
      type: AchievementSetType.OFFICIAL,
      title: pack.name,
      countsTowardTrophy: STORY_DLC_SET.countsTowardTrophy,
      dlc: { name: pack.name, type: DLCType.DLC, description: pack.description },
      achievements: STORY_DLC_SET.achievements.filter((achievement) => pack.trophies.includes(achievement.title)),
    })),
  ],
  ICONS,
  ICON_BASE
);
