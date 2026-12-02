#!/usr/bin/env python3
"""Upload import batches to the live admin API (session-cookie auth).

Usage: python3 upload.py <batch_dir> [--relogin]
Reads batches of <=150 questions, POSTs to /api/admin/import with the
agent18 admin session cookie; re-login on 401. Retries 5xx/1102 (the
Supabase transaction pooler flaps under burst load — isolate recycling
and chunked waits recover it; see dev-log session 19).
"""
import json
import os
import sys
import time
import urllib.request
import urllib.error

LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
COOKIE_FILE = '/tmp/my-project/.cookies.txt'
CREDS = ('agent18', 'NxAg20!pipelineRestart')


def load_cookie():
    try:
        for line in open(COOKIE_FILE):
            if line.startswith('#HttpOnly_') and 'jee_nexus_session' in line:
                return line.strip().split('\t')[-1]
    except FileNotFoundError:
        pass
    return None


def save_cookie():
    """Fresh login -> cookie (used on 401)."""
    req = urllib.request.Request(
        LIVE + '/api/auth/login',
        data=json.dumps({'username': CREDS[0], 'password': CREDS[1]}).encode(),
        method='POST')
    req.add_header('Content-Type', 'application/json')
    req.add_header('User-Agent', 'Mozilla/5.0 (jee-nexus-pipeline)')
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            cookie = resp.headers.get('Set-Cookie', '')
            body = json.loads(resp.read().decode())
        if body.get('user', {}).get('role') != 'admin':
            print('LOGIN FAILED:', body)
            sys.exit(1)
        for part in cookie.split(';'):
            if 'jee_nexus_session=' in part:
                val = part.split('=', 1)[1]
                with open(COOKIE_FILE, 'w') as f:
                    f.write('#HttpOnly_jee-nexus-app.jee-nexus.workers.dev\tTRUE\t/\tTRUE\t0\tjee_nexus_session\t' + val + '\n')
                return val
    except Exception as e:
        print('LOGIN ERROR:', e)
    return None


def req(path, body=None, cookie=None, method=None, tries=5):
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(tries):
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
            if e.code in (500, 502, 503, 504, 429) and attempt < tries - 1:
                time.sleep(8 + attempt * 12)
                continue
            try:
                return e.code, json.loads(e.read().decode() or '{}')
            except Exception:
                return e.code, {}
        except Exception:
            if attempt < tries - 1:
                time.sleep(8 + attempt * 12)
                continue
            raise
    return 0, {}


def main():
    bdir = sys.argv[1]
    cookie = load_cookie()
    if not cookie:
        cookie = save_cookie()
    if not cookie:
        print('no session cookie available')
        sys.exit(1)
    status, me = req('/api/auth/me', cookie=cookie)
    if status != 200 or me.get('user', {}).get('role') != 'admin':
        print('session invalid — re-login')
        cookie = save_cookie()
        if not cookie:
            sys.exit(1)
    print('admin session ok')

    batches = sorted(f for f in os.listdir(bdir) if f.startswith('batch_') and f.endswith('.json'))
    total_ins = 0
    for fn in batches:
        questions = json.load(open(os.path.join(bdir, fn)))
        status, data = req('/api/admin/import', {'questions': questions, 'fileName': f'pipeline-{fn}'}, cookie=cookie)
        if status == 401:
            cookie = save_cookie()
            if not cookie:
                print(f'{fn}: re-login failed')
                sys.exit(2)
            status, data = req('/api/admin/import', {'questions': questions, 'fileName': f'pipeline-{fn}'}, cookie=cookie)
        if status != 200:
            print(f'{fn}: FAILED {status} {str(data)[:200]}')
            sys.exit(3)
        errs = data.get('errors') or []
        total_ins += data.get('inserted') or 0
        print(f"{fn}: total={data.get('total')} inserted={data.get('inserted')} dup={data.get('skippedDuplicate')} rejected={data.get('rejected')} errRows={len(errs)}")
        for e in errs[:3]:
            print('   ', str(e)[:140])
        time.sleep(3.0)  # import rate limit is 30/min per admin
    print(f'UPLOAD DONE (inserted {total_ins})')


if __name__ == '__main__':
    main()
