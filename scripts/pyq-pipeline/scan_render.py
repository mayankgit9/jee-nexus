#!/usr/bin/env python3
"""Render per-question and per-solution block scans from locate rects.

Each part (question / solution) is rendered as ONE image: all its page rects
stacked vertically in order (so every record has exactly q1 + s1 images).
These scans are the VLM input (never shown on the website).
"""
import fitz
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def render_merged(doc, rects, zoom=2.2):
    """Vertical stack of all page rects for a block -> one webp."""
    from PIL import Image
    imgs = []
    for (p, x0, y0, x1, y1) in rects:
        page = doc[p]
        clip = fitz.Rect(x0, y0, x1, y1) & page.rect
        if clip.is_empty or clip.height < 5:
            continue
        pix = page.get_pixmap(clip=clip, matrix=fitz.Matrix(zoom, zoom), alpha=False)
        imgs.append(Image.frombytes('RGB', (pix.width, pix.height), pix.samples))
    if not imgs:
        return None
    w = max(im.width for im in imgs)
    h = sum(im.height for im in imgs)
    canvas = Image.new('RGB', (w, h), 'white')
    y = 0
    for im in imgs:
        canvas.paste(im, (0, y))
        y += im.height
    buf = io.BytesIO()
    canvas.save(buf, 'WEBP', quality=80, method=4)
    return buf.getvalue()


def main():
    locate_path = sys.argv[1]
    pdf_path = sys.argv[2]
    year = sys.argv[3]
    subject = sys.argv[4]
    outdir = f'/home/z/my-project/pyq_out/clean/scans/{year}/{subject}'
    os.makedirs(outdir, exist_ok=True)
    doc = fitz.open(pdf_path)
    n = 0
    for line in open(locate_path):
        r = json.loads(line)
        if r['subjectKey'] != subject:
            continue
        for part, key in (('qRects', 'q'), ('sRects', 's')):
            pth = f"{outdir}/{r['publicId']}-{key}1.webp"
            if os.path.exists(pth):
                continue
            data = render_merged(doc, r[part])
            if data:
                with open(pth, 'wb') as f:
                    f.write(data)
                n += 1
    print(f'rendered {n} merged scans -> {outdir}')


if __name__ == '__main__':
    main()
