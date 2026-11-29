#!/usr/bin/env python3
"""Full-corpus integrity check: every image under public/pyq must decode.

Prints and writes scripts/corrupt_files.txt with any file PIL cannot open.
"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "pyq")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "corrupt_files.txt")


def verify(path: str):
    try:
        with Image.open(path) as im:
            im.verify()
        # second pass: full decode catches truncated data verify() misses
        with Image.open(path) as im:
            im.load()
        return path, None
    except Exception as e:
        return path, f"{type(e).__name__}: {e}"


def main():
    files = []
    for dp, _, fns in os.walk(ROOT):
        for fn in fns:
            if fn.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
                files.append(os.path.join(dp, fn))
    print(f"verifying {len(files)} images...", flush=True)
    bad = []
    with ProcessPoolExecutor(max_workers=4) as ex:
        for i, (path, err) in enumerate(ex.map(verify, files, chunksize=16)):
            if err:
                bad.append((os.path.relpath(path, os.path.dirname(ROOT)), err))
            if (i + 1) % 2000 == 0:
                print(f"  {i + 1}/{len(files)} bad={len(bad)}", flush=True)
    with open(OUT, "w") as f:
        for rel, err in bad:
            f.write(f"{rel}\t{err}\n")
    print(f"corrupt: {len(bad)}")
    for rel, err in bad:
        print(" ", rel, err)


if __name__ == "__main__":
    sys.exit(main())
