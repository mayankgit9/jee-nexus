#!/usr/bin/env python3
"""Post-fix pass over the v2 corpus (data/questions/pyq2026/*.json):

1. numerical -> mcq_single rescue: records graded numerical whose numeric
   answer is 1..4 AND whose stem embeds an in-order (1)..(4) option run are
   misclassified MCQs (option tokens were not separable at token level).
   Split the option run out of the text and emit real options.
2. answer harvest round 2 for records still without a gradeable answer.

Writes changes in place and prints a summary. Idempotent.
"""
import json
import os
import re

DIR = os.path.join(os.path.dirname(__file__), "..", "..", "data", "questions", "pyq2026")
YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]

MARK = re.compile(r"\((1|2|3|4)\)")
HARVEST = [
    re.compile(r"(?:correct\s+option|answer|option|ans)\s*(?:is|:|=)?\s*[\(\[]\s*([1-4])\s*[\)\]]", re.I),
    re.compile(r"[\(\[]\s*([1-4])\s*[\)\]]\s*(?:is|are)?\s*(?:the\s+)?(?:correct|right)", re.I),
]


def last_marker_run(text):
    marks = [(int(m.group(1)), m.start()) for m in MARK.finditer(text)]
    run = []
    want = 1
    for n, pos in marks:
        if n == want:
            run.append((n, pos))
            want += 1
            if want > 4:
                break
        elif n == 1:
            run = [(n, pos)]
            want = 2
        else:
            run = []
            want = 1
    if len(run) < 4:
        return None
    return run


def rescue_mcq(rec):
    if rec["type"] != "numerical" or rec["options"]:
        return False
    ans = rec.get("numericalAnswer")
    if ans is None or float(ans) != int(ans) or not (1 <= int(ans) <= 4):
        return False
    run = last_marker_run(rec["text"])
    if not run:
        return False
    text = rec["text"]
    stem = text[: run[0][1]].rstrip(" :\n")
    opts = []
    for k in range(4):
        s = run[k][1] + len(str(run[k][0])) + 2
        e = run[k + 1][1] if k + 1 < 4 else len(text)
        opts.append(text[s:e].strip() or "—")
    if any(len(o) > 300 for o in opts) or len(stem) < 10:
        return False
    rec["type"] = "mcq_single"
    rec["text"] = stem
    rec["options"] = opts
    rec["correctOptions"] = [int(ans) - 1]
    rec["numericalAnswer"] = None
    rec["numericalTolerance"] = None
    return True


def harvest(rec):
    body = (rec.get("solution") or {}).get("body") or ""
    for rx in HARVEST:
        m = rx.search(body)
        if m:
            n = int(m.group(1))
            if rec["type"] == "mcq_single" and rec.get("options") and len(rec["options"]) == 4:
                rec["correctOptions"] = [n - 1]
                return True
    return False


def main():
    rescued = harvested = 0
    for y in YEARS:
        path = os.path.join(DIR, f"{y}.json")
        rows = json.load(open(path, encoding="utf-8"))
        for r in rows:
            if rescue_mcq(r):
                rescued += 1
            elif not (r.get("correctOptions") or r.get("numericalAnswer") is not None):
                if harvest(r):
                    harvested += 1
        json.dump(rows, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"rescued misclassified MCQs: {rescued}")
    print(f"answers harvested from solutions: {harvested}")


if __name__ == "__main__":
    main()
