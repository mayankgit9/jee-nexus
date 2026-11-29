#!/usr/bin/env python3
"""Analyze color clusters of non-white pixels in cleaned-but-still-light images.
Goal: find where the residual watermark sits in (saturation, brightness) space
so the keep-rule can be tightened without eating content."""
import json
import os
from collections import Counter

import numpy as np
from PIL import Image

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
r = json.load(open(os.path.join(BASE, "scripts", "watermark_report.json")))["images"]

light = [k for k, v in r.items() if v.get("class") == "light" and v.get("paleBlue", 0) > 0.05][:6]
heavy = [k for k, v in r.items() if v.get("class") == "heavy"][:3]

def clusters(path):
    a = np.asarray(Image.open(path).convert("RGB")).astype(np.int16)
    mx = a.max(axis=2); mn = a.min(axis=2); sat = mx - mn
    nonwhite = a[mx < 245]
    if len(nonwhite) == 0:
        return "all white"
    c = Counter()
    for px in nonwhite[::7]:
        R, G, B = int(px[0]), int(px[1]), int(px[2])
        c[(R // 32 * 32, G // 32 * 32, B // 32 * 32)] += 1
    return c.most_common(8)

for rel in light:
    p = os.path.join(BASE, "public", rel)
    a = np.asarray(Image.open(p).convert("RGB")).astype(np.int16)
    mx = a.max(axis=2); mn = a.min(axis=2); sat = (mx - mn)
    # candidate watermark zone: pale blue = blue-ish, mid-high brightness, low-mid saturation
    wm = (a[..., 2] > a[..., 0]) & (a[..., 2] >= a[..., 1]) & (mx >= 150) & (mx <= 245) & (sat >= 12) & (sat < 90)
    ink = mx < 120
    print(f"LIGHT {os.path.basename(rel)} size={a.shape[1]}x{a.shape[0]} paleZone={wm.mean():.4f} inkDark={ink.mean():.4f}")
    print("   top colors nonwhite:", clusters(p))
    if wm.mean() > 0.005:
        px = a[wm]
        print("   pale-zone mean RGB:", px.mean(axis=0).round(1), " sat range:", sat[wm].min(), "-", sat[wm].max(), " mx range:", mx[wm].min(), "-", mx[wm].max())

print()
for rel in heavy:
    p = os.path.join(BASE, "public", rel)
    a = np.asarray(Image.open(p).convert("RGB")).astype(np.int16)
    print(f"HEAVY {os.path.basename(rel)} size={a.shape[1]}x{a.shape[0]}")
    print("   top colors nonwhite:", clusters(p))
