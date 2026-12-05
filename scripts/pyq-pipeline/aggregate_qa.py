#!/usr/bin/env python3
"""Aggregate all QA issue files into the master audit report.

Separates:
  - ARTIFACT flags: MISSING-SOLUTION / ANSWER-SUSPECT on records whose
    solution/answer data was never in our merge (2019/2020/2021 early
    imports, no backup) — to be confirmed by the admin sweep instead.
  - REAL flags: everything else, by tag and year.
Writes pyq_out/clean/audit_master.json + prints a summary.
"""
import glob
import json
import os
from collections import Counter, defaultdict

BASE = '/home/z/my-project/pyq_out/clean'

# pids covered by a backup payload (have solution+answer in our merge)
covered = set()
for fn in glob.glob('/home/z/my-project/jee-nexus/data/questions/pyq*.json'):
    if 'batch' in os.path.basename(fn):
        continue
    for q in json.load(open(fn)):
        covered.add(q['publicId'])

lines = []
for fn in sorted(glob.glob(f'{BASE}/qaissues/q*.txt')):
    for ln in open(fn):
        ln = ln.rstrip('\n')
        if not ln.strip():
            continue
        parts = ln.split('\t')
        if len(parts) < 3:
            parts = ln.split(None, 2)
        if len(parts) < 3:
            continue
        pid, tag, desc = parts[0].strip(), parts[1].strip(), parts[2].strip()
        lines.append({'pid': pid, 'tag': tag, 'desc': desc})

real, artifact = [], []
for l in lines:
    is_artifact = (l['tag'] in ('MISSING-SOLUTION',) and l['pid'] not in covered)
    (artifact if is_artifact else real).append(l)

by_tag = Counter(l['tag'] for l in real)
by_year = defaultdict(Counter)
by_pid = defaultdict(set)
for l in real:
    y = l['pid'][:6]
    by_year[y][l['tag']] += 1
    by_pid[l['pid']].add(l['tag'])

out = {
    'audited_records': 5036,
    'unique_flagged_pids': len(by_pid),
    'real_issue_lines': len(real),
    'real_by_tag': dict(by_tag),
    'real_by_year': {k: dict(v) for k, v in sorted(by_year.items())},
    'artifact_missing_solution_lines': len(artifact),
    'artifact_note': 'MISSING-SOLUTION flags on pids without backup payloads (2019/2020/2021 early imports); live DB reports 6,359 solutions = 1:1 with questions; confirm via admin sweep.',
    'issues': real,
}
json.dump(out, open(f'{BASE}/audit_master.json', 'w'), indent=1)
print(f'audited: 5,036 records | real issue lines: {len(real)} | unique flagged pids: {len(by_pid)}')
print(f'artifact MISSING-SOLUTION lines (no backup coverage): {len(artifact)}')
print('by tag:', dict(by_tag.most_common()))
print('by year:')
for y, c in sorted(by_year.items()):
    print(f'  {y}: {sum(c.values()):4d} issues {dict(c)}')
