#!/usr/bin/env python3
"""Full live sweep: dump EVERY live question from /api/pyq per year+subject.

Gentle: 0.7s between pages, 5xx backoff, resumable per lane (skips completed
dumps). Writes:
  pyq_out/clean/audit_dump/<year>_<subject>.json  (full question objects)
  pyq_out/clean/live_<year>_<subject>.txt         (pid cache)
Progress log: pyq_out/clean/logs/sweep.log
"""
import json
import os
import sys
import time
import urllib.request

LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
BASE = '/home/z/my-project/pyq_out/clean'
DUMP = f'{BASE}/audit_dump'
LOG = f'{BASE}/logs/sweep.log'
UA = {'User-Agent': 'Mozilla/5.0 (jee-nexus-pipeline)'}
YEARS = [int(a) for a in sys.argv[1:]] or [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
SUBJECTS = ['physics', 'chemistry', 'mathematics']


def log(msg):
    with open(LOG, 'a') as f:
        f.write(f'[{time.strftime("%H:%M:%S")}] {msg}\n')


def api(path, tries=6):
    for a in range(tries):
        try:
            r = urllib.request.Request(LIVE + path, headers=UA)
            with urllib.request.urlopen(r, timeout=90) as resp:
                return json.loads(resp.read().decode())
        except Exception as e:
            code = getattr(e, 'code', None)
            if a == tries - 1:
                raise
            time.sleep((8 if code in (500, 502, 503, 504, 429) else 2) + a * 8)
    return None


def main():
    os.makedirs(DUMP, exist_ok=True)
    os.makedirs(f'{BASE}/logs', exist_ok=True)
    total = 0
    for y in YEARS:
        for s in SUBJECTS:
            out = f'{DUMP}/{y}_{s}.json'
            if os.path.exists(out):
                d = json.load(open(out))
                log(f'{y} {s}: already dumped ({len(d)})')
                total += len(d)
                continue
            qs, page = [], 1
            while True:
                d = api(f'/api/pyq?year={y}&subject={s}&page={page}')
                qs += d.get('questions', [])
                pc = d.get('pageCount', 1)
                if page >= pc:
                    break
                page += 1
                time.sleep(0.7)
            json.dump(qs, open(out, 'w'), ensure_ascii=False)
            pids = sorted({q['publicId'] for q in qs})
            open(f'{BASE}/live_{y}_{s}.txt', 'w').write('\n'.join(pids))
            total += len(qs)
            log(f'{y} {s}: {len(qs)} dumped (pages {pc})')
            print(f'{y} {s}: {len(qs)}', flush=True)
            time.sleep(2)
    log(f'SWEEP DONE total {total}')
    print('SWEEP DONE total', total)


if __name__ == '__main__':
    main()
