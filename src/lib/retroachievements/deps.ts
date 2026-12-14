/**
 * What RetroAchievements linking and sync reach outside the database: RA
 * (with our key), the pending link codes, and the preview store. Checks swap
 * them all with setRaDeps.
 */

import { memoryConsoleStore, redisConsoleStore, type ConsoleStore } from "../console-sync/store.js";
import { memoryLinkStore, redisLinkStore, type LinkStore } from "../psn/link.js";
import { raApi, type RaApi } from "./api.js";

export interface RaDeps {
  ra: RaApi;
  links: LinkStore;
  store: ConsoleStore;
}

let override: RaDeps | null = null;

/** Swaps every outside system (checks, local scripts). Null restores the real ones. */
export function setRaDeps(next: RaDeps | null): void {
  override = next;
}

let local: Omit<RaDeps, "ra"> | null = null;

/** The override, else RA with Redis. Without Redis, a local server keeps everything in memory; production returns null. */
export function raDeps(): RaDeps | null {
  if (override) return override;
  const links = redisLinkStore("ra-link");
  const store = redisConsoleStore();
  if (links && store) return { ra: raApi, links, store };
  if (process.env.NODE_ENV === "production") return null;
  local ??= { links: memoryLinkStore(), store: memoryConsoleStore() };
  return { ra: raApi, ...local };
}
