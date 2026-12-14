/**
 * Seals a user's RetroAchievements web API key at rest with AES-256-GCM,
 * under RA_KEY_SECRET. A key is only opened to make that user's calls, and
 * nothing logs it. Changing the secret makes every stored key unreadable, so
 * everyone links again.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function secret(): Buffer {
  const value = process.env.RA_KEY_SECRET;
  if (!value) throw new Error("RA_KEY_SECRET is not set");
  return createHash("sha256").update(value).digest();
}

/** base64 of the 12-byte IV, the 16-byte tag, then the ciphertext. */
export function sealRaKey(key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv);
  const body = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** The key, or null when it can't be opened (another secret, or tampered with). */
export function openRaKey(sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", secret(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
