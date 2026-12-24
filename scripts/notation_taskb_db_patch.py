#!/usr/bin/env python3
"""Apply Task B notation/solution data fixes to the prod DB via admin PATCH.

Patch list: scripts/notation_taskb_patch.json — [{publicId, field, old, new}]
where field is "text", "solution" (whole new solution, old=null),
"solution.body" or "solution.formulas". A field is patched ONLY where the
live DB value still equals `old` (or, for a new solution, where the question
has no solution yet); anything diverged is skipped and reported, never
overwritten. Pre-state of every touched question is appended to
scripts/notation_taskb_db_backup.jsonl for rollback.

Renderer changes (bare-pi context rules, cell-notation bar) are code, not
data: they ship with the Worker deploy, not this script.

Usage:
  python3 scripts/notation_taskb_db_patch.py            # dry run (default)
  JEE_NEXUS_ADMIN_USER=... JEE_NEXUS_ADMIN_PASS=... \
    python3 scripts/notation_taskb_db_patch.py --apply

Credentials come from the environment only; never hard-code or print them.
"""
import collections
import json
import os
import sys

import requests

BASE = os.path.dirname(os.path.abspath(__file__))
LIVE = os.environ.get("JEE_NEXUS_BASE", "https://jee-nexus-app.jee-nexus.workers.dev")
PATCH = json.load(open(os.path.join(BASE, "notation_taskb_patch.json")))
APPLY = "--apply" in sys.argv


def main() -> int:
    user = os.environ.get("JEE_NEXUS_ADMIN_USER")
    password = os.environ.get("JEE_NEXUS_ADMIN_PASS")
    if APPLY and not (user and password):
        print("ERROR: --apply needs JEE_NEXUS_ADMIN_USER / JEE_NEXUS_ADMIN_PASS in env")
        return 2
    if not (user and password):
        print(f"DRY RUN (no credentials): {len(PATCH)} field patches queued; "
              "set JEE_NEXUS_ADMIN_USER/PASS to check live state, add --apply to write.")
        for item in PATCH:
            print(" ", item["publicId"], item["field"])
        return 0

    s = requests.Session()
    s.headers["User-Agent"] = "Mozilla/5.0 (jee-nexus-pipeline)"
    r = s.post(LIVE + "/api/auth/login", json={"username": user, "password": password}, timeout=60)
    r.raise_for_status()
    assert r.json()["user"]["role"] == "admin", "login user is not admin"

    groups = collections.defaultdict(list)
    for item in PATCH:
        groups[item["publicId"]].append(item)

    counts = collections.Counter()
    backup = open(os.path.join(BASE, "notation_taskb_db_backup.jsonl"), "a")
    for pid, items in groups.items():
        det = s.get(f"{LIVE}/api/questions/detail?publicId={pid}", timeout=60)
        if det.status_code != 200:
            counts[f"missing-{det.status_code}"] += 1
            print(pid, "missing", det.status_code)
            continue
        qid = det.json()["question"]["id"]
        adm = s.get(f"{LIVE}/api/admin/questions?id={qid}", timeout=60)
        if adm.status_code != 200:
            counts[f"admin-{adm.status_code}"] += 1
            print(pid, "admin fetch", adm.status_code)
            continue
        live_q = adm.json()["question"]
        backup.write(json.dumps({"publicId": pid, "id": qid, "db": live_q}) + "\n")
        backup.flush()

        patch = {"id": qid}
        status = []
        live_sol = live_q.get("solution") or None
        new_sol = None
        for item in items:
            field, old, new = item["field"], item["old"], item["new"]
            if field == "text":
                cur = live_q.get("text")
                if cur == new:
                    status.append("text:already")
                elif cur == old:
                    patch["text"] = new
                    status.append("text:patch")
                else:
                    status.append("text:skip-differs")
            elif field == "solution":
                if live_sol and (live_sol.get("body") or "") == new:
                    status.append("solution:already")
                elif not live_sol:
                    new_sol = {"body": new, "formulas": []}
                    status.append("solution:create")
                else:
                    status.append("solution:skip-exists")
            elif field in ("solution.body", "solution.formulas"):
                key = field.split(".", 1)[1]
                cur = (live_sol or {}).get(key)
                if cur == new:
                    status.append(f"{field}:already")
                elif cur == old:
                    if new_sol is None:
                        new_sol = {
                            k: (live_sol or {}).get(k)
                            for k in ("keyConcept", "formulas", "body",
                                      "commonMistakes", "verification")
                        }
                    new_sol[key] = new
                    status.append(f"{field}:patch")
                else:
                    status.append(f"{field}:skip-differs")
            else:
                status.append(f"{field}:unknown-field")
        if new_sol is not None:
            patch["solution"] = new_sol
        if len(patch) > 1:
            if APPLY:
                resp = s.patch(LIVE + "/api/admin/questions", json=patch, timeout=60)
                counts["patched" if resp.status_code == 200 else f"patch-{resp.status_code}"] += 1
                print(pid, status, resp.status_code)
            else:
                counts["would-patch"] += 1
                print(pid, status, "(dry run)")
        else:
            counts["no-patch"] += 1
            print(pid, status)
    print("DONE", dict(counts), "apply=" + str(APPLY))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
