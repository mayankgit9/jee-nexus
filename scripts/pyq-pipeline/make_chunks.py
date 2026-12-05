#!/usr/bin/env python3
"""Regenerate agent-fleet transcription chunks from pending work.

Usage: python3 make_chunks.py <year> <subject> [--size N] [--dry]

Pending = locate2 records for the subject
  - answerKind not in (None, 'bonus')
  - pid not live (exact live_<Y>_<S>.txt cache)
  - pid not already transcribed (transcribe/<Y>/<S>/<pid>.json exists)
  - pid not in any agentskip list (untranscribable from text layer)

Output: agentchunks/c{year}_{subject}_{NNN}.json (physics/chemistry, 22 recs)
        mathchunks/m{year}_{NNN}.json (mathematics, 11 recs)
ALL stale chunk files for BOTH directories are removed first; agentskip kept.
"""
import glob
import json
import os
import sys

BASE = '/home/z/my-project/pyq_out/clean'


def main():
    year = int(sys.argv[1])
    subject = sys.argv[2]
    size = 22 if subject != 'mathematics' else 11
    if '--size' in sys.argv:
        size = int(sys.argv[sys.argv.index('--size') + 1])
    dry = '--dry' in sys.argv

    recs = [json.loads(l) for l in open(f'{BASE}/locate2_{year}.jsonl')]
    recs = [r for r in recs if r['subjectKey'] == subject
            and r['answerKind'] not in (None, 'bonus')]

    live = set()
    lf = f'{BASE}/live_{year}_{subject}.txt'
    if os.path.exists(lf):
        live |= set(open(lf).read().split())

    tdir = f'{BASE}/transcribe/{year}/{subject}'
    done = set()
    if os.path.isdir(tdir):
        done = {f[:-5] for f in os.listdir(tdir) if f.endswith('.json')}

    skip = set()
    for sf in glob.glob(f'{BASE}/agentskip/*.txt'):
        skip |= set(open(sf).read().split())

    figures = {}
    for fp in (f'{BASE}/figures_{year}_{subject}.json', f'{BASE}/figures_{year}.json'):
        if os.path.exists(fp):
            figures = json.load(open(fp))
            break

    pending = []
    stats = {'records': len(recs), 'live': 0, 'already_transcribed': 0,
             'agentskip': 0, 'pending': 0}
    for r in recs:
        pid = r['publicId']
        if pid in live:
            stats['live'] += 1
        elif pid in done:
            stats['already_transcribed'] += 1
        elif pid in skip:
            stats['agentskip'] += 1
        else:
            det = figures.get(pid, {})
            pending.append({
                'pid': pid, 'year': year, 'subject': subject,
                'qText': r['qText'], 'sText': r['sText'],
                'answerKind': r['answerKind'], 'answerVal': r['answerVal'],
                'date': r['date'], 'shift': r['shift'], 'qnum': r['qnum'],
                'figQ': len(det.get('q', [])), 'figS': len(det.get('s', [])),
            })
    stats['pending'] = len(pending)
    print(f'{year} {subject}:', stats, flush=True)
    if dry:
        return

    # wipe ALL previous chunk files for this lane in both directories
    patterns = [f'{BASE}/agentchunks/c{year}_{subject}_*.json']
    if subject == 'mathematics':
        patterns.append(f'{BASE}/mathchunks/m{year}_*.json')
        patterns.append(f'{BASE}/agentchunks/c{year}_mathematics_*.json')
    for pat in patterns:
        for old in glob.glob(pat):
            os.remove(old)

    if subject == 'mathematics':
        outdir, prefix = f'{BASE}/mathchunks', f'm{year}_'
    else:
        outdir, prefix = f'{BASE}/agentchunks', f'c{year}_{subject}_'
    os.makedirs(outdir, exist_ok=True)

    n = 0
    for i in range(0, len(pending), size):
        fn = f'{outdir}/{prefix}{i // size:03d}.json'
        with open(fn, 'w') as f:
            json.dump(pending[i:i + size], f, ensure_ascii=False, indent=1)
        n += 1
    print(f'chunks written: {n} ({len(pending)} records, size {size})', flush=True)


if __name__ == '__main__':
    main()
