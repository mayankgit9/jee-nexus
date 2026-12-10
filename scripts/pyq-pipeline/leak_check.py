#!/usr/bin/env python3
"""leak_check.py — OCR every question-region crop (-fq / -opt) for printed
answer leaks ("Ans. [n]" visible before the student answers).  Quarantined
crops are moved to public/pyq_quarantine/ and listed in work/leaks.json.

Deterministic: tesseract on the crop pixels, pattern-matched.
"""
import json
import os
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor

import fitz
from PIL import Image

PYQ = '/home/z/my-project/jee-nexus/public/pyq'
QUAR = '/home/z/my-project/jee-nexus/public/pyq_quarantine'
OUT = '/home/z/my-project/work/leaks.json'

ANS_PATTERNS = [
    re.compile(r'Ans\s*\.?\s*\[', re.I),
    re.compile(r'Ans\s*\.?\s*:\s*[\(\[]?[1-6]', re.I),
    re.compile(r'^\s*\[\s*[1-6]\s*\]\s*$', re.M),
    re.compile(r'Correct\s+(option|answer)', re.I),
    re.compile(r'NTA\s*(answer|has\s+given)', re.I),
]


def check_one(args):
    year, fn = args
    path = os.path.join(PYQ, year, fn)
    try:
        img = Image.open(path).convert('RGB')
        if img.width * img.height < 3600:
            return None
        import pytesseract
        txt = pytesseract.image_to_string(img, config='--psm 6')
        for pat in ANS_PATTERNS:
            if pat.search(txt):
                return {'year': year, 'file': fn, 'pattern': pat.pattern, 'ocr': txt[:160]}
    except Exception as e:
        return None
    return None


def main():
    jobs = []
    for year in sorted(os.listdir(PYQ)):
        d = os.path.join(PYQ, year)
        if not os.path.isdir(d):
            continue
        for fn in os.listdir(d):
            if re.search(r'-(fq|opt)\d*\.webp$', fn):
                jobs.append((year, fn))
    print(f'checking {len(jobs)} question crops for answer leaks...')
    leaks = []
    with ProcessPoolExecutor(max_workers=8) as ex:
        for i, res in enumerate(ex.map(check_one, jobs, chunksize=16)):
            if res:
                leaks.append(res)
    os.makedirs(QUAR, exist_ok=True)
    for lk in leaks:
        src = os.path.join(PYQ, lk['year'], lk['file'])
        dst = os.path.join(QUAR, lk['file'])
        if os.path.exists(src):
            shutil.move(src, dst)
    with open(OUT, 'w') as f:
        json.dump(leaks, f, indent=1)
    print(f'leaks found: {len(leaks)} -> quarantined to public/pyq_quarantine/')
    for lk in leaks[:20]:
        print(' ', lk['year'], lk['file'], '|', lk['pattern'][:30])


if __name__ == '__main__':
    main()
