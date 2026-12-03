import { defineCloudflareConfig } from '@opennextjs/cloudflare'
import kvIncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache'

// JEE NEXUS — OpenNext adapter config for the Cloudflare Workers deployment.
// The API routes need a SQL database connection; see wrangler.jsonc for the
// Hyperdrive binding and the deployment notes in DEVELOPMENT_LOG.md (M11).
//
// 2026-12-03: KV incremental cache (NEXT_INC_CACHE_KV binding) — R2 is not
// enabled on this account, and without any incremental cache every request to
// the prerendered home shell re-ran full React SSR (~100-240ms CPU), which
// blows the Workers free-plan 10ms CPU budget and intermittently returns
// "Worker exceeded resource limits" (1102) to real users. KV is free-tier
// friendly and serves the prerender from the edge instead.
export default defineCloudflareConfig({
  incrementalCache: kvIncrementalCache,
})
