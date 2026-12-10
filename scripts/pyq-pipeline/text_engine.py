#!/usr/bin/env python3
"""text_engine.py — careful span-geometric text reconstruction from PYQ PDFs.

Two text regimes exist in the Career-Point JEE PDFs:
  * 2019–2025 papers: prose set in Times/Calibri with normal spaces — the
    plain 'dict' extraction (spans) already yields readable text.
  * 2026 papers: prose readable, but all math operators/Greek live in the
    SymbolMT font as 0xF0xx PUA codepoints in tiny fragmented spans, often
    out of order, with raised/lowered baselines and stacked fractions.

This engine works at SPAN level (keeps intra-span spacing) and:
  * decodes SymbolMT PUA  (U+F0xx -> Adobe-Symbol byte -> Unicode math glyph)
  * clusters spans into visual lines by baseline, ordered left-to-right,
    inserting spaces for inter-span word gaps
  * raised/lowered span baselines -> ^{...} / _{...}  (compact ² ₁ forms)
  * fuses vector accents ("iˆ" base + combining circumflex -> î)
  * merges fraction stacks (adjacent lines sharing an x-range with a thin
    horizontal rule between them) -> "num/den"
  * splits a line into column runs when a large x-gap divides it (option grids)

Deterministic — no OCR, no network, no agents.
"""
import re
import fitz

# --------------------------------------------------------------------------
# Adobe Symbol (SymbolMT) byte -> Unicode.  0xF000 + byte is the MathType PUA
# encoding of the same byte.
SYMBOL_BYTES = {
    0x21: '∀', 0x22: '∂', 0x23: '∃', 0x26: '∃', 0x27: '′',
    0x28: '(', 0x29: ')', 0x2A: '⊗', 0x2B: '+', 0x2C: ',',
    0x2D: '−', 0x2E: '.', 0x2F: '/', 0x3A: ':', 0x3B: ';',
    0x30: '0', 0x31: '1', 0x32: '2', 0x33: '3', 0x34: '4',
    0x35: '5', 0x36: '6', 0x37: '7', 0x38: '8', 0x39: '9',
    0x3C: '<', 0x3D: '=', 0x3E: '>',
    0x5B: '[', 0x5D: ']', 0x5C: '∴', 0x5E: '⊥', 0x5F: '_', 0x7C: '|',
    0x7E: '≈', 0xA2: '′', 0xA3: '≤', 0xA5: '∞', 0xA8: '≡', 0xA9: '⊃',
    0xAA: '⊇', 0xAB: '⊂', 0xAC: '⊆', 0xAE: '∈', 0xAF: '→', 0xB1: '±',
    0xB4: '×', 0xB7: '·', 0xD6: '÷', 0xDB: '≈', 0xE1: 'ℑ', 0xE2: 'ℜ',
    0xE5: '⊕', 0xE6: '∅', 0xE7: '∩', 0xE8: '∪', 0xEC: '⊂', 0xED: '⊆',
    0xEE: '∈', 0xC6: '∠', 0xC2: '≠', 0xC3: '⇒',
    # Greek — in MathType these were TYPED as Greek and stay Greek
    0x61: 'α', 0x62: 'β', 0x63: 'χ', 0x64: 'δ', 0x65: 'ε', 0x66: 'φ',
    0x67: 'γ', 0x68: 'η', 0x69: 'ι', 0x6B: 'κ', 0x6C: 'λ', 0x6D: 'μ',
    0x6E: 'ν', 0x6F: 'ο', 0x70: 'π', 0x71: 'θ', 0x72: 'ρ', 0x73: 'σ',
    0x74: 'τ', 0x75: 'υ', 0x77: 'ω', 0x78: 'ξ', 0x79: 'ψ', 0x7A: 'ζ',
    0x44: 'Δ', 0x47: 'Γ', 0x4C: 'Λ', 0x50: 'Π', 0x51: 'Θ', 0x53: 'Σ',
    0x57: 'Ω', 0x58: 'Ξ', 0x59: 'Ψ', 0x5A: 'Ζ', 0x4A: 'ϑ', 0x76: 'ϖ',
}
PUA_MAP = {0xF000 + b: s for b, s in SYMBOL_BYTES.items()}

HAT_FUSE = {'i': 'î', 'j': 'ĵ', 'k': 'k̂', 'a': 'â', 'e': 'ê', 'o': 'ô',
            'u': 'û', 'A': 'Â', 'E': 'Ê', 'O': 'Ô', 'I': 'Î', 'J': 'Ĵ',
            'K': 'K̂'}
ARROW_FUSE = {'a': 'ā', 'b': 'b̄', 'c': 'c̄', 'A': 'Ā', 'B': 'B̄', 'C': 'C̄',
              'E': 'Ē', 'F': 'F̄', 'r': 'r̄', 'v': 'v̄', 'p': 'p̄',
              'q': 'q̄', 'w': 'w̄', 'u': 'ū', 'm': 'm̄', 'n': 'n̄'}


def decode_str(s):
    """Decode PUA codepoints inside an extracted string.

    Known SymbolMT bytes map to their Unicode glyphs; 0xF020 is a PUA space;
    the 0xF0E0-0xF0FF range in MathType output is bracket-extension pieces
    (big-paren assembly parts) — stripped as noise.
    """
    out = []
    for c in s:
        o = ord(c)
        if 0xE000 <= o <= 0xF8FF:
            if o == 0xF020:
                out.append(' ')
                continue
            if 0xF0D0 <= o <= 0xF0FF:
                continue  # bracket pieces / ornaments
            out.append(PUA_MAP.get(o, ''))
        else:
            out.append(c)
    return ''.join(out)


def fix_accents(s):
    """Fuse reversed combining accents: 'iˆ' -> î, 'a→' (combining) -> ā."""
    s = re.sub(r'([ijk])\u0302', lambda m: HAT_FUSE.get(m.group(1), m.group(1) + '̂'), s)
    s = re.sub(r'([ijk])\s*\u0302', lambda m: HAT_FUSE.get(m.group(1), m.group(1) + '̂'), s)
    s = re.sub(r'([a-zA-Z])\u20D7', lambda m: ARROW_FUSE.get(m.group(1), m.group(1) + '⃗'), s)
    return s


def clean_span_text(s):
    return fix_accents(decode_str(s))


class Span:
    __slots__ = ('text', 'x0', 'y0', 'x1', 'y1', 'origin_y', 'size', 'font')

    def __init__(self, text, bbox, origin_y, size, font):
        self.text = text
        self.x0, self.y0, self.x1, self.y1 = bbox
        self.origin_y = origin_y
        self.size = size
        self.font = font


ACCENT_ONLY = re.compile(r'^[\u0300-\u036F\u20D0-\u20FF\^\u00af\u02c6]+$')
MATH_FONTS = ('symbolmt', 'mtextra', 'symbol', 'cambriamath', 'math')


def is_math_font(font):
    f = (font or '').lower().replace(' ', '')
    return any(m in f for m in MATH_FONTS)


def extract_spans(page, clip):
    """'dict' spans (PUA-decoded, accents fixed) inside clip, non-empty.

    Accent-only spans (vector hats as separate spans, common in 2019–2023
    MathType output) are returned separately for baseline fusion in
    assemble_lines — they never appear in the main span list.
    """
    d = page.get_text('dict', clip=clip)
    out = []
    accents = []
    for b in d['blocks']:
        if b.get('type') != 0:
            continue
        for l in b.get('lines', []):
            dirv = l.get('dir', (1, 0))
            if dirv != (1, 0):
                continue
            for s in l.get('spans', []):
                txt = clean_span_text(s.get('text', ''))
                if not txt.strip():
                    continue
                if ACCENT_ONLY.match(txt.strip()):
                    for m in re.finditer(r'[\u0302\u0303\u20D7]', txt):
                        accents.append(Span(m.group(0), s['bbox'], s['origin'][1],
                                             s.get('size', 10.0), s.get('font', '')))
                    continue
                out.append(Span(txt, s['bbox'], s['origin'][1], s.get('size', 10.0), s.get('font', '')))
    return out, accents


def cluster_lines(spans, tol=3.2):
    """Group spans into visual lines by baseline (origin_y), ordered by x."""
    if not spans:
        return []
    order = sorted(spans, key=lambda s: (s.origin_y, s.x0))
    lines = [[order[0]]]
    for s in order[1:]:
        base = sum(x.origin_y for x in lines[-1]) / len(lines[-1])
        if abs(s.origin_y - base) <= tol:
            lines[-1].append(s)
        else:
            lines.append([s])
    for ln in lines:
        ln.sort(key=lambda s: s.x0)
    lines.sort(key=lambda ln: ln[0].origin_y)
    return lines


def _x_overlap(a0, a1, b0, b1):
    return min(a1, b1) - max(a0, b0)


def page_frac_rules(page):
    """Horizontal thin rules (fraction bars): (x0, x1, y)."""
    rules = []
    for dr in page.get_drawings():
        for it in dr['items']:
            if it[0] == 'l':
                p1, p2 = it[1], it[2]
                if abs(p1.y - p2.y) <= 0.7 and abs(p1.x - p2.x) >= 3:
                    rules.append((min(p1.x, p2.x), max(p1.x, p2.x), (p1.y + p2.y) / 2))
    return rules


SUP_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹'
SUB_DIGITS = '₀₁₂₃₄₅₆₇₈₉'


def line_text(ln):
    """Spans -> string. Raised spans -> ^{..}, lowered -> _{..}; inter-span
    gaps > 0.30*size -> space; single raised/lowered digit compacted."""
    if not ln:
        return ''
    origins = sorted(s.origin_y for s in ln)
    main = origins[len(origins) // 2]
    sizes = sorted(s.size for s in ln)
    med_size = sizes[len(sizes) // 2]
    pieces = []
    i = 0
    n = len(ln)
    while i < n:
        s = ln[i]
        nxt = ln[i + 1] if i + 1 < n else None
        gap = (nxt.x0 - s.x1) if nxt is not None else 0
        dy = main - s.origin_y
        th = 0.34 * max(3.5, s.size)
        if dy > th and s.text.strip():
            # raised run
            grp = []
            j = i
            while j < n:
                sj = ln[j]
                if main - sj.origin_y > 0.34 * max(3.5, sj.size) and sj.text.strip():
                    grp.append(sj.text.strip())
                    j += 1
                else:
                    break
            txt = ''.join(grp)
            if len(txt) == 1 and txt in '0123456789+-=()ni':
                pieces.append('^' + txt)
            else:
                pieces.append('^{' + txt + '}')
            i = j
            continue
        if -dy > th and s.text.strip():
            grp = []
            j = i
            while j < n:
                sj = ln[j]
                if sj.origin_y - main > 0.34 * max(3.5, sj.size) and sj.text.strip():
                    grp.append(sj.text.strip())
                    j += 1
                else:
                    break
            txt = ''.join(grp)
            if len(txt) == 1 and txt in '0123456789+-=()':
                pieces.append('_' + txt)
            else:
                pieces.append('_{' + txt + '}')
            i = j
            continue
        txt = s.text.strip()
        if txt:
            pieces.append(txt)
        if nxt is not None and gap > 0.16 * max(3.5, (s.size + nxt.size) / 2) and txt and nxt.text.strip() \
                and not (is_math_font(s.font) and is_math_font(nxt.font)):
            pieces.append(' ')
        i += 1
    s_out = ''.join(pieces)
    s_out = re.sub(r'\s+', ' ', s_out).strip()
    s_out = re.sub(r'\^([0-9])', lambda m: SUP_DIGITS[int(m.group(1))], s_out)
    s_out = re.sub(r'_([0-9])', lambda m: SUB_DIGITS[int(m.group(1))], s_out)
    return s_out


def assemble_lines(page, rects):
    """All visual lines of a block (list of rect tuples), fraction stacks
    merged into num/den at the inline position of the shared x-range."""
    rules = page_frac_rules(page)
    spans = []
    accents = []
    for (p, x0, y0, x1, y1) in rects:
        sp, ac = extract_spans(page, fitz.Rect(x0 - 1, y0 - 1, x1 + 1, y1 + 1))
        spans.extend(sp)
        accents.extend(ac)
    if not spans:
        return []
    lines = cluster_lines(spans)
    fuse_accents(lines, accents)
    lines = [ln for ln in lines if ln]
    # attach tiny floating sub/superscript lines (display-math exponents that
    # cluster onto their own line) into the line they visually belong to
    lines = attach_floats(lines)
    out = []
    i = 0
    while i < len(lines):
        cur = lines[i]
        if i + 1 < len(lines):
            nxt = lines[i + 1]
            cx0, cx1 = cur[0].x0, cur[-1].x1
            nx0, nx1 = nxt[0].x0, nxt[-1].x1
            gap = nxt[0].origin_y - cur[0].origin_y
            w_cur, w_nxt = cx1 - cx0, nx1 - nx0
            lo, hi = max(cx0, nx0), min(cx1, nx1)
            shared = hi - lo
            has_rule = any(r[2] >= cur[0].y1 - 2.5 and r[2] <= nxt[0].y1 + 2.5 and
                           _x_overlap(r[0], r[1], lo, hi) > 0.55 * min(shared, r[1] - r[0])
                           for r in rules)
            similar_w = min(w_cur, w_nxt) > 0.45 * max(w_cur, w_nxt)
            if (0 < gap < 22 and shared > 0.55 * min(w_cur, w_nxt)
                    and (has_rule or (similar_w and gap < 13))):
                top, bot = line_text(cur), line_text(nxt)
                # side text outside the shared core keeps its own position
                if abs(w_cur - w_nxt) < 14 or not similar_w:
                    out.append(f'{top}/{bot}')
                else:
                    out.append(top)
                    out.append(bot)
                i += 2
                continue
        out.append(line_text(cur))
        i += 1
    return out


def fuse_accents(lines, accents):
    """Apply accent-only spans (vector hats) to the letter they sit over.

    An accent at (x, y) belongs to the nearest char of the line directly
    below (baseline within 2..9 pt) whose x-range contains the accent centre.
    Mutates span text in place.
    """
    for acc in accents:
        cx = (acc.x0 + acc.x1) / 2
        best = None
        for ln in lines:
            base = sum(s.origin_y for s in ln) / len(ln)
            if 1.0 <= base - acc.origin_y <= 9.5:
                for s in ln:
                    if s.x0 - 1.5 <= cx <= s.x1 + 1.5:
                        best = s
                        break
            if best is not None:
                break
        if best is None:
            continue
        mark = {'\u0302': '^', '\u0303': '~', '\u20D7': '→'}.get(acc.c, '^')
        if mark == '^':
            best.text = re.sub(r'([ijkIJK])', lambda m: HAT_FUSE.get(m.group(1), m.group(1) + '̂'),
                               best.text, count=1) if re.match(r'^[ijkIJK]', best.text) else best.text + '^'
        elif mark == '→':
            first = re.match(r'^([a-zA-Z])', best.text)
            if first and first.group(1) in ARROW_FUSE:
                best.text = ARROW_FUSE[first.group(1)] + best.text[1:]


def attach_floats(lines):
    """Tiny all-raised/all-lowered lines merge into the following line as
    _{..}/^{..} fragments at their x-position (display-math sub/superscripts
    that cluster onto their own line, e.g. the ₁/₂ of A₁, A₂)."""
    if len(lines) < 2:
        return lines
    out = []
    for i, ln in enumerate(lines):
        nxt = lines[i + 1] if i + 1 < len(lines) else None
        txt = line_text(ln)
        is_float = (len(txt) <= 8 and re.fullmatch(r'([\^_]\{?[0-9nxyab]+\}?[\s]*)+', txt)
                    and nxt is not None
                    and abs(nxt[0].origin_y - ln[0].origin_y) < 14
                    and _x_overlap(ln[0].x0, ln[-1].x1, nxt[0].x0, nxt[-1].x1) > 4)
        if is_float:
            # splice fragments into nxt spans by x-position
            merged = list(nxt)
            for s in ln:
                merged.append(s)
            merged.sort(key=lambda s: s.x0)
            lines[i + 1] = merged
            continue
        out.append(ln)
    return out


def split_columns(line_spans, gap_factor=1.8, min_gap=26):
    """Split one visual line's spans into column runs at big x-gaps.
    Returns list of span-groups (each a list of spans)."""
    if not line_spans:
        return []
    groups = [[line_spans[0]]]
    for s in line_spans[1:]:
        prev = groups[-1][-1]
        gap = s.x0 - prev.x1
        if gap > max(min_gap, gap_factor * max(3.5, (s.size + prev.size) / 2)):
            groups.append([s])
        else:
            groups[-1].append(s)
    return groups

# ---------------------------------------------------------------------------
# Option-grid extraction
MARKER_RE = re.compile(r'^\(\s*([1-6])\s*\)\s*(.*)$')
BARE_MARKER_RE = re.compile(r'^([1-6])\s*[.)]\s+(.*)$')


def _marker_index(txt):
    m = MARKER_RE.match(txt.strip())
    if m:
        return int(m.group(1)), m.group(2)
    m = BARE_MARKER_RE.match(txt.strip())
    if m:
        return int(m.group(1)), m.group(2)
    return None, None


def _opt_window(markers_spans, k, row_last_x):
    """x-window of option k: from its marker to the next marker (any row) or
    the right edge of the marker row."""
    m = markers_spans[k]
    if k + 1 < len(markers_spans):
        nxt = markers_spans[k + 1][1]
        # next marker on a later row starts a new row; window extends to the
        # end of THIS marker row in that case
        same_row = abs(nxt.origin_y - m[1].origin_y) < 3.5 and nxt.x0 > m[1].x0
        if same_row:
            return (m[1].x0 - 5, nxt.x0 - 5)
    return (m[1].x0 - 5, max(row_last_x, m[1].x1 + 140))


def extract_options(page, qrects, n_expect=None):
    """Assemble printed options (1)..(n) from question-block geometry.

    Handles one-row 2x2 grids and stacked-fraction numerators/denominators
    located via the fraction-bar rules.  Returns (options, ok).
    """
    rules = page_frac_rules(page)
    spans, accents = [], []
    for (p, x0, y0, x1, y1) in qrects:
        sp, ac = extract_spans(page, fitz.Rect(x0 - 1, y0 - 1, x1 + 1, y1 + 1))
        spans.extend(sp)
        accents.extend(ac)
    # cut at the printed answer row
    opt_spans = []
    for s in spans:
        if re.match(r'^\s*Ans\b', s.text.strip(), re.I):
            break
        opt_spans.append(s)
    if not opt_spans:
        return [], False
    lines = cluster_lines(opt_spans)
    fuse_accents(lines, accents)
    lines = [ln for ln in lines if ln]

    # marker spans across all lines (a marker LINE can hold 1..4 markers).
    # A single span can carry several markers ('(1) (2)') — split those at
    # the marker positions into pseudo-spans with interpolated x-ranges.
    mspans = []  # (n, span-like)
    for ln in lines:
        for s in ln:
            ns = [(int(m.group(1)), m.start(), m.end()) for m in re.finditer(r'\(\s*([1-6])\s*\)', s.text)]
            if not ns:
                continue
            if len(ns) == 1 and ns[0][1] == 0:
                mspans.append((ns[0][0], s))
                continue
            for (n, a, b) in ns:
                t0, t1 = s.x0, s.x1
                w = t1 - t0
                tot = len(s.text)
                frag = Span(s.text[b:].strip() if False else s.text[a:b], 
                            (t0 + w * a / max(1, tot) - 0.1, s.y0, t0 + w * b / max(1, tot) + 0.1, s.y1),
                            s.origin_y, s.size, s.font)
                mspans.append((n, frag))
    if len(mspans) < 2:
        return [], False
    # consistent run 1,2,3,...
    runs = []
    for i in range(len(mspans)):
        if mspans[i][0] != 1:
            continue
        run = [mspans[i]]
        expect = 2
        for j in range(i + 1, len(mspans)):
            if mspans[j][0] == expect:
                run.append(mspans[j])
                expect += 1
            elif mspans[j][0] == 1:
                break
        if len(run) >= 3:
            runs.append(run)
    if not runs:
        return [], False
    mspans = max(runs, key=len)
    n = len(mspans)
    if n_expect is not None and n != n_expect:
        return [], False
    mrows = sorted({round(s[1].origin_y, 1) for s in mspans})
    row_last_x = {ry: 0 for ry in mrows}
    for ln in lines:
        ry = min(mrows, key=lambda r: abs(r - ln[0].origin_y)) if mrows else None
        if ry is not None and abs(ry - ln[0].origin_y) < 4.5:
            row_last_x[ry] = max(row_last_x[ry], ln[-1].x1)

    options = []
    for k in range(n):
        num, mspan = mspans[k]
        mrow_y = mspan.origin_y
        win = _opt_window(mspans, k, row_last_x[round(mrow_y, 1)])
        # fragments: spans overlapping the window, grouped into visual rows,
        # within +-16pt of the marker row baseline
        frag_rows = []  # (dy, [spans...])
        for ln in lines:
            inwin = [s for s in ln
                     if _x_overlap(s.x0, s.x1, win[0], win[1]) > 1.0
                     or (s.x0 >= win[0] and s.x0 <= win[1])]
            inwin = [s for s in inwin if s is not mspan or True]
            if not inwin:
                continue
            dy = ln[0].origin_y - mrow_y
            if abs(dy) > 11.5:
                continue
            # drop other markers' spans (they start their own option);
            # the marker span itself is excluded too — its content is already
            # extracted as `rest` (adding it twice duplicated every option)
            keep = []
            for s in inwin:
                if any(mm[1] is s for mm in mspans):
                    if s is mspan:
                        continue  # own marker text already in `rest`
                    break  # a later marker ends this window
                keep.append(s)
            if not keep:
                continue
            frag_rows.append((dy, keep))
        above = [f for f in frag_rows if f[0] < -2.0]
        below = [f for f in frag_rows if f[0] > 2.0]
        inline = [f for f in frag_rows if -2.0 <= f[0] <= 2.0]
        inline_txt = ' '.join(line_text(f[1]) for f in sorted(inline, key=lambda f: f[1][0].x0))
        n_, rest = _marker_index(mspan.text)
        inline_txt = (rest.strip() + ' ' + inline_txt).strip()
        # locate a fraction bar inside the window at the right band
        bar = None
        if above or below:
            for (r0, r1, ry) in rules:
                if _x_overlap(r0, r1, win[0], win[1]) > 4 and \
                        any(abs(ry - (f[1][0].y1)) < 12 for f in above) and \
                        any(abs(ry - (f[1][0].y0)) < 12 for f in below):
                    bar = (r0, r1, ry)
                    break
        if bar and above and below:
            top = ' '.join(line_text(f[1]) for f in sorted(above, key=lambda f: f[1][0].x0))
            bot = ' '.join(line_text(f[1]) for f in sorted(below, key=lambda f: f[1][0].x0))
            lead = re.match(r'^[\(\[]', inline_txt)
            txt = ''
            if lead:
                txt += inline_txt[0] + ' '
                inline_txt = inline_txt[1:].strip()
            txt += f'({top})/({bot})' if ('+' in top or '−' in top or '-' in top) else f'{top}/{bot}'
            if inline_txt:
                txt += ' ' + inline_txt
            options.append(txt)
        elif above:
            top = ' '.join(line_text(f[1]) for f in sorted(above, key=lambda f: f[1][0].x0))
            options.append(f'{top} {inline_txt}'.strip())
        elif below:
            bot = ' '.join(line_text(f[1]) for f in sorted(below, key=lambda f: f[1][0].x0))
            options.append(f'{inline_txt} {bot}'.strip())
        else:
            options.append(inline_txt)
    options = [re.sub(r'\s+', ' ', o).strip(' .;') for o in options]
    ok = (len(options) == n and all(o for o in options)
          and n >= 3 and sum(1 for o in options if len(o) <= 160) == n)
    return options, ok


def option_window_crops(page, qrects, zoom=3.0, quality=82):
    """Render each printed option's region as webp bytes (for questions whose
    options are reaction schemes / graphs).  Returns list of (bytes, text)."""
    import io
    from PIL import Image
    opts, ok = extract_options(page, qrects)
    if not opts:
        return []
    rules = page_frac_rules(page)
    spans, accents = [], []
    for (p, x0, y0, x1, y1) in qrects:
        sp, ac = extract_spans(page, fitz.Rect(x0 - 1, y0 - 1, x1 + 1, y1 + 1))
        spans.extend(sp)
        accents.extend(ac)
    lines = cluster_lines(spans)
    fuse_accents(lines, accents)
    lines = [ln for ln in lines if ln]
    mspans = []
    for ln in lines:
        for s in ln:
            n, _ = _marker_index(s.text)
            if n is not None:
                mspans.append((n, s))
    if not mspans:
        return []
    out = []
    for k in range(len(mspans) - 1):
        num, mspan = mspans[k]
        nxt = mspans[k + 1][1]
        same_row = abs(nxt.origin_y - mspan.origin_y) < 3.5 and nxt.x0 > mspan.x0
        x0 = mspan.x0 - 6
        x1 = (nxt.x0 - 5) if same_row else mspan.x1 + 130
        # vertical extent: rows within +-17pt of the marker baseline that
        # overlap the window, plus ink between them
        ys = [mspan.y0 - 3]
        ye = [mspan.y1 + 3]
        for ln in lines:
            lx0, lx1 = ln[0].x0, ln[-1].x1
            if _x_overlap(lx0, lx1, x0, x1) < 2:
                continue
            dy = ln[0].origin_y - mspan.origin_y
            if abs(dy) <= 17:
                ys.append(ln[0].y0 - 2)
                ye.append(ln[-1].y1 + 2)
        box = fitz.Rect(x0, min(ys), min(x1, 560), max(ye))
        box = box & page.rect
        if box.width < 8 or box.height < 8:
            continue
        pix = page.get_pixmap(clip=box, matrix=fitz.Matrix(zoom, zoom), alpha=False)
        img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
        buf = io.BytesIO()
        img.save(buf, 'WEBP', quality=quality, method=4)
        out.append((buf.getvalue(), opts[k] if k < len(opts) else ''))
    return out
