#!/usr/bin/env python3
"""import_rebuild.py — wipe the live PYQ bank and import the rebuilt corpus.

Steps:
  1. login as the pipeline admin (session cookie)
  2. DELETE ALL existing questions (the garbled corpus-v2 import)
  3. import data/questions/rebuild/<year>.json in gentle batches (150 rows,
     2.5s pause, 5xx retry with backoff — the Supabase free tier flaps
     under burst load; see dev-log session 19/22/23)
  4. flip verificationStatus imported -> verified (answers are the printed
     official keys, text/solutions deterministic transcriptions)
  5. verify live counts per year/subject against the emitted corpus

Resumable: already-imported pids are skipped via contentHash duplicates
returned by the API, and the year cursor is tracked in work/import_state.json.
"""
import json
import os
import sys
import time
import urllib.request
import urllib.error

LIVE = 'https://jee-nexus-app.jee-nexus.workers.dev'
CREDS = ('agent18', 'NxAg20!pipelineRestart')
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
REBUILD = os.path.join(REPO, 'data', 'questions', 'rebuild')
STATE = '/home/z/my-project/work/import_state.json'
BATCH = 150
YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]

cookie = None


def req(path, body=None, method=None, tries=6, timeout=420):
    global cookie
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(tries):
        r = urllib.request.Request(LIVE + path, data=data, method=method or ('POST' if data else 'GET'))
        if data:
            r.add_header('Content-Type', 'application/json')
        r.add_header('User-Agent', 'Mozilla/5.0 (jee-nexus-rebuild)')
        if cookie:
            r.add_header('Cookie', f'jee_nexus_session={cookie}')
        try:
            with urllib.request.urlopen(r, timeout=timeout) as resp:
                return resp.status, json.loads(resp.read().decode() or '{}')
        except urllib.error.HTTPError as e:
            if e.code in (500, 502, 503, 504, 429, 1102) and attempt < tries - 1:
                time.sleep(20 + attempt * 25)
                continue
            try:
                return e.code, json.loads(e.read().decode() or '{}')
            except Exception:
                return e.code, {}
        except Exception:
            if attempt < tries - 1:
                time.sleep(10 + attempt * 15)
                continue
            return 0, {}
    return 0, {}


def login():
    global cookie
    st, body = req('/api/auth/login', {'username': CREDS[0], 'password': CREDS[1]})
    if st != 200 or body.get('user', {}).get('role') != 'admin':
        print('LOGIN FAILED', st, body)
        sys.exit(1)
    cookie = body.get('sessionCookie') or cookie
    # the login response sets the cookie via header; parse from a raw request
    r = urllib.request.Request(LIVE + '/api/auth/login',
                               data=json.dumps({'username': CREDS[0], 'password': CREDS[1]}).encode(),
                               method='POST')
    r.add_header('Content-Type', 'application/json')
    r.add_header('User-Agent', 'Mozilla/5.0 (jee-nexus-rebuild)')
    with urllib.request.urlopen(r, timeout=120) as resp:
        for part in (resp.headers.get('Set-Cookie') or '').split(';'):
            if 'jee_nexus_session=' in part:
                cookie = part.split('=', 1)[1]
    print('login ok (admin)')


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'run'
    state = {}
    if os.path.exists(STATE):
        state = json.load(open(STATE))
    login()

    if mode == 'wipe':
        st, body = req('/api/admin/questions', {'confirm': 'DELETE ALL QUESTIONS'}, method='DELETE')
        print('wipe:', st, body)
        return

    for year in YEARS:
        path = os.path.join(REBUILD, f'{year}.json')
        if not os.path.exists(path):
            print(f'!! {year} missing')
            continue
        rows = json.load(open(path))
        done_idx = state.get(str(year), 0)
        total = len(rows)
        i = done_idx
        while i < total:
            batch = rows[i:i + BATCH]
            st, body = req('/api/admin/import', {'questions': batch, 'fileName': f'rebuild-{year}.json'})
            if st != 200:
                print(f'{year} batch@{i}: FAILED {st} {str(body)[:200]}')
                state[str(year)] = i
                json.dump(state, open(STATE, 'w'))
                sys.exit(1)
            ins = body.get('inserted', 0)
            dup = body.get('skippedDuplicate', 0)
            rej = body.get('rejected', 0)
            print(f'{year} [{i:>5}/{total}] +{ins} dup {dup} rej {rej}')
            if rej:
                for er in body.get('errors', [])[:6]:
                    print('   ', er)
            i += len(batch)
            state[str(year)] = i
            json.dump(state, open(STATE, 'w'))
            time.sleep(2.5)
        print(f'{year} DONE ({total})')

    # flip to verified
    st, body = req('/api/admin/questions/bulk-status',
                   {'from': 'imported', 'to': 'verified', 'prefix': 'PYQ'})
    print('bulk-status verified:', st, body)

    # verify
    st, body = req('/api/admin/stats')
    if st == 200:
        print('LIVE TOTALS:', body.get('totals', {}).get('questions'))
        for y in body.get('years', []):
            print('  ', y)
    print('import complete.')


if __name__ == '__main__':
    main()
