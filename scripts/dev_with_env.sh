#!/usr/bin/env bash
# Dev server launcher — loads .env explicitly (the sandbox exports a stale
# global DATABASE_URL that would otherwise win over .env files).
cd /home/z/my-project || exit 1
set -a
[ -f .env ] && . ./.env
set +a
# cap V8 heap so Turbopack dev can't OOM the 4GB sandbox (Chrome + builds share it)
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=1536"
exec node_modules/.bin/next dev -p 3000
