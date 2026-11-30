#!/bin/bash
# JEE NEXUS — remote enrichment loop (session 16)
# Continuously enriches thin solutions: sandbox z-ai SDK → live admin API.
# Each cycle processes a bounded batch (checkpoint prevents rework).
# Logs: scripts/enrich_remote_loop.log

cd /home/z/my-project || exit 1

export JEE_ADMIN_USER="${JEE_ADMIN_USER:-session16admin}"
export JEE_ADMIN_PASS="${JEE_ADMIN_PASS:-Session16#Admin}"

while true; do
  echo "=== cycle $(date '+%H:%M:%S') ===" >> scripts/enrich_remote_loop.log
  bun scripts/enrich_remote.ts 15 --skip-web >> scripts/enrich_remote_loop.log 2>&1
  # brief pause between cycles (LLM pool breathing room)
  sleep 45
done
