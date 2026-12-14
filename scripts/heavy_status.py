#!/usr/bin/env python3
"""Status of heavy-class images: cleaned / pending / giant-remnant.

- backup exists  -> processed (ok or giant); run residual_giant_text on the
  cleaned file to find remnants that need the improved re-clean
- no backup      -> pending (ai-failed, errored, or never reached)
Writes scripts/heavy_status.json with the three lists.
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np
from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPORT = os.path.join(BASE, "scripts", "watermark_report.json")
BACKUP = os.path.join(BASE, "pyq_originals")
OUT = os.path.join(BASE, "scripts", "heavy_status.json")

sys.path.insert(0, os.path.join(BASE, "scripts"))
from clean_heavy_structural import residual_giant_text, _year_of  # noqa: E402


def check(rel: str):
    src = os.path.join(BACKUP, rel)
    cur = os.path.join(BASE, "public", rel)
    has_backup = os.path.exists(src)
    giant = False
    if has_backup:
        try:
            img = Image.open(cur).convert("RGB")
            giant = residual_giant_text(np.asarray(img).astype(int))
        except Exception:
            giant = False
    return rel, {"cleaned": has_backup, "giant": giant}


def main():
    data = json.load(open(REPORT))
    targets = [rel for rel, info in data["images"].items() if info.get("class") == "heavy"]
    targets.sort(key=lambda rel: -_year_of(rel))
    print(f"checking {len(targets)} heavy images...", flush=True)
    cleaned, pending, giant = [], [], []
    with ProcessPoolExecutor(max_workers=4) as ex:
        for i, (rel, st) in enumerate(ex.map(check, targets, chunksize=8)):
            if st["giant"]:
                giant.append(rel)
            elif st["cleaned"]:
                cleaned.append(rel)
            else:
                pending.append(rel)
            if (i + 1) % 200 == 0:
                print(f"  {i + 1}/{len(targets)} cleaned={len(cleaned)} giant={len(giant)} pending={len(pending)}", flush=True)
    json.dump({"cleaned_ok": cleaned, "giant_redo": giant, "pending": pending}, open(OUT, "w"))
    print(f"cleaned_ok={len(cleaned)} giant_redo={len(giant)} pending={len(pending)}")
    print("->", OUT)


if __name__ == "__main__":
    main()
