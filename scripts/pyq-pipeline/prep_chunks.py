#!/usr/bin/env python3
"""Prepare agent-fleet transcription chunks for a year+subject.

Usage:
  python3 prep_chunks.py <year> <subject> [--pids file] [--size 15]
                         [--only-missing] [--live-audit]

Without --pids/--only-missing: chunks ALL non-bonus records with an answer.
--only-missing: audit the live site first and chunk only missing pids.
Chunks: /home/z/my-project/pyq_out/clean/fleet/<year>/<subject>/chunk_NNN.json
Each chunk = {"year":, "subject":, "records": [{pid, qText, sText, answerKind,
answerVal, detectorQFigs, detectorSFigs}]}  (transcriptions land in
transcribe/<year>/<subject>/<pid>.json; prep skips pids already done).
"""
import json
import os
import sys
import urllib.request

BASE = '/home/z/my-project/pyq_out/clean'
LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
UA = {'User-Agent': 'Mozilla/5.0 (jee-nexus-pipeline)'}


def live_pids(year, subject):
    pids, page = [], 1
    while True:
        req = urllib.request.Request(
            f'{LIVE}/api/pyq?year={year}&subject={subject}&page={page}', headers=UA)
        with urllib.request.urlopen(req, timeout=120) as resp:
            d = json.loads(resp.read().decode())
        for q in d.get('questions', []):
            pids.append(q.get('publicId'))
        if page * 10 >= d.get('total', 0):
            break
        page += 1
    return set(pids)


def main():
    year = int(sys.argv[1])
    subject = sys.argv[2]
    size = 15
    if '--size' in sys.argv:
        size = int(sys.argv[sys.argv.index('--size') + 1])

    recs = [json.loads(l) for l in open(f'{BASE}/locate2_{year}.jsonl')]
    recs = [r for r in recs if r['subjectKey'] == subject
            and r['answerKind'] not in (None, 'bonus')]

    if '--pids' in sys.argv:
        want = set(open(sys.argv[sys.argv.index('--pids') + 1]).read().split())
        recs = [r for r in recs if r['publicId'] in want]
    elif '--only-missing' in sys.argv:
        live = live_pids(year, subject)
        recs = [r for r in recs if r['publicId'] not in live]

    tdir = f'{BASE}/transcribe/{year}/{subject}'
    os.makedirs(tdir, exist_ok=True)
    done = {f[:-5] for f in os.listdir(tdir) if f.endswith('.json')}
    pending = [r for r in recs if r['publicId'] not in done]
    print(f'{year} {subject}: total={len(recs)} already-transcribed={len(recs) - len(pending)} pending={len(pending)}')

    # detector figure counts per pid
    figs = {}
    for fpath in (f'{BASE}/figures_{year}_{subject}.json', f'{BASE}/figures_{year}.json'):
        if os.path.exists(fpath):
            figs = json.load(open(fpath))
            break

    cdir = f'{BASE}/fleet/{year}/{subject}'
    os.makedirs(cdir, exist_ok=True)
    # clean stale chunk files (they are regenerated each run)
    for f in os.listdir(cdir):
        if f.startswith('chunk_'):
            os.remove(os.path.join(cdir, f))

    nchunks = 0
    for i in range(0, len(pending), size):
        chunk = {'year': year, 'subject': subject, 'records': []}
        for r in pending[i:i + size]:
            det = figs.get(r['publicId'], {})
            chunk['records'].append({
                'pid': r['publicId'],
                'answerKind': r['answerKind'],
                'answerVal': r['answerVal'],
                'qText': r['qText'],
                'sText': r['sText'],
                'detectorQFigs': [e['file'] for e in det.get('q', [])],
                'detectorSFigs': [e['file'] for e in det.get('s', [])],
            })
        with open(os.path.join(cdir, f'chunk_{nchunks:03d}.json'), 'w') as f:
            json.dump(chunk, f, ensure_ascii=False)
        nchunks += 1
    print(f'chunks: {nchunks} (size {size}) -> {cdir}/chunk_*.json')


if __name__ == '__main__':
    main()
