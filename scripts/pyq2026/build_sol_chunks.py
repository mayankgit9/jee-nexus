#!/usr/bin/env python3
"""Build solution-authoring chunks for the agent fleet.

Pending = every GRADEABLE corpus record whose solution body is missing,
thin (<40 chars) or garbled/short (<120 chars) — priority ordered:
year DESC (recent first), then subject, then question number.

Writes scripts/pyq2026/sol_chunks/chunk_NNN.json (25 records each).
Already-covered pids (present in sol_chunks/out/*.json) are excluded, so
re-running never re-numbers completed chunks.
"""
import json
import os

DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "questions", "pyq2026")
OUT = os.path.join(os.path.dirname(__file__), "sol_chunks")
YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019]

os.makedirs(OUT, exist_ok=True)
done = set()
outdir = os.path.join(OUT, "out")
if os.path.isdir(outdir):
    for f in os.listdir(outdir):
        if f.startswith("chunk_") and f.endswith(".json"):
            try:
                done.update(json.load(open(os.path.join(outdir, f), encoding="utf-8")).keys())
            except json.JSONDecodeError:
                pass

pending = []
for y in YEARS:
    rows = json.load(open(os.path.join(DIR, f"{y}.json"), encoding="utf-8"))
    for r in rows:
        if r["publicId"] in done:
            continue
        gradeable = bool(r.get("correctOptions")) or r.get("numericalAnswer") is not None
        body = (r.get("solution") or {}).get("body") or ""
        if gradeable and len(body) < 120:
            pending.append({
                "pid": r["publicId"],
                "year": y,
                "subject": r["subject"],
                "type": r["type"],
                "text": r["text"],
                "options": r["options"],
                "correctOptions": r.get("correctOptions"),
                "numericalAnswer": r.get("numericalAnswer"),
                "chapterKey": r.get("chapterKey"),
                "currentBody": body,
            })

pending.sort(key=lambda r: (-r["year"], r["subject"], r["pid"]))
CHUNK = 25
chunks = [pending[i:i + CHUNK] for i in range(0, len(pending), CHUNK)]
for i, ch in enumerate(chunks):
    with open(os.path.join(OUT, f"chunk_{i:03d}.json"), "w", encoding="utf-8") as f:
        json.dump(ch, f, ensure_ascii=False, indent=1)
print(f"pending: {len(pending)} (done: {len(done)}) in {len(chunks)} chunks")
