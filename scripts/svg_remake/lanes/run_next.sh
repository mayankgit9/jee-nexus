#!/usr/bin/env bash
# Diagram-remake lane dispatcher — claims the next undone figure from the
# master queue and runs ONE make through pipeline2 (3 checks per round).
# Called by the cron lane runner; each invocation handles up to 2 figures
# within its timeout budget. Progress is resumable via done2.txt/failed2.txt.
cd /home/z/my-project || exit 0
export SUPABASE_PAT="${SUPABASE_PAT:-sbp_fc15bae178f48989df669f8854756e918c786263}"

DONE="scripts/svg_remake/done2.txt"
FAIL="scripts/svg_remake/failed2.txt"
MASTER="scripts/svg_remake/master_queue.json"
LOCK="/tmp/svg_lane.lock"

# single-flight guard: don't overlap with a running lane (cron cadence 5 min)
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "LANE: another lane is already running — skipping this tick"
  exit 0
fi

for START in 0 1; do
  NEXT=$(python3 - "$MASTER" "$DONE" "$FAIL" "$START" << 'PYEOF'
import json, sys, os
master, done_f, fail_f, start = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
queue = json.load(open(master))
done = set()
for f in (done_f, fail_f):
    if os.path.exists(f):
        done |= {l.split('\t')[0].strip() for l in open(f) if l.strip()}
remaining = [r for r in queue if r not in done]
if start < len(remaining):
    print(remaining[start])
PYEOF
)
  if [ -z "$NEXT" ]; then
    echo "LANE: queue exhausted (start=$START)"
    break
  fi
  echo "LANE: making $NEXT"
  echo "$NEXT" > /tmp/svg_lane_current.txt
  timeout 190 bun scripts/svg_remake/pipeline2.mjs /tmp/svg_lane_current.txt 2>&1 | tail -2
  echo "---"
done
wc -l "$DONE" "$FAIL" 2>/dev/null | head -2
