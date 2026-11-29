#!/bin/bash
# JEE NEXUS — background solution enrichment loop
# Runs bounded admin batch-generation calls against the local dev server,
# prioritized by student usage/wrong-attempts. Each POST enriches up to 10
# thin solutions (AI, validation, revision history, hints). Loops until the
# thin queue is empty or MAX_ROUNDS is reached.
COOKIE=/tmp/enrich_cookies.txt
LOG=/home/z/my-project/enrich_loop.log
MAX_ROUNDS=120          # 120 rounds x up to 10 = up to 1200 solutions per run
DONE=0
FAIL=0

echo "[$(date '+%F %T')] enrichment loop started" >> "$LOG"

# fresh admin session
curl -s -c "$COOKIE" -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"NexusAdmin#2026"}' > /dev/null

for i in $(seq 1 "$MAX_ROUNDS"); do
  RES=$(curl -s -b "$COOKIE" -X POST http://localhost:3000/api/admin/solutions \
    -H "Content-Type: application/json" -d '{"count":10,"priority":"usage"}' --max-time 900)
  OK=$(echo "$RES" | python3 -c "
import json,sys
try:
    d=json.load(sys.stdin)
    rs=d.get('results',[])
    ok=sum(1 for r in rs if r.get('ok'))
    skip=sum(1 for r in rs if r.get('error','').startswith('skipped') or r.get('ok') is True)
    print(f'{ok}/{len(rs)}')
except Exception as e:
    print(f'parse-error:{e}')
")
  echo "[$(date '+%F %T')] round $i -> $OK  raw: $(echo "$RES" | head -c 220)" >> "$LOG"
  # stop if queue empty (all results were ok=true with source skipped)
  if echo "$RES" | rg -q '"results":\[\]'; then
    echo "[$(date '+%F %T')] queue empty, stopping" >> "$LOG"
    break
  fi
  sleep 75
done
echo "[$(date '+%F %T')] enrichment loop finished" >> "$LOG"
