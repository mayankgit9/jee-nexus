#!/usr/bin/env python3
"""Re-extract Career Point PYQ blocks WITH geometry (per-question PDF rects).

Same deterministic algorithm as extract.py (identical publicIds), but each
record also carries qRects / sRects: absolute page-space rectangles for the
question part and solution part, so downstream steps can crop diagrams.

Usage: python3 locate.py <pdf> <out-jsonl> [--year YYYY]
"""
import fitz
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import (
    load_pages, detect_sessions, find_question_starts, block_parts, range_bbox,
    range_text, parse_answer,
)

SUBJ_CODE = {'physics': 'P', 'chemistry': 'C', 'mathematics': 'M'}
HEADER_Y = 52.0
FOOTER_Y = 710.0


def auto_style(pages_rows):
    from lib import row_text, row_x0
    qn, bn = 0, 0
    for rows in pages_rows:
        for r in rows:
            t = row_text(r)
            if not t or row_x0(r) >= 80:
                continue
            if re.match(r'^Q\s*\.?\s*\d{1,2}', t):
                qn += 1
            elif re.match(r'^\d{1,2}\s*[.)]\s*([A-Z(“"]|$)', t):
                bn += 1
    return 'Q' if qn > 5 else 'bare'


def main():
    pdf = sys.argv[1]
    outpath = sys.argv[2]
    year = None
    if '--year' in sys.argv:
        year = int(sys.argv[sys.argv.index('--year') + 1])
    else:
        m = re.search(r'(20\d{2})', os.path.basename(pdf))
        year = int(m.group(1))

    doc = fitz.open(pdf)
    pages = load_pages(doc)

    print(f'{os.path.basename(pdf)}: {len(doc)} pages, year {year}')
    sessions = detect_sessions(pages, year)
    for _, s in sessions:
        if s.year != year:
            s.date = f'{year:04d}-' + s.date[5:]
            s.year = year
    style = auto_style(pages)
    print(f'sessions: {len(sessions)} | style: {style}')

    starts = find_question_starts(pages, sessions, style)
    print(f'question starts: {len(starts)}')

    records = []
    for bi in range(len(starts)):
        b = starts[bi]
        q_ranges, s_ranges = block_parts(pages, starts, bi)
        if not q_ranges and not s_ranges:
            continue
        q_text = '\n'.join(range_text(pages, r) for r in q_ranges)
        s_text = '\n'.join(range_text(pages, r) for r in s_ranges)
        kind, val = parse_answer(q_text, s_text, qnum=b['qnum'])
        s = b['session']
        sub = b['subject']
        pid = f"PYQ{year % 100:02d}-{s.date[5:].replace('-', '')}-{'M' if s.shift == 'Morning' else 'E'}-{SUBJ_CODE[sub]}-{b['qnum']:02d}"

        def rects(ranges):
            out = []
            for r in ranges:
                bb = range_bbox(pages, r)
                if bb:
                    p, y0, y1, x0, x1 = bb
                    out.append([p, round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)])
            return out

        records.append({
            'publicId': pid,
            'subjectKey': sub,
            'qnum': b['qnum'],
            'year': s.year,
            'date': s.date,
            'shift': s.shift,
            'answerKind': kind,
            'answerVal': val,
            'qRects': rects(q_ranges),
            'sRects': rects(s_ranges),
            'qText': q_text,
            'sText': s_text,
        })

    # sequence validation report
    report = {}
    for r in records:
        key = f"{r['date']}_{r['shift']}_{r['subjectKey']}"
        report.setdefault(key, []).append(r['qnum'])
    anomalies = {k: v for k, v in report.items() if sorted(v) != list(range(1, len(v) + 1))}
    print(f'records: {len(records)} | groups: {len(report)} | anomalies: {len(anomalies)}')
    for k, v in list(anomalies.items())[:20]:
        print('  ANOM', k, sorted(v))

    with open(outpath, 'w') as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    doc.close()


if __name__ == '__main__':
    main()
