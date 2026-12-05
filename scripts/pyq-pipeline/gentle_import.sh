#!/usr/bin/env bash
# Gentle sequential import: build -> trim to new-only -> upload -> cache refresh
B=/home/z/my-project/pyq_out/clean
BI=/home/z/my-project/jee-nexus/scripts/pyq-pipeline/build_import2.py
UP=/home/z/my-project/jee-nexus/scripts/pyq-pipeline/upload.py
LOG=$B/logs/import.log
for pair in "$@"; do
  set -- $pair; Y=$1; S=$2
  T=$(date +%H:%M:%S)
  echo "[$T] === gentle $Y $S ===" >> $LOG
  python3 $BI $Y $S >> $LOG 2>&1
  python3 $B/trim_batches.py $Y $S >> $LOG 2>&1
  bdir=$B/import/$Y/$S
  if ls $bdir/batch_*.json >/dev/null 2>&1; then
    python3 $UP $bdir >> $LOG 2>&1 || echo "[$T] UPLOAD FAILED $Y $S" >> $LOG
  else
    echo "[$T] nothing new for $Y $S" >> $LOG
  fi
  python3 -c "
import json
bf = '/home/z/my-project/jee-nexus/data/questions/pyq$Y-$S.json'
cache = '/home/z/my-project/pyq_out/clean/live_$Y_$S.txt'
try:
    items = json.load(open(bf))
    old = set(open(cache).read().split()) if __import__('os').path.exists(cache) else set()
    newp = {q['publicId'] for q in items}
    open(cache, 'w').write('\n'.join(sorted(old | newp)))
    print('cache $Y $S ->', len(old | newp))
except Exception as e:
    print('cache refresh skipped:', e)
" >> $LOG 2>&1
done
echo "[$(date +%H:%M:%S)] gentle pass done" >> $LOG
