#!/usr/bin/env bash
# Resilient dev keeper with OOM-aware backoff:
# - waits for >=2.2GB free memory before starting next dev
# - 10s pause after each exit (lets Turbopack rust procs fully die)
cd /home/z/my-project || exit 1
export NODE_OPTIONS="--max-old-space-size=1536"
while true; do
  # wait until the box has enough headroom for a cold Turbopack compile
  for i in $(seq 1 60); do
    free_kb=$(free | awk '/^Mem:/{print $7}')
    if [ "$free_kb" -ge 2200000 ]; then break; fi
    sleep 5
  done
  node_modules/.bin/next dev -p 3000 >> dev.log 2>&1
  echo "[keeper] dev exited at $(date), restarting in 10s" >> dev.log
  sleep 10
done
