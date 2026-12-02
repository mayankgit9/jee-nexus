#!/usr/bin/env python3
"""lib.py — deterministic official-paper-PDF layout parsing for the PYQ pipeline.

Rebuilt from the interfaces consumed by locate.py / figures.py / scan_render.py
(see dev log session 17/18). A "row" is (fitz.Rect, text) in reading order.
Page bands: HEADER_Y top (brand header) and FOOTER_Y bottom (brand footer) are
dropped at load time, so no official-paper band text ever enters a block.
"""
import re

import fitz

HEADER_Y = 55.0
FOOTER_Y = 703.0

MONTHS = {m: i + 1 for i, m in enumerate(
    ['January', 'February', 'March', 'April', 'May', 'June', 'July',
     'August', 'September', 'October', 'November', 'December'])}
SUBJ_HEADER_RE = re.compile(
    r'^\s*(?:Part\s+[A-C]\s*[–—-]\s*)?(PHYSICS|CHEMISTRY|MATHEMATICS)\s*$', re.I)
SUBJ_CODE = {'physics': 'P', 'chemistry': 'C', 'mathematics': 'M'}


def norm_line(t):
    return re.sub(r'\s+', ' ', (t or '')).strip()


def row_text(r):
    return r[1]


def row_x0(r):
    return r[0].x0


def _merge_band(rows):
    """Merge same-baseline adjacent fragments into one visual row (per column)."""
    out = []
    for rect, txt in rows:
        if out:
            pr, pt = out[-1]
            same_band = abs(pr.y0 - rect.y0) < 3.5 and abs(pr.y1 - rect.y1) < 5.0
            gap = rect.x0 - pr.x1
            if same_band and -3 <= gap < 16:
                out[-1] = (pr | rect, (pt + ' ' + txt).strip())
                continue
        out.append((rect, txt))
    return out


def load_pages(doc, two_col=None):
    """Per page: content rows (bbox, text) in reading order; header/footer dropped.

    two_col=None  -> legacy fixed-gutter two-column reorder (locate.py path)
    two_col=False -> no reorder at all (locate2.py applies its own adaptive
                     gutter scan — see locate2.reorder_two_col)"""
    pages = []
    for page in doc:
        raw = []
        for b in page.get_text('dict')['blocks']:
            if b.get('type') != 0:
                continue
            for l in b.get('lines', []):
                txt = ''.join(s.get('text', '') for s in l.get('spans', []))
                rect = fitz.Rect(l['bbox'])
                if not txt.strip():
                    continue
                if rect.y1 <= HEADER_Y or rect.y0 >= FOOTER_Y:
                    continue
                raw.append((rect, txt))
        raw.sort(key=lambda t: (round(t[0].y0, 1), t[0].x0))
        rows = _merge_band(raw)
        if not rows:
            pages.append([])
            continue
        # two-column detection: strict — clean gutter (no row crossing mid-25),
        # >=10 rows per side, and the right column spans nearly the full page
        # height (figure labels scattered left/right on single-column pages
        # must NOT trigger the reorder).
        if two_col is False:
            pages.append(rows)
            continue
        mid = page.rect.width / 2
        left = [(r, t) for r, t in rows if r.x1 < mid - 25]
        right = [(r, t) for r, t in rows if r.x0 > mid + 25]
        cross = [(r, t) for r, t in rows if not (r.x1 < mid - 25) and not (r.x0 > mid + 25)]
        ys = [r.y0 for r, _ in rows]
        yspan = (max(ys) - min(ys)) or 1.0

        def _span(items):
            if not items:
                return 0.0
            yy = [r.y0 for r, _ in items]
            return (max(yy) - min(yy)) / yspan

        if (len(left) >= 10 and len(right) >= 10 and len(cross) <= 2
                and _span(right) >= 0.55 and _span(left) >= 0.55):
            lrows = _merge_band(sorted(left, key=lambda t: (round(t[0].y0, 1), t[0].x0)))
            rrows = _merge_band(sorted(right, key=lambda t: (round(t[0].y0, 1), t[0].x0)))
            crows = _merge_band(sorted(cross, key=lambda t: (round(t[0].y0, 1), t[0].x0)))
            top = [c for c in crows if lrows and c[0].y0 < lrows[0][0].y0]
            rest = [c for c in crows if c not in top]
            rows = top + lrows + rest[:1] + rrows + rest[1:]
        pages.append(rows)
    return pages


class Session:
    __slots__ = ('year', 'date', 'shift', 'start_page')

    def __init__(self, year, date, shift, start_page):
        self.year = year
        self.date = date
        self.shift = shift
        self.start_page = start_page


def _norm_shift(raw):
    s = norm_line(raw).lower()
    if 'shift' in s or re.fullmatch(r'[ivx]+', s.strip()):
        rom = re.findall(r'(I{1,3}|i{1,3})\s*$', s.strip())
        if rom:
            return 'Evening' if rom[0].upper() in ('II', 'III') else 'Morning'
    if 'evening' in s:
        return 'Evening'
    if 'morning' in s:
        return 'Morning'
    return 'Morning'


def detect_sessions(pages, year):
    """[(start_page, Session)] — one per distinct (date, shift) in page order."""
    sessions = []
    seen = set()
    for pi, rows in enumerate(pages):
        for r, t in rows:
            t = norm_line(t)
            m = DATE_PIPE_RE.match(t)
            date = shift = None
            if m and norm_line(m.group(2)).capitalize() in MONTHS:
                d, mon, yr, tail = int(m.group(1)), norm_line(m.group(2)).capitalize(), int(m.group(3)), m.group(4)
                date = f'{yr:04d}-{MONTHS[mon]:02d}-{d:02d}'
                shift = _norm_shift(tail)
            else:
                m = HELD_ON_RE.match(t)
                if m and m.group(1).capitalize() in MONTHS:
                    mon, d, yr = m.group(1).capitalize(), int(m.group(2)), int(m.group(3))
                    date = f'{yr:04d}-{MONTHS[mon]:02d}-{d:02d}'
                    shift = 'Evening' if m.group(4).upper().startswith('E') else 'Morning'
            if not date:
                continue
            key = (date, shift)
            if key in seen:
                continue
            seen.add(key)
            sessions.append((pi, Session(year, date, shift, pi)))
            break
    sessions.sort(key=lambda x: x[0])
    return sessions


DATE_PIPE_RE = re.compile(
    r'^\s*(\d{1,2})\s*(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(20\d{2})\s*\|\s*(.+?)\s*$')
HELD_ON_RE = re.compile(
    r'^\s*Held on\s+([A-Za-z]+)\s+(\d{1,2})\s*,?\s+(20\d{2})\s*\((M|E)[A-Za-z]*\)\s*$', re.I)
ANS_RE = re.compile(r'^\s*(?:Ans\.?|NTA)\s*\[', re.I)


def _is_subject_header(t):
    return bool(SUBJ_HEADER_RE.match(norm_line(t)))


def find_question_starts(pages, sessions, style):
    """[{'session','subject','qnum','p','ri'}] in document order."""
    out = []
    for si, (spage, s) in enumerate(sessions):
        epage = sessions[si + 1][0] if si + 1 < len(sessions) else len(pages)
        cur_subj = 'physics'
        seen_q = set()
        for pi in range(spage, epage):
            for ri, (r, t) in enumerate(pages[pi]):
                if _is_subject_header(t):
                    cur_subj = SUBJ_HEADER_RE.match(norm_line(t)).group(1).lower()
                    continue
                qm = None
                if style == 'Q':
                    qm = re.match(r'^\s*Q\s*[.。]?\s*(\d{1,2})(?!\d)', t)
                else:
                    qm = re.match(r'^\s*(\d{1,2})\s*[.)]\s*([A-Z(“"]|$)', t)
                if not qm:
                    continue
                if r.x0 > 95:
                    continue
                qnum = int(qm.group(1))
                if not 1 <= qnum <= 30:
                    continue
                key = (cur_subj, qnum)
                if key in seen_q:
                    continue
                seen_q.add(key)
                out.append({'session': s, 'subject': cur_subj, 'qnum': qnum,
                            'p': pi, 'ri': ri})
    return out


def _iter_rows(pages, p0, ri0, p1, ri1):
    """Rows from (p0, ri0) inclusive to (p1, ri1) exclusive."""
    pi, ri = p0, ri0
    while pi < p1 or (pi == p1 and ri < ri1):
        rows = pages[pi] if pi < len(pages) else []
        if ri < len(rows):
            yield pi, rows[ri]
        ri += 1
        if ri >= len(pages[pi] if pi < len(pages) else []):
            pi += 1
            ri = 0


def block_parts(pages, starts, bi):
    """(q_ranges, s_ranges) as (page, y0, y1, x0, x1) tuples.

    q part = question rows up to & including the printed answer row;
    s part = rows after the answer row until the next question start.
    """
    cur = starts[bi]
    nxt = starts[bi + 1] if bi + 1 < len(starts) else None
    # same-session scope only
    if nxt is not None and (nxt['session'].date, nxt['session'].shift) != \
            (cur['session'].date, cur['session'].shift):
        nxt_key = nxt
    else:
        nxt_key = nxt

    rows_q, rows_s = [], []
    state = 'q'
    flushed_q = False
    for pi, row in _iter_rows(pages, cur['p'], cur['ri'],
                              nxt['p'] if nxt else len(pages),
                              nxt['ri'] if nxt else 10 ** 6):
        t = norm_line(row_text(row))
        if _is_subject_header(t):
            state = 'done'
            continue
        if state == 'q':
            rows_q.append((pi, row))
            if ANS_RE.match(t):
                state = 's'
                flushed_q = True
        elif state == 's':
            rows_s.append((pi, row))
    if not flushed_q:
        rows_s = []

    def to_ranges(rows):
        rng = []
        curp, ys, ye, xs, xe = None, None, None, None, None
        for pi, (rect, _t) in rows:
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


def range_text(pages, r):
    p, y0, y1, x0, x1 = r
    out = []
    for rect, t in pages[p]:
        if rect.y0 >= y0 - 1 and rect.y1 <= y1 + 1 and rect.x0 >= x0 - 6 and rect.x1 <= x1 + 6:
            out.append(norm_line(t))
    return '\n'.join(out)


def range_bbox(pages, r):
    p, y0, y1, x0, x1 = r
    bx0 = by0 = bx1 = by1 = None
    for rect, _t in pages[p]:
        if rect.y1 < y0 - 1 or rect.y0 > y1 + 1:
            continue
        if rect.x1 < x0 - 8 or rect.x0 > x1 + 8:
            continue
        bx0 = rect.x0 if bx0 is None else min(bx0, rect.x0)
        by0 = rect.y0 if by0 is None else min(by0, rect.y0)
        bx1 = rect.x1 if bx1 is None else max(bx1, rect.x1)
        by1 = rect.y1 if by1 is None else max(by1, rect.y1)
    if bx0 is None:
        return None
    return (p, by0, by1, bx0, bx1)


def parse_answer(q_text, s_text, qnum=None):
    """(kind, val): mcq int | multi [ints] | numerical float | bonus | None."""
    for text in (q_text, s_text):
        m = re.search(r'(?:Ans\.?|NTA)\s*\[([^[\]]{0,40})\]', text, re.I)
        if not m:
            continue
        inner = norm_line(m.group(1))
        low = inner.lower()
        if not inner or 'bonus' in low or 'drop' in low:
            return ('bonus', None)
        has_opts = bool(re.search(r'\(\s*[1-6]\s*\)', q_text)) or \
            bool(re.search(r'^\s*\(\s*[1-6]\s*\)', s_text, re.M)) or \
            bool(re.search(r'^\s*[1-6]\s*[.)]\s*\S', q_text, re.M)) or \
            bool(re.search(r'^\s*\(\s*[A-D]\s*\)', q_text, re.M))
        ints = re.findall(r'\d+', inner)
        if not ints:
            return (None, None)
        vals = [int(v) for v in ints]
        # explicit decimal printed answer -> numerical (MCQ keys never decimal)
        if re.fullmatch(r'\d{1,4}\.\d+', inner.replace(' ', '')):
            try:
                return ('numerical', float(inner.replace(' ', '')))
            except ValueError:
                return (None, None)
        if len(vals) >= 2 and all(1 <= v <= 6 for v in vals):
            return ('multi', vals)
        if len(vals) == 1:
            v = vals[0]
            if 1 <= v <= 6 and has_opts:
                return ('mcq', v)
            if not has_opts and qnum is not None and qnum >= 21 and not re.search(
                    r'\(\s*[1-6]\s*\)|^\s*[1-6]\s*[.)]\s*\S|^\s*\(\s*[A-D]\s*\)', s_text, re.M):
                try:
                    return ('numerical', float(inner))
                except ValueError:
                    pass
            if 1 <= v <= 6:
                return ('mcq', v)
            if not has_opts:
                try:
                    return ('numerical', float(inner))
                except ValueError:
                    pass
            return ('mcq', v)
        return (None, None)
    return (None, None)


# ---- watermark helpers (figures.py interface; CP band text already dropped) --

def detect_watermark_tiles(doc):
    return []


def _is_watermark(*_a, **_k):
    return False
