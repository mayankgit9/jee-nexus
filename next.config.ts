import type { NextConfig } from "next";

// Sandbox-preview proxy: when running `next dev` WITHOUT a Postgres
// DATABASE_URL (the sandbox injects a stale SQLite pointer the app ignores),
// proxy every /api/* request to the production worker so the preview panel
// mirrors the live site with real data. Never active in production builds
// (NODE_ENV=production) or when a real Postgres URL is configured.
const LIVE_API = "https://jee-nexus-app.jee-nexus.workers.dev";
const useLiveApiProxy =
  process.env.NODE_ENV === "development" &&
  !(process.env.DATABASE_URL ?? "").startsWith("postgres");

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
