#!/usr/bin/env python3
"""Pull the full image inventory (id, url, pid, kind, hidden, status).

Resumable: saves every 10 pages to pyq_out/clean/image_inventory.json.
GET /api/admin/images?filter=all&page=N (24/page, 169 pages).
Usage: python3 pull_image_inventory.py [start_page] [end_page]
"""
import json
import sys
import time

sys.path.insert(0, '/home/z/my-project/jee-nexus/scripts/pyq-pipeline')
import upload  # noqa: E402

OUT = '/home/z/my-project/pyq_out/clean/image_inventory.json'


def main():
    start = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    end = int(sys.argv[2]) if len(sys.argv) > 2 else 999
    c = upload.load_cookie()
    inv = {}
    try:
        inv = {r['url']: r for r in json.load(open(OUT))}
        print(f'resumed with {len(inv)} rows', flush=True)
    except FileNotFoundError:
        pass
    page = start
    while page <= end:
        st, d = upload.req(f'/api/admin/images?filter=all&page={page}', cookie=c, tries=4)
        if st != 200:
            print(f'page {page}: ERR {st} — stopping (resume from here)', flush=True)
            sys.exit(1)
        rows = d.get('rows', [])
        if not rows:
            print('end of queue', flush=True)
            break
        for r in rows:
            inv[r['url']] = {'id': r['id'], 'url': r['url'], 'pid': r.get('publicId'),
                             'kind': r.get('kind'), 'hidden': r.get('hidden'), 'status': r.get('status')}
        if page % 10 == 0:
            json.dump(list(inv.values()), open(OUT, 'w'))
            print(f'page {page}: saved {len(inv)} rows', flush=True)
        if page * 24 >= d.get('total', 0):
            break
        page += 1
        time.sleep(1.6)
    json.dump(list(inv.values()), open(OUT, 'w'))
    print(f'FINAL: {len(inv)} image rows', flush=True)


if __name__ == '__main__':
    main()
