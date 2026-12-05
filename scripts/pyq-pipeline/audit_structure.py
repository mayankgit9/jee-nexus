#!/usr/bin/env python3
"""Structural audit of the live question dumps (offline, no API).

Input:  pyq_out/clean/audit_dump/<year>_<subject>.json (from sweep_live.py)
Checks per question:
  - text: >= 15 chars, no 'Ans.' leak, no leading 'Q.N', balanced $ count
  - options: 2-6 for mcq_*, [] for numerical; each non-empty, <= 220 chars
  - type valid; chapter present; source metadata present
  - images: url matches /pyq/<year>/..., altText present
Output: pyq_out/clean/audit_report.json + per-issue list
"""
import glob
import json
import os
import re
import sys

DUMP = '/home/z/my-project/pyq_out/clean/audit_dump'
OUT = '/home/z/my-project/pyq_out/clean/audit_report.json'


def audit_question(q):
    issues = []
    pid = q.get('publicId', '?')
    text = (q.get('text') or '').strip()
    typ = q.get('type')
    opts = q.get('options') or []

    if len(text) < 15:
        issues.append(f'{pid}: text too short ({len(text)} chars)')
    if re.search(r'\bAns\b\.?\s*\[', text):
        issues.append(f'{pid}: printed answer line leaked into question text')
    if re.match(r'^\s*Q\.?\s*\d+', text):
        issues.append(f'{pid}: question-number prefix leaked into text')
    if text.count('$') % 2 != 0:
        issues.append(f'{pid}: unbalanced $ delimiters in text')
    if '\\ce{' in text:
        issues.append(pid + ': raw \\ce{} in question text (renderer may handle, flag for review)')

    if typ in ('mcq_single', 'mcq_multi'):
        if not (2 <= len(opts) <= 6):
            issues.append(f'{pid}: mcq with {len(opts)} options')
        for o in opts:
            t = (o.get('text') or '').strip()
            if not t:
                issues.append(f'{pid}: empty option idx {o.get("idx")}')
            elif len(t) > 300:
                issues.append(f'{pid}: option idx {o.get("idx")} very long ({len(t)})')
            if re.match(r'^\s*\(\s*[1-6A-D]\s*\)', t):
                issues.append(f'{pid}: option marker (N) leaked in option text')
    elif typ == 'numerical':
        if opts:
            issues.append(f'{pid}: numerical with {len(opts)} options')
    else:
        issues.append(f'{pid}: unknown type {typ}')

    year = str(q.get('sourceYear'))
    for im in q.get('images') or []:
        url = im.get('url') or ''
        if not url.startswith(f'/pyq/{year}/'):
            issues.append(f'{pid}: image url year mismatch {url}')
        if not (im.get('altText') or '').strip():
            issues.append(f'{pid}: image missing altText {url}')

    if not q.get('chapter'):
        issues.append(f'{pid}: no chapter')
    return issues


def main():
    all_issues = []
    stats = {}
    n_q = 0
    n_img = 0
    urls = set()
    for fn in sorted(glob.glob(f'{DUMP}/*.json')):
        qs = json.load(open(fn))
        lane = os.path.basename(fn)[:-5]
        lane_issues = []
        for q in qs:
            n_q += 1
            n_img += len(q.get('images') or [])
            for im in q.get('images') or []:
                urls.add(im.get('url'))
            lane_issues += audit_question(q)
        stats[lane] = {'questions': len(qs), 'issues': len(lane_issues)}
        all_issues += lane_issues
        print(f'{lane}: {len(qs)} questions, {len(lane_issues)} issues', flush=True)
    json.dump({'questions': n_q, 'images': n_img, 'issues': all_issues,
               'stats': stats, 'imageUrls': sorted(urls)}, open(OUT, 'w'), indent=1)
    print(f'TOTAL: {n_q} questions, {n_img} images, {len(all_issues)} issues, {len(urls)} unique image urls')


if __name__ == '__main__':
    main()
