#!/usr/bin/env python3
"""
JEE NEXUS PYQ pipeline — stage 1 (v2): scan Career Point "All Shifts" PDFs.

Handles every observed format:
- 2019: 30 Qs/subject, per-subject numbering, options + Ans. inline
- 2020: 25 Qs/subject (20 MCQ + 5 NVT), per-subject numbering
- 2021: 30/subject continuous numbering 1–90, two-column layout,
        answers live in separate "Hints & Solutions" blocks as "N.[ans]"
- 2022–2024: 30/subject continuous, Section-A MCQ + Section-B NVT
- 2025–2026: 25/subject (20 MCQ + 5 NVT), subject order M/P/C varies,
        SymbolMT math glyphs, "N." numbering style

Output: work/inventory/<year>.json — records with token stream, options,
answer, figures (page + bbox), all geometry-driven.
"""
import fitz, re, json, sys, os
from collections import Counter

PDF_DIR = "/home/z/my-project/upload"
OUT_DIR = "/home/z/my-project/work/inventory"

MONTHS = {m.lower(): i + 1 for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July",
     "August", "September", "October", "November", "December"])}

SUBJECTS = ["physics", "chemistry", "mathematics"]
SUBJ_HEADERS = {"PHYSICS": "physics", "CHEMISTRY": "chemistry", "MATHEMATICS": "mathematics"}
PER_SUBJ = {2019: 30, 2020: 25, 2021: 30, 2022: 30, 2023: 30, 2024: 30, 2025: 25, 2026: 25}
RANGE_ORDER = {2021: ("physics", "chemistry", "mathematics"),
               2022: ("physics", "chemistry", "mathematics"),
               2023: ("physics", "chemistry", "mathematics"),
               2024: ("physics", "chemistry", "mathematics"),
               2025: ("mathematics", "physics", "chemistry"),
               2026: ("mathematics", "physics", "chemistry")}

Q_MARK = re.compile(r"^Q\.?(\d{1,2})[\.\s:]*$")
def norm_ans(s):
    s = de_greek(s, 1, 0.3)
    return s.replace("\u03bd", "n").replace("\u03c3", "s").replace("\u0395", "E")
NUM_MARK = re.compile(r"^(\d{1,2})[\.\s]?$")
HINT_MARK = re.compile(r"^(\d{1,2})\.\[(.+?)\]$")
NUM_DOT = re.compile(r"^(\d{1,2})\.$")
OPT_VAL = re.compile(r"^\((\d)\)(.*)$")
ANS_WORD_RAW = re.compile(r"^Ans\.?$|^Ans$")
ANS_VAL = re.compile(r"^\[([0-9]{1,4}(?:\.[0-9]+)?|Bonus|bonus)\]$")
SHIFT_DATE = re.compile(r"(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:/\s*([A-Za-z]+)|([A-Za-z]+))\s*,?\s*(\d{4})")
HELD_ON = re.compile(r"Held on\s+([A-Za-z]+)\s+(\d{1,2}),?\s*(\d{4})\s*\((Morning|Evening|Afternoon)\)")

# Adobe Symbol / SymbolMT glyph mapping (confident subset)
SYMBOL_MAP = {
    0x2B: "+", 0x2D: "\u2212", 0x3D: "=", 0x28: "(", 0x29: ")", 0x5B: "[", 0x5D: "]",
    0x3C: "<", 0x3E: ">", 0x2F: "/", 0x5C: "\u2216", 0xAB: "\u2248", 0xBB: "\u2245",
    0xB9: "\u2260", 0xA3: "\u2264", 0xB3: "\u2265", 0xB1: "\u00b1", 0xB4: "\u00d7",
    0xB8: "\u00f7", 0xD5: "\u21d2", 0xAE: "\u2192", 0xD6: "\u221a", 0xA5: "\u221e",
    0xF2: "\u222b", 0xB0: "\u00b0", 0xD7: "\u2022", 0xC3: "\u2220", 0xD1: "\u2234",
    0xC5: "\u2235", 0xCE: "\u2208", 0xD3: "\u220f", 0xE5: "\u03a3", 0xD2: "\u2211",
    0x44: "\u0394", 0x47: "\u0393", 0x54: "\u0398", 0x4C: "\u039b", 0x50: "\u03a0",
    0x58: "\u039e", 0x59: "\u03a8", 0x57: "\u03a9", 0x61: "\u03b1", 0x62: "\u03b2",
    0x63: "\u03c7", 0x64: "\u03b4", 0x65: "\u03b5", 0x66: "\u03c6", 0x67: "\u03b3",
    0x68: "\u03b7", 0x69: "\u03b9", 0x6B: "\u03ba", 0x6C: "\u03bb", 0x6D: "\u00b5",
    0x6E: "\u03bd", 0x6F: "\u03bf", 0x70: "\u03c0", 0x71: "\u03b8", 0x72: "\u03c1",
    0x73: "\u03c3", 0x74: "\u03c4", 0x75: "\u03c5", 0x76: "\u03c2", 0x77: "\u03c9",
    0x78: "\u03be", 0x79: "\u03c8", 0x7A: "\u03b6", 0xE6: "", 0xE7: "", 0xE8: "",
    0xE9: "", 0xEA: "", 0xEB: "", 0xEC: "", 0xED: "", 0xEE: "", 0xEF: "",
    0xF6: "", 0xF7: "", 0xF8: "", 0xF9: "", 0xFA: "", 0xFB: "", 0xFC: "", 0xFD: "",
    0xFE: "", 0xFF: "",
}


class PageTok:
    __slots__ = ("text", "x0", "y0", "x1", "y1", "size", "bold", "small", "sup", "sub", "sym")

    def __init__(self, text, bbox, size, bold, sym=False):
        self.text = text
        self.x0, self.y0, self.x1, self.y1 = bbox
        self.size, self.bold, self.sym = size, bold, sym
        self.small = False
        self.sup = self.sub = False


# Reverse Symbol mapping — some PDFs encode plain Latin text with a
# Symbol-style cmap, so extracted text comes out Greek ("ον τηε" = "on the").
GREEK_TO_LATIN = {
    "\u03b1": "a", "\u03b2": "b", "\u03b3": "g", "\u03b4": "d", "\u03b5": "e",
    "\u03b6": "z", "\u03b7": "h", "\u03b8": "q", "\u03b9": "i", "\u03ba": "k",
    "\u03bb": "l", "\u03bc": "m", "\u03bd": "n", "\u03be": "x", "\u03bf": "o",
    "\u03c0": "p", "\u03c1": "r", "\u03c2": "v", "\u03c3": "s", "\u03c4": "t",
    "\u03c5": "u", "\u03c6": "f", "\u03c7": "c", "\u03c8": "y", "\u03c9": "w",
    "\u0391": "A", "\u0392": "B", "\u0393": "G", "\u0394": "D", "\u0395": "E",
    "\u0396": "Z", "\u0397": "H", "\u0398": "T", "\u0399": "I", "\u039a": "K",
    "\u039b": "L", "\u039c": "M", "\u039d": "N", "\u039e": "X", "\u039f": "O",
    "\u03a0": "P", "\u03a1": "R", "\u03a3": "S", "\u03a4": "T", "\u03a5": "U",
    "\u03a6": "F", "\u03a7": "C", "\u03a8": "Y", "\u03a9": "W",
}


def de_greek(text, min_greek=2, min_ratio=0.5):
    """Transliterate Greek back to Latin when a token/span is mostly Greek."""
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return text
    greek = sum(1 for c in letters if "\u0370" <= c <= "\u03ff")
    if greek >= min_greek and greek / len(letters) >= min_ratio:
        return "".join(GREEK_TO_LATIN.get(c, c) for c in text)
    return text


def de_greek_span(text):
    """Symbol-font spans: if the decoded text reads like broken Latin
    (a Greek word soup), transliterate back to Latin."""
    letters = [c for c in text if c.isalpha()]
    if len(letters) < 3:
        return text
    greek = sum(1 for c in letters if "\u0370" <= c <= "\u03ff")
    if greek >= 3 and greek / len(letters) >= 0.5:
        return "".join(GREEK_TO_LATIN.get(c, c) for c in text)
    return text


def decode_span(text, font):
    """Decode SymbolMT / Symbol glyphs to unicode; MathType builders dropped."""
    if "symbol" in font.lower() or "MT" in font:
        out = []
        for ch in text:
            c = ord(ch)
            if 0xF000 <= c <= 0xF0FF:
                c -= 0xF000
            if c in SYMBOL_MAP:
                out.append(SYMBOL_MAP[c])
            elif 0x20 <= c < 0x7F:
                out.append(chr(c))
            else:
                out.append("?")
        return "".join(out), True
    return text, False


FOOTER_RE = re.compile(r"CAREER|careerpoint|ΠOINΘ|POINT|IPIA|CP Tower|Kota|Ph:|JEE Main Online Paper|Questions & Solution", re.I)


def page_tokens(page, doc_base=None):
    d = page.get_text("dict")
    raw = []
    base_size = Counter()
    for b in d["blocks"]:
        for l in b.get("lines", []):
            line_y = min(s["bbox"][1] for s in l["spans"] if s["text"].strip()) if any(
                s["text"].strip() for s in l["spans"]) else 1e9
            for s in l["spans"]:
                t = s["text"]
                if not t.strip():
                    continue
                txt, sym = decode_span(t, s.get("font", ""))
                if sym:
                    txt = de_greek_span(txt)
                else:
                    txt = de_greek(txt)
                parts = txt.split()
                if not parts:
                    continue
                x0, y0, x1, y1 = s["bbox"]
                w = x1 - x0
                bold = ("Bold" in s.get("font", "")) or ("bold" in s.get("font", ""))
                n = len(parts)
                for j, p in enumerate(parts):
                    frac0 = j / n
                    frac1 = (j + 1) / n
                    wx0 = x0 + w * frac0 * 0.99
                    wx1 = x0 + w * frac1 * 0.99
                    raw.append((line_y, PageTok(p, (wx0, y0, wx1, y1), s["size"], bold, sym)))
                    if s["size"] >= 8.5 and not sym:
                        base_size[round(s["size"] * 2) / 2] += len(p)
    base = doc_base if doc_base else (base_size.most_common(1)[0][0] if base_size else 10.5)
    toks = [t for _, t in raw]
    for t in toks:
        if t.size < base - 1.2:
            t.small = True
    for t in toks:
        if not t.small:
            continue
        best, best_gap = None, 1e9
        for u in toks:
            if u is t or u.small:
                continue
            ov = min(t.y1, u.y1) - max(t.y0, u.y0)
            if ov <= 0:
                continue
            gap = abs(t.x0 - u.x1) if t.x0 >= u.x1 else abs(u.x0 - t.x1)
            if gap < 60 and gap < best_gap:
                best, best_gap = u, gap
        if best is not None:
            t.sup = t.y1 <= best.y1 + 0.5
            t.sub = t.y1 > best.y1 + 1.5
        else:
            t.sup = True
    # drop header/footer LINES (the footer spans many individually-unmatched tokens)
    line_ys = {}
    for t in toks:
        line_ys.setdefault(round(t.y0 / 4.0), []).append(t)
    bad_lines = set()
    for band, ts in line_ys.items():
        if any(FOOTER_RE.search(t.text) for t in ts):
            if ts[0].y0 < 55 or ts[0].y0 > 705:
                bad_lines.add(band)
    toks = [t for t in toks if round(t.y0 / 4.0) not in bad_lines]
    toks.sort(key=lambda t: (t.y0, t.x0))
    return toks, base


def maybe_two_column(toks, qmark_xs):
    """Reorder tokens column-major when the page is clearly two-column.
    Works on visual lines (tokens are already line-ordered)."""
    left = [t for t in toks if (t.x0 + t.x1) / 2 < 300]
    right = [t for t in toks if (t.x0 + t.x1) / 2 >= 300]
    if len(left) < 40 or len(right) < 40:
        return None
    lm = sum(1 for x in qmark_xs if x < 300)
    rm = sum(1 for x in qmark_xs if x >= 300)
    if lm < 3 or rm < 3:
        return None
    bands = {}
    for t in toks:
        b = round(t.y0 / 3.0)
        side = 0 if (t.x0 + t.x1) / 2 < 300 else 1
        bands.setdefault(b, set()).add(side)
    if len(bands) < 20:
        return None
    both = sum(1 for s in bands.values() if len(s) == 2)
    single = sum(1 for s in bands.values() if len(s) == 1)
    if both > 0.25 * len(bands) or single < 0.5 * len(bands):
        return None
    def key(ts):
        return (ts.y0, ts.x0)
    return sorted(left, key=key) + sorted(right, key=key)


def is_watermark_gray(g):
    for key in ("fill", "color"):
        c = g.get(key)
        if c and abs(c[0] - c[1]) < 0.02 and abs(c[1] - c[2]) < 0.02 and 0.84 <= c[0] <= 0.95:
            return True
    return False


def cluster_rects(rects, gx=7.0, gy=5.0):
    rects = [list(r) for r in rects]
    changed = True
    while changed:
        changed = False
        out = []
        for r in rects:
            merged = False
            for m in out:
                if (r[0] <= m[2] + gx and r[2] >= m[0] - gx and
                        r[1] <= m[3] + gy and r[3] >= m[1] - gy):
                    m[0] = min(m[0], r[0]); m[1] = min(m[1], r[1])
                    m[2] = max(m[2], r[2]); m[3] = max(m[3], r[3])
                    merged = True; changed = True
                    break
            if not merged:
                out.append(list(r))
        rects = out
    return rects


def page_fig_candidates(page):
    cands = []
    for im in page.get_image_info():
        x0, y0, x1, y1 = im["bbox"]
        w, h = x1 - x0, y1 - y0
        if y0 < 62 or w < 30 or h < 22:
            continue
        if y1 < 150:   # fully inside the header / title band
            continue
        cands.append([x0, y0, x1, y1, True])
    drawings = [g for g in page.get_drawings() if not is_watermark_gray(g)]
    vrects = []
    for g in drawings:
        r = g["rect"]
        w, h = r.x1 - r.x0, r.y1 - r.y0
        if h < 4.5 and w < 130:
            continue
        vrects.append((r.x0, r.y0, r.x1, r.y1))
    words = page.get_text("words")
    for x0, y0, x1, y1 in cluster_rects(vrects):
        w, h = x1 - x0, y1 - y0
        if y0 < 62 or y1 < 150 or w < 28 or h < 20:
            continue
        if w > 480 and h > 700:
            continue
        items = [g for g in drawings
                 if g["rect"].x1 > x0 - 1 and g["rect"].x0 < x1 + 1
                 and g["rect"].y1 > y0 - 1 and g["rect"].y0 < y1 + 1]
        n_items = len(items)
        big_rects = sum(1 for g in items
                        if (g["rect"].x1 - g["rect"].x0) > 25 and (g["rect"].y1 - g["rect"].y0) > 12)
        if n_items < 2:
            continue
        chars = sum(len(wd[4]) for wd in words
                    if wd[0] >= x0 - 2 and wd[2] <= x1 + 2 and wd[1] >= y0 - 2 and wd[3] <= y1 + 2)
        if chars > 140 and big_rects < 3:
            continue
        body_items = sum(1 for g in items
                         if (g["rect"].x1 - g["rect"].x0) >= 28 and (g["rect"].y1 - g["rect"].y0) >= 6)
        if body_items == 0 and chars >= 2:
            continue
        cands.append([x0, y0, x1, y1, False])
    merged = []
    for c in sorted(cands, key=lambda c: (c[1], c[0])):
        placed = False
        for m in merged:
            if (c[0] < m[2] + 14 and c[2] > m[0] - 14 and
                    c[1] < m[3] + 12 and c[3] > m[1] - 12):
                m[0] = min(m[0], c[0]); m[1] = min(m[1], c[1])
                m[2] = max(m[2], c[2]); m[3] = max(m[3], c[3])
                m[4] = m[4] or c[4]
                placed = True
                break
        if not placed:
            merged.append(list(c))
    return [[round(v, 1) for v in m[:4]] + [m[4]] for m in merged]


def detect_shift(toks):
    texts = [t.text for t in toks]
    joined = " ".join(texts)
    m = HELD_ON.search(joined)
    if m:
        mo = month_num(m.group(1))
        if mo:
            lab = {"Morning": "M", "Evening": "E", "Afternoon": "A"}.get(m.group(4), "M")
            split_y = None
            for t in toks:
                if "Held" in t.text:
                    split_y = t.y0
                    break
            return f"{int(m.group(3)):04d}-{mo:02d}-{int(m.group(2)):02d}", lab, split_y
    dm = SHIFT_DATE.search(joined)
    if dm:
        mo = month_num(dm.group(2) or dm.group(3))
        tail = joined[dm.end():dm.end() + 40]
        sm = re.search(r"(Morning|Evening|Afternoon|Shift\s*[-–]?\s*(II|I)(?![I1])|(Shift\s*[-–]?\s*(1|2))(?![0-9]))", tail)
        if mo and sm:
            s = sm.group(1)
            if s.startswith("Shift"):
                roman = re.search(r"(II|I|2|1)$", s)
                lab = {"I": "M", "1": "M", "II": "E", "2": "E"}.get(roman.group(1) if roman else "I", "M")
            else:
                lab = {"Morning": "M", "Evening": "E", "Afternoon": "A"}.get(s, "M")
            # y of the token containing the date (for mid-page split)
            split_y = None
            for t in toks:
                if SHIFT_DATE.search(t.text):
                    split_y = t.y0
                    break
            return f"{int(dm.group(4)):04d}-{mo:02d}-{int(dm.group(1)):02d}", lab, split_y
    return None


def month_num(tok):
    tok = tok.strip().rstrip(".,")
    for name, i in MONTHS.items():
        if tok.lower().startswith(name[:3]):
            return i
    try:
        return int(tok)
    except Exception:
        return None


def tok_ser(t):
    return {"t": t.text, "x": round(t.x0, 1), "y": round(t.y0, 1), "x1": round(t.x1, 1),
            "y1": round(t.y1, 1), "s": round(t.size, 1), "b": t.bold,
            "sp": 1 if t.sup else 0, "sb": 1 if t.sub else 0, "sym": 1 if t.sym else 0}


def new_q(year, cur_shift, subj, qn, pno):
    pid = f"PYQ{year % 100:02d}-{cur_shift[0][5:7]}{cur_shift[0][8:10]}-{cur_shift[1]}-{(subj or '?')[0].upper()}-{qn:02d}"
    return {"pid": pid, "year": year, "date": cur_shift[0], "shift": cur_shift[1],
            "subject": subj, "qnum": qn,
            "tokens": [], "options": None, "answer": None,
            "sol_start": None, "figures": [], "page0": pno}


def doc_base_size(doc):
    """Document-level dominant body font size (stable across pages)."""
    c = Counter()
    n = len(doc)
    step = max(1, n // 80)
    for pno in range(0, n, step):
        d = doc[pno].get_text("dict")
        for b in d["blocks"]:
            for l in b.get("lines", []):
                for s in l["spans"]:
                    t = s["text"].strip()
                    if t and s["size"] >= 8.5:
                        c[round(s["size"] * 2) / 2] += len(t)
    return c.most_common(1)[0][0] if c else 10.5


def scan_year(year):
    doc = fitz.open(os.path.join(PDF_DIR, f"JEE_Main_{year}_All_Shifts_and_Attempts.pdf"))
    DBASE = doc_base_size(doc)
    questions = {}
    cur = None
    cur_shift = None
    cur_subj = None
    expected = PER_SUBJ[year]
    shift_seen = set()
    shift_last_qn = {}

    for pno in range(len(doc)):
        page = doc[pno]
        toks, base = page_tokens(page, DBASE)
        sh = detect_shift([t for t in toks if t.y0 < 340])
        if sh and sh[0][:4] != str(year):
            # typo'd year in a repeated header (e.g. "7th January 2019" inside the
            # 2020 file) — normalise to the file year so the paper is not split
            sh = (f"{year}{sh[0][4:]}", sh[1], sh[2])
        # 2021 quirk: hint-block titles carry the NEXT paper's date; a title page
        # that says "Hints & Solutions" belongs to the CURRENT paper's solutions
        is_hints_title = any("Hints" in t.text for t in toks if t.y0 < 120)
        if sh and sh != cur_shift and is_hints_title and cur_shift is not None:
            sh = None
        split_y = None
        if sh and sh != cur_shift:
            split_y = sh[2]
            cur_shift = (sh[0], sh[1])
            cur = None
            cur_subj = None
            shift_seen = set()
            shift_last_qn = {}
            if split_y is not None:
                # mid-page shift change: tokens ABOVE the title belong to the
                # previous block (tail of its hints / last question)
                above = [t for t in toks if t.y0 < split_y - 2]
                toks = [t for t in toks if t.y0 >= split_y - 2]
                if cur is not None:
                    cur["tokens"].extend(tok_ser(t) for t in above)
        if cur_shift is None:
            continue

        # two-column detection
        qxs = [t.x0 for t in toks if not t.small and
               (Q_MARK.match(t.text) or HINT_MARK.match(t.text))]
        if year == 2021:
            toks = maybe_two_column(toks, qxs) or toks
        else:
            reordered = maybe_two_column(toks, qxs)
            if reordered is not None:
                toks = reordered

        cands = page_fig_candidates(page)

        # ---- single walk: subject headers + question/hint markers ----
        # hint-page detection: pages whose "N." anchors are followed by [ans]
        hint_count = sum(1 for t in toks if not t.small and HINT_MARK.match(t.text))
        ntoks = len(toks)
        spaced_hints = 0
        for idx, t in enumerate(toks):
            if t.small or not NUM_DOT.match(t.text):
                continue
            for j in (1, 2):
                if idx + j < ntoks and ANS_VAL.match(toks[idx + j].text):
                    spaced_hints += 1
                    break
        page_is_hint = (hint_count + spaced_hints) >= 2

        walk_subj = cur_subj
        events = []          # (idx, kind, payload)
        for idx, t in enumerate(toks):
            if not t.small and t.text in SUBJ_HEADERS and t.size >= 10.4:
                walk_subj = SUBJ_HEADERS[t.text]
                continue
            if t.small:
                continue
            _na = norm_ans(t.text)
            if _na.startswith(("Ans", "ANS")) or ANS_WORD_RAW.match(t.text):
                events.append((idx, "ans", None, None, walk_subj))
                continue
            hm = HINT_MARK.match(t.text)
            if hm:
                events.append((idx, "hint", int(hm.group(1)), hm.group(2), walk_subj))
                continue
            m = Q_MARK.match(t.text)
            if m:
                qn = int(m.group(1))
                # question numbers sit at a column's left edge; mid-text
                # cross-references ("... as in Q.29 ...") sit further in
                at_col_edge = t.x0 < 95 or 300 <= t.x0 <= 330
                if 1 <= qn <= 90 and not page_is_hint and at_col_edge:
                    events.append((idx, "q", qn, None, walk_subj))
                continue
            m2 = NUM_MARK.match(t.text)
            if m2:
                qn = int(m2.group(1))
                band = round(t.y0 / 4.0)
                same_band = [u for u in toks if round(u.y0 / 4.0) == band and not u.small]
                first_on_line = all(u.x0 >= t.x0 - 1 for u in same_band)
                nxt_is_ans = any(idx + j < ntoks and ANS_VAL.match(toks[idx + j].text) for j in (1, 2))
                if nxt_is_ans:
                    # "N. [ans]" is a hints-block anchor wherever it appears
                    events.append((idx, "hint", qn, "[?]", walk_subj))
                    continue
                if (t.x0 < 85 and first_on_line and not page_is_hint
                        and walk_subj is not None and year in (2025, 2026)):
                    # "N."-style question numbers exist only in 2025/2026 papers;
                    # elsewhere bare numbers in body text are false positives
                    events.append((idx, "q", qn, None, walk_subj))
        events.sort(key=lambda e: e[0])

        # resolve subjects with restart-fallback + dedupe repeats
        resolved = []        # (idx, kind, qn, subj, ans)
        seen_keys = shift_seen
        last_qn_by_subj = shift_last_qn
        qevs = [e for e in events if e[1] == "q"]
        qn_list = [e[2] for e in qevs]
        restart_mode = len(qn_list) != len(set(qn_list))
        for idx, kind, qn, ans, subj in events:
            if (kind == "q" and qn is not None and year in RANGE_ORDER
                    and not restart_mode):
                # continuous numbering: subjects follow the fixed paper order
                order = RANGE_ORDER[year]
                subj = order[min(2, (qn - 1) // expected)]
            if kind == "ans":
                resolved.append((idx, kind, None, subj, None))
                continue
            if kind == "q":
                key = f"{subj}|{qn}"
                cnt_cur = last_qn_by_subj.get(subj, 0)
                dup = key in seen_keys
                full = cnt_cur >= expected - 2
                crossing = full and qn in (expected + 1, 2 * expected + 1)   # block boundary
                restart = full and qn < cnt_cur and qn <= max(2, expected // 2)
                if dup or crossing or restart:
                    # numbering restart or subject overflow → advance canonically
                    order = SUBJECTS.index(subj)
                    for nx in list(range(order + 1, len(SUBJECTS))) + list(range(0, order)):
                        cand = SUBJECTS[nx]
                        c2 = last_qn_by_subj.get(cand, 0)
                        if (cand != subj) and (f"{cand}|{qn}" not in seen_keys) and c2 < expected - 2:
                            subj = cand
                            break
                    key = f"{subj}|{qn}"
                    if key in seen_keys:
                        # cannot place this question in a subject yet — keep it
                        # as an unassigned record; the repair pass sequences it
                        subj = None
                        key = f"__unassigned|{pno}|{idx}"
                        resolved.append((idx, "q", qn, None, ans))
                        seen_keys.add(key)
                        continue
                last_qn_by_subj[subj] = max(last_qn_by_subj.get(subj, 0), qn)
                seen_keys.add(key)
            resolved.append((idx, kind, qn, subj, ans))
        cur_subj = walk_subj

        # continuation tokens before first event
        first = resolved[0][0] if resolved else len(toks)
        if cur is not None and not cur.get("hint_mode"):
            seg = toks[:first]
            cur["tokens"].extend(tok_ser(t) for t in seg)

        # answer events are fully processed in the event loop below; here only q bands
        q_ys = [(toks[idx].y0, qn, subj) for idx, kind, qn, subj, _ in resolved if kind == "q"]

        # figures by y-position
        marker_ys = q_ys
        for c in cands:
            fy = c[1]
            tgt = None
            for my, qn, subj in marker_ys:
                if my <= fy + 1:
                    tgt = (qn, subj)
                else:
                    break
            if tgt:
                q = questions.get(f"{year}|{cur_shift}|{tgt[1]}|{tgt[0]}")
            else:
                q = cur if (cur and not cur.get("hint_mode")) else None
            if q is not None:
                ans_y = q["sol_start"][1] if q.get("sol_start") and q["sol_start"][0] == pno else None
                kind_f = "solution" if (ans_y is not None and fy > ans_y + 4) else "question"
                q["figures"].append({"page": pno, "bbox": c[:4], "raster": c[4], "kind": kind_f})

        # process events
        for ei, (idx, kind, qn, subj, ans) in enumerate(resolved):
            end = resolved[ei + 1][0] if ei + 1 < len(resolved) else len(toks)
            seg = toks[idx + 1:end]
            if kind == "q":
                key = f"{year}|{cur_shift}|{subj}|{qn}"
                if key in questions:
                    cur = questions[key]
                    cur["tokens"].extend(tok_ser(t) for t in seg)
                    continue
                q = new_q(year, cur_shift, subj, qn, pno)
                q["tokens"] = [tok_ser(t) for t in seg]
                questions[key] = q
                cur = q
            elif kind == "ans":
                # solution segment after "Ans." — attach to the owning question
                ty = toks[idx].y0
                tgt = None
                for my, qn2, subj2 in q_ys:
                    if my <= ty + 1:
                        tgt = (qn2, subj2)
                    else:
                        break
                q2 = questions.get(f"{year}|{cur_shift}|{tgt[1]}|{tgt[0]}") if tgt else cur
                if q2 is not None:
                    if q2.get("ans_page") is None:
                        q2["ans_page"] = pno
                        q2["sol_start"] = (pno, ty)
                        band = round(ty / 4.0)
                        for u in toks:
                            if round(u.y0 / 4.0) == band and u.x0 > toks[idx].x0 and ANS_VAL.match(u.text):
                                q2["answer"] = u.text.strip("[]")
                                break
                    q2["tokens"].extend(tok_ser(t) for t in seg)
                    cur = q2
            else:  # hint anchor
                if ans == "[?]":
                    for j in (1, 2, 3):
                        if idx + j < len(toks) and ANS_VAL.match(toks[idx + j].text):
                            ans = toks[idx + j].text
                            break
                q = None
                for cand_subj in (subj, "physics", "chemistry", "mathematics"):
                    q = questions.get(f"{year}|{cur_shift}|{cand_subj}|{qn}")
                    if q:
                        break
                if q is not None:
                    if not q["answer"]:
                        q["answer"] = ans.strip()
                    # keep the anchor token itself as the solution boundary
                    q["tokens"].append(tok_ser(toks[idx]))
                    q.setdefault("hint_mode", True)
                    # figure kind boundary: hints solutions start here
                    if q.get("sol_start") is None:
                        q["sol_start"] = (pno, toks[idx].y0)
                        q["ans_page"] = pno
                    q["tokens"].extend(tok_ser(t) for t in seg)
                    cur = q
                    cur["hint_mode"] = True
    doc.close()

    # ---- post-scan repair for restart-numbered shifts ----
    # Papers whose numbering restarts per subject (2019, 2020, 2022-July, ...)
    # are re-assigned by walking records in reading order and advancing the
    # subject at numbering resets / section completion.
    by_shift = {}
    for q in questions.values():
        by_shift.setdefault((q["date"], q["shift"]), []).append(q)
    for k, qs in by_shift.items():
        max_qn = max(q["qnum"] for q in qs)
        needs_repair = (max_qn <= expected) or any(q["subject"] is None for q in qs)
        if needs_repair:
            qs.sort(key=lambda q: (q["page0"],
                                   q["tokens"][0]["y"] if q["tokens"] else 0,
                                   q["qnum"]))
            s = 0
            counts = [0, 0, 0]
            prev_qn = 0
            seen_any = False
            for q in qs:
                if q["qnum"] == 1 and seen_any and s < 2:
                    s += 1
                elif counts[s] >= expected and s < 2:
                    s += 1
                elif q["qnum"] < prev_qn - 3 and s < 2:
                    s += 1
                q["subject"] = SUBJECTS[s]
                yy = f"{q['year'] % 100:02d}"
                dd = (q["date"] or "")[5:7] + (q["date"] or "")[8:10]
                q["pid"] = f"PYQ{yy}-{dd}-{q['shift']}-{q['subject'][0].upper()}-{q['qnum']:02d}"
                counts[s] += 1
                prev_qn = q["qnum"]
                seen_any = True

    kept = []
    for k, qs in by_shift.items():
        if len(qs) >= 20:
            for q in qs:
                if q["subject"] is None:
                    if year in RANGE_ORDER:
                        q["subject"] = RANGE_ORDER[year][min(2, (q["qnum"] - 1) // expected)]
                    else:
                        q["subject"] = "physics"
            # dedupe (subject, qnum): keep the record with the richest token stream
            best = {}
            for q in qs:
                key = (q["subject"], q["qnum"])
                if key not in best or len(q["tokens"]) > len(best[key]["tokens"]):
                    best[key] = q
            kept.extend(best.values())
    kept.sort(key=lambda q: (q["date"] or "", q["shift"] or "", q["subject"] or "", q["qnum"]))
    out = {"year": year, "questions": kept}
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, f"{year}.json"), "w") as f:
        json.dump(out, f, ensure_ascii=False)
    return out


if __name__ == "__main__":
    years = [int(a) for a in sys.argv[1:]] or [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
    for y in years:
        res = scan_year(y)
        qs = res["questions"]
        have_ans = sum(1 for q in qs if q["answer"])
        have_fig = sum(1 for q in qs if q["figures"])
        shifts = sorted({f"{q['date']}|{q['shift']}" for q in qs if q["date"]})
        subj_c = Counter(q["subject"] for q in qs)
        print(f"{y}: {len(qs)} questions ({dict(subj_c)}), {have_ans} with answer, "
              f"{have_fig} with figures, {len(shifts)} shifts")
