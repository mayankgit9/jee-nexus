#!/usr/bin/env python3
"""Trim import batch files to rows NOT already attempted (live cache).

The cumulative batches re-upload already-live rows (contentHash dup checks
cost DB compute on the free tier). Trimming to non-cache pids keeps the
upload payload to genuinely-new rows only. Idempotent uploads stay safe:
rows that were inserted but the cache missed would just re-dup-skip.

Usage: python3 trim_batches.py <year> <subject>
"""
import json, os, sys, glob

BASE = '/home/z/my-project/pyq_out/clean'

def main():
    year, subject = sys.argv[1], sys.argv[2]
    cache = f'{BASE}/live_{year}_{subject}.txt'
    live = set(open(cache).read().split()) if os.path.exists(cache) else set()
    bdir = f'{BASE}/import/{year}/{subject}'
    batches = sorted(glob.glob(f'{bdir}/batch_*.json'))
    kept = 0
    for bf in batches:
        rows = json.load(open(bf))
        new = [r for r in rows if r.get('publicId') not in live]
        kept += len(new)
        if not new:
            os.remove(bf)
            print(f'{os.path.basename(bf)}: 0 new -> removed')
        elif len(new) != len(rows):
            json.dump(new, open(bf, 'w'), ensure_ascii=False, indent=1)
            print(f'{os.path.basename(bf)}: {len(rows)} -> {len(new)} rows')
        else:
            print(f'{os.path.basename(bf)}: {len(rows)} rows (all new)')
    print(f'{year} {subject}: {kept} new rows ready across {len(glob.glob(f"{bdir}/batch_*.json"))} batches')

if __name__ == '__main__':
    main()
