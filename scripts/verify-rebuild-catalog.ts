/**
 * Check scripts/rebuild-catalog.sh's database guard without running a step:
 * each URL is given with an unknown option, so a URL the guard lets through
 * stops at the usage line (exit 2) and one it refuses exits 1.
 *
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:5499/trophy_test \
 *   npx tsx scripts/verify-rebuild-catalog.ts
 *
 * Exits non-zero if any check fails.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, finish } from "./lib/verify.js";

const script = fileURLToPath(new URL("./rebuild-catalog.sh", import.meta.url));
const backup = join(mkdtempSync(join(tmpdir(), "verify-rebuild-")), "dump.sql");
writeFileSync(backup, "");

// The exit code and whether the guard refused, for a URL given with an unknown option
const guard = (url: string, dbBackup = "") => {
  const result = spawnSync("bash", [script, url, "--not-an-option"], { env: { ...process.env, DB_BACKUP: dbBackup }, encoding: "utf8" });
  return [result.status, result.stderr.includes("Refusing")];
};
const PASSES = [2, false];
const REFUSED = [1, true];

check("127.0.0.1 on port 5499 is local", guard("postgresql://postgres@127.0.0.1:5499/trophy_dev"), PASSES);
check("localhost on port 5499 is local", guard("postgresql://postgres@localhost:5499/trophy_dev"), PASSES);
check("127.0.0.1 on another port needs a backup", guard("postgresql://postgres@127.0.0.1:5432/trophy"), REFUSED);
check("localhost with no port (5432) needs a backup", guard("postgresql://postgres@localhost/trophy"), REFUSED);
check("a remote host needs a backup", guard("postgresql://postgres@db.example.com:5432/postgres"), REFUSED);
check("a remote host with a backup passes", guard("postgresql://postgres@db.example.com:5432/postgres", backup), PASSES);
check("a backup that isn't a file doesn't count", guard("postgresql://postgres@db.example.com:5432/postgres", "/nonexistent/dump.sql"), REFUSED);
check("a host query parameter is refused, even on 127.0.0.1:5499", guard("postgresql://postgres@127.0.0.1:5499/trophy_dev?host=db.example.com"), REFUSED);
check("a host query parameter is refused even with a backup", guard("postgresql://postgres@127.0.0.1:5499/trophy_dev?host=/tmp", backup), REFUSED);

await finish();
