#!/usr/bin/env python3
"""Build contact sheets of classified images for visual inspection.

Usage: python3 scripts/contact_sheet.py <class> <n> <out.png>
Pulls the first <n> images of <class> from watermark_report.json, tiles them
with filename captions onto a grid sheet.
"""
import json
import os
import sys

from PIL import Image, ImageDraw

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPORT = os.path.join(BASE, "scripts", "watermark_report.json")

cls = sys.argv[1] if len(sys.argv) > 1 else "light"
n = int(sys.argv[2]) if len(sys.argv) > 2 else 12
out = sys.argv[3] if len(sys.argv) > 3 else f"/tmp/sheet_{cls}.png"

r = json.load(open(REPORT))["images"]
paths = [k for k, v in r.items() if v.get("class") == cls][:n]

COLS = 4
CELL_W, CELL_H = 340, 220
rows = (len(paths) + COLS - 1) // COLS
sheet = Image.new("RGB", (COLS * CELL_W, rows * (CELL_H + 18)), "white")
draw = ImageDraw.Draw(sheet)

for i, rel in enumerate(paths):
    col, row = i % COLS, i // COLS
    x0, y0 = col * CELL_W, row * (CELL_H + 18)
    path = os.path.join(BASE, "public", rel)
    try:
        img = Image.open(path).convert("RGB")
        img.thumbnail((CELL_W - 8, CELL_H - 8))
        sheet.paste(img, (x0 + 4, y0 + 4))
    except Exception as e:
        draw.text((x0 + 6, y0 + 30), f"ERR {e}", fill="red")
    label = rel.replace("pyq/", "")[:52]
    draw.text((x0 + 4, y0 + CELL_H + 2), label, fill="black")
    draw.rectangle([x0, y0, x0 + CELL_W - 1, y0 + CELL_H + 16], outline="#cccccc")

sheet.save(out)
print(f"saved {out} with {len(paths)} tiles of class={cls}")
print("files:")
for p in paths:
    print(" ", p)
