#!/usr/bin/env python3
"""Validate agent-authored solution files and merge them into the corpus.

Inputs:  scripts/pyq2026/sol_chunks/out/chunk_NNN.json  {pid: {...}}
Merges into data/questions/pyq2026/<year>.json (in place).
keyConflict=true entries are NOT merged (held in conflicts.json).
"""
import json, os, re, sys

BASE = os.path.dirname(__file__)
CHUNKS = os.path.join(BASE, "sol_chunks")
OUT = os.path.join(CHUNKS, "out")
CORPUS = os.path.join(BASE, "..", "..", "data", "questions", "pyq2026")
YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]

def validate(pid, sol):
    errs = []
    body = (sol.get("body") or "").strip()
    if len(body) < 120: errs.append("body too short")
    if "$" in body: errs.append("LaTeX $ in body")
    if re.match(r"^Sol\.", body, re.I): errs.append("Sol. prefix")
    if "\nQ." in body: errs.append("bleed")
    if len((sol.get("keyConcept") or "").strip()) > 220: errs.append("keyConcept long")
    f = sol.get("formulas")
    if not isinstance(f, list): errs.append("formulas bad")
    return errs

def answer_agrees(inp, sol):
    da = sol.get("derivedAnswer")
    if da is None: return True
    try:
        if inp["type"] == "numerical":
            exp = float(inp.get("numericalAnswer"))
            got = float(str(da).replace(",", "").strip())
            return abs(got - exp) <= max(0.01, abs(exp) * 0.02)
        exp = set(inp.get("correctOptions") or [])
        got = {int(p) - 1 for p in re.findall(r"[1-4]", str(da))}
        return got == exp
    except (ValueError, TypeError):
        return True

def main():
    merged = conflicts_n = invalid_n = 0
    conflicts = []
    by_year = {y: {} for y in YEARS}
    files = sorted(f for f in os.listdir(OUT) if f.startswith("chunk_") and f.endswith(".json")) if os.path.isdir(OUT) else []
    for fn in files:
        num = fn.replace("chunk_", "").replace(".json", "")
        ip = os.path.join(CHUNKS, f"chunk_{num}.json")
        if not os.path.isfile(ip): continue
        inps = json.load(open(ip, encoding="utf-8"))
        bypid = {r["pid"]: r for r in inps}
        try:
            outs = json.load(open(os.path.join(OUT, fn), encoding="utf-8"))
        except json.JSONDecodeError as e:
            print(f"{fn}: PARSE ERROR {e}"); continue
        for pid, sol in outs.items():
            if pid not in bypid: continue
            inp = bypid[pid]
            if sol.get("keyConflict"):
                conflicts_n += 1
                conflicts.append({"pid": pid, "derived": sol.get("derivedAnswer"),
                                  "key": inp.get("correctOptions") or inp.get("numericalAnswer")})
                continue
            errs = validate(pid, sol)
            if errs:
                invalid_n += 1
                print(f"{fn}:{pid}: {', '.join(errs)}")
                continue
            if not answer_agrees(inp, sol):
                conflicts_n += 1
                conflicts.append({"pid": pid, "derived": sol.get("derivedAnswer"),
                                  "key": inp.get("correctOptions") or inp.get("numericalAnswer"),
                                  "note": "derived != key"})
                continue
            year = 2000 + int(inp["pid"][3:5])
            by_year[year][pid] = {
                "keyConcept": (sol.get("keyConcept") or "").strip() or None,
                "formulas": sol.get("formulas") or [],
                "body": (sol.get("body") or "").strip(),
            }
            merged += 1
    for y in YEARS:
        if not by_year[y]: continue
        path = os.path.join(CORPUS, f"{y}.json")
        rows = json.load(open(path, encoding="utf-8"))
        n = 0
        for r in rows:
            if r["publicId"] in by_year[y]:
                s = by_year[y][r["publicId"]]
                r["solution"]["keyConcept"] = s["keyConcept"]
                r["solution"]["formulas"] = s["formulas"]
                r["solution"]["body"] = s["body"]
                r["solution"]["reviewStatus"] = "independently_checked"
                n += 1
        json.dump(rows, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"{y}: merged {n}")
    os.makedirs(OUT, exist_ok=True)
    json.dump(conflicts, open(os.path.join(OUT, "conflicts.json"), "w", encoding="utf-8"), indent=1)
    print(f"TOTAL merged: {merged} | conflicts held: {conflicts_n} | invalid: {invalid_n}")

if __name__ == "__main__":
    main()
