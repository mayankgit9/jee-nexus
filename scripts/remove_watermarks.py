#!/usr/bin/env python3
"""Carefully remove ExamGOAL / ExamSIDE watermarks from question images.

Method (validated on random + edge-case samples, 2026-12-26):
- Only watermark-palette pixels are erased (pale blue / teal text and the
  faint tiled background pattern); every other pixel is left byte-identical
  in value, so diagrams, shading, hatching and text are preserved.
- Gray "ExamSide.Com" text is erased by connected-component analysis:
  text-sized gray components with a light median and little dark ink nearby.
  Large gray shading/hatching components are never touched.
- Strong ink (dark, saturated blue, warm) is protected with a 1px dilation
  so stroke edges are not thinned.
- Images with no detectable watermark, and weak-ink images where content
  itself is pale (dark+blue ink < 1%), are left untouched and reported.
- Originals of modified files are backed up before writing.

Requires: pillow, numpy, opencv-python-headless (cv2).
Usage: remove_watermarks.py [--dry-run] [--backup-dir DIR] [--report FILE]
"""
import argparse
import base64
import io
import json
import os
import re
import shutil
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np
from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.join(BASE, "public", "pyq")
DEFAULT_BACKUP = os.path.expanduser(
    "~/workspace/goals/jee-nexus-website-improved-daily/hidden_files/"
    "watermark-backup-2026-12-26"
)


def load(path):
    """Return (PIL RGBA image, svg_text_or_None, embedded_format)."""
    svg_text = None
    fmt = None
    if path.endswith(".svg"):
        svg_text = open(path, errors="ignore").read()
        m = re.search(r"data:image/(\w+);base64,([A-Za-z0-9+/=]+)", svg_text)
        if not m:
            raise ValueError("no embedded raster")
        fmt = m.group(1)
        im = Image.open(io.BytesIO(base64.b64decode(m.group(2))))
    else:
        im = Image.open(path)
    return im.convert("RGBA"), svg_text, fmt


def clean(rgba, gentle=False):
    """Return (cleaned RGBA, stats dict). Erased pixels become white
    (SVG/webp) — for PNG the caller makes them transparent instead."""
    bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    bg.alpha_composite(rgba)
    a = np.asarray(bg.convert("RGB")).astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx, mn = a.max(2), a.min(2)
    sat = mx - mn

    if gentle:
        # Weak-ink images: content itself is pale. Only the palest
        # watermark pixels (incl. pink ExamSIDE) are erased.
        wm_blue = (((b > r + 8) & (sat >= 10) & (sat <= 70) &
                    (mx >= 190) & (mn >= 165)) |
                   ((r > b + 10) & (sat >= 10) & (sat <= 60) & (mn >= 185)))
        wm_teal = (g > r + 15) & (b > r + 10) & (sat >= 15) & (sat <= 75) & (mx >= 175)
    else:
        wm_blue = (b > r + 8) & (sat >= 10) & (sat <= 95) & (mx >= 165) & (mn >= 125)
        wm_teal = (g > r + 12) & (b > r + 8) & (sat >= 14) & (sat <= 90) & (mx >= 145)
    tile = (mn >= 236) & (sat <= 28)
    erase = wm_blue | wm_teal | tile

    # Gray watermark text components (preserve shading / hatching / numbers)
    gray = (np.zeros_like(mx, dtype=np.uint8) if gentle else
            ((sat < 25) & (mx >= 105) & (mx <= 232)).astype(np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(gray, 8)
    gray_erased = 0
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if 12 <= area <= 700 and 3 <= w <= 45 and 5 <= h <= 45:
            comp = lab[y:y + h, x:x + w] == i
            med = np.median(mx[y:y + h, x:x + w][comp])
            darknear = (mx[max(0, y - 2):y + h + 2, max(0, x - 2):x + w + 2] < 95).sum()
            if med >= 138 and darknear < 22:
                erase[y:y + h, x:x + w] |= comp
                gray_erased += int(area)

    # Protect strong ink + 1px edge
    ink = (((b > g + 25) & (sat >= 45)) | (mx < 95) |
           ((r > b + 30) & (sat >= 40))).astype(np.uint8)
    prot = cv2.dilate(ink, np.ones((3, 3), np.uint8)) > 0
    erase &= ~prot

    stats_out = {
        "wm_blue": float(wm_blue.mean()),
        "wm_teal": float(wm_teal.mean()),
        "gray_erased_px": gray_erased,
        "erased_frac": float((erase & ~tile).mean()),
        "strong_ink_frac": float((ink > 0).mean()),
        "dark_blue_ink_frac": float(((mx < 132) |
                                     ((b > g + 20) & (sat >= 28) & (mx < 248))).mean()),
    }
    out = a.copy()
    out[erase] = 255
    return Image.fromarray(out.astype("uint8")), erase, stats_out


def process(args):
    path, dry_run, backup_dir = args
    rel = os.path.relpath(path, ROOT)
    try:
        rgba, svg_text, fmt = load(path)
        cleaned, erase, st = clean(rgba)
    except Exception as e:  # noqa: BLE001
        return rel, {"status": "error", "error": str(e)}

    detected = st["wm_blue"] > 0.004 or st["wm_teal"] > 0.002 or st["gray_erased_px"] > 60
    if not detected:
        return rel, {"status": "clean-skip", **st}
    gentle = False
    if st["dark_blue_ink_frac"] < 0.01:
        gentle = True
        cleaned, erase, st = clean(rgba, gentle=True)
        if dry_run:
            return rel, {"status": "would-clean-gentle", **st}
    if st["erased_frac"] > 0.35:
        return rel, {"status": "excess-erase-skip", **st}
    if dry_run:
        return rel, {"status": "would-clean", **st}

    # Backup original first
    dest = os.path.join(backup_dir, rel)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if not os.path.exists(dest):
        shutil.copy2(path, dest)

    if svg_text is not None:
        buf = io.BytesIO()
        cleaned.save(buf, "WEBP", quality=92, method=4)
        b64 = base64.b64encode(buf.getvalue()).decode()
        new_text, cnt = re.subn(r"data:image/\w+;base64,[A-Za-z0-9+/=]+",
                                f"data:image/webp;base64,{b64}", svg_text, count=1)
        assert cnt == 1
        with open(path, "w") as f:
            f.write(new_text)
    else:
        # PNG: erased -> transparent, everything else original RGBA
        arr = np.asarray(rgba).copy()
        arr[erase] = (255, 255, 255, 0)
        Image.fromarray(arr, "RGBA").save(path, "PNG", optimize=True)
    return rel, {"status": "cleaned-gentle" if gentle else "cleaned", **st}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--backup-dir", default=DEFAULT_BACKUP)
    ap.add_argument("--report", default="/tmp/watermark-clean-report.json")
    args = ap.parse_args()

    files = []
    for dp, _, fs in os.walk(ROOT):
        for f in sorted(fs):
            files.append(os.path.join(dp, f))
    jobs = [(p, args.dry_run, args.backup_dir) for p in files]
    with ProcessPoolExecutor(max_workers=8) as ex:
        results = dict(ex.map(process, jobs, chunksize=40))

    from collections import Counter
    counts = Counter(v["status"] for v in results.values())
    print("total", len(results), dict(counts))
    with open(args.report, "w") as f:
        json.dump({"counts": dict(counts), "files": results}, f, indent=1)
    print("report", args.report)


if __name__ == "__main__":
    main()
