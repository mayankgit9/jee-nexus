#!/usr/bin/env python3
"""Build content-QA chunks for the parallel agent audit.

Sources (merged, live-first):
  1. audit_dump/<Y>_<S>.json      (live public dump: text/options/images — authoritative)
  2. jee-nexus/data/questions/pyq<Y>-<S>.json (backup: answers + solutions — import payload)

For each live/backup question emit a QA record:
  pid, year, subject, type, text, options[{idx,text}], correct/numericalAnswer,
  solution {keyConcept, body, verification}, images[{url,altText}]
Backup text/options are used for questions not in the live dump yet.

Output: pyq_out/clean/qachunks/q{seq:04d}.json (~40 records each) + qaindex.json
"""
import glob
import json
import os
import sys

BASE = '/home/z/my-project/pyq_out/clean'
REPO = '/home/z/my-project/jee-nexus'
OUTDIR = f'{BASE}/qachunks'
SIZE = 40


def norm_live(q):
    return {
        'pid': q['publicId'],
        'year': q.get('sourceYear'),
        'subject': (q.get('subject') or {}).get('key'),
        'type': q.get('type'),
        'text': q.get('text'),
        'options': [{'idx': o.get('idx'), 'text': o.get('text')}
                    for o in (q.get('options') or [])],
        'correct': None,
        'numerical': None,
        'solution': None,
        'images': [{'url': im.get('url'), 'altText': im.get('altText')}
                   for im in (q.get('images') or [])],
    }


def norm_backup(q):
    return {
        'pid': q['publicId'],
        'year': q.get('sourceYear'),
        'subject': q.get('subjectKey'),
        'type': q.get('type'),
        'text': q.get('text'),
        'options': [{'idx': i, 'text': t} for i, t in enumerate(q.get('options') or [])],
        'correct': q.get('correctOptions'),
        'numerical': q.get('numericalAnswer'),
        'solution': (q.get('solution') or {}),
        'images': [{'url': im.get('url'), 'altText': im.get('altText')}
                   for im in (q.get('images') or [])],
    }


def main():
    os.makedirs(OUTDIR, exist_ok=True)
    for old in glob.glob(f'{OUTDIR}/q*.json'):
        os.remove(old)
    by_pid = {}
    live_first = []
    for fn in sorted(glob.glob(f'{BASE}/audit_dump/*.json')):
        base = os.path.basename(fn)[:-5]
        if base.startswith('admin_'):
            continue
        y, s = base.split('_')
        for q in json.load(open(fn)):
            rec = norm_live(q)
            by_pid[rec['pid']] = rec
            live_first.append(rec['pid'])
    for fn in sorted(glob.glob(f'{REPO}/data/questions/pyq*.json')):
        if 'batch' in os.path.basename(fn):
            continue
        for q in json.load(open(fn)):
            pid = q.get('publicId')
            if pid in by_pid:
                # merge answers+solution from backup into the live record
                b = norm_backup(q)
                by_pid[pid]['correct'] = b['correct']
                by_pid[pid]['numerical'] = b['numerical']
                by_pid[pid]['solution'] = b['solution']
            else:
                by_pid[pid] = norm_backup(q)

    recs = [by_pid[p] for p in live_first] + [by_pid[p] for p in sorted(by_pid) if p not in set(live_first)]
    with_sol = sum(1 for r in recs if r['solution'])
    chunks = [recs[i:i + SIZE] for i in range(0, len(recs), SIZE)]
    index = []
    for i, ch in enumerate(chunks):
        fn = f'{OUTDIR}/q{i:04d}.json'
        json.dump(ch, open(fn, 'w'), ensure_ascii=False, indent=1)
        index.append({'file': os.path.basename(fn), 'n': len(ch),
                      'years': sorted({r['year'] for r in ch})})
    json.dump(index, open(f'{OUTDIR}/qaindex.json', 'w'), indent=1)
    print(f'QA records: {len(recs)} ({with_sol} with solutions) | chunks: {len(chunks)} -> {OUTDIR}')


if __name__ == '__main__':
    main()
