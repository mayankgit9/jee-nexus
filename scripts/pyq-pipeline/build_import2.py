#!/usr/bin/env python3
"""Build import batches from locate2 + agent-fleet transcriptions + figures.

Adapted from build_import.py for the text-layer agent fleet:
  - transcriptions have NO VLM bboxes — figures are attached by COUNT:
    agent-reported n vs detector crops (min(n, D), in detector order)
  - option-order verification falls back to (A)-(D) letter markers
  - records source: locate2_<year>.jsonl (all-year locator)

Usage: python3 build_import2.py <year> <subject> [--pdf <pdf>]
Writes data/questions/pyq<year>-<subject>.json (repo backup) +
import batches of <=150 in pyq_out/clean/import/<year>/<subject>/.
"""
import json
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import (SUBJECT_DEFAULT, load_taxonomy, classify_keywords,
                   classify_fuzzy, norm_words)

BASE = '/home/z/my-project/pyq_out/clean'
REPO = '/home/z/my-project/jee-nexus'


def _norm_opt(s):
    return re.sub(r'[^a-z0-9]', '', s.lower())


def _opt_sim(a, b):
    from difflib import SequenceMatcher
    na, nb = _norm_opt(a), _norm_opt(b)
    if not na or not nb:
        return 0.0
    return SequenceMatcher(None, na, nb).ratio()


def extract_options_numeric(qtext, n):
    from build import extract_options
    try:
        return extract_options(qtext, n)
    except Exception:
        return None


def extract_options_letters(qtext, n):
    """(A)/(B)/(C)/(D) marker variant."""
    qtext = re.split(r'\bAns\b|\bNTA\b', qtext)[0]
    pos = {}
    for i, L in enumerate('ABCDEFGH'[:n]):
        ms = list(re.finditer(r'\(\s*%s\s*\)' % L, qtext))
        if not ms:
            return None
        pos[i] = ms[-1].end()
    texts = []
    keys = sorted(pos)
    for idx, i in enumerate(keys):
        start = pos[i]
        end = pos[keys[idx + 1]] if idx + 1 < len(keys) else len(qtext)
        end = list(re.finditer(r'\(\s*%s\s*\)' % 'ABCDEFGH'[keys[idx + 1]], qtext))[-1].start() \
            if idx + 1 < len(keys) else len(qtext)
        t = qtext[start:end]
        t = re.sub(r'^[\s.:;-]+|[\s.:;-]+$', '', t)
        if not t or len(t) > 160 or t.count('\n') > 4:
            return None
        t = re.sub(r'\s*\n\s*', ' ', t)
        if not re.match(r'^[\w\(\)\[\]\s\+\-\.,:;/\\<>=×÷^′°%$#&*@!?~≈·…\"\']+$', t):
            return None
        texts.append(t)
    return texts


def fix_option_order(agent_options, raw_text, n_expected, log):
    """Option ORDER must match the printed paper (the printed answer key refers
    to it). Verify against the PDF text layer; remap when shuffled."""
    raw = None
    if re.search(r'\(\s*[1-4]\s*\)', raw_text):
        raw = extract_options_numeric(raw_text, len(agent_options))
    elif re.search(r'\(\s*[A-D]\s*\)', raw_text):
        raw = extract_options_letters(raw_text, len(agent_options))
    if not raw or len(raw) != len(agent_options):
        log['order_unverifiable'] += 1
        return agent_options, 'unverifiable'
    n = len(raw)
    hits = sum(1 for i in range(n) if _opt_sim(agent_options[i], raw[i]) > 0.55)
    if hits >= max(1, n - 1):
        log['order_ok'] += 1
        return agent_options, 'ok'
    mapping = {}
    for i in range(n):
        best_j, best_s = None, 0.0
        for j in range(n):
            if j in mapping.values():
                continue
            s = _opt_sim(agent_options[i], raw[j])
            if s > best_s:
                best_s, best_j = s, j
        if best_j is not None and best_s > 0.5:
            mapping[i] = best_j
    if len(mapping) == n and len(set(mapping.values())) == n:
        fixed = [None] * n
        for i, j in mapping.items():
            fixed[j] = agent_options[i]
        if all(x is not None for x in fixed):
            log['order_remapped'] += 1
            return fixed, 'remapped'
    log['order_suspect'] += 1
    return agent_options, 'suspect'


def figure_images(agent_figs, det_files, year, log, part):
    """Attach detector crops by agent-reported figure count (no bboxes)."""
    if not agent_figs:
        if det_files:
            log[f'fig_dropped_junk_{part}'] += len(det_files)
        return []
    n = len(agent_figs)
    d = len(det_files)
    images = []
    for i in range(min(n, d)):
        images.append({
            'url': f'/pyq/{year}/{det_files[i]}',
            'altText': (agent_figs[i].get('description') if isinstance(agent_figs[i], dict) else 'Exam figure from the original paper')[:180],
            'kind': 'question' if part == 'q' else 'solution',
            'isOriginalExamImage': True,
        })
    if n > d:
        log[f'fig_agent_extra_{part}'] += n - d
    elif d > n:
        log[f'fig_dropped_extra_{part}'] += d - n
    return images


def _classify(subject, year, words, old, tax, log):
    ch, score = classify_fuzzy(subject, year, words, old)
    if ch is None or score < 0.55:
        ch2, score2 = classify_keywords(subject, ' '.join(sorted(words)).lower())
        if ch is None or score2 >= 2:
            ch = ch2
            log['kw_classified'] += 1
        else:
            log['fuzzy_classified'] += 1
    else:
        log['fuzzy_classified'] += 1
    if ch not in tax:
        ch = SUBJECT_DEFAULT[subject]
        log['default_chapter'] += 1
    return ch


def _record(r, subject, ch, year, qtype, text, options, correct, num_ans, tol,
            images, sol, log):
    shift_label = r['shift']
    time_hint = '09:30' if r['shift'] == 'Morning' else '14:30'
    return {
        'publicId': r['publicId'],
        'subjectKey': subject,
        'chapterKey': ch,
        'type': qtype,
        'text': text,
        'options': options,
        'correctOptions': correct,
        'numericalAnswer': num_ans,
        'numericalTolerance': tol,
        'difficulty': 'medium',
        'sourceExam': 'JEE Main',
        'sourceYear': year,
        'sourceDate': f"{r['date']} {time_hint}",
        'sourceShift': shift_label,
        'sourceQuestionNumber': r['qnum'],
        'sourceReference': f'JEE Main {year} official paper — {r["date"]} {shift_label} shift, Q.{r["qnum"]} (original PDF)',
        'tags': [],
        'images': images,
        'solution': {
            'keyConcept': (sol.get('keyConcept') or '').strip() or None,
            'formulas': [f for f in (sol.get('formulas') or []) if isinstance(f, str) and f.strip()],
            'body': (sol.get('body') or '').strip(),
            'commonMistakes': (sol.get('commonMistakes') or '').strip() or None,
            'alternativeMethod': None,
            'verification': (sol.get('verification') or '').strip() or None,
            'sourceReferences': [
                f'Printed official solution — JEE Main {year} ({r["date"]} {shift_label}), Q.{r["qnum"]}',
            ],
            'isAiGenerated': False,
        },
    }


def main():
    year = int(sys.argv[1])
    subject = sys.argv[2]
    yy = year % 100

    locate = f'{BASE}/locate2_{year}.jsonl'
    tdir = f'{BASE}/transcribe/{year}/{subject}'
    figures = {}
    for figpath in (f'{BASE}/figures_{year}_{subject}.json', f'{BASE}/figures_{year}.json'):
        if os.path.exists(figpath):
            figures = json.load(open(figpath))
            break

    records = [json.loads(l) for l in open(locate) if json.loads(l)['subjectKey'] == subject]

    tax = load_taxonomy()
    old = []
    olddir = os.path.join(REPO, 'data/questions')
    for fn in os.listdir(olddir):
        if not fn.endswith('.json'):
            continue
        try:
            items = json.load(open(os.path.join(olddir, fn)))
        except Exception:
            continue
        for q in items:
            ch = q.get('chapterKey')
            if not ch:
                continue
            old.append((q.get('sourceYear'), q.get('subjectKey'), set(norm_words(q.get('text', '')[:400])), ch))

    final = []
    log = Counter()
    issues = []

    for r in records:
        pid = r['publicId']
        if r['answerKind'] in ('bonus', None):
            log['skip_bonus'] += 1
            continue
        tpath = f'{tdir}/{pid}.json'
        if not os.path.exists(tpath):
            log['skip_no_transcription'] += 1
            continue
        t = json.load(open(tpath))

        text = (t.get('question') or '').strip()
        sol = t.get('solution') or {}

        if len(text) < 15:
            log['bad_text'] += 1
            issues.append(f'{pid}: question text too short')
            continue

        # ---- NUMERICAL: printed value wins
        if r['answerKind'] == 'numerical':
            try:
                num_ans = float(r['answerVal'])
            except (TypeError, ValueError):
                log['bad_answer'] += 1
                issues.append(f'{pid}: bad numerical answer {r["answerVal"]}')
                continue
            vlm_num = t.get('numericalAnswer')
            if vlm_num is not None and str(vlm_num).strip() != '':
                try:
                    if abs(float(vlm_num) - num_ans) > 1e-6:
                        log['num_answer_mismatch_pdf_wins'] += 1
                        issues.append(f'{pid}: agent num {vlm_num}, PDF {num_ans} (PDF wins)')
                except (TypeError, ValueError):
                    pass
            body = (sol.get('body') or '').strip()
            if len(body) < 60:
                log['bad_solution'] += 1
                issues.append(f'{pid}: solution body too short')
                continue
            det = figures.get(pid, {'q': [], 's': []})
            images = figure_images(t.get('questionFigures') or [], [e['file'] for e in det.get('q', [])], year, log, 'q') \
                + figure_images(t.get('solutionFigures') or [], [e['file'] for e in det.get('s', [])], year, log, 's')
            words = set(norm_words(text[:400]))
            ch = _classify(subject, year, words, old, tax, log)
            tol = 0.01 if num_ans != int(num_ans) else 0
            final.append(_record(r, subject, ch, year, 'numerical', text, [], None,
                                 num_ans, tol, images, sol, log))
            continue

        # ---- MCQ
        options = t.get('options') or []
        options = [re.sub(r'^\s*\(\s*[1-6A-D]\s*\)\s*', '', o).strip() for o in options] if options else []
        options = [re.sub(r'^\s*[1-6A-D]\s*[.)]\s+', '', o).strip() for o in options] if options else []
        if len(options) < 2 or any((not isinstance(o, str)) or (not o.strip()) or len(o) > 160 for o in options):
            log['bad_options'] += 1
            issues.append(f'{pid}: invalid options {str(options)[:2]}')
            continue
        if len(options) > 6:
            log['bad_options'] += 1
            continue
        options, order_status = fix_option_order(options, r['qText'], len(options), log)

        correct = None
        if r['answerKind'] == 'mcq':
            v = r['answerVal']
            if isinstance(v, (int, float)) and 1 <= v <= len(options):
                correct = [int(v) - 1]
        elif r['answerKind'] == 'multi':
            vals = r['answerVal'] or []
            if len(vals) >= 2 and all(1 <= v <= len(options) for v in vals):
                correct = sorted({int(v) - 1 for v in vals})
        if correct is None:
            log['bad_answer'] += 1
            issues.append(f'{pid}: unusable printed answer {r["answerKind"]}={r["answerVal"]}')
            continue
        vlm_answer = t.get('answer')
        if order_status in ('unverifiable', 'suspect') and vlm_answer and 1 <= int(vlm_answer) <= len(options):
            if int(vlm_answer) - 1 != correct[0]:
                log['answer_from_agent_order'] += 1
            correct = [int(vlm_answer) - 1]
        elif vlm_answer and int(vlm_answer) - 1 != correct[0]:
            log['answer_mismatch_pdf_wins'] += 1
            issues.append(f'{pid}: agent said {vlm_answer}, PDF says {correct[0] + 1} (PDF wins)')

        body = (sol.get('body') or '').strip()
        if len(body) < 60:
            log['bad_solution'] += 1
            issues.append(f'{pid}: solution body too short')
            continue

        det = figures.get(pid, {'q': [], 's': []})
        images = figure_images(t.get('questionFigures') or [], [e['file'] for e in det.get('q', [])], year, log, 'q') \
            + figure_images(t.get('solutionFigures') or [], [e['file'] for e in det.get('s', [])], year, log, 's')

        words = set(norm_words(text[:400]))
        ch = _classify(subject, year, words, old, tax, log)

        qtype = 'mcq_single' if r['answerKind'] == 'mcq' else 'mcq_multi'
        final.append(_record(r, subject, ch, year, qtype, text, options,
                             correct, None, None, images, sol, log))

    print(f'records: {len(records)} -> imported: {len(final)}')
    print(dict(log))
    if issues:
        with open(f'{BASE}/issues_{year}_{subject}.txt', 'w') as f:
            f.write('\n'.join(issues))
        print(f'issues logged: {len(issues)} -> {BASE}/issues_{year}_{subject}.txt')

    backup_dir = os.path.join(REPO, 'data/questions')
    with open(os.path.join(backup_dir, f'pyq{year}-{subject}.json'), 'w') as f:
        json.dump(final, f, ensure_ascii=False, indent=1)

    bdir = f'{BASE}/import/{year}/{subject}'
    os.makedirs(bdir, exist_ok=True)
    for i in range(0, len(final), 150):
        with open(os.path.join(bdir, f'batch_{i // 150:03d}.json'), 'w') as f:
            json.dump(final[i:i + 150], f, ensure_ascii=False)
    print(f'batches: {(len(final) + 149) // 150} in {bdir}')


if __name__ == '__main__':
    main()
