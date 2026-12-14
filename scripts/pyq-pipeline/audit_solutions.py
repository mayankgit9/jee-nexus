#!/usr/bin/env python3
"""Audit solutions + answers from repo backup payloads (the import source).

Input:  jee-nexus/data/questions/pyq<Y>-<S>.json (full import payloads)
Checks per question:
  - solution exists; body >= 60 chars; keyConcept, verification present
  - formulas: list of strings (or empty)
  - correctOptions valid indices vs options (mcq); numericalAnswer present
    for numerical type
  - images: url/altText/kind sane
  - text: same structural checks as audit_structure
Output: pyq_out/clean/solution_audit.json
"""
import glob
import json
import os
import re

REPO = '/home/z/my-project/jee-nexus'
OUT = '/home/z/my-project/pyq_out/clean/solution_audit.json'


def audit(q):
    pid = q.get('publicId', '?')
    issues = []
    typ = q.get('type')
    text = (q.get('text') or '').strip()
    opts = q.get('options') or []
    correct = q.get('correctOptions')
    num = q.get('numericalAnswer')

    if len(text) < 15:
        issues.append(f'{pid}: short text')
    if typ in ('mcq_single', 'mcq_multi'):
        if not correct or not all(isinstance(i, int) and 0 <= i < len(opts) for i in (correct or [])):
            issues.append(f'{pid}: bad correctOptions {correct} vs {len(opts)} opts')
        if typ == 'mcq_single' and len(correct or []) != 1:
            issues.append(f'{pid}: mcq_single with {len(correct or [])} correct')
    elif typ == 'numerical':
        if num is None:
            issues.append(f'{pid}: numerical without numericalAnswer')
    else:
        issues.append(f'{pid}: unknown type {typ}')

    sol = q.get('solution') or {}
    body = (sol.get('body') or '').strip()
    if not sol:
        issues.append(f'{pid}: NO SOLUTION')
    else:
        if len(body) < 60:
            issues.append(f'{pid}: solution body too short ({len(body)})')
        if not (sol.get('keyConcept') or '').strip():
            issues.append(f'{pid}: no keyConcept')
        if not (sol.get('verification') or '').strip():
            issues.append(f'{pid}: no verification')
        fs = sol.get('formulas') or []
        if not isinstance(fs, list) or any(not isinstance(f, str) for f in fs):
            issues.append(f'{pid}: formulas malformed')
        if body.count('$') % 2 != 0:
            issues.append(f'{pid}: unbalanced $ in solution body')

    for im in q.get('images') or []:
        if not (im.get('url') or '').startswith('/pyq/'):
            issues.append(f'{pid}: odd image url {im.get("url")}')
        if not (im.get('altText') or '').strip():
            issues.append(f'{pid}: image no altText')
    return issues


def main():
    all_issues, stats, covered = [], {}, 0
    for fn in sorted(glob.glob(f'{REPO}/data/questions/pyq*.json')):
        if 'batch' in os.path.basename(fn):
            continue
        qs = json.load(open(fn))
        lane = os.path.basename(fn)[:-5]
        li = []
        for q in qs:
            covered += 1
            li += audit(q)
        stats[lane] = {'questions': len(qs), 'issues': len(li)}
        all_issues += li
        print(f'{lane}: {len(qs)} questions, {len(li)} issues', flush=True)
    json.dump({'covered': covered, 'issues': all_issues, 'stats': stats},
              open(OUT, 'w'), indent=1)
    print(f'TOTAL covered {covered}, issues {len(all_issues)}')


if __name__ == '__main__':
    main()
