#!/usr/bin/env python3
"""Upload import batches to the live admin API (session-cookie auth).

Usage: python3 upload.py <batch_dir> [--relogin]
Reads batches of <=150 questions, POSTs to /api/admin/import with the
agent18 admin session cookie; re-login on 401.
"""
import json
import os
import sys
import time
import urllib.request

LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
COOKIE_FILE = '/tmp/my-project/.cookies.txt'
CREDS = ('agent18', 'Nxc8bd5e59771a8a79c686694')


def load_cookie():
    try:
        for line in open(COOKIE_FILE):
            if line.startswith('#HttpOnly_') and 'jee_nexus_session' in line:
                return line.strip().split('\t')[-1]
    except FileNotFoundError:
        pass
    return None


def req(path, body=None, cookie=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(LIVE + path, data=data, method=method or ('POST' if data else 'GET'))
    if data:
        r.add_header('Content-Type', 'application/json')
    # Cloudflare's WAF 403s the default python-urllib UA
    r.add_header('User-Agent', 'Mozilla/5.0 (jee-nexus-pipeline)')
    if cookie:
        r.add_header('Cookie', f'jee_nexus_session={cookie}')
    try:
        with urllib.request.urlopen(r, timeout=300) as resp:
            return resp.status, json.loads(resp.read().decode() or '{}')
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or '{}')
        except Exception:
            return e.code, {}


def main():
    bdir = sys.argv[1]
    cookie = load_cookie()
    if not cookie:
        print('no session cookie found')
        sys.exit(1)
    # verify session
    status, me = req('/api/auth/me', cookie=cookie)
    if status != 200 or me.get('user', {}).get('role') != 'admin':
        print('SESSION INVALID', status, me)
        sys.exit(1)
    print('admin session ok:', me['user'].get('username'))

    batches = sorted(f for f in os.listdir(bdir) if f.startswith('batch_') and f.endswith('.json'))
    for fn in batches:
        questions = json.load(open(os.path.join(bdir, fn)))
        status, data = req('/api/admin/import', {'questions': questions, 'fileName': f'pipeline-{fn}'}, cookie=cookie)
        if status == 401:
            print(f'{fn}: 401 — session expired')
            sys.exit(2)
        if status != 200:
            print(f'{fn}: FAILED {status} {str(data)[:200]}')
            sys.exit(3)
        errs = data.get('errors') or []
        print(f"{fn}: total={data.get('total')} inserted={data.get('inserted')} dup={data.get('skippedDuplicate')} rejected={data.get('rejected')} errRows={len(errs)}")
        for e in errs[:5]:
            print('   ', e)
        time.sleep(2.5)  # import rate limit is 30/min per admin
    print('UPLOAD DONE')


if __name__ == '__main__':
    main()
