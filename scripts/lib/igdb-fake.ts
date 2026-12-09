/**
 * Offline stand-ins for IGDB: a transport that answers by endpoint and body
 * from scripts/fixtures/igdb/, can be scripted to fail, and a fake clock whose
 * sleep advances time instead of waiting.
 */

import { readFileSync } from "node:fs";
import type { IgdbClock, IgdbTransport } from "../../src/lib/igdb.js";

const FIXTURES = new URL("../fixtures/igdb/", import.meta.url);

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(new URL(`${name}.json`, FIXTURES), "utf8")) as T;
}

export function fakeClock(): IgdbClock & { elapsed(): number } {
  let t = 1_000_000;
  const start = t;
  const waiters: { wake: number; resolve: () => void }[] = [];
  // Runs once everything else is idle (setImmediate), then wakes sleepers in time order,
  // so concurrent sleeps overlap instead of adding up.
  const pump = () =>
    setImmediate(() => {
      waiters.sort((a, b) => a.wake - b.wake);
      const next = waiters.shift();
      if (!next) return;
      t = Math.max(t, next.wake);
      next.resolve();
      if (waiters.length) pump();
    });
  return {
    now: () => t,
    sleep: (ms) =>
      new Promise<void>((resolve) => {
        waiters.push({ wake: t + ms, resolve });
        pump();
      }),
    elapsed: () => t - start,
  };
}

export type FakeFailure = number | "network";

export function fakeTransport(opts: { tokenExpiresIn?: number } = {}) {
  const calls: { endpoint: string; body: string }[] = [];
  const failures: FailureQueue = [];
  let tokenFetches = 0;

  const transport: IgdbTransport = {
    async fetchToken() {
      tokenFetches++;
      return { access_token: "fake-token", expires_in: opts.tokenExpiresIn ?? 5_000_000 };
    },
    async post(endpoint, body) {
      calls.push({ endpoint, body });
      const failure = failures.shift();
      if (failure === "network") throw new Error("fetch failed");
      if (failure !== undefined) return { status: failure, text: "failure" };
      return { status: 200, text: JSON.stringify(answer(endpoint, body)) };
    },
  };

  return {
    transport,
    calls,
    /** The next calls fail with these statuses (or "network"), in order. */
    failNext: (...codes: FakeFailure[]) => void failures.push(...codes),
    tokenFetches: () => tokenFetches,
  };
}

type FailureQueue = FakeFailure[];

function answer(endpoint: string, body: string): unknown {
  const offset = Number(/offset (\d+)/.exec(body)?.[1] ?? 0);
  if (endpoint === "games") {
    if (body.includes("version_parent = (")) return offset ? [] : fixture("editions");
    if (body.includes("version_parent = null")) return offset ? [] : fixture("games-platform");
    if (body.includes("remakes")) return fixture("related");
    return fixture("games-by-id");
  }
  if (endpoint === "release_dates") return offset ? [] : fixture("release-dates");
  if (endpoint === "covers") return fixture("covers");
  if (endpoint === "platforms") return fixture("platforms");
  return [];
}
