/**
 * What the Steam and Xbox sign-in bridges share: the OAuth pieces Supabase's
 * custom providers talk to, and single-use Redis keys.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Redis } from "ioredis";

// Not a secret: Supabase is the only client, and the secret authenticates it
export const CLIENT_ID = "supabase";

/// PKCE S256: the verifier Supabase sends hashes to the challenge it sent first
export function pkceMatches(verifier: string, challenge: string): boolean {
  const hashed = createHash("sha256").update(verifier).digest("base64url");
  return verifier.length > 0 && hashed === challenge;
}

/// The client secret from HTTP Basic or the form body, or null when the
/// client isn't Supabase. Supabase tries Basic first and falls back to the form.
export function readClientSecret(
  request: Request,
  form: URLSearchParams
): string | null {
  let clientId = form.get("client_id");
  let secret = form.get("client_secret");

  const header = request.headers.get("authorization");
  if (header?.startsWith("Basic ")) {
    // shortcut: no form-decoding of the two halves. The secret is base64url,
    // which form-encoding leaves alone; decode them if that ever changes.
    const decoded = Buffer.from(header.slice(6), "base64").toString();
    const colon = decoded.indexOf(":");
    if (colon >= 0) {
      clientId = decoded.slice(0, colon);
      secret = decoded.slice(colon + 1);
    }
  }

  return clientId === CLIENT_ID && secret ? secret : null;
}

export function sameSecret(given: string, expected: string): boolean {
  // Hashing first gives equal lengths, which timingSafeEqual needs
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

/// Reads a key and deletes it in one step, so each flow, code and token
/// works once. MULTI rather than GETDEL, which needs Redis 6.2.
export async function take(redis: Redis, key: string): Promise<string | null> {
  const results = await redis.multi().get(key).del(key).exec();
  const [error, value] = results?.[0] ?? [];
  if (error) throw error;
  return typeof value === "string" ? value : null;
}

// Response.redirect's headers are immutable, and Yoga adds CORS headers later
export function redirect(location: URL): Response {
  return new Response(null, { status: 302, headers: { Location: location.toString() } });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export function oauthError(status: number, error: string): Response {
  return json({ error }, status);
}
