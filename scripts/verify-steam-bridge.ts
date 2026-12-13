/**
 * Check the Steam bridge's checks that don't need Steam or Redis: reading a
 * Steam OpenID assertion, PKCE, and the client secret on the token request.
 *
 *   npx tsx scripts/verify-steam-bridge.ts
 *
 * Exits non-zero if any check fails.
 */

import assert from "node:assert/strict";
import { pkceMatches, readClientSecret } from "../src/lib/bridge-helpers.js";
import { parseSteamProfileXml, readSteamId } from "../src/lib/steam-bridge.js";

const RETURN_TO = "https://api.trophyrooms.org/auth/steam/return?flow=abc";
const CLAIMED_ID = "https://steamcommunity.com/openid/id/76561197960287930";

function assertion(overrides: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "id_res",
    "openid.op_endpoint": "https://steamcommunity.com/openid/login",
    "openid.claimed_id": CLAIMED_ID,
    "openid.identity": CLAIMED_ID,
    "openid.return_to": RETURN_TO,
    "openid.response_nonce": "2026-12-08T12:00:00Zabc",
    "openid.assoc_handle": "1234567890",
    "openid.signed":
      "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle",
    "openid.sig": "c2ln",
    ...overrides,
  });
}

assert.equal(readSteamId(assertion(), RETURN_TO), "76561197960287930");
assert.equal(
  readSteamId(assertion({ "openid.op_endpoint": "https://evil.example/openid/login" }), RETURN_TO),
  null,
  "op_endpoint must be Steam's"
);
assert.equal(
  readSteamId(assertion(), "https://api.trophyrooms.org/auth/steam/return?flow=other"),
  null,
  "return_to must be the URL we sent"
);
assert.equal(
  readSteamId(
    assertion({ "openid.identity": "https://steamcommunity.com/openid/id/76561197960287931" }),
    RETURN_TO
  ),
  null,
  "identity must equal claimed_id"
);
const httpId = "http://steamcommunity.com/openid/id/76561197960287930";
assert.equal(
  readSteamId(assertion({ "openid.claimed_id": httpId, "openid.identity": httpId }), RETURN_TO),
  null,
  "claimed_id must be https on steamcommunity.com"
);
assert.equal(
  readSteamId(
    assertion({
      "openid.signed": "signed,op_endpoint,claimed_id,identity,response_nonce,assoc_handle",
    }),
    RETURN_TO
  ),
  null,
  "return_to must be signed"
);
assert.equal(readSteamId(assertion({ "openid.mode": "cancel" }), RETURN_TO), null);

// RFC 7636, Appendix B
assert.equal(
  pkceMatches(
    "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
  ),
  true
);
assert.equal(
  pkceMatches(
    "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXK",
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
  ),
  false
);

const tokenUrl = "https://api.trophyrooms.org/auth/steam/token";
assert.equal(
  readClientSecret(
    new Request(tokenUrl, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa("supabase:s3cret")}` },
    }),
    new URLSearchParams()
  ),
  "s3cret"
);
assert.equal(
  readClientSecret(
    new Request(tokenUrl, { method: "POST" }),
    new URLSearchParams({ client_id: "supabase", client_secret: "x" })
  ),
  "x"
);
assert.equal(
  readClientSecret(
    new Request(tokenUrl, { method: "POST" }),
    new URLSearchParams({ client_id: "other", client_secret: "x" })
  ),
  null
);

// A friends-only profile still shows its name and avatar
assert.deepEqual(
  parseSteamProfileXml(`<?xml version="1.0"?><profile>
	<steamID64>76561197960287930</steamID64>
	<steamID><![CDATA[Rabscuttle & co]]></steamID>
	<privacyState>friendsonly</privacyState>
	<avatarFull><![CDATA[https://avatars.fastly.steamstatic.com/abc_full.jpg]]></avatarFull>
</profile>`),
  {
    personaname: "Rabscuttle & co",
    avatarfull: "https://avatars.fastly.steamstatic.com/abc_full.jpg",
    profileurl: "https://steamcommunity.com/profiles/76561197960287930",
  }
);
assert.equal(parseSteamProfileXml("<html><body>Too many requests</body></html>"), null);
assert.equal(parseSteamProfileXml("<profile><steamID64>1</steamID64></profile>")?.personaname, undefined);

console.log("all checks passed");
