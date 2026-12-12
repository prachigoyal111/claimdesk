#!/usr/bin/env python3
"""Golden check: reset the API, file all 7 practice claims, diff against
practice_expected.json. Run: services/api/venv/bin/python scripts/check_practice.py [port]"""
import json
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "api"))
DATA = Path(__file__).resolve().parents[1] / "data"

port = sys.argv[1] if len(sys.argv) > 1 else "8000"
BASE = f"http://localhost:{port}"

failures = 0


def post(path, body=None):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body or {}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req) as r:
        return json.load(r)


post("/api/admin/reset")

# SLA check first, on a clean seed database
sla = post("/api/admin/run-sla", {"now": "2026-12-12T18:00:00"})
print("SLA actions at 2026-12-12T18:00:", json.dumps(sla["actions"]))
expected_sla = [
    {"claim_id": "CL-0111", "action": "REMINDER_SENT"},
    {"claim_id": "CL-0113", "action": "AUTO_CLOSED"},
    {"claim_id": "CL-0115", "action": "SLA_BREACH"},
]
if sla["actions"] != expected_sla:
    failures += 1
    print(f"✗ SLA: expected {expected_sla}")
else:
    print("✓ SLA matches expected actions")

# practice claims, each on a freshly reset database (as practice_expected.json states)
practice = json.load(open(DATA / "practice_claims.json"))["claims"]
expected = {e["claim_id"]: e for e in json.load(open(DATA / "practice_expected.json"))["expected"]}

for c in practice:
    post("/api/admin/reset")
    got = post("/api/claims", c)
    exp = expected[c["claim_id"]]
    for field in ("status", "flags", "estimated_payable_inr", "missing_documents", "notifications"):
        if got[field] != exp[field]:
            failures += 1
            print(f"✗ {c['claim_id']}.{field}: expected {exp[field]!r}, got {got[field]!r}")
    else_ok = all(got[f] == exp[f] for f in ("status", "flags", "estimated_payable_inr", "missing_documents", "notifications"))
    print(("✓ " if else_ok else "  ") + f"{c['claim_id']} → {got['status']} ₹{got['estimated_payable_inr']} flags={got['flags']}")

print()
print("ALL CHECKS PASS ✅" if failures == 0 else f"{failures} FAILURES ❌")
sys.exit(1 if failures else 0)
