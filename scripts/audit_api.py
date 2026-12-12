#!/usr/bin/env python3
"""API-level rule audit: rules that manifest through the router (prior-claim
state, contract shapes). Run with the API live: python3 scripts/audit_api.py [port]"""
import json, sys, urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
port = sys.argv[1] if len(sys.argv) > 1 else "8000"
BASE = f"http://localhost:{port}"

def post(path, body=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req) as r:
        return json.load(r)

PASS, FAIL = 0, 0
def check(name, got, want):
    global PASS, FAIL
    if got == want:
        PASS += 1; print(f"  ok  {name}")
    else:
        FAIL += 1; print(f"  FAIL {name}\n        got:  {got!r}\n        want: {want!r}")

# find a zero-dep policy that already has 2 approved claims among the seeds
policies = json.load(open(DATA / "policies.json"))
plist = policies["policies"] if isinstance(policies, dict) else policies
seed = json.load(open(DATA / "seed_claims.json"))
sclaims = seed["claims"] if isinstance(seed, dict) else seed
zd_ok = None
for p in plist:
    if not p.get("zero_dep_addon"):
        continue
    approved = [c for c in sclaims if c.get("policy_no") == p["policy_no"]
                and c.get("status") in ("FAST_TRACK_APPROVED", "APPROVED", "SETTLED")
                and p["start_date"] <= str(c.get("incident_date", ""))[:10] <= p["end_date"]]
    if len(approved) >= 2:
        zd_ok = p; break
print("zero-dep-exhausted seed policy:", zd_ok["policy_no"] if zd_ok else "NONE FOUND")
assert zd_ok, "need a zero-dep policy with >=2 approved seed claims"

post("/api/admin/reset")

print("== contract shape (Part C) ==")
body = {
    "claim_id": "AUD-1", "policy_no": zd_ok["policy_no"], "claim_type": "accident",
    "incident_date": "2026-12-01", "reported_at": "2026-12-01T10:00:00",
    "garage_id": "G-01",
    "declarations": {"driver_had_valid_licence": True, "alcohol_involved": False,
                     "commercial_use": False, "cause": "collision"},
    "documents_submitted": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
    "estimate": [{"item": "Bumper", "part_type": "plastic", "amount_inr": 10000}],
}
r = post("/api/claims", body)
for field in ("claim_id", "status", "flags", "estimated_payable_inr", "missing_documents", "notifications"):
    check(f"response has '{field}'", field in r, True)

print("== ZERO_DEP_EXHAUSTED via API: seed has 2 approved on this policy ==")
# MP-1008's NCB at stake (25% x 20000 = 5000) > payout 4000 -> R6 fires BEFORE R7.
# That is correct first-match-wins behaviour; the point here is the zero-dep math.
check("payout 4000 (M-4 dep applied despite addon)", r["estimated_payable_inr"], 4000)
check("ZERO_DEP_EXHAUSTED flagged", "ZERO_DEP_EXHAUSTED" in r["flags"], True)
check("R6 correctly wins over R7 (payout < NCB stake)", r["status"], "CUSTOMER_CONFIRMATION_PENDING")

print("== DUPLICATE_SUSPECTED via API: second filing within 3 days ==")
post("/api/admin/reset")
first = dict(body); first["claim_id"] = "AUD-D1"
r1 = post("/api/claims", first)
second = dict(body); second["claim_id"] = "AUD-D2"
second["incident_date"] = "2026-12-03"; second["reported_at"] = "2026-12-03T10:00:00"
r2 = post("/api/claims", second)
check("second claim flagged DUPLICATE_SUSPECTED", "DUPLICATE_SUSPECTED" in r2["flags"], True)
check("first claim NOT flagged", "DUPLICATE_SUSPECTED" in r1["flags"], False)
check("duplicate -> MANUAL_REVIEW (R5 before R7)", r2["status"], "MANUAL_REVIEW")
# 4 days apart -> clean
post("/api/admin/reset")
far = dict(body); far["claim_id"] = "AUD-D3"; far["incident_date"] = "2026-12-05"; far["reported_at"] = "2026-12-05T10:00:00"
r3 = post("/api/claims", far)
check("4 days apart -> no duplicate flag", "DUPLICATE_SUSPECTED" in r3["flags"], False)

print("== zero-dep counter is LIVE: approve 2 fresh claims then file a 3rd ==")
# use a clean zero-dep policy with no approved seeds this policy year
seed_by_policy = {}
for c in sclaims:
    seed_by_policy.setdefault(c.get("policy_no"), []).append(c)
zd_fresh = [p for p in plist if p.get("zero_dep_addon") and not any(
    c.get("status") in ("FAST_TRACK_APPROVED", "APPROVED", "SETTLED")
    and p["start_date"] <= str(c.get("incident_date", ""))[:10] <= p["end_date"]
    for c in seed_by_policy.get(p["policy_no"], []))]
if zd_fresh:
    pol = zd_fresh[0]
    post("/api/admin/reset")
    ids = []
    for i in range(2):
        c = dict(body); c["policy_no"] = pol["policy_no"]; c["claim_id"] = f"AUD-Z{i}"
        c["incident_date"] = f"2026-1{i}-01"; c["reported_at"] = f"2026-1{i}-01T10:00:00"
        rr = post("/api/claims", c)
        ids.append(rr["claim_id"])
        # approve it through the decision endpoint (human decision path)
        post(f"/api/claims/{rr['claim_id']}/decision",
             {"decision": "approve", "amount": rr["estimated_payable_inr"], "note": "audit test"})
    third = dict(body); third["policy_no"] = pol["policy_no"]; third["claim_id"] = "AUD-Z3"
    third["incident_date"] = "2026-12-10"; third["reported_at"] = "2026-12-10T10:00:00"
    # different incident date to avoid duplicate flag
    r4 = post("/api/claims", third)
    check("3rd claim after 2 live approvals -> ZERO_DEP_EXHAUSTED", "ZERO_DEP_EXHAUSTED" in r4["flags"], True)
    check("3rd claim payout uses depreciation (4000)", r4["estimated_payable_inr"], 4000)
else:
    print("  (no fresh zero-dep policy in seeds — live-counter test skipped)")

print("== admin/reset restores exactly seed data ==")
r = post("/api/admin/reset")
check("reset reports counts", "counts" in r or r.get("status") == "ok", True)
with urllib.request.urlopen(BASE + "/api/claims") as resp:
    rows = json.load(resp)
check("claim count back to seed", len(rows), len(sclaims))

print("== run-sla contract shape ==")
sla = post("/api/admin/run-sla", {"now": "2026-12-12T18:00:00"})
check("actions is a list of {claim_id, action}", all(set(a) == {"claim_id", "action"} for a in sla["actions"]), True)
check("actions match expected", sla["actions"],
      [{"claim_id": "CL-0111", "action": "REMINDER_SENT"},
       {"claim_id": "CL-0113", "action": "AUTO_CLOSED"},
       {"claim_id": "CL-0115", "action": "SLA_BREACH"}])

print()
print(f"RESULT: {PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
