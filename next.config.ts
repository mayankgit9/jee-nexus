import type { NextConfig } from "next";

// Sandbox-preview proxy: when there is no Postgres DATABASE_URL (the sandbox
// injects a stale SQLite pointer the app ignores), proxy every /api/* request
// to the production worker so the preview mirrors the live site with real
// data — in dev AND in the low-memory standalone production preview server.
// On the deployed worker DATABASE_URL is always a postgres URL, so the
// rewrites are never active in production there.
const LIVE_API = "https://jee-nexus-app.jee-nexus.workers.dev";
const useLiveApiProxy = !(process.env.DATABASE_URL ?? "").startsWith("postgres");

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // sandbox has only 4GB RAM: cap Turbopack's memory target so the OOM killer
  // leaves the dev server and background workers alone. NOTE (2026-11-30):
  // turbopackFileSystemCacheForDev is DISABLED — writing the persistent cache
  // right after the first successful compile coincided with silent dev-server
  // exits (exit code 0, no signal, no OOM) and corrupted partial caches forced
  // full recompiles on every restart. Cold starts are slower but the server
  // stays alive; restarts reuse nothing but also corrupt nothing.
  experimental: {
    turbopackMemoryLimit: 1024 * 1024 * 1024,
  },
  ...(useLiveApiProxy
    ? {
        async rewrites() {
          return {
            beforeFiles: [
              {
                source: "/api/:path*",
                destination: `${LIVE_API}/api/:path*`,
              },
            ],
            afterFiles: [],
            fallback: [],
          };
        },
      }
    : {}),
};

export default nextConfig;
