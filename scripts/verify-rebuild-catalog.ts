/**
 * Check scripts/rebuild-catalog.sh's database guard without running a step:
 * each target is given with an unknown option, so a target the guard lets
 * through stops at the usage line (exit 2) and one it refuses exits 1. HOME
 * points at a temp folder, so the fake dumps sit in its Backups/databases and
 * never in the real one.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-rebuild-catalog.ts
 *
 * Exits non-zero if any check fails.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, finish } from "./lib/verify.js";

const script = fileURLToPath(new URL("./rebuild-catalog.sh", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "verify-rebuild-"));
const backups = join(home, "Backups", "databases", "db.example.com_5432");
mkdirSync(backups, { recursive: true });

// A dump the way db-backup leaves it: the file, and <dump>.json saying whether it was verified (null: no .json)
const dump = (path: string, verified: boolean | null, ageMs = 0) => {
  writeFileSync(path, "");
  if (verified !== null) writeFileSync(`${path}.json`, JSON.stringify({ verified }));
  const at = (Date.now() - ageMs) / 1000;
  utimesSync(path, at, at);
  return path;
};
const fresh = dump(join(backups, "fresh.dump"), true);
const stale = dump(join(backups, "stale.dump"), true, 2 * 60 * 60_000);
const unverified = dump(join(backups, "unverified.dump"), false);
const noRecord = dump(join(backups, "no-record.dump"), null);
const outside = dump(join(home, "outside.dump"), true);

const envFile = join(home, "catalog.env");
writeFileSync(
  envFile,
  [
    'REMOTE_URL="postgresql://postgres:hunter2@db.example.com:5432/postgres"',
    "export LOCAL_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev",
    "HOST_PARAM_URL=postgresql://postgres@127.0.0.1:5499/trophy_dev?host=db.example.com",
  ].join("\n")
);
const remote = ["--env-file", envFile, "REMOTE_URL"];

// The exit code and whether the guard refused, for a target given with an unknown option
const run = (target: string[], dbBackup = "") =>
  spawnSync("bash", [script, ...target, "--not-an-option"], { env: { ...process.env, HOME: home, DB_BACKUP: dbBackup }, encoding: "utf8" });
const guard = (target: string[], dbBackup = "") => {
  const result = run(target, dbBackup);
  return [result.status, result.stderr.includes("Refusing")];
};
const PASSES = [2, false];
const REFUSED = [1, true];

check("127.0.0.1 on port 5499 is local", guard(["postgresql://postgres@127.0.0.1:5499/trophy_dev"]), PASSES);
check("localhost on port 5499 is local", guard(["postgresql://postgres@localhost:5499/trophy_dev"]), PASSES);
check("127.0.0.1 on another port needs a backup", guard(["postgresql://postgres@127.0.0.1:5432/trophy"]), REFUSED);
check("localhost with no port (5432) needs a backup", guard(["postgresql://postgres@localhost/trophy"]), REFUSED);
check("a remote URL on the command line is refused, even with a fresh backup: it goes in an env file", guard(["postgresql://postgres@db.example.com:5432/postgres"], fresh), REFUSED);
check("a remote URL from an env file needs a backup", guard(remote), REFUSED);
check("a remote URL from an env file with a fresh, verified backup passes", guard(remote, fresh), PASSES);
check("~/ in DB_BACKUP is the home folder, as db-guard reads it", guard(remote, "~/Backups/databases/db.example.com_5432/fresh.dump"), PASSES);
check("any other file isn't a backup", guard(remote, "/etc/hosts"), REFUSED);
check("a backup that isn't a file doesn't count", guard(remote, join(backups, "missing.dump")), REFUSED);
check("a backup more than an hour old doesn't count", guard(remote, stale), REFUSED);
check("a backup db-backup didn't verify doesn't count", guard(remote, unverified), REFUSED);
check("a backup with no record next to it doesn't count", guard(remote, noRecord), REFUSED);
check("a verified dump outside ~/Backups/databases doesn't count", guard(remote, outside), REFUSED);
check("a local URL from an env file needs no backup", guard(["--env-file", envFile, "LOCAL_URL"]), PASSES);
check("a variable the env file lacks is refused", guard(["--env-file", envFile, "NO_SUCH_URL"], fresh), REFUSED);
check("a host query parameter is refused, even on 127.0.0.1:5499", guard(["postgresql://postgres@127.0.0.1:5499/trophy_dev?host=db.example.com"]), REFUSED);
check("a host query parameter is refused even with a backup", guard(["--env-file", envFile, "HOST_PARAM_URL"], fresh), REFUSED);
const passed = run(remote, fresh);
check("the env file's password never shows in the output", (passed.stdout + passed.stderr).includes("hunter2"), false);

await finish();
