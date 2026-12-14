#!/usr/bin/env python3
"""Rebuild the live_<year>_<subject>.txt pid caches.

Strategy (session-23, post DB-compute-incident — minimize API load):
  - 2022-2026: repo backups are cumulative and EXACTLY match live API counts
    (verified 2026-12-05) -> seed from backup pids, no pagination.
  - 2020: earlier-session imports are not fully covered by backups -> paginate
    the public /api/pyq list (10/page) with a small delay; light reads only.
"""
import json, os, sys, time, urllib.request

BASE = '/home/z/my-project/pyq_out/clean'
REPO = '/home/z/my-project/jee-nexus'
LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
UA = {'User-Agent': 'Mozilla/5.0 (jee-nexus-pipeline)'}


def api(path, tries=4):
    for a in range(tries):
        try:
            r = urllib.request.Request(LIVE + path, headers=UA)
            with urllib.request.urlopen(r, timeout=120) as resp:
                return json.loads(resp.read().decode())
        except Exception:
            if a == tries - 1:
                raise
            time.sleep(2 + a * 3)
    return None


def from_backup(year, subject):
    bf = f'{REPO}/data/questions/pyq{year}-{subject}.json'
    if not os.path.exists(bf):
        return []
    return [q['publicId'] for q in json.load(open(bf))]


def from_api(year, subject):
    pids, page = [], 1
    while True:
        d = api(f'/api/pyq?year={year}&subject={subject}&page={page}')
        if not d or d.get('total', 0) == 0:
            break
        pids += [q['publicId'] for q in d.get('questions', [])]
        if page >= d.get('pageCount', 1):
            break
        page += 1
        time.sleep(0.25)
    return pids


def rebuild():
    for year in [2020, 2022, 2023, 2024, 2025, 2026]:
        for subject in ['physics', 'chemistry', 'mathematics']:
            if year == 2020:
                pids = from_api(year, subject)
            else:
                pids = from_backup(year, subject)
            out = f'{BASE}/live_{year}_{subject}.txt'
            open(out, 'w').write('\n'.join(sorted(set(pids))))
            print(f'{year} {subject}: {len(set(pids))} live ({"api" if year == 2020 else "backup"})',
                  flush=True)


if __name__ == '__main__':
    rebuild()
