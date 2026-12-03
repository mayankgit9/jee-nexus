#!/usr/bin/env python3
"""Unified locator for every Career-Point/2021-publisher PYQ layout (2019-2026).

Extends locate.py with:
  - date rows: "24th June 2022 | Morning", "24/June/2022 | Evening",
    "Held on September 24, 2021 (Morning)" / "Held on July, 22, 2021 (Evening)"
  - subject header alias MATHS; Part prefixes
  - continuous per-paper numbering (Q.31-60 chemistry, Q.61-90 mathematics) with
    per-section POSITIONAL remap -> qnum 1..N per subject (answers travel inside
    each question block, so the printed key stays attached)
  - 75-question papers (2025/2026: 25 per subject)
  - bare numbering ("1." "2." ... — 2026)
  - 2021 publisher format: each paper = a QUESTIONS block followed by a
    "Hints & Solutions" block; answers come from the solution markers "N.[ans]"

Usage: python3 locate2.py <pdf> <out-jsonl> --year YYYY
Output record schema is identical to locate.py (+ 'paperIdx').
"""
import fitz
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import (load_pages, norm_line, row_text, row_x0, range_bbox,
                 range_text, parse_answer, Session)

SUBJ_CODE = {'physics': 'P', 'chemistry': 'C', 'mathematics': 'M'}
MONTHS = {m.lower(): i + 1 for i, m in enumerate(
    ['january', 'february', 'march', 'april', 'may', 'june', 'july',
     'august', 'september', 'october', 'november', 'december'])}

SUBJ_HEADER_RE = re.compile(
    r'^\s*(?:Part\s+[A-C]\s*[–—-]\s*)?(PHYSICS|CHEMISTRY|MATHEMATICS|MATHS)\s*$', re.I)

DATE_PATTERNS = [
    # "24th January 2023 | Morning" / "22st January 2025 | Morning"
    re.compile(r'^\s*(\d{1,2})\s*(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(20\d{2})\s*\|\s*(.+?)\s*$', re.I),
    # "24/June/2022 | Evening"
    re.compile(r'^\s*(\d{1,2})\s*/\s*([A-Za-z]+)\s*/\s*(20\d{2})\s*\|\s*(.+?)\s*$', re.I),
    # "Held on September 24, 2021 (Morning)" / "Held on July, 22, 2021 (Evening)"
    re.compile(r'^\s*Held on\s+([A-Za-z]+),?\s+(\d{1,2})\s*,?\s+(20\d{2})\s*\((M|E)[A-Za-z]*\)\s*$', re.I),
]
NTA_OFFICIAL_RE = re.compile(r'\*\s*Official answer by NTA\s*\(?\s*([\d.]+)\s*\)?', re.I)


def _norm_shift(raw):
    s = norm_line(raw).lower()
    if 'shift' in s or re.fullmatch(r'[ivx]+', s.strip()):
        rom = re.findall(r'(I{1,3}|i{1,3})\s*$', s.strip())
        if rom and rom[0].upper() in ('II', 'III'):
            return 'Evening'
    if 'evening' in s:
        return 'Evening'
    return 'Morning'


def parse_date_row(t):
    """('2026-01-24', 'Morning') | None"""
    for pi, rx in enumerate(DATE_PATTERNS):
        m = rx.match(norm_line(t))
        if not m:
            continue
        if pi == 2:  # Held on <Month> D, YYYY (S)
            mon, day, yr, shift = m.group(1), m.group(2), m.group(3), m.group(4)
            shift = 'Evening' if shift.upper().startswith('E') else 'Morning'
        else:        # D Month YYYY | <shift>  (or D/Month/YYYY | <shift>)
            day, mon, yr, shift = m.group(1), m.group(2), m.group(3), m.group(4)
        mon = mon.lower()
        if mon not in MONTHS:
            return None
        mm = MONTHS[mon]
        return (f'{int(yr):04d}-{mm:02d}-{int(day):02d}', _norm_shift(shift))
    return None


def subject_of(t):
    m = SUBJ_HEADER_RE.match(norm_line(t))
    if not m:
        return None
    s = m.group(1).lower()
    return 'mathematics' if s == 'maths' else s


def auto_style(pages_rows):
    qn, bn = 0, 0
    for rows in pages_rows:
        for r in rows:
            t = row_text(r)
            if not t or row_x0(r) >= 95:
                continue
            if re.match(r'^Q\s*\.?\s*\d{1,2}', t):
                qn += 1
            elif re.match(r'^\d{1,2}\s*[.)]\s*(\S|$)', t):
                bn += 1
    return 'Q' if qn > 5 else 'bare'


def question_match(t, style):
    """(qnum | None) for a row, per numbering style."""
    if style == 'Q':
        m = re.match(r'^\s*Q\s*[.。]?\s*(\d{1,2})(?!\d)', t)
        return int(m.group(1)) if m else None
    m = re.match(r'^\s*(\d{1,2})\s*[.)](?!\d)\s*(\S|$)', t)
    return int(m.group(1)) if m else None


# ---------------------------------------------------------------- 2021 format
SOL_MARKER_RE = re.compile(r'^\s*(\d{1,2})\s*\.\s*\[\s*([\d.]+)\s*\]')
HINTS_RE = re.compile(r'hints?\s*&\s*solutions?', re.I)


def reorder_two_col(pages, doc, spage, epage):
    """Adaptive two-column reorder for a page range: scan for a clean gutter
    near the page middle (no row may cross it, <=4 tolerated — centered
    cover/section rows); crossers above the left column go to the top, the
    rest to the bottom. Pages without a clean gutter are left untouched."""
    for pi in range(spage, epage):
        rows = pages[pi]
        if len(rows) < 20:
            continue
        page_w = doc[pi].rect.width
        mid = page_w / 2
        ys = [r.y0 for r, _ in rows]
        yspan = (max(ys) - min(ys)) or 1.0

        def sp(items):
            if not items:
                return 0.0
            yy = [r.y0 for r, _ in items]
            return (max(yy) - min(yy)) / yspan

        best = None
        for c in range(int(mid) - 100, int(mid) + 100, 2):
            left = [x for x in rows if x[0].x1 <= c]
            right = [x for x in rows if x[0].x0 >= c]
            cross = [x for x in rows if not (x[0].x1 <= c) and not (x[0].x0 >= c)]
            if len(left) >= 10 and len(right) >= 10 and len(cross) <= 4 \
                    and sp(left) >= 0.5 and sp(right) >= 0.5:
                best = (left, right, cross)
                break
        if best is None:
            continue
        left, right, cross = best
        key = lambda t: (round(t[0].y0, 1), t[0].x0)
        left_s = sorted(left, key=key)
        right_s = sorted(right, key=key)
        cross_s = sorted(cross, key=key)
        top = [x for x in cross_s if left_s and x[0].y0 < left_s[0][0].y0]
        bottom = [x for x in cross_s if x not in top]
        pages[pi] = top + left_s + right_s + bottom


def columnar_evidence(pages, spage, epage, style, sol_markers=False):
    """True when >=3 question/solution markers start in the right-column band
    (x0 250-400) across >=2 pages of the range — i.e. a two-column paper."""
    hits, ev_pages = 0, 0
    for pi in range(spage, epage):
        page_hits = 0
        for r, t in pages[pi]:
            tn = norm_line(t)
            if sol_markers and SOL_MARKER_RE.match(tn) and 250 <= r.x0 <= 400:
                page_hits += 1
            elif style == 'Q' and question_match(tn, style) is not None \
                    and 250 <= r.x0 <= 400:
                page_hits += 1
        if page_hits:
            hits += page_hits
            ev_pages += 1
    return hits >= 3 and ev_pages >= 2


def locate_2021(doc, pages, year):
    """2021 publisher: alternating QUESTIONS / Hints&Solutions blocks."""
    # --- block detection on raw cover pages (rows incl. headers) ---
    blocks = []  # (page, kind 'Q'|'S', date, shift)
    for pi, page in enumerate(doc):
        raw = page.get_text()
        lines = [norm_line(l) for l in raw.split('\n') if norm_line(l)]
        for i, t in enumerate(lines[:12]):
            ds = parse_date_row(t)
            if ds:
                kind = 'S' if any(HINTS_RE.search(x) for x in lines[:10]) else 'Q'
                blocks.append((pi, kind, ds[0], ds[1]))
                break
    # dedupe consecutive same-page blocks, keep order
    seen = set()
    uniq = []
    for b in blocks:
        if b[0] in seen:
            continue
        seen.add(b[0])
        uniq.append(b)
    blocks = uniq
    # pair: each Q block with the next S block
    records = []
    for bi in range(len(blocks)):
        page, kind, date, shift = blocks[bi]
        if kind != 'Q':
            continue
        sblock = next(((p, d, sh) for (p, k, d, sh) in blocks[bi:bi + 2] if k == 'S'), None)
        if sblock is None:
            print(f'  WARN: no solutions block after Q@p{page}')
            continue
        spage, sdate, sshift = sblock
        if sdate != date or sshift != shift:
            # trust the SOLUTIONS cover (the first Q cover is mislabeled)
            date, shift = sdate, sshift
        epage = blocks[bi + 1][0]  # S block start = end of Q block
        sepage = blocks[bi + 2][0] if bi + 2 < len(blocks) else len(pages)

        # ---- parse questions from Q block ----
        if columnar_evidence(pages, page, epage, 'Q'):
            reorder_two_col(pages, doc, page, epage)
        cur_subj = 'physics'
        qstarts = []  # (subject, raw_qnum, p, ri)
        seen_q = set()
        for pi in range(page, epage):
            for ri, (r, t) in enumerate(pages[pi]):
                s = subject_of(t)
                if s:
                    cur_subj = s
                    continue
                qn = question_match(norm_line(t), 'Q')
                if qn is None or (r.x0 > 110 and not 250 <= r.x0 <= 400):
                    continue
                key = (cur_subj, qn)
                if key in seen_q:
                    continue
                seen_q.add(key)
                qstarts.append({'subject': cur_subj, 'qnum': qn, 'p': pi, 'ri': ri})

        # ---- parse solutions from S block ----
        if columnar_evidence(pages, spage, sepage, 'Q', sol_markers=True):
            reorder_two_col(pages, doc, spage, sepage)
        cur_subj = 'physics'
        sols = {}  # (subject, raw_qnum) -> {'answer': float|int, 'p':, 'ri0':, 'ri1':}
        smarks = []  # (subject, raw_qnum, answer, p, ri)
        seen_m = set()
        for pi in range(spage, sepage):
            for ri, (r, t) in enumerate(pages[pi]):
                tn = norm_line(t)
                s = subject_of(tn)
                if s:
                    cur_subj = s
                    continue
                m = SOL_MARKER_RE.match(tn)
                if m and (r.x0 < 130 or 250 <= r.x0 <= 400):
                    qn, ans = int(m.group(1)), m.group(2)
                    key = (cur_subj, qn)
                    if key in seen_m:
                        continue
                    seen_m.add(key)
                    smarks.append((cur_subj, qn, ans, pi, ri))

        # ---- spurious-start filter: keep the dominant number cluster ----
        by_subj = {}
        for qs in qstarts:
            by_subj.setdefault(qs['subject'], []).append(qs['qnum'])
        drop = set()
        for subj, raws in by_subj.items():
            if len(raws) < 3:
                continue
            sr = sorted(raws)
            clusters = [[sr[0]]]
            for v in sr[1:]:
                if v - clusters[-1][-1] <= 8:
                    clusters[-1].append(v)
                else:
                    clusters.append([v])
            if len(clusters) > 1:
                best = set(max(clusters, key=len))
                if len(best) >= max(5, int(0.6 * len(raws))):
                    seen_counts = {}
                    for v in raws:
                        if v not in best:
                            seen_counts[v] = seen_counts.get(v, 0) + 1
                            if seen_counts[v] == 1:
                                drop.add((subj, v))
        if drop:
            qstarts = [qs for qs in qstarts if (qs['subject'], qs['qnum']) not in drop]

        # ---- per-section positional remap (subject sections in doc order) ----
        sections = {}
        for qs in qstarts:
            sections.setdefault(qs['subject'], []).append(qs)
        remap = {}  # (subject, raw) -> per-subject qnum
        for subj, items in sections.items():
            for pos, qs in enumerate(sorted(items, key=lambda x: x['qnum']), start=1):
                remap[(subj, qs['qnum'])] = pos

        # ---- merge: question + its solution marker ----
        for qs in qstarts:
            subj, raw = qs['subject'], qs['qnum']
            sm = next((x for x in smarks if x[0] == subj and x[1] == raw), None)
            # q part: rows from this start to the next question start / subject
            # header / block end
            nxt = qstarts[qstarts.index(qs) + 1] if qstarts.index(qs) + 1 < len(qstarts) else None
            q_ranges = _part_ranges(pages, qs['p'], qs['ri'],
                                    nxt['p'] if nxt else epage, nxt['ri'] if nxt else 10**6,
                                    epage)
            # s part: rows from marker to next marker / end
            if sm is not None:
                smi = smarks.index(sm)
                nxtm = smarks[smi + 1] if smi + 1 < len(smarks) else None
                s_ranges = _part_ranges(pages, sm[3], sm[4],
                                        nxtm[3] if nxtm else sepage,
                                        nxtm[4] if nxtm else 10**6, sepage)
                s_text = '\n'.join(range_text(pages, r) for r in s_ranges)
                ans_val = sm[2]
                # The NTA-official note belongs to THIS question's own solution
                # (usually within the first lines). Two-column range scrambling
                # can leak the NEXT question's note into the tail — only trust
                # a note near the top of the solution block.
                nta = NTA_OFFICIAL_RE.search('\n'.join(s_text.split(chr(10))[:6]))
                if nta:
                    ans_val = nta.group(1)
            else:
                s_ranges, s_text = [], ''
                ans_val = None

            q_text = '\n'.join(range_text(pages, r) for r in q_ranges)
            # 2021 papers are uniform: Section-A = 20 MCQs, Section-B = 10
            # numericals per subject (physics 1-30, chemistry 31-60, math
            # 61-90, continuous). Leak-scrambled option fragments must not
            # flip a Section-B numerical into an MCQ (or vice versa).
            def _section_kind(subj, raw_qn):
                if subj == 'physics':
                    return 'mcq' if raw_qn <= 20 else 'numerical'
                if subj == 'chemistry':
                    return 'mcq' if 31 <= raw_qn <= 50 else 'numerical'
                return 'mcq' if 61 <= raw_qn <= 80 else 'numerical'

            sec_kind = _section_kind(subj, raw)
            kind, val = None, None
            if ans_val is not None:
                try:
                    fv = float(ans_val)
                    if sec_kind == 'mcq' and fv == int(fv) and 1 <= int(fv) <= 6:
                        kind, val = 'mcq', int(fv)
                    else:
                        kind, val = 'numerical', fv
                except ValueError:
                    kind, val = None, None

            pid = (f"PYQ{year % 100:02d}-{date[5:].replace('-', '')}-"
                   f"{'M' if shift == 'Morning' else 'E'}-{SUBJ_CODE[subj]}-{remap[(subj, raw)]:02d}")
            records.append({
                'publicId': pid,
                'subjectKey': subj,
                'qnum': remap[(subj, raw)],
                'year': year,
                'date': date,
                'shift': shift,
                'answerKind': kind,
                'answerVal': val,
                'qRects': _rects(pages, q_ranges),
                'sRects': _rects(pages, s_ranges),
                'qText': q_text,
                'sText': s_text,
            })
    return records


def _part_ranges(pages, p0, ri0, p1, ri1, hard_end):
    """(page, y0, y1, x0, x1) ranges covering rows (p0,ri0)..(p1,ri1) exclusive;
    stops at a subject header row; single page clamp."""
    rows_q = []
    pi, ri = p0, ri0
    while (pi < p1 or (pi == p1 and ri < ri1)) and pi < hard_end:
        rows = pages[pi] if pi < len(pages) else []
        if ri < len(rows):
            r, t = rows[ri]
            if subject_of(norm_line(t)):
                break
            rows_q.append((pi, r))
        ri += 1
        if rows and ri >= len(rows):
            pi += 1
            ri = 0
        elif not rows:
            pi += 1
            ri = 0
    rng = []
    curp, ys, ye, xs, xe = None, None, None, None, None
    for pi, rect in rows_q:
        if curp != pi:
            if curp is not None:
                rng.append((curp, ys, ye, xs, xe))
            curp, ys, ye, xs, xe = pi, rect.y0, rect.y1, rect.x0, rect.x1
        else:
            ys, ye = min(ys, rect.y0), max(ye, rect.y1)
            xs, xe = min(xs, rect.x0), max(xe, rect.x1)
    if curp is not None:
        rng.append((curp, ys - 2, ye + 2, xs, xe))
    return rng


def _rects(pages, ranges):
    out = []
    for r in ranges:
        bb = range_bbox(pages, r)
        if bb:
            p, y0, y1, x0, x1 = bb
            out.append([p, round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)])
    return out


# ---------------------------------------------------------------- extras
CORRECT_OPT_RE = re.compile(
    r'Correct\s+(?:option|answer|answer\s+is|option\s+is)\s*\(?\s*([1-6])\s*\)?', re.I)
BRACKET_ANS_RE = re.compile(
    r'^\s*\[\s*([1-6])\s*\]\s*(?:Ans\.?|NTA)\s*$', re.I | re.M)
# "Ans. [C]" / "Ans. [a]" — papers that print letter keys for (A)-(D) options
ANS_LETTER_RE = re.compile(
    r'(?:Ans\.?|NTA)\s*\[\s*([A-Da-d])\s*\]', re.I)


def parse_answer2(q_text, s_text, qnum=None):
    """parse_answer + later-year format extras."""
    kind, val = parse_answer(q_text, s_text, qnum=qnum)
    if kind is not None:
        return kind, val
    for text in (q_text, s_text):
        m = ANS_LETTER_RE.search(text)
        if m:
            return 'mcq', 'ABCD'.index(m.group(1).upper()) + 1
        m = CORRECT_OPT_RE.search(text)
        if m:
            return 'mcq', int(m.group(1))
        m = BRACKET_ANS_RE.search(text)
        if m:
            return 'mcq', int(m.group(1))
    return None, None


def drop_outlier_starts(starts):
    """Per (paper, subject) section: keep only the dominant consecutive cluster
    of raw question numbers — a stray '1.' inside a 51-75 chemistry section is
    a spurious match (decimal/list fragments) that would both create a junk
    record AND cut the real previous question off from its answer row."""
    sections = {}
    for st in starts:
        sections.setdefault((st['paper'], st['subject']), []).append(st)
    drop = set()
    for key, items in sections.items():
        raws = sorted(st['qnum'] for st in items)
        if len(raws) < 3:
            continue
        clusters = [[raws[0]]]
        for v in raws[1:]:
            if v - clusters[-1][-1] <= 8:
                clusters[-1].append(v)
            else:
                clusters.append([v])
        if len(clusters) <= 1:
            continue
        best = max(clusters, key=len)
        if len(best) >= max(5, int(0.6 * len(raws))):
            for st in items:
                if st['qnum'] not in best:
                    drop.add(id(st))
    if drop:
        return [st for st in starts if id(st) not in drop], len(drop)
    return starts, 0


# ------------------------------------------------------------- CP format
def locate_cp(doc, pages, year):
    # ---- papers: distinct (date, shift) in page order ----
    papers = []  # (start_page, date, shift)
    seen = set()
    for pi, rows in enumerate(pages):
        stop = False
        for r, t in rows:
            ds = parse_date_row(t)
            if ds:
                # Career Point typos sometimes print a neighbouring year
                # (e.g. the 2020 January papers also labelled "2019"); the
                # compilation only contains the requested year's papers.
                if ds[0][:4] != str(year):
                    ds = (f'{year:04d}' + ds[0][4:], ds[1])
                if ds not in seen:
                    seen.add(ds)
                    papers.append((pi, ds[0], ds[1]))
                stop = True
                break
        if stop:
            continue
    style = auto_style(pages)

    # ---- two-column papers (e.g. 2025 April attempt): adaptive reorder ----
    ncol = 0
    for idx, (spage, _date, _shift) in enumerate(papers):
        epage = papers[idx + 1][0] if idx + 1 < len(papers) else len(pages)
        if columnar_evidence(pages, spage, epage, style):
            reorder_two_col(pages, doc, spage, epage)
            ncol += 1
    if ncol:
        print(f'two-column papers: {ncol}/{len(papers)}')

    # ---- question starts per paper ----
    starts = []  # {'paper': idx, 'subject', 'qnum', 'p', 'ri'}
    for idx, (spage, date, shift) in enumerate(papers):
        epage = papers[idx + 1][0] if idx + 1 < len(papers) else len(pages)
        cur_subj = 'physics'
        seen_q = set()
        for pi in range(spage, epage):
            for ri, (r, t) in enumerate(pages[pi]):
                tn = norm_line(t)
                s = subject_of(tn)
                if s:
                    cur_subj = s
                    continue
                qn = question_match(tn, style)
                if qn is None or qn > 90:
                    continue
                # left margin, or the top of a two-column page's right column
                if r.x0 > 95 and not (280 <= r.x0 <= 400):
                    continue
                key = (cur_subj, qn)
                if key in seen_q:
                    continue
                seen_q.add(key)
                starts.append({'paper': idx, 'subject': cur_subj, 'qnum': qn,
                               'p': pi, 'ri': ri, 'date': date, 'shift': shift})

    starts, ndropped = drop_outlier_starts(starts)
    if ndropped:
        print(f'spurious starts dropped: {ndropped}')

    # ---- per (paper, subject) positional remap ----
    sections = {}
    for st in starts:
        sections.setdefault((st['paper'], st['subject']), []).append(st)
    remap = {}
    for key, items in sections.items():
        for pos, st in enumerate(sorted(items, key=lambda x: x['qnum']), start=1):
            remap[id(st)] = pos

    records = []
    for bi in range(len(starts)):
        st = starts[bi]
        nxt = starts[bi + 1] if bi + 1 < len(starts) else None
        # same-paper scope: next start of the SAME paper only
        if nxt is not None and nxt['paper'] != st['paper']:
            nxt = None
        q_ranges, s_ranges = _block_parts(pages, st, nxt)
        if not q_ranges and not s_ranges:
            continue
        q_text = '\n'.join(range_text(pages, r) for r in q_ranges)
        s_text = '\n'.join(range_text(pages, r) for r in s_ranges)
        kind, val = parse_answer2(q_text, s_text, qnum=st['qnum'])
        subj = st['subject']
        pid = (f"PYQ{year % 100:02d}-{st['date'][5:].replace('-', '')}-"
               f"{'M' if st['shift'] == 'Morning' else 'E'}-{SUBJ_CODE[subj]}-{remap[id(st)]:02d}")
        records.append({
            'publicId': pid,
            'subjectKey': subj,
            'qnum': remap[id(st)],
            'year': year,
            'date': st['date'],
            'shift': st['shift'],
            'answerKind': kind,
            'answerVal': val,
            'qRects': _rects(pages, q_ranges),
            'sRects': _rects(pages, s_ranges),
            'qText': q_text,
            'sText': s_text,
        })
    return records, style, len(papers)


def _block_parts(pages, st, nxt):
    """CP format: q part = rows up to & incl. the printed answer row;
    s part = rows after it until the next question start."""
    from lib import ANS_RE, _is_subject_header
    end_p = nxt['p'] if nxt else len(pages)
    end_ri = nxt['ri'] if nxt else 10**6
    rows_q, rows_s = [], []
    state = 'q'
    flushed_q = False
    pi, ri = st['p'], st['ri']
    while pi < end_p or (pi == end_p and ri < end_ri):
        rows = pages[pi] if pi < len(pages) else []
        if ri < len(rows):
            rect, t = rows[ri]
            tn = norm_line(t)
            if subject_of(tn):
                state = 'done'
            elif state == 'q':
                rows_q.append((pi, rect))
                if ANS_RE.match(tn):
                    state = 's'
                    flushed_q = True
            elif state == 's':
                rows_s.append((pi, rect))
        ri += 1
        if rows and ri >= len(rows):
            pi += 1
            ri = 0
        elif not rows:
            pi += 1
            ri = 0
    if not flushed_q:
        rows_s = []

    def to_ranges(rows):
        rng = []
        curp, ys, ye, xs, xe = None, None, None, None, None
        for pi, rect in rows:
            if curp != pi:
                if curp is not None:
                    rng.append((curp, ys, ye, xs, xe))
                curp, ys, ye, xs, xe = pi, rect.y0, rect.y1, rect.x0, rect.x1
            else:
                ys, ye = min(ys, rect.y0), max(ye, rect.y1)
                xs, xe = min(xs, rect.x0), max(xe, rect.x1)
        if curp is not None:
            rng.append((curp, ys - 2, ye + 2, xs, xe))
        return rng

    return to_ranges(rows_q), to_ranges(rows_s)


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
    pages = load_pages(doc, two_col=False)
    print(f'{os.path.basename(pdf)}: {len(doc)} pages, year {year}')

    if year == 2021:
        records = locate_2021(doc, pages, year)
        style, npapers = 'Q+Sol-blocks', 'n/a'
    else:
        records, style, npapers = locate_cp(doc, pages, year)
    print(f'style: {style} | papers: {npapers} | records: {len(records)}')

    report = {}
    for r in records:
        key = f"{r['date']}_{r['shift'][0]}_{r['subjectKey'][0]}"
        report.setdefault(key, []).append(r['qnum'])
    anoms = {k: v for k, v in report.items() if sorted(v) != list(range(1, len(v) + 1))}
    kinds = {}
    for r in records:
        kinds[str(r['answerKind'])] = kinds.get(str(r['answerKind']), 0) + 1
    print(f'groups: {len(report)} | kinds: {kinds} | anomalies: {len(anoms)}')
    for k, v in list(anoms.items())[:24]:
        print('  ANOM', k, sorted(v))

    with open(outpath, 'w') as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    doc.close()


if __name__ == '__main__':
    main()
