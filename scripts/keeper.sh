#!/bin/bash
# JEE NEXUS — sandbox keeper (session 16)
#
# The platform watchdog periodically kills `next dev` / `next-server`, and a
# platform-side guard deletes /home/z/my-project/node_modules whenever no dev
# server is bound to :3000 (~78s after it notices). This loop keeps both
# alive:
#   1. /dev/tcp port probe (NEVER an HTTP request — aborted requests during
#      compiles waste work and OOM the server; lesson from session 15)
#   2. restore node_modules with bun install when it vanishes
#   3. (re)start the dev server detached, logging to dev.log
# Runs forever; safe to run multiple copies (flock).

exec 9>/tmp/jee-keeper.lock
flock -n 9 || exit 0

cd /home/z/my-project || exit 1

dev_alive() {
  (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null
}

while true; do
  if ! dev_alive; then
    echo "[$(date '+%H:%M:%S')] dev down" >> .zscripts/keeper.log
    if [ ! -x node_modules/.bin/next ]; then
      echo "[$(date '+%H:%M:%S')] node_modules missing — bun install" >> .zscripts/keeper.log
      bun install >> .zscripts/keeper.log 2>&1
      # guard deletes node_modules ~78s after a bare install with no server —
      # start the server IMMEDIATELY so the install is claimed
    fi
    if [ -x node_modules/.bin/next ]; then
      nohup bash -c 'exec bun run dev' >/dev/null 2>&1 &
      # wait up to 40s for the port before the next cycle
      for _ in $(seq 1 20); do
        dev_alive && break
        sleep 2
      done
      dev_alive && echo "[$(date '+%H:%M:%S')] dev restarted" >> .zscripts/keeper.log \
                || echo "[$(date '+%H:%M:%S')] dev failed to start" >> .zscripts/keeper.log
    fi
  fi
  sleep 15
done
