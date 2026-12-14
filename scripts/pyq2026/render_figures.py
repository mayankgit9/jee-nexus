#!/usr/bin/env python3
"""
Stage 2: render figure crops at high resolution from inventory.

- Expands each figure bbox to include its own labels (short words near the
  figure) — never body/sentence text.
- Renders the clip at high zoom (target ~1600px longest side, min 3.2x).
- Removes the light-gray diagonal watermark (2024–2026 PDFs).
- Crops white margins, saves WebP (quality 92) into repo public/pyq/<year>/.
- Emits work/figmanifest/<year>.json for the corpus builder + audit sheets.

Manifest record: {pid, file, kind, w, h, page, bbox}
"""
import fitz, json, os, sys, io
from PIL import Image, ImageOps
import numpy as np

PDF_DIR = "/home/z/my-project/upload"
INV_DIR = "/home/z/my-project/work/inventory"
OUT_DIR = "/home/z/my-project/repo/public/pyq"
MAN_DIR = "/home/z/my-project/work/figmanifest"
WATERMARK_YEARS = {2024, 2025, 2026}

MAX_SIDE = 1600
MIN_ZOOM = 3.2


import re as _re
MARKER_SKIP = ("Sol.", "Ans.", "Ans", "Sol", "Sol.")
ANSVAL_SKIP = _re.compile(r"^\[[0-9]{1,4}(?:\.[0-9]+)?\]$|^Bonus$|^NTA$")
QMARK_SKIP = _re.compile(r"^Q\.?\d{1,2}\.?$")
OPTMARK = _re.compile(r"^\(\d\)$")


def group_lines(tokens):
    """Group tokens into text lines by y-centre; return list of dicts with extent."""
    lines = {}
    for t in tokens:
        yc = round((t["y"] + t["y1"]) / 2 / 3.0)
        lines.setdefault(yc, []).append(t)
    out = []
    for _, toks in sorted(lines.items()):
        out.append({"x0": min(t["x"] for t in toks), "x1": max(t["x1"] for t in toks),
                    "toks": toks})
    return out


def expand_for_labels(tokens, bbox, page_w, page_h):
    """Include only label-like words: inside the figure core, or short labels on
    short lines (few tokens) near the figure — never sentences or equations."""
    x0, y0, x1, y1 = bbox
    fig_w = x1 - x0
    bx0, by0, bx1, by1 = x0, y0, x1, y1
    lines = group_lines(tokens)
    for ln in lines:
        ntok = len(ln["toks"])
        lext = ln["x1"] - ln["x0"]
        # sentence / equation line heuristics
        is_sentence = (ntok > 6 or lext > max(160, fig_w * 1.10 + 30))
        for t in ln["toks"]:
            txt = t["t"]
            tx0, ty0, tx1, ty1 = t["x"], t["y"], t["x1"], t["y1"]
            if len(txt) > 24 or (t.get("sp") or t.get("sb")):
                continue
            if txt in MARKER_SKIP or QMARK_SKIP.match(txt) or ANSVAL_SKIP.match(txt):
                continue
            inside_core = (tx0 >= x0 - 10 and tx1 <= x1 + 10 and
                           ty0 >= y0 - 8 and ty1 <= y1 + 8)
            if inside_core:
                bx0 = min(bx0, tx0); by0 = min(by0, ty0)
                bx1 = max(bx1, tx1); by1 = max(by1, ty1)
                continue
            if is_sentence:
                continue
            if len(txt) > 14:
                continue
            above_core = ty1 <= y0 + 2
            # label lines above/below must be short
            if above_core:
                if ntok > 4 or lext > max(90, fig_w * 0.55):
                    continue
            else:
                if ntok > 6 or lext > max(140, fig_w * 0.8):
                    continue
            vov = min(ty1, y1) - max(ty0, y0)
            vdist = max(y0 - ty1, ty0 - y1)
            if vov <= 2 and vdist > 14:
                continue
            if vov > 2:
                hdist = max(x0 - tx1, tx0 - x1)
                if hdist > 34:
                    continue
            else:
                hov = min(tx1, x1) - max(tx0, x0)
                if hov < 6:
                    continue
            bx0 = min(bx0, tx0); by0 = min(by0, ty0)
            bx1 = max(bx1, tx1); by1 = max(by1, ty1)
    bx0 = max(bx0, 40); by0 = max(by0, 62)
    bx1 = min(bx1, page_w - 38); by1 = min(by1, page_h - 34)
    return [bx0, by0, bx1, by1]


def clean_watermark(img):
    a = np.asarray(img).astype(np.int16)
    mn = a.min(axis=2); mx = a.max(axis=2)
    grayish = ((mx - mn) <= 14) & (mn >= 200) & (mn <= 250)
    a[grayish] = 255
    return Image.fromarray(a.astype(np.uint8))


def autocrop_white(img, pad=6, thresh=247):
    a = np.asarray(img.convert("L"))
    mask = a < thresh
    if not mask.any():
        return img
    ys, xs = np.where(mask)
    y0, y1 = ys.min(), ys.max(); x0, x1 = xs.min(), xs.max()
    y0 = max(0, y0 - pad); y1 = min(a.shape[0] - 1, y1 + pad)
    x0 = max(0, x0 - pad); x1 = min(a.shape[1] - 1, x1 + pad)
    return img.crop((x0, y0, x1 + 1, y1 + 1))


def page_has_watermark(page):
    for g in page.get_drawings():
        for key in ("fill", "color"):
            c = g.get(key)
            if c and abs(c[0] - c[1]) < 0.02 and abs(c[1] - c[2]) < 0.02 and 0.84 <= c[0] <= 0.95:
                return True
    return False


def render_figure(doc, fig, tokens_page, year):
    page = doc[fig["page"]]
    pw, ph = page.rect.width, page.rect.height
    bbox = expand_for_labels(tokens_page, fig["bbox"], pw, ph)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    if w < 8 or h < 8:
        return None
    zoom = min(6.0, max(MIN_ZOOM, MAX_SIDE / max(w, h)))
    clip = fitz.Rect(*bbox)
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=clip, alpha=False)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    if year in WATERMARK_YEARS or page_has_watermark(page):
        img = clean_watermark(img)
    else:
        img = clean_watermark(img)  # universal — conservative band only
    img = autocrop_white(img)
    if fig.get("raster"):
        try:
            small = img.convert("L").resize((160, max(1, int(160 * img.height / max(1, img.width)))))
            a = np.asarray(small)
            mask = (a < 150).astype(np.uint8)
            # count 4-connected components (iterative flood fill)
            comps = 0
            visited = np.zeros_like(mask, dtype=bool)
            H, W = mask.shape
            for yy in range(H):
                for xx in range(W):
                    if mask[yy, xx] and not visited[yy, xx]:
                        comps += 1
                        stack = [(yy, xx)]
                        visited[yy, xx] = True
                        while stack:
                            cy, cx = stack.pop()
                            for dy, dx in ((1,0),(-1,0),(0,1),(0,-1)):
                                ny, nx = cy + dy, cx + dx
                                if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not visited[ny, nx]:
                                    visited[ny, nx] = True
                                    stack.append((ny, nx))
                        if comps > 400:
                            break
                if comps > 400:
                    break
            if comps > 140:   # glyph soup → a scanned text wall, not a diagram
                return None
        except Exception:
            pass
    return img


def run_year(year):
    inv = json.load(open(os.path.join(INV_DIR, f"{year}.json")))
    doc = fitz.open(os.path.join(PDF_DIR, f"JEE_Main_{year}_All_Shifts_and_Attempts.pdf"))
    os.makedirs(os.path.join(OUT_DIR, str(year)), exist_ok=True)
    os.makedirs(MAN_DIR, exist_ok=True)
    manifest = []
    # cache page tokens per page
    toks_cache = {}
    import importlib.util
    spec = importlib.util.spec_from_file_location("scan", os.path.join(os.path.dirname(__file__), "scan_inventory.py"))
    scan = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(scan)
    for q in inv["questions"]:
        for fi, fig in enumerate(q["figures"]):
            pno = fig["page"]
            if pno not in toks_cache:
                toks_cache[pno] = [{"t": t["t"], "x": t["x"], "y": t["y"], "x1": t["x1"],
                                    "y1": t["y1"], "sp": t.get("sp"), "sb": t.get("sb")}
                                   for t in []]  # tokens live on question records, not pages
            img = None
            # build page tokens from the PDF again for label expansion
            page = doc[pno]
            pw, ph = page.rect.width, page.rect.height
            ptoks, _ = scan.page_tokens(page)
            ser = [{"t": t.text, "x": t.x0, "y": t.y0, "x1": t.x1, "y1": t.y1,
                    "sp": t.sup, "sb": t.sub} for t in ptoks]
            img = render_figure(doc, fig, ser, year)
            if img is None:
                continue
            kind = fig["kind"]
            suffix = "fq" if kind == "question" else "fs"
            fname = f"{q['pid']}-{suffix}{fi + 1}.webp"
            path = os.path.join(OUT_DIR, str(year), fname)
            img.save(path, "WEBP", quality=92, method=4)
            manifest.append({"pid": q["pid"], "file": f"/pyq/{year}/{fname}",
                             "kind": kind, "w": img.width, "h": img.height,
                             "page": pno, "bbox": fig["bbox"], "raster": fig.get("raster", False)})
    doc.close()
    with open(os.path.join(MAN_DIR, f"{year}.json"), "w") as f:
        json.dump(manifest, f, ensure_ascii=False)
    print(f"{year}: rendered {len(manifest)} figures")


if __name__ == "__main__":
    for y in [int(a) for a in sys.argv[1:]] or []:
        run_year(y)
