#!/usr/bin/env python3
"""rebuild_v3.py — rebuild the PYQ corpus MYSELF from the official PDFs.

End-to-end deterministic pipeline (no agents, no VLM, no OCR):
  locate2 (layout blocks)  ->  text_engine (span-geometric reconstruction)
  ->  stem/option/solution assembly  ->  fleet-verified merge (where a
  transcription already exists it wins for text/answer/solution)
  ->  chapter classification  ->  quality gates  ->  import batches.

Usage: python3 rebuild_v3.py [--year 2026] [--limit N] [--emit]
"""
import json
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fitz
from text_engine import assemble_lines, extract_options, clean_span_text, option_window_crops
from build import (load_taxonomy, classify_keywords, classify_fuzzy,
                   norm_words, load_old_corpus)

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LOC = '/home/z/my-project/work/locate'
OUT = os.path.join(REPO, 'data', 'questions', 'rebuild')
FLEET_DIR = os.path.join(REPO, 'data', 'questions')
PDFS = '/home/z/my-project/upload'
FIGS = '/home/z/my-project/work/figures'

SUBJ_NAME = {'physics': 'Physics', 'chemistry': 'Chemistry', 'mathematics': 'Mathematics'}

JUNK_RE = re.compile(
    r'^(CAREER POINT.*|JEE Main Online.*$|.*www\.(careerpoint|ecareerpoint).*|'
    r'.*Page # ?\d+.*|CP Tower.*|Email:.*|Ph:.*|Kota \(Raj\).*|'
    r'Questions? (&|and) Solution.*|JEE Main Online Exam \d{4}.*|'
    r'SECTION-[AB].*|Held on .*\(Morning\)$|Held on .*\(Evening\)$|'
    r'\d{4} JEE[- ]Main Online Paper.*|.*\[February, \d{4}\]$|.*\[September, \d{4}\]$|.*\[January, \d{4}\]$|.*\[March, \d{4}\]$|.*\[July, \d{4}\]$|.*\[June, \d{4}\]$|.*\[May, \d{4}\]$|.*\[April, \d{4}\]$|'
    r'\d{1,2}(st|nd|rd|th)? [A-Z][a-z]+ 20\d\d \| (Morning|Evening)$|'
    r'PHYSICS$|CHEMISTRY$|MATHEMATICS$|MATHS$)$', re.I)

QNUM_RE = re.compile(r'^(Q\s*\.?\s*\d{1,2}|(\d{1,2})\.)\s*', re.I)
OPT_START = re.compile(r'^\(\s*[1-6]\s*\)')
ANS_RE = re.compile(r'^\s*Ans\b', re.I)
SOL_RE = re.compile(r'^\s*Sol\b|^\s*\d{1,2}\s*\.\s*\[\s*[1-9A-D]', re.I)


def load_fleet():
    """Fleet-verified transcriptions by publicId (highest-quality source)."""
    fleet = {}
    for fn in sorted(os.listdir(FLEET_DIR)):
        if not (fn.startswith('pyq') and fn.endswith('.json')):
            continue
        if fn.startswith('pyq2026'):
            continue
        with open(os.path.join(FLEET_DIR, fn)) as f:
            try:
                items = json.load(f)
            except Exception:
                continue
        for q in items:
            fleet[q['publicId']] = q
    return fleet


def load_figures(year):
    path = os.path.join(FIGS, f'figures_{year}.json')
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    return {}


def load_corpus_v2():
    """corpus v2 chapter assignments + figure refs by pid (chapter aid)."""
    out = {}
    d = os.path.join(REPO, 'data', 'questions', 'pyq2026')
    for fn in os.listdir(d):
        if not fn.endswith('.json'):
            continue
        with open(os.path.join(d, fn)) as f:
            for q in json.load(f):
                out[q['publicId']] = q
    return out


def trim_bleed(lines, next_rec):
    """Drop everything from the NEXT question's stem start (the block can
    wrongly include the next question's stem + solution when a paper's own
    solution is missing)."""
    if not next_rec or not lines:
        return lines
    nxt_first = assemble_first_line(next_rec)
    key = (nxt_first[-28:] if len(nxt_first) > 28 else nxt_first) if (nxt_first and len(nxt_first) >= 16) else ''
    nxt_q = next_rec.get('qnum')
    cut = None
    for i, ln in enumerate(lines):
        t = ln.strip()
        if key and len(t) >= 12 and key in t:
            cut = i
            break
        m = re.match(r'^(Q\s*\.?\s*(\d{1,2})|(\d{1,2}))\s*[.):]?\s*$', t)
        if m and nxt_q is not None:
            n = int(m.group(2) or m.group(3))
            if n == nxt_q and i > 0:
                cut = i
                break
    return lines[:cut] if cut is not None else lines


def assemble_first_line(rec, doc=None):
    """First meaningful stem line of a record (for bleed matching)."""
    return rec.get('_first_line', '')


def stem_from_lines(lines, qnum):
    """Question stem: everything after the Q-number line, before options/Ans."""
    # option grid inside the stem: stop there, then walk back over fraction
    # fragments (rows of digits/operators stacked around the options)
    opt_marker_line = None
    for i, ln in enumerate(lines):
        t = ln.strip()
        markers = re.findall(r'\(\s*([1-6])\s*\)', t)
        if len(set(markers)) >= 2 or re.match(r'^\(\s*[1-4]\s*\)\s+\S', t):
            opt_marker_line = i
            break
    if opt_marker_line is not None:
        def _frag(t):
            t = t.strip()
            if not (0 < len(t) <= 46):
                return False
            if len(re.findall(r'[A-Za-z]{4,}', t)) > 0:
                return False
            symbolic = len(re.findall(r'[0-9+\-\u2013=()./ x y a b n m s t k r l c e p \u03c0\u221a ]', t))
            return symbolic / len(t) > 0.62
        j = opt_marker_line
        while j > 0 and _frag(lines[j - 1]):
            j -= 1
        lines = lines[:j]
    # previous-question bleed: content before a standalone "Q.N"/"N." marker
    start = 0
    for i in range(min(6, len(lines))):
        if re.match(r'^(Q\s*\.?\s*\d{1,2}|\d{1,2}\.)\s*$', lines[i].strip()):
            start = i + 1
        elif re.match(r'^(Q\s*\.?\s*\d{1,2}|\d{1,2}\.)\s+\S', lines[i].strip()):
            start = i
    lines = lines[start:]
    out = []
    stopped = False
    for ln in lines:
        t = ln.strip()
        if not t:
            continue
        if JUNK_RE.match(t):
            continue
        # a later question's marker line inside the stem = bleed
        if out and re.match(r'^Q\s*\.?\s*\d{1,2}\s+\S', t):
            break
        if ANS_RE.match(t) or SOL_RE.match(t):
            stopped = True
            continue
        if stopped:
            continue
        # first line: drop the question number prefix
        if not out:
            t2 = QNUM_RE.sub('', t).strip()
            if re.match(r'^Q\s*\.?\s*\d{1,2}$', t, re.I):
                continue
            out.append(t2)
            continue
        out.append(t)
    return '\n'.join(out).strip()


def solution_from_lines(lines, qnum, answer_kind, answer_val):
    """Cleaned printed solution -> (body, verification)."""
    body = []
    in_sol = False
    for ln in lines:
        t = ln.strip()
        if not t:
            continue
        if JUNK_RE.match(t):
            continue
        m = re.match(r'^Sol\s*\.?\s*(.*)$', t, re.I)
        if m and not in_sol:
            in_sol = True
            rest = m.group(1).strip()
            if rest:
                body.append(rest)
            continue
        m = re.match(r'^\s*\d{1,2}\s*\.\s*\[\s*([1-9A-D][0-9.]*)\s*\]\s*(.*)$', t)
        if m and not in_sol:
            in_sol = True
            rest = m.group(2).strip()
            if rest:
                body.append(rest)
            continue
        if ANS_RE.match(t):
            continue
        if not in_sol:
            # 2021-style: solution block begins directly with content
            in_sol = True
        body.append(t)
    # verification from the printed key
    if answer_kind == 'mcq' and isinstance(answer_val, (int, float)):
        ver = f'Matches option ({int(answer_val)}).'
    elif answer_kind == 'numerical' and answer_val is not None:
        ver = f'Printed answer: {answer_val}.'
    else:
        ver = None
    txt = '\n'.join(body).strip()
    return txt, ver


def main():
    args = sys.argv[1:]
    years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
    limit = None
    emit = False
    only_year = None
    for i, a in enumerate(args):
        if a == '--year':
            only_year = int(args[i + 1])
        if a == '--limit':
            limit = int(args[i + 1])
        if a == '--emit':
            emit = True

    fleet = load_fleet()
    corpus2 = load_corpus_v2()
    chapters_valid = load_taxonomy()
    old = load_old_corpus()

    os.makedirs(OUT, exist_ok=True)
    all_stats = Counter()
    gate_fail = []

    for year in years:
        if only_year and year != only_year:
            continue
        path = os.path.join(LOC, f'{year}.jsonl')
        if not os.path.exists(path):
            print(f'!! missing locate output for {year}')
            continue
        recs = [json.loads(l) for l in open(path)]
        doc = fitz.open(os.path.join(PDFS, f'JEE_Main_{year}_All_Shifts_and_Attempts.pdf'))
        figs = load_figures(year)
        out_records = []
        stats = Counter()

        # pre-compute first stem line of each record for bleed trimming
        for ri, rec in enumerate(recs):
            q_lines = assemble_lines(doc[rec['qRects'][0][0]], rec['qRects']) if rec['qRects'] else []
            rec['_q_lines'] = q_lines
            rec['_first_line'] = next((l for l in q_lines
                                       if not JUNK_RE.match(l.strip()) and l.strip()), '')
        for ri, rec in enumerate(recs):
            pid = rec['publicId']
            subj = rec['subjectKey']
            nxt = recs[ri + 1] if ri + 1 < len(recs) else None

            q_lines = trim_bleed(rec['_q_lines'], nxt)
            s_lines = assemble_lines(doc[rec['sRects'][0][0]], rec['sRects']) if rec['sRects'] else []
            s_lines = trim_bleed(s_lines, nxt)

            stem = stem_from_lines(q_lines, rec['qnum'])
            akind, aval = rec['answerKind'], rec['answerVal']
            numerical = akind == 'numerical'
            multi = akind == 'multi' and isinstance(aval, list) and len(aval) >= 2
            if akind == 'multi' and isinstance(aval, int):
                multi, aval = False, aval  # single-key multi label -> plain mcq


            options, opts_ok = [], False
            if not numerical and akind in ('mcq', 'multi'):
                try:
                    options, opts_ok = extract_options(doc[rec['qRects'][0][0]], rec['qRects'],
                                                       n_expect=None)
                except Exception:
                    options, opts_ok = [], False
                # graphical options extract as empty strings — label them so
                # the question stays answerable (per-option images attach below)
                options = [o if o.strip() else f'Option ({k + 1}) — see image above'
                           for k, o in enumerate(options)]

            body, ver = solution_from_lines(s_lines, rec['qnum'], akind, aval)

            # ---------------- gates ----------------
            gates = []
            if len(stem) < 40:
                gates.append('stem_short')
            if numerical:
                if aval is None or (isinstance(aval, str) and not re.match(r'^-?\d+(\.\d+)?$', str(aval).strip())):
                    gates.append('no_numerical_answer')
            else:
                nonempty = [o for o in options if o and o.strip() and 'see image above' not in o]
                if len(nonempty) < 2 and sum(1 for o in options if o) < 3:
                    gates.append('options_bad')
                elif not opts_ok:
                    stats['options_salvaged'] += 1  # degraded but answerable
                if multi:
                    if not all(isinstance(v, int) and 1 <= v <= len(options) for v in (aval or [])):
                        gates.append('no_multi_key')
                elif aval is None or not isinstance(aval, int) or not (1 <= aval <= max(4, len(options))):
                    gates.append('no_mcq_key')
            if len(body) < 20:
                gates.append('solution_short')
            elif len(body) < 40:
                stats['solution_thin'] += 1  # emitted, printed solution is short

            fleet_q = fleet.get(pid)
            chapter = None
            if fleet_q:
                # fleet record wins for text/options/answer/solution
                stem = fleet_q['text']
                options = [o if isinstance(o, str) else o.get('text', '') for o in fleet_q.get('options', [])]
                if fleet_q.get('type') == 'numerical':
                    numerical, multi = True, False
                    aval = fleet_q.get('numericalAnswer')
                else:
                    copts = fleet_q.get('correctOptions') or []
                    numerical = False
                    if fleet_q.get('type') == 'mcq_multi' and len(copts) >= 2:
                        multi = True
                        aval = [c + 1 for c in copts if isinstance(c, int)]
                    else:
                        multi = False
                        aval = (copts[0] + 1) if (copts and isinstance(copts[0], int)) else None
                sol = fleet_q.get('solution') or {}
                body = sol.get('body') or body
                ver = sol.get('verification') or ver
                gates = [g for g in gates if g in ()]  # fleet passes all gates
                chapter = fleet_q.get('chapterKey')
                stats['fleet'] += 1
            # chapter fallbacks: corpus v2 keyword, then classifier
            if not chapter or chapter not in chapters_valid:
                c2 = corpus2.get(pid, {}).get('chapterKey')
                if c2 in chapters_valid:
                    chapter = c2
                else:
                    ch = classify_keywords(subj, stem + ' ' + ' '.join(options))
                    if ch in chapters_valid:
                        chapter = ch
                    else:
                        ch, _score = classify_fuzzy(subj, year, set(norm_words(stem)), old)
                        chapter = ch if ch in chapters_valid else f'{subj}:miscellaneous'
            if chapter and chapter in chapters_valid:
                pass
            elif chapter:
                pass

            if gates:
                stats['gate_fail'] += 1
                gate_fail.append({'pid': pid, 'gates': gates})
                continue

            # graphical options -> per-option crops of the printed options
            opt_images = []
            if not numerical and options:
                def _deg(o, k):
                    bare = re.sub(r'[()\[\]{}\s|]', '', o)
                    if len(bare) <= 2:
                        return True
                    if f'({k + 1})' in o or (k < 3 and re.match(r'^\(?\d\)?\s*$', o)):
                        return True  # next marker bled into this option
                    if re.search(r'\( [^)]*\d \d', o) or re.match(r'^\(\s*\d(\s+\d){2,}', o):
                        return True  # stacked-fraction/radical artifact -> image
                    return False
                degenerate = sum(1 for k, o in enumerate(options) if _deg(o, k))
                if os.environ.get('DBG_OPT') and degenerate:
                    print('DBG', pid, 'degenerate', degenerate, options[:2])
                if degenerate >= max(2, len(options) // 2):
                    try:
                        crops = option_window_crops(doc[rec["qRects"][0][0]], rec["qRects"])
                        for k, (img_bytes, ok_txt) in enumerate(crops[:len(options)]):
                            if img_bytes:
                                fn = f"{pid}-opt{k+1}.webp"
                                with open(os.path.join(REPO, 'public', 'pyq', str(year), fn), 'wb') as fh:
                                    fh.write(img_bytes)
                                opt_images.append({'url': f"/pyq/{year}/{fn}", 'kind': 'question',
                                                   'altText': f'Printed option ({k+1})',
                                                   'isOriginalExamImage': True, 'order': 0})
                    except Exception as _e:
                        if os.environ.get('DBG_OPT'):
                            import traceback; traceback.print_exc()
                        opt_images = []

            # ---------------- figures ----------------
            images = [] + opt_images
            fig = figs.get(pid) or {}
            for f in fig.get('q', [])[:4]:
                images.append({'url': f"/pyq/{year}/{f['file']}", 'kind': 'question',
                               'altText': 'Diagram from the original question paper',
                               'isOriginalExamImage': True, 'order': 0})
            for f in fig.get('s', [])[:2]:
                images.append({'url': f"/pyq/{year}/{f['file']}", 'kind': 'solution',
                               'altText': 'Figure from the printed solution',
                               'isOriginalExamImage': True, 'order': 1})
            # dedupe by url
            seen = set()
            images = [im for im in images if not (im['url'] in seen or seen.add(im['url']))]

            rec_out = {
                'publicId': pid,
                'subjectKey': subj,
                'chapterKey': chapter,
                'type': 'numerical' if numerical else ('mcq_multi' if multi else 'mcq_single'),
                'text': stem,
                'options': options if not numerical else None,
                'correctOptions': ([int(v) - 1 for v in aval] if multi
                                   else ([int(aval) - 1] if (not numerical and isinstance(aval, int)) else None)),
                'numericalAnswer': (float(aval) if (numerical and _is_num(aval)) else None),
                'numericalTolerance': (0.01 if numerical and _is_num(aval) and float(aval) != int(float(aval)) else (1 if numerical and _is_num(aval) and float(aval) == int(float(aval)) else None)),
                'difficulty': 'medium',
                'sourceExam': 'JEE Main',
                'sourceYear': year,
                'sourceDate': rec['date'],
                'sourceShift': f"Shift {1 if rec['shift'] == 'Morning' else 2}",
                'sourceQuestionNumber': rec['qnum'],
                'sourceReference': f"JEE Main {year} ({rec['date']}, {rec['shift']}) Q{rec['qnum']}",
                'tags': ['pyq', str(year)],
                'images': images,
                'solution': {
                    'keyConcept': None,
                    'formulas': [],
                    'body': body,
                    'verification': ver,
                    'isAiGenerated': False,
                },
            }
            out_records.append(rec_out)
            stats[f'{subj}'] += 1
            stats['total'] += 1
            if images:
                stats['with_figures'] += 1

        print(f'== {year}: located {len(recs)} | emitted {stats["total"]} '
              f'(fleet {stats["fleet"]}, figures {stats["with_figures"]}) '
              f'P/C/M {stats["physics"]}/{stats["chemistry"]}/{stats["mathematics"]} '
              f'| gate-fail {stats["gate_fail"]}')
        all_stats.update({f'{year}_{k}': v for k, v in stats.items()})
        if emit:
            with open(os.path.join(OUT, f'{year}.json'), 'w') as f:
                json.dump(out_records, f, ensure_ascii=False, indent=0)
        doc.close()

    if gate_fail:
        with open(os.path.join(OUT, 'gate_fail.json'), 'w') as f:
            json.dump(gate_fail, f, indent=1)
        kinds = Counter(g for r in gate_fail for g in r['gates'])
        print('gate-fail kinds:', dict(kinds))
    if emit:
        print('written to', OUT)


def _is_num(v):
    try:
        float(str(v).strip())
        return True
    except Exception:
        return False


if __name__ == '__main__':
    main()
