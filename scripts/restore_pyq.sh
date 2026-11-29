#!/usr/bin/env bash
# Resilient folder-by-folder restore of pyq images from the /tmp backup.
# Skips folders that already exist (only fills gaps). Logs progress.
set -u
SRC=/tmp/my-project/public/pyq
DST=/home/z/my-project/public/pyq
LOG=/tmp/pyq_restore.log
mkdir -p "$DST"
for dir in "$SRC"/*/; do
  name=$(basename "$dir")
  if [ ! -d "$DST/$name" ]; then
    mkdir -p "$DST/$name"
  fi
  # copy only missing files (no-clobber, cheap check)
  cp -rn "$dir" "$DST/" 2>>"$LOG" || echo "COPY FAIL $name" >> "$LOG"
  echo "$(date +%H:%M:%S) done $name" >> "$LOG"
done
echo "RESTORE COMPLETE $(ls "$DST" | wc -l) folders" >> "$LOG"
