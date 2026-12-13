/**
 * Says whether our PlayStation reading account still signs in, how long its
 * tokens last, and, with --online-id, whether a profile and its About Me
 * read. Read-only. Prints no token.
 *
 *   npx tsx scripts/check-psn-account.ts [--online-id <id>]
 *
 * Needs PSN_NPSSO in .env (or the environment). When it fails, sign in to
 * playstation.com as the reading account, copy the npsso from
 * https://ca.account.sony.com/api/v1/ssocookie and set it again.
 */
import "dotenv/config";
import { exchangeAccessCodeForAuthTokens, exchangeNpssoForAccessCode } from "psn-api";
import { psnApi } from "../src/lib/psn/api.js";

const npsso = process.env.PSN_NPSSO;
if (!npsso) throw new Error("PSN_NPSSO is missing");
try {
  const tokens = await exchangeAccessCodeForAuthTokens(await exchangeNpssoForAccessCode(npsso));
  const hours = (seconds: number) => `${Math.round(seconds / 360) / 10} h`;
  console.log(`works: access token lasts ${hours(tokens.expiresIn)}, refresh token ${hours(tokens.refreshTokenExpiresIn)}`);
} catch (error) {
  console.log("doesn't work:", error instanceof Error ? error.message : error);
  process.exit(1);
}

const index = process.argv.indexOf("--online-id");
const onlineId = index > 0 ? process.argv[index + 1] : undefined;
if (onlineId) {
  const profile = await psnApi.profileByOnlineId(onlineId);
  console.log(profile ? `profile: ${profile.onlineId}, About Me ${profile.aboutMe ? "readable" : "empty"}` : "profile: not found");
}
