import type { NextConfig } from "next";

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
};

export default nextConfig;
