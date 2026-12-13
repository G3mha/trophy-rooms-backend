/**
 * What PlayStation linking and sync reach outside the database: Sony
 * (through our reading account), the pending link codes, and the preview
 * store. Checks swap them all with setPsnDeps.
 */

import { memoryConsoleStore, redisConsoleStore, type ConsoleStore } from "../console-sync/store.js";
import { psnApi, type PsnApi } from "./api.js";
import { memoryLinkStore, redisLinkStore, type LinkStore } from "./link.js";

export interface PsnDeps {
  psn: PsnApi;
  links: LinkStore;
  store: ConsoleStore;
}

let override: PsnDeps | null = null;

/** Swaps every outside system (checks, local scripts). Null restores the real ones. */
export function setPsnDeps(next: PsnDeps | null): void {
  override = next;
}

let local: Omit<PsnDeps, "psn"> | null = null;

/** The override, else Sony with Redis. Without Redis, a local server keeps everything in memory; production returns null. */
export function psnDeps(): PsnDeps | null {
  if (override) return override;
  const links = redisLinkStore();
  const store = redisConsoleStore();
  if (links && store) return { psn: psnApi, links, store };
  if (process.env.NODE_ENV === "production") return null;
  local ??= { links: memoryLinkStore(), store: memoryConsoleStore() };
  return { psn: psnApi, ...local };
}
