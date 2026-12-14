/**
 * What RetroAchievements linking and sync reach outside the database: RA and
 * the preview store. Checks swap them with setRaDeps.
 */

import { memoryConsoleStore, redisConsoleStore, type ConsoleStore } from "../console-sync/store.js";
import { raApi, type RaApi } from "./api.js";

export interface RaDeps {
  ra: RaApi;
  store: ConsoleStore;
}

let override: RaDeps | null = null;

/** Swaps every outside system (checks, local scripts). Null restores the real ones. */
export function setRaDeps(next: RaDeps | null): void {
  override = next;
}

let localStore: ConsoleStore | null = null;

/**
 * The override, else RA with Redis. Null without RA_KEY_SECRET, since no key
 * can be kept or opened. Without Redis, a local server keeps previews in
 * memory; production returns null.
 */
export function raDeps(): RaDeps | null {
  if (override) return override;
  if (!process.env.RA_KEY_SECRET) return null;
  const store = redisConsoleStore();
  if (store) return { ra: raApi, store };
  if (process.env.NODE_ENV === "production") return null;
  return { ra: raApi, store: (localStore ??= memoryConsoleStore()) };
}
