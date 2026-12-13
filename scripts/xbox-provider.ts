/**
 * Registers the Xbox bridge (src/lib/xbox-bridge.ts) in Supabase Auth as the
 * custom OAuth2 provider "custom:xbox".
 *
 *   npx tsx scripts/xbox-provider.ts          compare live with what's wanted
 *   npx tsx scripts/xbox-provider.ts --push   turn custom providers on, then create or update it
 *
 * The bridge secret, XBOX_BRIDGE_CLIENT_SECRET, must match Railway's. See
 * scripts/lib/supabase-provider.ts for what else it reads.
 */
import { runProviderScript } from "./lib/supabase-provider.js";

runProviderScript({ identifier: "custom:xbox", name: "Xbox", bridgePath: "/auth/xbox", secretVar: "XBOX_BRIDGE_CLIENT_SECRET" });
