/**
 * Registers the Steam bridge (src/lib/steam-bridge.ts) in Supabase Auth as the
 * custom OAuth2 provider "custom:steam".
 *
 *   npx tsx scripts/steam-provider.ts          compare live with what's wanted
 *   npx tsx scripts/steam-provider.ts --push   turn custom providers on, then create or update it
 *
 * The bridge secret, STEAM_BRIDGE_CLIENT_SECRET, must match Railway's. See
 * scripts/lib/supabase-provider.ts for what else it reads.
 */
import { runProviderScript } from "./lib/supabase-provider.js";

runProviderScript({ identifier: "custom:steam", name: "Steam", bridgePath: "/auth/steam", secretVar: "STEAM_BRIDGE_CLIENT_SECRET" });
