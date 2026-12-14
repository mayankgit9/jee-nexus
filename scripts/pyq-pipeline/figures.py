#!/usr/bin/env python3
"""Diagram-only crop extraction from official PYQ PDFs.

For each located question/solution block:
  - collect vector drawings + raster images inside the block's page rects
  - separate "rules" (thin axis-aligned lines = fraction bars, sqrt overbars,
    underlines) from real ink (curves, slanted lines, rects, rasters)
  - cluster real ink into figure regions; rules may attach to a nearby figure
    (axis lines of graphs) but never seed a cluster; rules near text are math
  - drop text-dominated regions (math, matrices)
  - snap short text labels into the region, render a tight clean webp crop

Only diagram images are produced — never whole-question scans.

Usage: python3 figures.py <locate.jsonl> <pdf> <year> [--subject physics]
"""
import fitz
import re
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import detect_watermark_tiles, _is_watermark, norm_line

HEADER_Y = 55.0
FOOTER_Y = 703.0
LABEL_MAX_W = 150.0
CLUSTER_GAP = 10.0
MARGIN = 14.0
TEXT_COVER_MAX = 0.55


def all_text_lines(page):
    """Text lines (any width) with bboxes — used for math-rule tests."""
    out = []
    d = page.get_text('dict')
    for b in d['blocks']:
        if b.get('type') != 0:
            continue
        for l in b.get('lines', []):
            txt = ''.join(s.get('text', '') for s in l.get('spans', []))
            out.append((fitz.Rect(l['bbox']), norm_line(txt)))
    return out


def item_kind(it):
    """('l', p1, p2) -> 'rule' | 'slant' ; others -> 'ink'."""
    if it[0] == 'l':
        p1, p2 = it[1], it[2]
        if abs(p1.x - p2.x) < 0.5 or abs(p1.y - p2.y) < 0.5:
            return 'rule'
        return 'slant'
    return 'ink'


def collect_ink(page, qrect, wm_centers, text_lines):
    """Split vector drawings inside the question region into ink / rule entries.

    NOTE: raster blocks are deliberately IGNORED. In these official NTA PDFs
    every text/math run also exists as an image twin band, so raster blocks
    are text/math, not figures — genuine exam figures are vector drawings.
    """
    inks, rules = [], []
    for d in page.get_drawings():
        r = fitz.Rect(d['rect'])
        if r.width > 500 and r.height > 600:
            continue  # page frame
        if r.y1 <= HEADER_Y or r.y0 >= FOOTER_Y:
            continue
        inter = r & qrect
        if inter.is_empty:
            continue
        own = inter.get_area() / max(1.0, r.get_area())
        mid = fitz.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
        if own < 0.35 and not (qrect & r).contains(mid):
            continue
        kinds = [item_kind(it) for it in d['items']]
        n_items = len(d['items'])
        if kinds and all(k == 'rule' for k in kinds):
            rules.append({'rect': r, 'items': n_items})
        else:
            inks.append({'rect': r, 'items': n_items, 'has_ink': True})
    return inks, rules


def find_tables(page, qrect):
    """Ruled data tables: >=3 stacked horizontal rules sharing an x-range,
    bound by >=2 vertical rules.  Returns grid boxes (page coords)."""
    hs, vs = [], []
    for dr in page.get_drawings():
        r = fitz.Rect(dr['rect'])
        inter = r & qrect
        if inter.is_empty:
            continue
        for it in dr['items']:
            if it[0] != 'l':
                continue
            p1, p2 = it[1], it[2]
            if abs(p1.y - p2.y) < 0.8 and abs(p1.x - p2.x) > 12:
                if qrect.x0 - 4 <= (p1.x + p2.x) / 2 <= qrect.x1 + 4:
                    hs.append((min(p1.x, p2.x), max(p1.x, p2.x), (p1.y + p2.y) / 2))
            if abs(p1.x - p2.x) < 0.8 and abs(p1.y - p2.y) > 6:
                if qrect.y0 - 4 <= (p1.y + p2.y) / 2 <= qrect.y1 + 4:
                    vs.append((min(p1.y, p2.y), max(p1.y, p2.y), (p1.x + p2.x) / 2))
    if len(hs) < 3 or len(vs) < 2:
        return []
    # stack horizontal rules by x-overlap
    hs.sort(key=lambda h: h[2])
    boxes = []
    used = [False] * len(hs)
    for i, h in enumerate(hs):
        if used[i]:
            continue
        grp = [h]
        used[i] = True
        for j in range(i + 1, len(hs)):
            if used[j]:
                continue
            g = hs[j]
            ov = min(grp[-1][1], g[1]) - max(grp[-1][0], g[0])
            if ov > 0.6 * min(grp[-1][1] - grp[-1][0], g[1] - g[0]):
                grp.append(g)
                used[j] = True
        ys = [g[2] for g in grp]
        if len(grp) < 3:
            continue
        x0 = min(g[0] for g in grp); x1 = max(g[1] for g in grp)
        y0, y1 = min(ys), max(ys)
        if y1 - y0 < 14 or x1 - x0 < 40:
            continue
        vcount = 0
        for v in vs:
            if x0 - 2 <= v[2] <= x1 + 2 and v[0] <= y0 + 6 and v[1] >= y1 - 6:
                vcount += 1
        if vcount < 2:
            continue
        box = fitz.Rect(x0 - 3, y0 - 10, x1 + 3, y1 + 10) & (qrect + (2, 2, -2, -2))
        if not box.is_empty and box.width >= 40 and box.height >= 14:
            boxes.append(box)
    return boxes


def cluster(inks):
    n = len(inks)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    exp = [fitz.Rect(i['rect']) + (-CLUSTER_GAP, -CLUSTER_GAP, CLUSTER_GAP, CLUSTER_GAP) for i in inks]
    for i in range(n):
        for j in range(i + 1, n):
            if exp[i].intersects(exp[j]):
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[ri] = rj
    groups = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    return list(groups.values())


def rule_near_text(rule, text_lines):
    """A thin rule sitting against text on either side = math notation."""
    r = rule['rect']
    for t, txt in text_lines:
        if t.y1 <= r.y0 + 14 and t.y1 >= r.y0 - 4 and r.x0 < t.x1 and r.x1 > t.x0:
            ov = min(r.x1, t.x1) - max(r.x0, t.x0)
            if ov > 0.4 * max(1.0, r.width):
                return True
        if t.y0 >= r.y1 - 14 and t.y0 <= r.y1 + 4 and r.x0 < t.x1 and r.x1 > t.x0:
            ov = min(r.x1, t.x1) - max(r.x0, t.x0)
            if ov > 0.4 * max(1.0, r.width):
                return True
    return False


def attach_rules(groups, inks, rules, text_lines):
    """Rules join an existing ink cluster when they touch it (axes, borders)."""
    out = [set(g) for g in groups]
    boxes = [fitz.Rect(min(inks[i]['rect'].x0 for i in g),
                       min(inks[i]['rect'].y0 for i in g),
                       max(inks[i]['rect'].x1 for i in g),
                       max(inks[i]['rect'].y1 for i in g)) for g in out]
    for rule in rules:
        if rule_near_text(rule, text_lines):
            continue
        r = fitz.Rect(rule['rect']) + (-4, -4, 4, 4)
        hit = None
        for bi, bx in enumerate(boxes):
            if bx.intersects(r):
                hit = bi
                break
        if hit is not None:
            out[hit].add(('rule', id(rule)))
            boxes[hit] |= rule['rect']
    return out


def qualify(cluster_items, inks, page, text_lines):
    """A real figure: has non-rule ink, not text-dominated, big enough."""
    idxs = [i for i in cluster_items if not isinstance(i, tuple)]
    if not idxs:
        return None
    box = fitz.Rect(min(inks[i]['rect'].x0 for i in idxs),
                    min(inks[i]['rect'].y0 for i in idxs),
                    max(inks[i]['rect'].x1 for i in idxs),
                    max(inks[i]['rect'].y1 for i in idxs))
    if box.width < 18 or box.height < 14:
        return None
    # thin horizontal strip = overbar / underline / fraction assembly
    if box.height < 22 and box.width > 1.4 * box.height:
        return None
    # radical signs & brackets: ink hugs the border, nothing crosses the middle
    cx = fitz.Rect(box.x0 + box.width * 0.28, box.y0 + box.height * 0.28,
                   box.x1 - box.width * 0.28, box.y1 - box.height * 0.28)
    if not cx.is_empty:
        center_hit = False
        for i in idxs:
            if not (inks[i]['rect'] & cx).is_empty:
                center_hit = True
                break
        if not center_hit and box.height < 60:
            return None
    n_items = sum(inks[i]['items'] for i in idxs)
    # text coverage: lines mostly filling the box => math fragment, not figure
    area = max(1.0, box.get_area())
    cover = 0.0
    for t, txt in text_lines:
        if not txt:
            continue
        inter = t & box
        if not inter.is_empty:
            cover += inter.get_area()
    if cover / area > TEXT_COVER_MAX:
        return None
    # small box with real text inside = inline math, not a diagram
    if box.height < 34 and cover / area > 0.22:
        return None
    if n_items < 2 and not any(inks[i].get('raster') for i in idxs):
        # lone small ink: skip (stray accent)
        if box.width < 30 and box.height < 20:
            return None
    return box


def region_box(box, page, qrect):
    out = fitz.Rect(box) + (-MARGIN, -MARGIN, MARGIN, MARGIN)
    # growth cap: labels may extend the box, but never beyond 1.7x the ink box
    cap = fitz.Rect(box) + (-box.width * 0.7 - 6, -box.height * 0.7 - 6,
                            box.width * 0.7 + 6, box.height * 0.7 + 6)
    labels = []
    opt_rows = []
    opt_re = re.compile(r'^\s*(\(\s*[1-6A-D]\s*\)\s*\S|[1-6]\s*[.)]\s+\S)')
    opt_any = re.compile(r'\(\s*[1-4]\s*\)')
    ans_re = re.compile(r'^\s*Ans\b|^\s*\[\s*[1-9A-D]\s*\]', re.I)
    d = page.get_text('dict')
    for b in d['blocks']:
        if b.get('type') != 0:
            continue
        for l in b.get('lines', []):
            txt = ''.join(s.get('text', '') for s in l.get('spans', []))
            r = fitz.Rect(l['bbox'])
            if HEADER_Y < r.y0 and r.y1 < FOOTER_Y and r.width <= LABEL_MAX_W and r.height <= 14:
                if ans_re.match(txt):   # printed answer row — NEVER snapped in
                    continue
                if opt_re.match(txt) or opt_any.search(txt):
                    opt_rows.append(r)  # option row / fragment
                    continue
                labels.append((r, norm_line(txt)))
    # fragments of a split option row share its visual band — drop them too
    labels = [(r, t) for (r, t) in labels
              if not any(abs((r.y0 + r.y1) / 2 - (o.y0 + o.y1) / 2) < 3.5
                         and r.x1 >= o.x0 - 60 and r.x0 <= o.x1 + 60
                         for o in opt_rows)]
    for _ in range(3):
        grew = False
        for lr, txt in labels:
            if not txt:
                continue
            c = fitz.Point((lr.x0 + lr.x1) / 2, (lr.y0 + lr.y1) / 2)
            near = out.contains(c) or (
                min(abs(lr.x0 - out.x1), abs(out.x0 - lr.x1)) < 14
                and lr.y1 > out.y0 - 6 and lr.y0 < out.y1 + 6)
            if near and not (cap & lr).is_empty:
                nb = out | lr
                nb = nb & cap
                if nb != out and not nb.is_empty:
                    out = nb
                    grew = True
        if not grew:
            break
    # never include sliver-clipped text rows at the box boundary (option rows
    # starting a few pt below the figure get top-half glyphs into the crop)
    for b in d['blocks']:
        if b.get('type') != 0:
            continue
        for l in b.get('lines', []):
            dirv = l.get('dir', (1, 0))
            if dirv != (1, 0):
                continue  # rotated text = figure label, never trim it
            r = fitz.Rect(l['bbox'])
            if not (HEADER_Y < r.y0 and r.y1 < FOOTER_Y):
                continue
            inter = r & out
            if inter.is_empty or r.height < 6:
                continue
            if inter.height < 0.75 * r.height:
                if r.y0 >= out.y1 - 20 and r.y1 > out.y1:
                    out.y1 = r.y0 - 1.5
                elif r.y1 <= out.y0 + 20 and r.y0 < out.y0:
                    out.y0 = r.y1 + 1.5
            if inter.width < 0.75 * r.width:
                if r.x0 >= out.x1 - 20 and r.x1 > out.x1:
                    out.x1 = r.x0 - 1.5
                elif r.x1 <= out.x0 + 20 and r.x0 < out.x0:
                    out.x0 = r.x1 + 1.5
    out = out & (qrect + (-2, -2, 2, 2))
    if out.is_empty or out.width < 16 or out.height < 12:
        return None
    return out


def render(page, box, zoom=3.0, quality=86):
    clip = fitz.Rect(box) & page.rect
    if clip.is_empty or clip.width < 8 or clip.height < 8:
        return None
    pix = page.get_pixmap(clip=clip, matrix=fitz.Matrix(zoom, zoom), alpha=False)
    from PIL import Image
    img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    buf = io.BytesIO()
    img.save(buf, 'WEBP', quality=quality, method=4)
    return buf.getvalue()


def main():
    locate_path, pdf_path = sys.argv[1], sys.argv[2]
    year = int(sys.argv[3])
    subject = None
    if '--subject' in sys.argv:
        subject = sys.argv[sys.argv.index('--subject') + 1]
    outdir = f'/home/z/my-project/jee-nexus/public/pyq/{year}'
    os.makedirs(outdir, exist_ok=True)

    doc = fitz.open(pdf_path)
    wm = detect_watermark_tiles(doc)
    records = [json.loads(l) for l in open(locate_path)]
    if subject:
        records = [r for r in records if r['subjectKey'] == subject]

    manifest = {}
    nfig = 0
    for r in records:
        entry = {'q': [], 's': []}
        for part, key in (('qRects', 'q'), ('sRects', 's')):
            boxes = []
            for (p, x0, y0, x1, y1) in r[part]:
                page = doc[p]
                qrect = fitz.Rect(x0, y0, x1, y1)
                text_lines = all_text_lines(page)
                inks, rules = collect_ink(page, qrect, wm, text_lines)
                if not inks:
                    continue
                groups = cluster(inks)
                groups = attach_rules(groups, inks, rules, text_lines)
                for g in groups:
                    box = qualify(g, inks, page, text_lines)
                    if box:
                        rb = region_box(box, page, qrect)
                        if rb:
                            boxes.append((p, rb))
                for tbox in find_tables(page, qrect):
                    if not any((tbox & fitz.Rect(b[1])).get_area() > 0.4 * tbox.get_area()
                               for b in boxes):
                        boxes.append((p, tbox + (-1, -1, 1, 1)))
            for n, (p, box) in enumerate(boxes):
                data = render(doc[p], box)
                if not data:
                    continue
                fn = f"{r['publicId']}-f{key}{n + 1}.webp"
                with open(os.path.join(outdir, fn), 'wb') as f:
                    f.write(data)
                entry[key].append({'file': fn, 'box': [round(v, 1) for v in box], 'page': p})
                nfig += 1
        if entry['q'] or entry['s']:
            manifest[r['publicId']] = entry

    out_json = f'/home/z/my-project/work/figures/figures_{year}' + (f'_{subject}' if subject else '') + '.json'
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, 'w') as f:
        json.dump(manifest, f, indent=0)
    print(f'records: {len(records)} | with figures: {len(manifest)} | figure crops: {nfig}')


if __name__ == '__main__':
    main()
