#!/usr/bin/env python3
"""Gentle exact live-cache refresh.

Strategy (API-light, session-24):
  - 2022-2026 lanes: seed from repo backups (cumulative imports), verify the
    count with ONE /api/pyq call; only if counts disagree, paginate that lane.
  - 2020 lanes: paginate fully (backup not cumulative for 2020).
Backoff on 5xx (free-tier DB flaps); 0.4s spacing between pages.
"""
import json
import os
import sys
import time
import urllib.request

LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
BASE = '/home/z/my-project/pyq_out/clean'
REPO = '/home/z/my-project/jee-nexus'
UA = {'User-Agent': 'Mozilla/5.0 (jee-nexus-pipeline)'}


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
            time.sleep((6 if code in (500, 502, 503, 504, 429) else 2) + a * 6)
    return None


def paginate(y, s):
    pids, page = [], 1
    while True:
        d = api(f'/api/pyq?year={y}&subject={s}&page={page}')
        pids += [q.get('publicId') for q in d.get('questions', [])]
        if page >= d.get('pageCount', 1):
            break
        page += 1
        time.sleep(0.4)
    return sorted(set(p for p in pids if p))


def main():
    total = 0
    for y in [2020, 2022, 2023, 2024, 2025, 2026]:
        for s in ['physics', 'chemistry', 'mathematics']:
            out = f'{BASE}/live_{y}_{s}.txt'
            backup = f'{REPO}/data/questions/pyq{y}-{s}.json'
            pids = None
            if y != 2020 and os.path.exists(backup):
                pids = sorted({q['publicId'] for q in json.load(open(backup))})
            d = api(f'/api/pyq?year={y}&subject={s}&page=1')
            api_total = d.get('total', 0)
            if pids is None or len(pids) != api_total:
                pids = paginate(y, s)
                src = 'api-full'
            else:
                src = 'backup+verified'
            open(out, 'w').write('\n'.join(pids))
            total += len(pids)
            print(f'{y} {s}: {len(pids)} live ({src}; api total {api_total})', flush=True)
    print('TOTAL', total)


if __name__ == '__main__':
    main()
