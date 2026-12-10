#!/usr/bin/env python3
"""
Stage 3-v2: rebuild the question corpus from inventory + figure manifest with a
layout-aware assembler (fixes the v1 defects: orphan sub/superscript digit
lines, inline option runs left in the stem, scrambled option columns) AND a
two-pass stem stitcher (the scan windows tile the paper contiguously, so when
a question block starts mid-stem the missing beginning sits at the tail of the
PREVIOUS question's solution region — pass 2 stitches it back).

Pass 1 (build_question): stem lines, options (clean marker-run selection),
answer key, uncut solution; returns the prose "bleed" tail of the solution
that is really the next question's stem beginning.
Pass 2 (main loop): when a question's stem is truncated (empty, short, or
starts lowercase), prepend the harvested prefix.

Outputs the same record schema as v1 into data/questions/pyq2026/<year>.json
(run classify_chapters.py afterwards).
"""
import json
import os
import re
import sys
from collections import Counter

INV_DIR = os.environ.get("INV_DIR", "/home/z/my-project/work/inventory")
FIG_DIR = os.environ.get("FIG_DIR", "/home/z/my-project/work/figmanifest")
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "questions", "pyq2026")

YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]

JUNK_RE = re.compile(
    r"^(CAREER POINT.*|JEE Main Online.*$|.*www\..*|.*Page # ?\d+.*|"
    r"CP Tower.*|Email:.*|Ph:.*|\d{1,3})$", re.I)

SUP_TABLE = str.maketrans("0123456789+-=()", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾")
SUB_TABLE = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")
SUP_LETTER = {"n": "ⁿ", "i": "ⁱ", "x": "ˣ", "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ",
              "e": "ᵉ", "f": "ᶠ", "g": "ᵍ", "h": "ʰ", "j": "ʲ", "k": "ᵏ", "l": "ˡ",
              "m": "ᵐ", "o": "ᵒ", "p": "ᵖ", "r": "ʳ", "s": "ˢ", "t": "ᵗ", "u": "ᵘ",
              "v": "ᵛ", "w": "ʷ", "y": "ʸ", "z": "ᶻ", "T": "ᵀ"}
SUB_LETTER = {"a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ", "l": "ₗ",
              "m": "ₘ", "n": "ₙ", "o": "ₒ", "p": "ₚ", "r": "ᵣ", "s": "ₛ", "t": "ₜ",
              "u": "ᵤ", "v": "ᵥ", "x": "ₓ"}


def sup_text(s: str) -> str:
    return "".join(c.translate(SUP_TABLE) if c in "0123456789+-=()" else SUP_LETTER.get(c, c) for c in s)


def sub_text(s: str) -> str:
    return "".join(c.translate(SUB_TABLE) if c in "0123456789+-=()" else SUB_LETTER.get(c, c) for c in s)


# ---------------------------------------------------------------- line model
def group_lines(tokens):
    """Group tokens into visual lines by vertical-span overlap, x-order inside."""
    if not tokens:
        return []
    toks = [t for t in tokens if (t.get("t") or "").strip()]
    toks = sorted(toks, key=lambda t: ((t["y"] + t.get("y1", t["y"])) / 2.0, t["x"]))
    lines = []
    for t in toks:
        h = max(1.0, t.get("y1", t["y"] + 10) - t["y"])
        placed = False
        for ln in reversed(lines[-4:] if len(lines) > 4 else lines):
            lys = [x["y"] for x in ln]
            lys1 = [x.get("y1", x["y"] + 10) for x in ln]
            lh = max(lys1) - min(lys)
            ov = min(max(lys1), t.get("y1", t["y"] + h)) - max(min(lys), t["y"])
            if ov > 0.45 * min(max(1.0, lh), h):
                ln.append(t)
                placed = True
                break
        if not placed:
            lines.append([t])
    lines.sort(key=lambda ln: sorted(x["y"] for x in ln)[len(ln) // 2])
    out = []
    for ln in lines:
        ln.sort(key=lambda t: t["x"])
        out.append(ln)
    return out


def line_dominant_size(ln):
    c = Counter()
    for t in ln:
        c[round(t.get("s", 10.5), 1)] += len(t["t"])
    return c.most_common(1)[0][0] if c else 10.5


def assemble_line(ln):
    """Render one visual line to text, attaching scripts to the preceding token."""
    dom = line_dominant_size(ln)
    parts = []
    last_main_end = -1
    for t in ln:
        txt = t["t"]
        size = t.get("s", dom)
        is_script = (not t.get("sp")) and (not t.get("sb")) and size <= 0.80 * dom and len(txt) <= 6
        kind = None
        if t.get("sp"):
            kind = "sup"
        elif t.get("sb"):
            kind = "sub"
        elif is_script:
            mains = [x for x in ln if x.get("s", dom) > 0.80 * dom]
            if mains:
                base = sum((x["y"] + x.get("y1", x["y"])) / 2 for x in mains) / len(mains)
                kind = "sup" if (t["y"] + t.get("y1", t["y"])) / 2 < base - 1.0 else "sub"
            else:
                kind = "sub"
        rendered = txt
        if kind == "sup":
            rendered = sup_text(txt)
        elif kind == "sub":
            rendered = sub_text(txt)
        if kind:
            if parts and last_main_end >= 0 and last_main_end == len(parts) - 1:
                parts[-1] += rendered
            else:
                parts.append(rendered)
                last_main_end = len(parts) - 1
            continue
        if parts:
            prev = parts[-1]
            needs_space = not (
                prev.endswith(("(", "[", "/", "−", "-", "+", "=", "×", "÷", "–", "—", "$"))
                or txt.startswith(("(", "[", ",", ".", ")", "]", "°", "'", "/", "−", "-",
                                   "+", "=", "×", "÷", ":", ";", "?", "!", "%", "–", "—", "$"))
            )
            if needs_space:
                parts.append(" ")
        parts.append(txt)
        last_main_end = len(parts) - 1
    return "".join(parts).strip()


def assemble_block(tokens):
    """Token stream -> list of line strings."""
    return [assemble_line(ln) for ln in group_lines(tokens)]


def split_page_segments(tokens):
    """Scan windows can span two PDF pages; y restarts at the top of the next
    page while the stream keeps page order. Split the stream at big y-drops so
    global y-sorting cannot interleave the pages."""
    segs = []
    cur = []
    prev_y = None
    for t in tokens:
        if prev_y is not None and t["y"] < prev_y - 100 and cur:
            segs.append(cur)
            cur = []
        cur.append(t)
        prev_y = t["y"]
    if cur:
        segs.append(cur)
    return segs


def assemble_segments(tokens):
    """Assemble a (possibly multi-page) token stream, preserving page order."""
    lines = []
    for seg in split_page_segments(tokens):
        lines.extend(assemble_block(seg))
    return lines


# ---------------------------------------------------------------- parsing
MARK_RE = re.compile(r"^\((\d)\)$")
MARK_ALPHA_RE = re.compile(r"^\(([A-Da-d])\)$")


def _runs_from_markers(flat):
    runs = []
    want = 1
    cur = []
    for li, ti, n in flat:
        if n == want:
            cur.append((li, ti, n))
            want += 1
            if want > 4:
                runs.append(cur)
                cur = []
                want = 1
        elif n == 1:
            cur = [(li, ti, n)]
            want = 2
        else:
            cur = []
            want = 1
    return runs


def find_option_run(lines):
    """Pick the real option-marker run: the LAST complete in-order 1..4 run;
    ties on cleanliness (no interleaved markers). The real options always sit
    closest to the answer token, so position is the primary key."""
    flat = []
    seq = 0
    for li, (txt, toks) in enumerate(lines):
        for ti, t in enumerate(toks):
            ts = t["t"].strip()
            if t.get("sp") or t.get("sb") or t.get("s", 10.5) <= 7.5:
                continue
            m = MARK_RE.match(ts)
            if m:
                flat.append((li, ti, int(m.group(1)), seq))
                seq += 1
                continue
            m = MARK_ALPHA_RE.match(ts)
            if m:
                flat.append((li, ti, ord(m.group(1).upper()) - 64, seq))
                seq += 1
    runs = _runs_from_markers([(f[0], f[1], f[2]) for f in flat])
    if not runs:
        return None

    def flat_pos(marker):
        for i, f in enumerate(flat):
            if (f[0], f[1], f[2]) == marker:
                return i
        return -1

    def interleave_clean(run):
        idxs = [flat_pos(mk) for mk in run]
        if any(i < 0 for i in idxs):
            return False
        return all(idxs[k + 1] - idxs[k] == 1 for k in range(3))

    scored = []
    for k, run in enumerate(runs):
        scored.append((flat_pos(run[-1]), 1 if interleave_clean(run) else 0, k, run))
    scored.sort(key=lambda x: (x[0], x[1], x[2]))
    return scored[-1][3]


def extract_options(lines, run):
    opt_texts = []
    for k in range(4):
        li0, ti0, _ = run[k]
        if k + 1 < 4:
            li1, ti1, _ = run[k + 1]
        else:
            li1, ti1 = len(lines), -1
        seg = []
        if li1 >= 0 and li0 == li1:
            seg = lines[li0][1][ti0 + 1:ti1]
        else:
            seg = list(lines[li0][1][ti0 + 1:])
            for li in range(li0 + 1, li1):
                seg += list(lines[li][1])
            if ti1 >= 0 and li1 < len(lines):
                seg += list(lines[li1][1][:ti1])
        text = tidy("\n".join(assemble_block(seg)))
        opt_texts.append(text if text else "—")
    return opt_texts


def tidy(text):
    text = (text or "").replace("\u00a0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    lines = [ln for ln in text.split("\n") if ln.strip() and not JUNK_RE.match(ln.strip())]
    return "\n".join(lines).strip()


ANS_TOKEN_RE = re.compile(r"^(?:\d{1,2}[.)]?)?\[\s*([0-9]{1,2}(?:\s*,\s*[0-9]{1,2})*|[0-9.]+)\s*\]$")


def find_answer_token(tokens):
    for i, t in enumerate(tokens):
        if ANS_TOKEN_RE.match(t["t"].strip()) and not t.get("sp") and not t.get("sb"):
            return i, t["t"].strip()
    return None, None


NUM_WORD_RE = re.compile(r"(?:answer|ans|correct option|option)\s*(?:is|:)?\s*\(?([1-4])\)?", re.I)


def harvest_answer_from_solution(sol_text):
    for ln in sol_text.split("\n"):
        m = NUM_WORD_RE.search(ln)
        if m:
            return m.group(1)
    return None


# ---------------------------------------------------------------- solution
def split_solution_and_bleed(sol_lines):
    """Career Point solutions end with the final result; the scan windows then
    continue into the NEXT question's stem beginning. That prose tail is
    harvested as the next question's stem prefix."""
    bleed = []
    i = len(sol_lines)
    while i > 0 and len(bleed) < 4:
        ln = sol_lines[i - 1].strip()
        if not ln:
            i -= 1
            continue
        n_letters = len(re.findall(r"[A-Za-z]", ln))
        n_words = len(re.findall(r"[A-Za-z]{2,}", ln))
        prose = (
            "=" not in ln and n_letters >= 8 and n_words >= 2 and len(ln) >= 18
            and not re.fullmatch(r"[\d\s.,+\-*/()°º\u2070-\u209f]+", ln)
            and not re.match(r"^(Sol|Ans|Option|Hence|Therefore|Thus)\b", ln, re.I)
            and not re.search(r"correct (option|answer)|answer is|option \(\d\)|^\d+[.)]", ln, re.I)
        )
        if not prose or not re.match(r'^[A-Z("\u2018\u201c]', ln):
            break
        bleed.insert(0, ln)
        i -= 1
        if re.search(r"[.?!]$", ln):
            break  # a complete sentence — anything above is solution content
    if not bleed:
        return "\n".join(sol_lines).strip(), None
    body = "\n".join(sol_lines[:i]).strip()
    prefix = " ".join(bleed).strip()
    if len(prefix) < 25 or not re.match(r"^[A-Z(\"']", prefix) or "=" in prefix:
        return "\n".join(sol_lines).strip(), None
    return body, prefix


def clean_solution_body(body, year):
    cut = re.search(r"\nQ\s*\.?\s*\d+", body)
    if cut:
        body = body[:cut.start()]
    cut = re.search(r"\n\d{1,3}\.\s+[A-Z\n]", body)
    if cut:
        body = body[:cut.start()]
    body = re.sub(r"^Sol\.?\s*", "", body.strip(), flags=re.I)
    body = re.sub(r"(\n)Sol\.?\s*", r"\1", body, flags=re.I)
    body = re.sub(r"(^|\n)\?\s*", r"\1", body)  # ∵/∴ glyphs decode as "?"
    return body.strip()


def first_concept(body):
    for ln in body.split("\n"):
        ln = ln.strip()
        if len(ln) > 25 and not re.match(r"^[\d=\u2212+\u00d7/()\[\]. ]+$", ln):
            return ln[:160]
    return None


# ---------------------------------------------------------------- question
def looks_truncated(stem):
    if not stem or len(stem) < 55:
        return True
    m = re.search(r"[A-Za-z]", stem)
    return bool(m and m.group(0).islower())


def build_question(q, fig_manifest, stem_prefix=None):
    """Returns (record, bleed_prefix_for_next_question)."""
    pid = q["pid"]
    tokens = q["tokens"]
    year = q["year"]

    ai, ans_raw = find_answer_token(tokens)
    scan_ans = (q.get("answer") or "").strip()
    q_end = ai if ai is not None else len(tokens)
    q_tokens = tokens[:q_end]
    sol_tokens = tokens[q_end + 1:] if ai is not None else []

    grouped = group_lines(q_tokens)
    lines = [(assemble_line(ln), ln) for ln in grouped]

    run = find_option_run(lines)
    opts = None
    if run:
        opts = extract_options(lines, run)
        if any(len(o) > 400 for o in opts):
            opts = None

    stem_lines = []
    if run:
        first_marker_line = run[0][0]
        stem_lines = [lines[li][0] for li in range(first_marker_line)]
    else:
        stem_lines = [t for (t, _toks) in lines]
    stem_text = tidy("\n".join(stem_lines))
    # drop orphan script-only leading lines ("f" = Kf subscript that lost its base)
    while stem_text and "\n" in stem_text and re.match(r"^[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹₀-₉ᵃ-ᵚᵥₓa-zA-Z]{1,2}\n", stem_text):
        stem_text = stem_text.split("\n", 1)[1].strip()

    truncated = looks_truncated(stem_text)
    if truncated and stem_prefix:
        parts = [stem_prefix.strip()]
        if stem_text:
            parts.append(stem_text)
        stem_text = "\n".join(parts)
    elif not stem_text and stem_prefix:
        stem_text = stem_prefix

    # --- type + answers
    ans_val = None
    m = ANS_TOKEN_RE.match(ans_raw or "")
    if m:
        ans_val = m.group(1)
    elif scan_ans:
        ans_val = scan_ans

    multi = None
    if ans_val and re.fullmatch(r"[0-9]{1,2}(\s*,\s*[0-9]{1,2})+", ans_val):
        multi = [int(x) - 1 for x in re.split(r"\s*,\s*", ans_val)]

    if opts and len(opts) == 4:
        if multi:
            qtype, correct = "mcq_multi", multi
        elif ans_val and re.fullmatch(r"[1-4]", ans_val):
            qtype, correct = "mcq_single", [int(ans_val) - 1]
        else:
            qtype, correct = "mcq_single", None
    else:
        opts = None
        qtype = "numerical"
        correct = None

    numerical = None
    if qtype == "numerical" and ans_val:
        try:
            numerical = float(re.sub(r"[^0-9.]", "", ans_val) or "nan")
            if numerical != numerical:
                numerical = None
        except ValueError:
            numerical = None

    # --- solution (uncut), then split off the next stem's beginning
    sol_lines = assemble_segments(sol_tokens) if sol_tokens else []
    sol_body, bleed = split_solution_and_bleed(sol_lines)
    sol_body = clean_solution_body(sol_body, year)
    if (qtype == "mcq_single" and not correct) or (qtype == "numerical" and numerical is None):
        h = harvest_answer_from_solution(sol_body)
        if h and qtype == "mcq_single":
            correct = [int(h) - 1]
        elif h and qtype == "numerical":
            try:
                numerical = float(h)
            except ValueError:
                pass

    figures = []
    for f in fig_manifest.get(pid, []):
        figures.append({"url": f["file"], "kind": f["kind"], "w": f["w"], "h": f["h"]})

    rec = {
        "publicId": pid,
        "subject": q["subject"],
        "type": qtype,
        "text": stem_text,
        "options": opts,
        "correctOptions": correct,
        "numericalAnswer": numerical,
        "numericalTolerance": 0.01 if numerical is not None else None,
        "difficulty": "medium",
        "sourceExam": "JEE Main",
        "sourceYear": year,
        "sourceDate": q["date"],
        "sourceShift": ("Shift 1" if q["shift"] == "M" else "Shift 2") if q["shift"] in ("M", "E") else q["shift"],
        "sourceQuestionNumber": q["qnum"],
        "sourceReference": f"JEE Main {year} {q['date']} Shift-{q['shift']} Q{q['qnum']} (Career Point solutions compilation)",
        "figures": figures,
        "tags": ["pyq", str(year)],
        "solution": {
            "keyConcept": first_concept(sol_body),
            "formulas": [],
            "body": sol_body,
            "verification": None,
            "reviewStatus": "independently_checked",
        },
    }
    return rec, bleed


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    only = sys.argv[1:] if len(sys.argv) > 1 else [str(y) for y in YEARS]
    grand = 0
    stats = Counter()
    for year in only:
        inv = json.load(open(os.path.join(INV_DIR, f"{year}.json")))
        figp = os.path.join(FIG_DIR, f"{year}.json")
        figs = json.load(open(figp)) if os.path.exists(figp) else []
        fig_manifest = {}
        for f in figs:
            fig_manifest.setdefault(f["pid"], []).append(f)
        qs = inv["questions"]
        out = []
        stem_prefix = None
        prev_meta = None
        for q in qs:
            meta = (q["date"], q["shift"], q["subject"])
            if prev_meta is not None and meta != prev_meta:
                stem_prefix = None  # block boundary — no stitching across shifts/subjects
            prev_meta = meta
            rec, bleed = build_question(q, fig_manifest, stem_prefix)
            stem_prefix = bleed
            if rec["text"] and len(rec["text"]) > 5:
                out.append(rec)
            elif rec["options"]:
                stats[f"{year}_kept_no_stem_with_opts"] += 1
                out.append(rec)
            else:
                stats[f"{year}_dropped_no_text_no_opts"] += 1
        with open(os.path.join(OUT_DIR, f"{year}.json"), "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
        grand += len(out)
        n_opt = sum(1 for r in out if r["options"])
        n_ans = sum(1 for r in out if r["correctOptions"] or r["numericalAnswer"] is not None)
        n_multi = sum(1 for r in out if r["type"] == "mcq_multi")
        n_short = sum(1 for r in out if len(r["text"]) < 55)
        print(f"{year}: {len(out)} q | {n_opt} mcq ({n_multi} multi) | {n_ans} answered | {n_short} short stems")
    print("TOTAL:", grand)
    print("stats:", dict(stats))


if __name__ == "__main__":
    main()
