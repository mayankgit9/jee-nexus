#!/usr/bin/env bash
# JEE NEXUS — VLM PYQ pipeline supervisor (2020-2026)
# Renders scans -> VLM-transcribes (resumable, 429-resilient, auto-restart) ->
# builds import batches (live-filtered) -> uploads. Deploy + git remain manual
# (the interactive session does those).
set -uo pipefail
cd "$(dirname "$0")"

# fresh clones lack node_modules — the SDK probe below would misread the
# "Cannot find package" error as a dead quota and back off forever; link the
# app's install when absent
REPO_ROOT="$(cd ../.. && pwd)"
if [ ! -d "$REPO_ROOT/node_modules/z-ai-web-dev-sdk" ]; then
  if [ -d /home/z/my-project/node_modules/z-ai-web-dev-sdk ]; then
    echo "node_modules missing in clone — linking app install"
    ln -sfn /home/z/my-project/node_modules "$REPO_ROOT/node_modules"
  fi
fi

BASE=/home/z/my-project/pyq_out/clean
UPLOADS=/home/z/my-project/upload
LOG=/tmp/pipeline_supervisor.log
COOKIE=/tmp/my-project/.cookies.txt
exec >>"$LOG" 2>&1
echo "=== supervisor start $(date) ==="

transcribe_until_done() {  # year subject
  local y=$1 s=$2
  local scans="$BASE/scans/$y/$s"
  local out="$BASE/transcribe/$y/$s"
  local pidsfile="$BASE/transcribe/$y/$s/pids_answered.txt"
  mkdir -p "$out"
  # only questions with a usable printed answer (skip bonus/None -> no waste)
  python3 - "$y" "$s" <<'PYEOF'
import json, sys, os
y, s = sys.argv[1], sys.argv[2]
recs = [json.loads(l) for l in open(f'/home/z/my-project/pyq_out/clean/locate2_{y}.jsonl')]
with open(f'/home/z/my-project/pyq_out/clean/transcribe/{y}/{s}/pids_answered.txt', 'w') as f:
    for r in recs:
        if r['subjectKey'] == s and r['answerKind'] not in (None, 'bonus'):
            f.write(r['publicId'] + chr(10))
PYEOF
  for attempt in $(seq 1 200); do
    # probe the z-ai quota with a cheap TEXT call first — a dead quota burns
    # the whole batch attempt in 429 cooldowns otherwise
    if ! bun -e "import ZAI from 'z-ai-web-dev-sdk'; const z = await ZAI.create(); await z.chat.completions.create({ model: 'glm-4.5', messages: [{ role: 'user', content: 'ok' }], thinking: { type: 'disabled' } })" >/dev/null 2>&1; then
      echo "[$y $s] z-ai quota dead (attempt $attempt) — backing off 10 min $(date)"
      sleep 600
      continue
    fi
    local have=0
    while read -r pid; do
      [ -n "$pid" ] || continue
      if [ ! -f "$out/$pid.json" ] && [ -f "$scans/$pid-q1.webp" ]; then
        have=$((have+1))
      fi
    done < "$pidsfile"
    if [ "$have" -eq 0 ]; then
      echo "[$y $s] all answerable transcriptions present (attempt $attempt)"
      return 0
    fi
    echo "[$y $s] attempt $attempt: $have pending -> transcribe_batch $(date)"
    timeout 2500 bun transcribe_batch.mjs "$y" "$s" 2200 --pids "$pidsfile"
    echo "[$y $s] batch run exited $? at $(date)"
    # single-question fallback for whatever the 3-per-call batch keeps failing
    if [ "$attempt" -ge 2 ]; then
      echo "[$y $s] single-question fallback run $(date)"
      timeout 2000 bun transcribe_single.mjs "$y" "$s" 1700 --pids "$pidsfile" || true
      echo "[$y $s] single fallback exited $? at $(date)"
    fi
    sleep 25
  done
  echo "[$y $s] GAVE UP after 60 attempts"
  return 1
}

for y in 2020 2021 2022 2023 2024 2025 2026; do
  for s in physics chemistry mathematics; do
    pdf="$UPLOADS/JEE_Main_${y}_All_Shifts_and_Attempts.pdf"
    loc="$BASE/locate2_${y}.jsonl"
    scans="$BASE/scans/$y/$s"
    mkdir -p "$scans"
    # 1) scans
    if [ ! -f "$scans/.rendered" ]; then
      echo "[$y $s] rendering scans..."
      python3 scan_render.py "$loc" "$pdf" "$y" "$s" && touch "$scans/.rendered"
    fi
    # 2) VLM transcription (resumable)
    transcribe_until_done "$y" "$s"
    # 3) figures manifest exists? (figures.py ran for all years at once)
    # 4) build + upload
    echo "[$y $s] building import batch..."
    python3 build_import2.py "$y" "$s" || { echo "[$y $s] BUILD FAILED"; continue; }
    if compgen -G "$BASE/import/$y/$s/batch_*.json" > /dev/null; then
      python3 upload.py "$BASE/import/$y/$s" || echo "[$y $s] UPLOAD FAILED (will need retry)"
    else
      echo "[$y $s] no batches to upload"
    fi
    echo "[$y $s] COMPLETE at $(date)"
  done
  echo "=== YEAR $y DONE $(date) ==="
done
echo "=== supervisor ALL YEARS DONE $(date) ==="
