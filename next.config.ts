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
    // 2026-12-27 perf audit: barrel-import transforms for the two heavy
    // client libs (lucide-react is already optimized by Next by default).
    optimizePackageImports: ['recharts', 'framer-motion'],
  },
  poweredByHeader: false,
  // Security headers on every response (pages + API). CSP: framing/base/
  // form/object lockdown plus script-src (2027-01-02 bug hunt). The app
  // loads no external scripts (no CDN/analytics/OAuth JS — Google sign-in
  // is a redirect flow), so script-src 'self' holds; 'unsafe-inline' is
  // required for Next's inline bootstrap/flight scripts, and dev needs
  // 'unsafe-eval' for HMR. A nonce-based policy would force dynamic
  // rendering of the shell, so inline-script XSS is NOT closed by this —
  // what it closes is injected/external script loading. style-src/
  // connect-src/img-src stay unrestricted: inline styles, KaTeX,
  // external question images and user-key AI providers would break on a
  // guessed allowlist. HSTS has no includeSubDomains/preload (shared
  // workers.dev parent).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value:
              `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
          },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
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
