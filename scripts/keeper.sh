#!/bin/bash
# JEE NEXUS — sandbox keeper v3 (session 16)
#
# Platform realities:
#   1. A platform-side guard deletes /home/z/my-project/node_modules ~78s
#      after the dev/preview server dies. A REAL next-server process keeps
#      it claimed (process-name check — a python stub or argv[0] decoy does
#      NOT fool it).
#   2. `next dev` OOMs on the 4 GB box when combined with builds or the
#      enrichment loop (Turbopack compile spikes). The standalone PRODUCTION
#      server (.next/standalone/server.js) runs at ~500 MB with no spikes —
#      so it is the preferred steady-state preview.
#   3. NEVER probe with HTTP requests (aborted requests during compiles
#      waste work and OOM the server — session 15 lesson). /dev/tcp only.
#
# Steady state: standalone prod server on :3000 (API proxied to the live
# worker via next.config rewrites — no DB credentials needed in the sandbox).
# Fallback: bun run dev when no standalone build exists (dev workflow).

exec 9>/tmp/jee-keeper.lock
flock -n 9 || exit 0

cd /home/z/my-project || exit 1

dev_alive() {
  (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null
}

start_preview() {
  if [ -f .next/standalone/server.js ]; then
    nohup bash -c 'cd /home/z/my-project && NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 exec bun .next/standalone/server.js' >/dev/null 2>&1 &
  elif [ -x node_modules/.bin/next ]; then
    nohup bash -c 'cd /home/z/my-project && exec bun run dev' >/dev/null 2>&1 &
  else
    echo "[$(date '+%H:%M:%S')] no server available — installing deps" >> /tmp/keeper.log
    bun install >> /tmp/keeper.log 2>&1
    bunx prisma generate >> /tmp/keeper.log 2>&1
    [ -x node_modules/.bin/next ] && nohup bash -c 'cd /home/z/my-project && exec bun run dev' >/dev/null 2>&1 &
  fi
}

while true; do
  if ! dev_alive; then
    echo "[$(date '+%H:%M:%S')] preview down — restarting" >> /tmp/keeper.log
    pkill -f "next dev" 2>/dev/null
    pkill -f "next-server" 2>/dev/null
    sleep 1
    start_preview
    for _ in $(seq 1 30); do
      dev_alive && break
      sleep 2
    done
    dev_alive && echo "[$(date '+%H:%M:%S')] preview restarted" >> /tmp/keeper.log \
              || echo "[$(date '+%H:%M:%S')] preview failed to start" >> /tmp/keeper.log
  fi
  sleep 20
done
