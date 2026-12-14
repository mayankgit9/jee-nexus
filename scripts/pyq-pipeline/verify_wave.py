#!/usr/bin/env python3
"""Wave gate: structural validation of transcribe/<Y>/<S>/<pid>.json files.

Checks per file (pre-import, pre-commit):
  - valid JSON, exact key set
  - question non-empty (>=15 chars), options 2-6 or [] for numerical
  - answer: 1-based int in range for mcq; null for multi/numerical
  - numericalAnswer present iff answerKind == numerical
  - answer vs locate2 answerVal agreement (mismatch = WARN, printed key
    authoritative but agents cross-check solutions -> flagged for review)
  - questionFigures/solutionFigures counts == figQ/figS from locate2 manifest
  - solution.body >= 60 chars, keyConcept/formulas/verification present

Usage: python3 verify_wave.py            (scan files newer than state file)
       python3 verify_wave.py --all      (scan everything)
Exit code 1 if any ERROR-level problem (bad JSON, schema, counts).
"""
import json, os, sys, time

BASE = '/home/z/my-project/pyq_out/clean'
STATE = f'{BASE}/.wave_state.json'
KEYS = {'question', 'options', 'answer', 'numericalAnswer', 'questionFigures',
        'solutionPrinted', 'solution', 'solutionFigures'}
SOL_KEYS = {'keyConcept', 'formulas', 'body', 'commonMistakes', 'verification'}
LIVE_YEARS = [2020, 2022, 2023, 2024, 2025, 2026]


def load_locate():
    out = {}
    for y in LIVE_YEARS:
        p = f'{BASE}/locate2_{y}.jsonl'
        if os.path.exists(p):
            for line in open(p):
                r = json.loads(line)
                out[r['publicId']] = r
    return out


def load_figs():
    """pid -> (figQ, figS) from the detector manifests (same source as chunks)."""
    out = {}
    for y in LIVE_YEARS:
        p = f'{BASE}/figures_{y}.json'
        if os.path.exists(p):
            for pid, det in json.load(open(p)).items():
                out[pid] = (len(det.get('q', [])), len(det.get('s', [])))
    return out


def main():
    scan_all = '--all' in sys.argv
    locate = load_locate()
    figs = load_figs()
    last = 0
    if os.path.exists(STATE) and not scan_all:
        last = json.load(open(STATE))['ts']
    n_ok = n_err = n_warn = 0
    errors, warns = [], []
    for y in LIVE_YEARS:
        for s in ['physics', 'chemistry', 'mathematics']:
            d = f'{BASE}/transcribe/{y}/{s}'
            if not os.path.isdir(d):
                continue
            for fn in os.listdir(d):
                if not fn.endswith('.json'):
                    continue
                path = os.path.join(d, fn)
                if not scan_all and os.path.getmtime(path) <= last:
                    continue
                pid = fn[:-5]
                try:
                    t = json.load(open(path))
                except Exception as e:
                    n_err += 1
                    errors.append(f'{pid}: BAD JSON {e}')
                    continue
                miss = KEYS - set(t.keys())
                extra = set(t.keys()) - KEYS
                if miss or extra:
                    n_err += 1
                    errors.append(f'{pid}: keys miss={sorted(miss)} extra={sorted(extra)}')
                    continue
                rec = locate.get(pid)
                q = (t['question'] or '').strip()
                if len(q) < 15:
                    n_err += 1
                    errors.append(f'{pid}: question too short')
                    continue
                opts = t['options']
                kind = rec['answerKind'] if rec else None
                av = rec['answerVal'] if rec else None
                if kind == 'numerical':
                    if opts != []:
                        n_warn += 1
                        warns.append(f'{pid}: numerical has options')
                    if t['answer'] is not None or t['numericalAnswer'] is None:
                        n_err += 1
                        errors.append(f'{pid}: numerical answer fields wrong')
                        continue
                    if av is not None and abs(float(t['numericalAnswer']) - float(av)) > 1e-6 * max(1, abs(float(av))):
                        n_warn += 1
                        warns.append(f'{pid}: numericalAnswer {t["numericalAnswer"]} != printed {av}')
                else:
                    if not (2 <= len(opts) <= 6):
                        # numerical-as-mcq recovery (build_import2 branch):
                        # <2 options + numericalAnswer + null answer -> OK
                        if len(opts) < 2 and t['numericalAnswer'] is not None and t['answer'] is None:
                            n_ok += 1
                            continue
                        n_err += 1
                        errors.append(f'{pid}: {len(opts)} options')
                        continue
                    a = t['answer']
                    if kind == 'mcq':
                        if not isinstance(a, int) or not (1 <= a <= len(opts)):
                            if t['numericalAnswer'] is not None:
                                n_ok += 1  # recovered as numerical at import
                                continue
                            n_err += 1
                            errors.append(f'{pid}: answer {a} out of range')
                            continue
                        if av is not None and a != av:
                            n_warn += 1
                            warns.append(f'{pid}: answer {a} != printed {av} (review)')
                    else:  # multi
                        if a is not None:
                            n_warn += 1
                            warns.append(f'{pid}: multi answer should be null')
                fq = len(t['questionFigures'] or [])
                fs = len(t['solutionFigures'] or [])
                dq, ds = figs.get(pid, (0, 0))
                if fq > dq or fs > ds:
                    # over-report: build_import2 clamps to detector count (min(n, D))
                    n_warn += 1
                    warns.append(f'{pid}: fig over-report q {fq}/{dq} s {fs}/{ds} (clamped at import)')
                elif fq < dq or fs < ds:
                    n_warn += 1
                    warns.append(f'{pid}: fig under-report q {fq}/{dq} s {fs}/{ds} (fewer attached)')
                sol = t['solution'] or {}
                if set(sol.keys()) != SOL_KEYS:
                    n_err += 1
                    errors.append(f'{pid}: solution keys {sorted(sol.keys())}')
                    continue
                if len((sol.get('body') or '')) < 60:
                    n_err += 1
                    errors.append(f'{pid}: solution.body too short')
                    continue
                n_ok += 1
    json.dump({'ts': time.time()}, open(STATE, 'w'))
    print(f'scanned new files: ok={n_ok} ERR={n_err} WARN={n_warn}')
    for e in errors[:20]:
        print('ERR ', e)
    for w in warns[:15]:
        print('WARN', w)
    if len(errors) > 20:
        print(f'... +{len(errors)-20} more errors')
    sys.exit(1 if n_err else 0)


if __name__ == '__main__':
    main()
