/**
 * Registers one of our OAuth bridges in Supabase Auth as a custom OAuth2
 * provider, for scripts/steam-provider.ts and scripts/xbox-provider.ts.
 * Without --push it only compares live with what's wanted. Reads
 * SUPABASE_URL, SUPABASE_SECRET_KEY, API_PUBLIC_URL and the bridge's secret
 * from .env, and never prints a secret. The Management API token comes from
 * SUPABASE_ACCESS_TOKEN or the Supabase CLI's macOS keychain entry, as in
 * scripts/email-templates.ts.
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";

export interface CustomProvider {
  /** "custom:steam" */
  identifier: string;
  /** Shown by Supabase */
  name: string;
  /** "/auth/steam": the bridge's routes under API_PUBLIC_URL */
  bridgePath: string;
  /** The .env variable holding the secret Supabase sends the bridge, equal to Railway's */
  secretVar: string;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing from .env`);
  return value;
}

function accessToken(): string {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  const stored = execFileSync("security", ["find-generic-password", "-s", "Supabase CLI", "-w"], {
    encoding: "utf8",
  }).trim();
  const prefix = "go-keyring-base64:";
  return stored.startsWith(prefix) ? Buffer.from(stored.slice(prefix.length), "base64").toString() : stored;
}

async function call(url: string, init: RequestInit & { headers: Record<string, string> }) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${new URL(url).pathname} failed: ${res.status} ${text}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

async function sync(provider: CustomProvider) {
  const IDENTIFIER = provider.identifier;
  const push = process.argv.includes("--push");
  const supabaseUrl = required("SUPABASE_URL").replace(/\/$/, "");
  const secretKey = required("SUPABASE_SECRET_KEY");
  const clientSecret = required(provider.secretVar);
  const api = required("API_PUBLIC_URL").replace(/\/$/, "");

  const wanted = {
    name: provider.name,
    client_id: "supabase",
    authorization_url: `${api}${provider.bridgePath}/authorize`,
    token_url: `${api}${provider.bridgePath}/token`,
    userinfo_url: `${api}${provider.bridgePath}/userinfo`,
    scopes: [] as string[],
    pkce_enabled: true,
    email_optional: true,
  };

  // Custom providers are off until the project's auth config allows them
  const ref = new URL(supabaseUrl).hostname.split(".")[0];
  const configUrl = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
  const management = { Authorization: `Bearer ${accessToken()}`, "Content-Type": "application/json" };
  const config = (await call(configUrl, { headers: management })) as { custom_oauth_enabled?: boolean };
  console.log(`custom_oauth_enabled: ${config.custom_oauth_enabled}`);
  if (!config.custom_oauth_enabled && push) {
    await call(configUrl, { method: "PATCH", headers: management, body: JSON.stringify({ custom_oauth_enabled: true }) });
    console.log("custom_oauth_enabled: turned on");
  }

  const admin = { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" };
  const base = `${supabaseUrl}/auth/v1/admin/custom-providers`;
  let live: Record<string, unknown> | undefined;
  if (config.custom_oauth_enabled || push) {
    const listed = (await call(base, { headers: admin })) as unknown;
    const providers = (Array.isArray(listed) ? listed : ((listed as { providers?: unknown[] })?.providers ?? [])) as Array<
      Record<string, unknown>
    >;
    live = providers.find((p) => p.identifier === IDENTIFIER);
  }

  const differs = Object.entries(wanted).filter(
    ([key, value]) => JSON.stringify(live?.[key] ?? null) !== JSON.stringify(value)
  );
  if (!live) console.log(`${IDENTIFIER}: missing`);
  else if (differs.length === 0) console.log(`${IDENTIFIER}: matches`);
  else for (const [key] of differs) console.log(`${IDENTIFIER}: ${key} differs`);

  if (!push) {
    if (!live || differs.length) console.log("\nRun with --push to update Supabase.");
    return;
  }
  // The secret can't be read back, so every push sends it: Railway's and Supabase's stay equal
  if (!live) {
    await call(base, {
      method: "POST",
      headers: admin,
      body: JSON.stringify({ provider_type: "oauth2", identifier: IDENTIFIER, client_secret: clientSecret, ...wanted }),
    });
    console.log(`${IDENTIFIER}: created`);
  } else {
    await call(`${base}/${encodeURIComponent(IDENTIFIER)}`, {
      method: "PUT",
      headers: admin,
      body: JSON.stringify({ client_secret: clientSecret, ...wanted }),
    });
    console.log(`${IDENTIFIER}: updated`);
  }
}

/** Runs the compare, or the push with --push, and sets the exit code on failure. */
export function runProviderScript(provider: CustomProvider): void {
  sync(provider).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
