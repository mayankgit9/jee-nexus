#!/bin/bash
# JEE NEXUS — remote enrichment loop (session 18 / agent18)
# Continuously enriches thin solutions: sandbox z-ai SDK → live admin API.
# Each cycle processes a bounded batch (checkpoint prevents rework).
# Creds: .secrets/agent.env (gitignored). Logs: scripts/enrich_remote_loop.log

cd /home/z/my-project/jee-nexus || exit 1
if [ -f .secrets/agent.env ]; then set -a; source .secrets/agent.env; set +a; fi
: "${JEE_ADMIN_USER:?missing JEE_ADMIN_USER}"
: "${JEE_ADMIN_PASS:?missing JEE_ADMIN_PASS}"

while true; do
  echo "=== cycle $(date '+%H:%M:%S') ===" >> scripts/enrich_remote_loop.log
  bun scripts/enrich_remote.ts 10 --skip-web >> scripts/enrich_remote_loop.log 2>&1
  # pause between cycles (LLM pool breathing room; 429/503 storms recover)
  sleep 90
done
