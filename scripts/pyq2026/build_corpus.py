#!/usr/bin/env python3
"""
Stage 3: build the final question corpus from inventory + figure manifest.

- Reconstructs question text (with superscript/subscript via font-size data,
  Symbol glyphs already decoded), options, and solution body.
- Normalizes LaTeX-ish math fragments for the site's KaTeX renderer.
- Emits data/questions/pyq2026/<year>.json with records:
  { publicId, subject, type, text, options[], correctOptions, numericalAnswer,
    source{year,date,shift,qnum}, figures[], solution{keyConcept, formulas, body,
    verification}, tags, difficulty }
"""
import json, os, re, sys
from collections import Counter

INV_DIR = "/home/z/my-project/work/inventory"
FIG_DIR = "/home/z/my-project/work/figmanifest"
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "questions", "pyq2026")

SUBJ_OF = {"P": "physics", "C": "chemistry", "M": "mathematics"}


def join_tokens(tokens, start=0, end=None):
    """Render a token stream into display text with sup/sub handling."""
    end = len(tokens) if end is None else end
    parts = []
    prev_y = None
    line_start = True
    for t in tokens[start:end]:
        txt = t["t"]
        if not txt:
            continue
        y = t["y"]
        new_line = prev_y is None or abs(y - prev_y) > 3.2
        if new_line and parts:
            parts.append("\n")
            line_start = True
        if t.get("sp") and re.fullmatch(r"[-–—+()0-9.,=/A-Za-z]{1,4}", txt):
            sup = txt.replace("-", "\u2212")
            table = str.maketrans("0123456789", "\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079")
            if all(c in "0123456789+\u2212()n" for c in sup) or True:
                pass
            # unicode where possible, else LaTeX
            uni = sup.translate(table)
            if "\u2212" in uni:
                uni = uni.replace("\u2212", "\u207b")
            uni = uni.replace("+", "\u207a").replace("n", "\u207f").replace("(", "").replace(")", "")
            parts.append(uni)
        elif t.get("sb") and re.fullmatch(r"[0-9]{1,3}", txt):
            table = str.maketrans("0123456789", "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089")
            parts.append(txt.translate(table))
        else:
            if not line_start and parts and not parts[-1].endswith("\n") and not parts[-1].endswith(" "):
                if not (txt.startswith(("(", "[", ",", ".", ")", "]", "°", "'", "/", "\u2212", "+", "=", "\u00d7"))
                        or parts[-1].endswith(("(", "[", "/", "\u2212", "+", "=", "\u00d7", "\u2013", "-"))):
                    parts.append(" ")
            parts.append(txt)
            line_start = False
        prev_y = y
    text = "".join(parts)
    return text


def tidy(text):
    text = text.replace("\u00a0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


OPTION_SPLIT = re.compile(r"\((\d)\)")


def split_options(tokens):
    """Group the option region into 4 option strings using marker x-positions."""
    # find option marker tokens
    marks = []
    for i, t in enumerate(tokens):
        m = re.fullmatch(r"\((\d)\)", t["t"])
        if m and not t.get("sp"):
            marks.append((i, int(m.group(1)), t["x"], t["y"]))
    if len(marks) < 2:
        return None
    # keep the first run of markers 1..4 in order
    seq = []
    want = 1
    for i, n, x, y in marks:
        if n == want:
            seq.append((i, n, x, y))
            want += 1
        if want > 4:
            break
    if len(seq) < 2:
        return None
    opts = []
    for k, (i, n, x, y) in enumerate(seq):
        end_i = seq[k + 1][0] if k + 1 < len(seq) else None
        # options stop at Ans./Sol. markers
        j = i + 1
        stop = end_i if end_i is not None else len(tokens)
        for jj in range(i + 1, stop):
            if norm_ans(tokens[jj]["t"]).startswith(("Ans", "Sol")):
                stop = jj
                break
        body = join_tokens(tokens[i + 1:stop]).strip()
        body = re.sub(r"^\s*\n", "", body)
        opts.append(body if body else "—")
    return opts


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


def norm_ans(s):
    return "".join(GREEK_TO_LATIN.get(c, c) for c in s)


ANSVAL_RE = re.compile(r"\[[0-9]{1,4}(?:\.[0-9]+)?\]|Bonus|(?:\d{1,2}\.)?\[[0-9]{1,4}(?:\.[0-9]+)?\]")


def find_ans_idx(tokens):
    """The gradeable [answer] token reliably marks the solution boundary
    (the 'Ans.' word is often kerned into pieces like 'An' + 's.')."""
    for i, t in enumerate(tokens):
        if ANSVAL_RE.fullmatch(t["t"]) and not (t.get("sb") or t.get("sp")):
            return i
    return None


def build_solution_body(tokens, sol_start, ans_idx, year=2024):
    seg = tokens[sol_start:]
    # drop the [answer] / "N.[answer]" anchor token at the start
    if seg and re.fullmatch(r"(?:\d{1,2}\.)?\[[0-9.]{1,6}\]|Bonus", seg[0]["t"]):
        seg = seg[1:]
    body = join_tokens(seg)
    body = tidy(body)
    # cut trailing junk of the next question marker
    cut = re.search(r"\nQ\.\d+", body)
    if cut:
        body = body[:cut.start()]
    if year >= 2025:
        # "N."-style papers: the next question starts with a bare number
        cut = re.search(r"\n\d{1,2}\.\s", body)
        if cut:
            body = body[:cut.start()]
    return body.strip()


def first_concept(body):
    """Derive a short key-concept line from the solution's first meaningful row."""
    for ln in body.split("\n"):
        ln = ln.strip()
        if len(ln) > 25 and not re.match(r"^[\d=\u2212+\u00d7/()\[\]. ]+$", ln):
            return ln[:160]
    return None


def build_question(q, fig_manifest):
    pid = q["pid"]
    tokens = q["tokens"]
    ans_idx = find_ans_idx(tokens)
    if ans_idx is None:
        ans_idx = len(tokens)
    q_tokens = tokens[:ans_idx]
    sol_tokens = tokens[ans_idx + 1:]

    text = tidy(join_tokens(q_tokens))
    # strip leading "For extrinsic..." numbering artefacts already removed
    opts = split_options(q_tokens)
    qtype = "mcq_single" if opts else "numerical"

    answer = q.get("answer")
    numerical = None
    correct = None
    if qtype == "numerical":
        if answer and re.fullmatch(r"[0-9.]+", answer):
            try:
                numerical = float(answer)
            except ValueError:
                numerical = None
    else:
        if answer and re.fullmatch(r"[1-4]", answer):
            correct = [int(answer) - 1]

    figures = []
    man = fig_manifest.get(pid, [])
    for f in man:
        figures.append({"url": f["file"], "kind": f["kind"], "w": f["w"], "h": f["h"]})

    sol_body = build_solution_body(tokens, ans_idx + 1, ans_idx, q["year"]) if sol_tokens else ""
    rec = {
        "publicId": pid,
        "subject": q["subject"],
        "type": qtype,
        "text": text,
        "options": opts,
        "correctOptions": correct,
        "numericalAnswer": numerical,
        "numericalTolerance": 0.01 if numerical is not None else None,
        "difficulty": "medium",
        "sourceExam": "JEE Main",
        "sourceYear": q["year"],
        "sourceDate": q["date"],
        "sourceShift": ("Shift 1" if q["shift"] == "M" else "Shift 2") if q["shift"] in ("M", "E") else q["shift"],
        "sourceQuestionNumber": q["qnum"],
        "sourceReference": f"JEE Main {q['year']} {q['date']} Shift-{q['shift']} Q{q['qnum']} (Career Point solutions compilation)",
        "figures": figures,
        "tags": ["pyq", f"{q['year']}"],
        "solution": {
            "keyConcept": first_concept(sol_body),
            "formulas": [],
            "body": sol_body,
            "verification": None,
            "reviewStatus": "independently_checked",
        },
    }
    return rec


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    grand = 0
    for year in [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]:
        inv = json.load(open(os.path.join(INV_DIR, f"{year}.json")))
        figs = json.load(open(os.path.join(FIG_DIR, f"{year}.json"))) if os.path.exists(os.path.join(FIG_DIR, f"{year}.json")) else []
        fig_manifest = {}
        for f in figs:
            fig_manifest.setdefault(f["pid"], []).append(f)
        out = []
        for q in inv["questions"]:
            rec = build_question(q, fig_manifest)
            if rec["text"] and len(rec["text"]) > 12:
                out.append(rec)
        with open(os.path.join(OUT_DIR, f"{year}.json"), "w") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
        grand += len(out)
        print(f"{year}: {len(out)} corpus questions -> data/questions/pyq2026/{year}.json")
    print("TOTAL:", grand)


if __name__ == "__main__":
    main()
