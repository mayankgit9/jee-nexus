#!/usr/bin/env python3
"""Admin sweep: every live question's answer/hasSolution/imageCount/openReports.

GET /api/admin/questions?year=&subject=&page= (20/page, DB-backed) — gentle
1.4s spacing, 5xx backoff, resumable per lane.
Writes pyq_out/clean/audit_dump/admin_<year>_<subject>.json
"""
import json
import os
import sys
import time

sys.path.insert(0, '/home/z/my-project/jee-nexus/scripts/pyq-pipeline')
import upload  # noqa: E402

DUMP = '/home/z/my-project/pyq_out/clean/audit_dump'
LOG = '/home/z/my-project/pyq_out/clean/logs/admin_sweep.log'
YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
SUBJECTS = ['physics', 'chemistry', 'mathematics']


def log(m):
    with open(LOG, 'a') as f:
        f.write(f'[{time.strftime("%H:%M:%S")}] {m}\n')


def main():
    c = upload.load_cookie()
    if not c:
        c = upload.save_cookie()
    total = 0
    for y in YEARS:
        for s in SUBJECTS:
            out = f'{DUMP}/admin_{y}_{s}.json'
            if os.path.exists(out):
                d = json.load(open(out))
                total += len(d)
                log(f'{y} {s}: cached ({len(d)})')
                continue
            qs, page = [], 1
            while True:
                st, d = upload.req(f'/api/admin/questions?year={y}&subject={s}&page={page}', cookie=c, tries=6)
                if st == 401:
                    c = upload.save_cookie()
                    continue
                if st != 200:
                    log(f'{y} {s} page {page}: ERR {st} — aborting lane')
                    qs = None
                    break
                rows = d.get('questions', [])
                qs += rows
                if page >= d.get('pageCount', 1):
                    break
                page += 1
                time.sleep(1.4)
            if qs is None:
                continue
            json.dump(qs, open(out, 'w'), ensure_ascii=False)
            total += len(qs)
            log(f'{y} {s}: {len(qs)} dumped')
            print(f'{y} {s}: {len(qs)}', flush=True)
            time.sleep(2)
    log(f'ADMIN SWEEP DONE total {total}')
    print('ADMIN SWEEP DONE', total)


if __name__ == '__main__':
    main()
