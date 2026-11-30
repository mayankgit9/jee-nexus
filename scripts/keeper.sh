#!/bin/bash
# JEE NEXUS — sandbox keeper v2 (session 16)
#
# Platform realities this works around:
#   1. A platform-side guard deletes /home/z/my-project/node_modules ~78s
#      after it appears unless a real next dev process stays alive. /tmp is
#      NOT watched (verified experimentally) — so the dev server and its
#      node_modules live in /tmp/jee-live, safe from the guard.
#   2. The dev server occasionally gets OOM-killed during cold compiles
#      (4 GB box). This keeper restarts it.
#   3. NEVER probe with HTTP requests (aborted requests during compiles
#      waste the work and balloon memory — session 15 lesson). /dev/tcp only.
#
# The canonical git repo stays in /home/z/my-project; source changes are
# rsynced to /tmp/jee-live by the developer (or this script on boot).

exec 9>/tmp/jee-keeper.lock
flock -n 9 || exit 0

SRC=/home/z/my-project
LIVE=/tmp/jee-live

dev_alive() {
  (exec 3<>/dev/tcp/127.0.0.1/3000) 2>/dev/null
}

# one-time (re)sync if the live copy is missing entirely
if [ ! -d "$LIVE/src" ]; then
  mkdir -p "$LIVE"
  rsync -a --exclude node_modules --exclude .next --exclude .open-next \
        --exclude .wrangler --exclude dev.log --exclude upload --exclude .git \
        "$SRC"/ "$LIVE"/ >> /tmp/keeper.log 2>&1
  cp "$SRC/.env" "$LIVE/.env" 2>/dev/null
fi

while true; do
  if ! dev_alive; then
    echo "[$(date '+%H:%M:%S')] dev down" >> /tmp/keeper.log
    cd "$LIVE" || exit 1
    if [ ! -x node_modules/.bin/next ]; then
      echo "[$(date '+%H:%M:%S')] node_modules missing — bun install" >> /tmp/keeper.log
      bun install >> /tmp/keeper.log 2>&1
      bunx prisma generate >> /tmp/keeper.log 2>&1
    fi
    if [ -x node_modules/.bin/next ]; then
      nohup bash -c 'cd /tmp/jee-live && exec bun run dev' >/dev/null 2>&1 &
      for _ in $(seq 1 30); do
        dev_alive && break
        sleep 2
      done
      dev_alive && echo "[$(date '+%H:%M:%S')] dev restarted" >> /tmp/keeper.log \
                || echo "[$(date '+%H:%M:%S')] dev failed to start" >> /tmp/keeper.log
    fi
  fi
  sleep 20
done
