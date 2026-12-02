#!/usr/bin/env python3
"""Build final import batches from locate + transcribe + figures outputs.

Merges:
  - locate (ids, metadata, printed answers)
  - transcribe/<pid>.json (clean question/options/solution from VLM)
  - figures manifest (detector crops) + VLM figure bboxes (fallback crops)

Validation mirrors the server-side import rules; anything failing is logged
and skipped. Writes:
  - data/questions/pyq<YY>-careerpoint-<subject>.json (repo backup, full data)
  - import batches of <=150 for the live admin API
"""
import fitz
import io
import json
import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import (KEYWORDS, SUBJECT_DEFAULT, load_taxonomy, classify_keywords,
                   classify_fuzzy, norm_words)

BASE = '/home/z/my-project/pyq_out/clean'
REPO = '/home/z/my-project/jee-nexus'
SUBJ_CODE = {'physics': 'P', 'chemistry': 'C', 'mathematics': 'M'}
MONTH_NUM = {}


def _norm_opt(s):
    return re.sub(r'[^a-z0-9]', '', s.lower())


def _opt_sim(a, b):
    from difflib import SequenceMatcher
    na, nb = _norm_opt(a), _norm_opt(b)
    if not na or not nb:
        return 0.0
    return SequenceMatcher(None, na, nb).ratio()


def fix_option_order(vlm_options, raw_text, pid, log):
    """Guarantee the option ORDER matches the printed paper: the printed
    answer key refers to the printed order. Compare the VLM options with the
    options extractable from the PDF text layer; remap when shuffled.
    Returns (options, order_status) where status is one of
    ok | remapped | unverifiable | suspect."""
    from build import extract_options
    try:
        raw = extract_options(raw_text, len(vlm_options))
    except Exception:
        raw = None
    if not raw or len(raw) != len(vlm_options):
        log['order_unverifiable'] += 1
        return vlm_options, 'unverifiable'
    n = len(raw)
    # positional agreement
    hits = sum(1 for i in range(n) if _opt_sim(vlm_options[i], raw[i]) > 0.55)
    if hits >= max(1, n - 1):
        log['order_ok'] += 1
        return vlm_options, 'ok'
    # try a bijective remap (VLM kept texts but changed order)
    mapping = {}
    for i in range(n):
        best_j, best_s = None, 0.0
        for j in range(n):
            if j in mapping.values():
                continue
            s = _opt_sim(vlm_options[i], raw[j])
            if s > best_s:
                best_s, best_j = s, j
        if best_j is not None and best_s > 0.5:
            mapping[i] = best_j
    if len(mapping) == n and len(set(mapping.values())) == n:
        fixed = [None] * n
        for i, j in mapping.items():
            fixed[j] = vlm_options[i]
        if all(x is not None for x in fixed):
            log['order_remapped'] += 1
            return fixed, 'remapped'
    log['order_suspect'] += 1
    return vlm_options, 'suspect'


def bbox_pct_to_page_abs(bbox, base_rects):
    """Map a VLM bbox [l%, t%, r%, b%] of the MERGED scan (vertical stack of
    base_rects, rendered at equal zoom) to absolute PDF coords of the page
    segment containing the box centre. Returns (page_idx, [x0,y0,x1,y1])."""
    l, t, r, b = bbox
    # pixel geometry of the merged stack (any consistent zoom works)
    zoom = 1.0
    segs = []  # (y_start_px, height_px, rect)
    y = 0.0
    for rect in base_rects:
        h = (rect[4] - rect[3]) * zoom
        if h <= 0:
            continue
        segs.append((y, h, rect))
        y += h
    total = max(y, 1e-6)
    cy = (t + b) / 2 / 100 * total
    cx = (l + r) / 2 / 100
    picked = None
    picked_seg = None
    for (ys, hs, rect) in segs:
        if ys <= cy <= ys + hs:
            picked = rect
            picked_seg = (ys, hs)
            break
    if picked is None:
        if not segs:
            return None
        ys, hs, picked = segs[-1]
        picked_seg = (ys, hs)
    p, bx0, by0, bx1, by1 = picked
    h = by1 - by0
    # vertical position inside the segment
    if len(segs) == 1:
        fy0, fy1 = t / 100, b / 100
    else:
        (ys, hs) = picked_seg
        fy0 = max(0.0, (t / 100 * total - ys) / hs)
        fy1 = min(1.0, (b / 100 * total - ys) / hs)
        if fy1 <= fy0:
            fy0, fy1 = 0.4, 0.6
    return p, [bx0 + (l / 100) * (bx1 - bx0), by0 + fy0 * h,
               bx0 + (r / 100) * (bx1 - bx0), by0 + fy1 * h]


def render_bbox_crop(doc, bbox, base_rects, pad_frac=0.05, zoom=3.0, quality=86):
    """VLM bbox (% of merged scan) -> webp crop bytes from the right page."""
    if not bbox or not base_rects:
        return None
    l, t, r, b = bbox
    if not (0 <= l < r <= 100.0001 and 0 <= t < b <= 100.0001):
        return None
    mapped = bbox_pct_to_page_abs(bbox, base_rects)
    if not mapped:
        return None
    p, (ax0, ay0, ax1, ay1) = mapped
    page = doc[p]
    # pad and clip to the containing rect
    _, bx0, by0, bx1, by1 = base_rects[0]
    for (pp, x0, y0, x1, y1) in base_rects:
        if pp == p:
            bx0, by0, bx1, by1 = x0, y0, x1, y1
            break
    pw, ph = (ax1 - ax0) * pad_frac, (ay1 - ay0) * pad_frac
    clip = fitz.Rect(ax0 - pw, ay0 - ph, ax1 + pw, ay1 + ph) & fitz.Rect(bx0, by0, bx1, by1) & page.rect
    if clip.is_empty or clip.width < 14 or clip.height < 12:
        return None
    pix = page.get_pixmap(clip=clip, matrix=fitz.Matrix(zoom, zoom), alpha=False)
    from PIL import Image
    img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    buf = io.BytesIO()
    img.save(buf, 'WEBP', quality=quality, method=4)
    return buf.getvalue()


def pct_bbox_to_abs(bbox, base_rects):
    """Same mapping but returns plain [x0,y0,x1,y1] for IoU matching."""
    m = bbox_pct_to_page_abs(bbox, base_rects)
    return m[1] if m else [0, 0, 1, 1]


def bbox_iou(a, b):
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    ix0, iy0 = max(ax0, bx0), max(ay0, by0)
    ix1, iy1 = min(ax1, bx1), min(ay1, by1)
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    a_area = max(1e-6, (ax1 - ax0) * (ay1 - ay0))
    b_area = max(1e-6, (bx1 - bx0) * (by1 - by0))
    return inter / (a_area + b_area - inter)


def main():
    year = int(sys.argv[1])
    subject = sys.argv[2]
    pdf_path = sys.argv[3]
    yy = year % 100

    locate = f'{BASE}/locate_{year}.jsonl'
    tdir = f'{BASE}/transcribe/{year}/{subject}'
    figpath = f'{BASE}/figures_{year}_{subject}.json'
    img_dir = f'{REPO}/public/pyq/{year}'
    os.makedirs(img_dir, exist_ok=True)
    figures = json.load(open(figpath)) if os.path.exists(figpath) else {}

    doc = fitz.open(pdf_path)
    records = [json.loads(l) for l in open(locate) if json.loads(l)['subjectKey'] == subject]

    tax = load_taxonomy()
    old = []  # fuzzy corpus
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
        vlm_answer = t.get('answer')
        sol = t.get('solution') or {}

        # ---- question text validation (common to both kinds)
        if len(text) < 15:
            log['bad_text'] += 1
            issues.append(f'{pid}: question text too short')
            continue

        # ---- NUMERICAL (Section-B integer type): no options, printed value wins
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
                        issues.append(f'{pid}: VLM num {vlm_num}, PDF {num_ans} (PDF wins)')
                except (TypeError, ValueError):
                    pass
            body = (sol.get('body') or '').strip()
            if len(body) < 60:
                log['bad_solution'] += 1
                issues.append(f'{pid}: solution body too short')
                continue
            formulas = [f for f in (sol.get('formulas') or []) if isinstance(f, str) and f.strip()]
            images = _figure_images(r, t, figures, year, img_dir, doc, log, pid)
            words = set(norm_words(text[:400]))
            ch = _classify(subject, year, words, old, tax, log)
            tol = 0.01 if num_ans != int(num_ans) else 0
            final.append(_record(r, subject, ch, year, 'numerical', text, [], None,
                                 num_ans, tol, images, sol, log))
            continue

        options = t.get('options') or []
        # VLM sometimes echoes the printed (1)/(2) markers into the text
        options = [re.sub(r'^\s*\(\s*[1-6A-D]\s*\)\s*', '', o).strip() for o in options] if options else []
        options = [re.sub(r'^\s*[1-6]\s*[.)]\s+', '', o).strip() for o in options] if options else []
        if len(options) < 2 or any((not isinstance(o, str)) or (not o.strip()) or len(o) > 160 for o in options):
            log['bad_options'] += 1
            issues.append(f'{pid}: invalid options {options[:2]}')
            continue
        if len(options) > 6:
            log['bad_options'] += 1
            continue
        # option ORDER must match the printed paper (the printed answer key
        # refers to it) — remap when the VLM shuffled the order
        options, order_status = fix_option_order(options, r['qText'], pid, log)

        # ---- answer: printed (PDF) is authoritative WHEN the option order is
        # verified to match the paper; otherwise the VLM's own answer is the
        # only index self-consistent with the (unverified) option order.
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
        if order_status in ('unverifiable', 'suspect') and vlm_answer and 1 <= int(vlm_answer) <= len(options):
            if int(vlm_answer) - 1 != correct[0]:
                log['answer_from_vlm_order'] += 1
            correct = [int(vlm_answer) - 1]
        elif vlm_answer and int(vlm_answer) - 1 != correct[0]:
            log['answer_mismatch_pdf_wins'] += 1
            issues.append(f'{pid}: VLM said {vlm_answer}, PDF says {correct[0] + 1} (PDF wins)')

        # ---- solution validation
        body = (sol.get('body') or '').strip()
        if len(body) < 60:
            log['bad_solution'] += 1
            issues.append(f'{pid}: solution body too short')
            continue
        formulas = [f for f in (sol.get('formulas') or []) if isinstance(f, str) and f.strip()]

        # ---- figures: detector crops cross-checked against VLM report
        images = []
        det = figures.get(pid, {'q': [], 's': []})
        for part, key, vlm_figs, base_rects in (
            ('q', 'question', t.get('questionFigures') or [], r['qRects']),
            ('s', 'solution', t.get('solutionFigures') or [], r['sRects']),
        ):
            det_entries = det.get(part, [])
            vlm_n = len(vlm_figs)
            if vlm_n == 0:
                if det_entries:
                    log[f'fig_dropped_junk_{part}'] += len(det_entries)
                continue
            base_rects_q = r['qRects']
            base_rects_s = r['sRects']
            base_rects = base_rects_q if key == 'question' else base_rects_s
            # perfect count match -> trust detector crops (geometrically exact)
            if len(det_entries) == vlm_n:
                for vf, de in zip(vlm_figs, det_entries):
                    images.append({
                        'url': f'/pyq/{year}/{de["file"]}',
                        'altText': (vf.get('description') or 'Exam figure from the original paper')[:180],
                        'kind': key,
                        'isOriginalExamImage': True,
                    })
                continue
            # mismatch: IoU-match VLM bboxes with detector crops
            det_boxes = [de['box'] for de in det_entries]
            used = set()
            for vf in vlm_figs:
                bbox = vf.get('bbox')
                desc = (vf.get('description') or 'Exam figure from the original paper')[:180]
                matched = False
                if bbox and base_rects:
                    absb = pct_bbox_to_abs(bbox, base_rects)
                    best_iou, best_j = 0.0, None
                    for j, db in enumerate(det_boxes):
                        if j in used:
                            continue
                        iou = bbox_iou(absb, db)
                        if iou > best_iou:
                            best_iou, best_j = iou, j
                    if best_j is not None and best_iou > 0.2:
                        used.add(best_j)
                        images.append({
                            'url': f'/pyq/{year}/{det_entries[best_j]["file"]}',
                            'altText': desc,
                            'kind': key,
                            'isOriginalExamImage': True,
                        })
                        matched = True
                if not matched:
                    # first unmatched detector crop, else render the VLM bbox
                    for j in range(len(det_entries)):
                        if j not in used:
                            used.add(j)
                            images.append({
                                'url': f'/pyq/{year}/{det_entries[j]["file"]}',
                                'altText': desc,
                                'kind': key,
                                'isOriginalExamImage': True,
                            })
                            matched = True
                            break
                if not matched and bbox and base_rects:
                    data = render_bbox_crop(doc, bbox, base_rects)
                    if data:
                        fn = f'{pid}-f{part}{len(images) + 1}v.webp'
                        with open(os.path.join(img_dir, fn), 'wb') as f:
                            f.write(data)
                        images.append({
                            'url': f'/pyq/{year}/{fn}',
                            'altText': desc,
                            'kind': key,
                            'isOriginalExamImage': True,
                        })
            if len(det_entries) > vlm_n:
                log[f'fig_dropped_extra_{part}'] += len(det_entries) - vlm_n

        # ---- chapter classification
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

    # repo backup (full clean corpus)
    backup_dir = os.path.join(REPO, 'data/questions')
    with open(os.path.join(backup_dir, f'pyq{yy}-careerpoint-{subject}.json'), 'w') as f:
        json.dump(final, f, ensure_ascii=False, indent=1)

    # import batches
    bdir = f'{BASE}/import/{year}/{subject}'
    os.makedirs(bdir, exist_ok=True)
    for i in range(0, len(final), 150):
        with open(os.path.join(bdir, f'batch_{i // 150:03d}.json'), 'w') as f:
            json.dump(final[i:i + 150], f, ensure_ascii=False)
    print(f'batches: {(len(final) + 149) // 150} in {bdir}')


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


def _figure_images(r, t, figures, year, img_dir, doc, log, pid):
    """Detector crops cross-checked against the VLM figure report."""
    images = []
    det = figures.get(pid, {'q': [], 's': []})
    for part, key, vlm_figs, base_rects in (
        ('q', 'question', t.get('questionFigures') or [], r['qRects']),
        ('s', 'solution', t.get('solutionFigures') or [], r['sRects']),
    ):
        det_entries = det.get(part, [])
        vlm_n = len(vlm_figs)
        if vlm_n == 0:
            if det_entries:
                log[f'fig_dropped_junk_{part}'] += len(det_entries)
            continue
        if len(det_entries) == vlm_n:
            for vf, de in zip(vlm_figs, det_entries):
                images.append({
                    'url': f'/pyq/{year}/{de["file"]}',
                    'altText': (vf.get('description') or 'Exam figure from the original paper')[:180],
                    'kind': key,
                    'isOriginalExamImage': True,
                })
            continue
        det_boxes = [de['box'] for de in det_entries]
        used = set()
        for vf in vlm_figs:
            bbox = vf.get('bbox')
            desc = (vf.get('description') or 'Exam figure from the original paper')[:180]
            matched = False
            if bbox and base_rects:
                absb = pct_bbox_to_abs(bbox, base_rects)
                best_iou, best_j = 0.0, None
                for j, db in enumerate(det_boxes):
                    if j in used:
                        continue
                    iou = bbox_iou(absb, db)
                    if iou > best_iou:
                        best_iou, best_j = iou, j
                if best_j is not None and best_iou > 0.2:
                    used.add(best_j)
                    images.append({
                        'url': f'/pyq/{year}/{det_entries[best_j]["file"]}',
                        'altText': desc,
                        'kind': key,
                        'isOriginalExamImage': True,
                    })
                    matched = True
            if not matched:
                for j in range(len(det_entries)):
                    if j not in used:
                        used.add(j)
                        images.append({
                            'url': f'/pyq/{year}/{det_entries[j]["file"]}',
                            'altText': desc,
                            'kind': key,
                            'isOriginalExamImage': True,
                        })
                        matched = True
                        break
            if not matched and bbox and base_rects:
                data = render_bbox_crop(doc, bbox, base_rects)
                if data:
                    fn = f'{pid}-f{part}{len(images) + 1}v.webp'
                    with open(os.path.join(img_dir, fn), 'wb') as f:
                        f.write(data)
                    images.append({
                        'url': f'/pyq/{year}/{fn}',
                        'altText': desc,
                        'kind': key,
                        'isOriginalExamImage': True,
                    })
        if len(det_entries) > vlm_n:
            log[f'fig_dropped_extra_{part}'] += len(det_entries) - vlm_n
    return images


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


if __name__ == '__main__':
    main()
