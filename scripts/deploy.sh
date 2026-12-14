#!/usr/bin/env bash
# JEE NEXUS — build & deploy to Cloudflare Workers (OpenNext).
# Secrets come from .secrets/deploy.env (gitignored): CLOUDFLARE_API_TOKEN,
# CLOUDFLARE_ACCOUNT_ID. Usage: bash scripts/deploy.sh [--skip-build]
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .secrets/deploy.env ]; then set -a; source .secrets/deploy.env; set +a; fi
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN missing — put it in .secrets/deploy.env}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID missing}"

# Build-time DATABASE_URL must look like postgres so next.config does NOT bake
# the sandbox live-API proxy rewrites into the worker.
export DATABASE_URL="${DATABASE_URL_BUILD:-postgres://build:build@127.0.0.1:5432/build}"
# Satisfies wrangler's local Hyperdrive emulation check (never connected to).
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="${CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:-postgres://placeholder:placeholder@127.0.0.1:5432/placeholder}"

if [ "${1:-}" != "--skip-build" ]; then
  echo "=== OpenNext build ==="
  bunx opennextjs-cloudflare build
fi

echo "=== wrangler deploy ==="
bunx wrangler deploy
echo "=== done — https://jee-nexus-app.jee-nexus.workers.dev ==="
