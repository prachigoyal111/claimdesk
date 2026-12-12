#!/usr/bin/env python3
"""Full rule-compliance audit for ClaimDesk L2 engine.
Every rule from 2-Rules-and-API-Contract.pdf, including boundary cases
the golden check doesn't cover. Tests the PURE engine directly.
Run: services/api/venv/bin/python scripts/audit_rules.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "api"))

from app.rules.engine import (
    car_age_months, metal_dep_pct, zero_dep_state, compute_payout, ncb_at_stake,
    has_exclusion, compute_flags, evaluate, run_sla, DEDUCTIBLE,
)

PASS, FAIL = 0, 0
def check(name, got, want):
    global PASS, FAIL
    if got == want:
        PASS += 1
        print(f"  ok  {name}")
    else:
        FAIL += 1
        print(f"  FAIL {name}\n        got:  {got!r}\n        want: {want!r}")

POLICY = {  # a clean active policy, metal car registered 2024-01-15
    "policy_no": "MP-X", "start_date": "2026-01-01", "end_date": "2026-12-31",
    "idv_inr": 500000, "ncb_percent": 20, "base_od_premium_inr": 15000,
    "zero_dep_addon": False,
    "vehicle": {"first_registration_date": "2024-01-15"},
}
GARAGE_NET = {"garage_id": "G-01", "name": "Net", "network": True}
GARAGE_OFF = {"garage_id": "G-99", "name": "Off", "network": False}
CLEAN_DECL = {"driver_had_valid_licence": True, "alcohol_involved": False,
              "commercial_use": False, "cause": "collision"}
ALL_DOCS = ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"]

def claim(**kw):
    base = {
        "claim_id": "TC-1", "policy_no": "MP-X", "claim_type": "accident",
        "incident_date": "2026-06-15", "reported_at": "2026-06-15T10:00:00",
        "declarations": dict(CLEAN_DECL), "documents_submitted": list(ALL_DOCS),
        "estimate": [{"item": "Door", "part_type": "metal", "amount_inr": 10000}],
    }
    base.update(kw)
    return base

print("== M-4 car age: full months, day-of-month boundary ==")
# reg 2024-01-15: a month counts only when the day has been reached
check("2024-07-14 = 5 full months (day not reached)", car_age_months("2024-01-15", "2024-07-14"), 5)
check("2024-07-15 = 6 full months (day reached)", car_age_months("2024-01-15", "2024-07-15"), 6)
check("2024-01-15 = 0 months", car_age_months("2024-01-15", "2024-01-15"), 0)
check("2024-01-14 = 0 months (not yet)", car_age_months("2024-01-15", "2024-01-14"), 0)
check("2029-02-15 = 61 months", car_age_months("2024-01-15", "2029-02-15"), 61)

print("== M-4 metal depreciation bands ==")
for age, pct in [(0,0),(6,0),(7,5),(12,5),(13,10),(24,10),(25,15),(36,15),(37,25),(48,25),(49,35),(60,35),(61,40),(300,40)]:
    check(f"age {age}mo -> {pct}%", metal_dep_pct(age), pct)

print("== M-4 part-type depreciation ==")
for ptype, pct in [("plastic",50),("rubber",50),("fibreglass",30),("glass",0),("paint",25),("labour",0)]:
    p = compute_payout(claim(estimate=[{"item":"X","part_type":ptype,"amount_inr":1000}]), POLICY, False)
    check(f"{ptype} 1000 -> dep {pct}% (pay {1000*(100-pct)//100})", p["lines"][0]["depreciation_pct"], pct)

print("== M-3 deductible + clamp + M-2 theft ==")
p = compute_payout(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":5000}]), POLICY, False)
check("5000 glass - 1000 = 4000", p["estimated_payable_inr"], 4000)
p = compute_payout(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":900}]), POLICY, False)
check("900 - 1000 clamps to 0", p["estimated_payable_inr"], 0)
p = compute_payout(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":600000}]), POLICY, False)
check("599000 > IDV 500000 -> capped at IDV", p["estimated_payable_inr"], 500000)
check("capped_at_idv noted", p["capped_at_idv"], True)
p = compute_payout(claim(claim_type="theft", estimate=[]), POLICY, False)
check("theft = IDV - 1000 = 499000", p["estimated_payable_inr"], 499000)
p = compute_payout(claim(claim_type="theft", idv=800, estimate=[]), {**POLICY, "idv_inr": 800}, False)
check("theft with tiny IDV clamps to 0", p["estimated_payable_inr"], 0)

print("== M-5 zero-dep: first 2 approved claims only, per policy year ==")
pol_zd = {**POLICY, "zero_dep_addon": True}
check("0 approved -> applies", zero_dep_state(pol_zd, [])["applies"], True)
one = [{"status":"APPROVED","incident_date":"2026-03-01"}]
check("1 approved -> applies", zero_dep_state(pol_zd, one)["applies"], True)
two = one + [{"status":"SETTLED","incident_date":"2026-04-01"}]
check("2 approved -> exhausted", zero_dep_state(pol_zd, two)["exhausted"], True)
check("2 approved -> does NOT apply", zero_dep_state(pol_zd, two)["applies"], False)
# rejected/auto-closed claims don't count as approved
rej = two + [{"status":"REJECTED","incident_date":"2026-05-01"},{"status":"AUTO_CLOSED","incident_date":"2026-05-02"}]
check("rejected/closed don't exhaust zero-dep", zero_dep_state(pol_zd, rej)["approved_count"], 2)
# outside the policy year doesn't count
out_of_year = two + [{"status":"APPROVED","incident_date":"2027-01-05"}]
check("prior-year approvals don't count (next policy year)", zero_dep_state(pol_zd, out_of_year)["approved_count"], 2)
# no addon -> never applies, never exhausted
check("no addon -> applies False", zero_dep_state(POLICY, two)["applies"], False)
check("no addon -> exhausted False", zero_dep_state(POLICY, two)["exhausted"], False)

print("== M-5 zero-dep in practice: 3rd claim gets depreciation back ==")
c3 = claim(estimate=[{"item":"Bumper","part_type":"plastic","amount_inr":10000}])
p_no_zd = compute_payout(c3, pol_zd, False)
check("3rd claim: plastic 50% dep applies", p_no_zd["lines"][0]["depreciation_pct"], 50)
check("3rd claim payout = 5000-1000 = 4000", p_no_zd["estimated_payable_inr"], 4000)
p_zd = compute_payout(c3, pol_zd, True)
check("1st claim zero-dep: 0% dep, payout 9000", p_zd["estimated_payable_inr"], 9000)

print("== M-9 NCB at stake ==")
check("20% of 15000 = 3000", ncb_at_stake(POLICY), 3000)
check("rounding to nearest rupee (17.5% of 9999)", ncb_at_stake({**POLICY, "ncb_percent":17.5, "base_od_premium_inr":9999}), 1750)

print("== B2 EARLY_CLAIM: incident <15 days after start (boundary 15 = not early) ==")
f = compute_flags(claim(incident_date="2026-01-10"), POLICY, GARAGE_NET, [], 1000)
check("day 10 -> EARLY_CLAIM", "EARLY_CLAIM" in f["flags"], True)
f = compute_flags(claim(incident_date="2026-01-15"), POLICY, GARAGE_NET, [], 1000)
check("14 days after start -> still EARLY_CLAIM", "EARLY_CLAIM" in f["flags"], True)
f = compute_flags(claim(incident_date="2026-01-16"), POLICY, GARAGE_NET, [], 1000)
check("exactly 15 days after start -> NOT early", "EARLY_CLAIM" in f["flags"], False)

print("== B2 LATE_INTIMATION: reported >7 days after incident (boundary 7 = not late) ==")
f = compute_flags(claim(incident_date="2026-06-01", reported_at="2026-06-08T09:00:00"), POLICY, GARAGE_NET, [], 1000)
check("reported 7 days later -> NOT late", "LATE_INTIMATION" in f["flags"], False)
f = compute_flags(claim(incident_date="2026-06-01", reported_at="2026-06-08T23:59:59"), POLICY, GARAGE_NET, [], 1000)
check("7 days + same calendar date -> still NOT late", "LATE_INTIMATION" in f["flags"], False)
f = compute_flags(claim(incident_date="2026-06-01", reported_at="2026-06-09T09:00:00"), POLICY, GARAGE_NET, [], 1000)
check("reported 8 days later -> LATE_INTIMATION", "LATE_INTIMATION" in f["flags"], True)

print("== B2 DUPLICATE_SUSPECTED: same policy, incident within 3 days, not REJECTED/AUTO_CLOSED ==")
prior_ok = [{"claim_id":"C0","policy_no":"MP-X","status":"MANUAL_REVIEW","incident_date":"2026-06-14"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_ok, 1000)
check("prior claim 1 day earlier -> DUPLICATE_SUSPECTED", "DUPLICATE_SUSPECTED" in f["flags"], True)
check("duplicate_of points at C0", f["duplicate_of"], "C0")
prior_4d = [{"claim_id":"C0","policy_no":"MP-X","status":"MANUAL_REVIEW","incident_date":"2026-06-11"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_4d, 1000)
check("4 days apart -> NOT duplicate", "DUPLICATE_SUSPECTED" in f["flags"], False)
prior_3d = [{"claim_id":"C0","policy_no":"MP-X","status":"MANUAL_REVIEW","incident_date":"2026-06-12"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_3d, 1000)
check("exactly 3 days -> duplicate", "DUPLICATE_SUSPECTED" in f["flags"], True)
prior_later = [{"claim_id":"C0","policy_no":"MP-X","status":"MANUAL_REVIEW","incident_date":"2026-06-18"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_later, 1000)
check("prior claim 3 days LATER -> also duplicate (abs)", "DUPLICATE_SUSPECTED" in f["flags"], True)
prior_rejected = [{"claim_id":"C0","policy_no":"MP-X","status":"REJECTED","incident_date":"2026-06-14"},
                  {"claim_id":"C1","policy_no":"MP-X","status":"AUTO_CLOSED","incident_date":"2026-06-16"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_rejected, 1000)
check("rejected/auto-closed priors are ignored", "DUPLICATE_SUSPECTED" in f["flags"], False)
prior_other = [{"claim_id":"C0","policy_no":"MP-OTHER","status":"MANUAL_REVIEW","incident_date":"2026-06-15"}]
f = compute_flags(claim(), POLICY, GARAGE_NET, prior_other, 1000)
check("other policy's claim -> not duplicate", "DUPLICATE_SUSPECTED" in f["flags"], False)

print("== B2 TOTAL_LOSS_CANDIDATE: not theft, gross > 75% of IDV (boundary) ==")
# IDV 500000 -> 75% = 375000. 375000 is NOT > 375000.
f = compute_flags(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":375000}]), POLICY, GARAGE_NET, [], 1000)
check("gross exactly 75% of IDV -> NOT total loss", "TOTAL_LOSS_CANDIDATE" in f["flags"], False)
f = compute_flags(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":375001}]), POLICY, GARAGE_NET, [], 1000)
check("gross 75% + 1 -> TOTAL_LOSS_CANDIDATE", "TOTAL_LOSS_CANDIDATE" in f["flags"], True)
f = compute_flags(claim(claim_type="theft", estimate=[{"item":"car","part_type":"total","amount_inr":600000}]), POLICY, GARAGE_NET, [], 1000)
check("theft never TOTAL_LOSS_CANDIDATE", "TOTAL_LOSS_CANDIDATE" in f["flags"], False)

print("== B2 HIGH_VALUE: payout > 1,00,000 (boundary) ==")
f = compute_flags(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":101000}]), POLICY, GARAGE_NET, [], 100000)
check("payout exactly 100000 -> NOT high value", "HIGH_VALUE" in f["flags"], False)
f = compute_flags(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":101001}]), POLICY, GARAGE_NET, [], 100001)
check("payout 100001 -> HIGH_VALUE", "HIGH_VALUE" in f["flags"], True)

print("== M-6 exclusions ==")
check("valid licence ok", has_exclusion(claim()), False)
check("no valid licence -> exclusion", has_exclusion(claim(declarations={**CLEAN_DECL,"driver_had_valid_licence":False})), True)
check("alcohol -> exclusion", has_exclusion(claim(declarations={**CLEAN_DECL,"alcohol_involved":True})), True)
check("commercial use -> exclusion", has_exclusion(claim(declarations={**CLEAN_DECL,"commercial_use":True})), True)
for cause in ("mechanical_breakdown","electrical_breakdown","wear_and_tear"):
    check(f"cause {cause} -> exclusion", has_exclusion(claim(declarations={**CLEAN_DECL,"cause":cause})), True)
check("cause flood -> not exclusion", has_exclusion(claim(declarations={**CLEAN_DECL,"cause":"flood"})), False)

print("== B3 triage order: R1 beats R2 beats R3 (first match wins) ==")
r = evaluate(claim(incident_date="2027-06-15", declarations={**CLEAN_DECL,"driver_had_valid_licence":False},
                   documents_submitted=[], estimate=[]), POLICY, GARAGE_NET, [])
check("inactive + exclusion + missing docs -> R1 wins", r["status"], "REJECT_RECOMMENDED")
check("R1 sets POLICY_INACTIVE flag", "POLICY_INACTIVE" in r["flags"], True)
check("R1 payout 0", r["estimated_payable_inr"], 0)
r = evaluate(claim(declarations={**CLEAN_DECL,"alcohol_involved":True}, documents_submitted=[], estimate=[]), POLICY, GARAGE_NET, [])
check("exclusion + missing docs -> R2 wins (not R3)", r["status"], "REJECT_RECOMMENDED")

print("== B3 R3: missing docs listed exactly ==")
r = evaluate(claim(documents_submitted=["RC"]), POLICY, GARAGE_NET, [])
check("only RC submitted -> missing the other 3", r["missing_documents"], ["DRIVING_LICENCE","REPAIR_ESTIMATE","PHOTOS"])
check("status DOCS_PENDING", r["status"], "DOCS_PENDING")
r = evaluate(claim(claim_type="glass", documents_submitted=["RC","PHOTOS","REPAIR_ESTIMATE"]), POLICY, GARAGE_NET, [])
check("glass docs complete -> not DOCS_PENDING", r["status"] != "DOCS_PENDING", True)

print("== B3 R4: theft / total loss / high value -> SENIOR_REVIEW ==")
r = evaluate(claim(claim_type="theft", claim_id="TT", documents_submitted=["RC","DRIVING_LICENCE","FIR","BOTH_KEYS"], estimate=[]), POLICY, GARAGE_NET, [])
check("theft -> SENIOR_REVIEW", r["status"], "SENIOR_REVIEW")
r = evaluate(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":400000}]), POLICY, GARAGE_NET, [])
check("total loss -> SENIOR_REVIEW", r["status"], "SENIOR_REVIEW")
check("TOTAL_LOSS_CANDIDATE flagged", "TOTAL_LOSS_CANDIDATE" in r["flags"], True)
r = evaluate(claim(estimate=[{"item":"X","part_type":"glass","amount_inr":101001}]), POLICY, GARAGE_NET, [])
check("high value -> SENIOR_REVIEW", r["status"], "SENIOR_REVIEW")

print("== B3 R5: early/late/duplicate -> MANUAL_REVIEW ==")
r = evaluate(claim(incident_date="2026-01-10"), POLICY, GARAGE_NET, [])
check("early claim -> MANUAL_REVIEW (R5)", r["status"], "MANUAL_REVIEW")
r = evaluate(claim(incident_date="2026-06-01", reported_at="2026-06-20T09:00:00"), POLICY, GARAGE_NET, [])
check("late intimation -> MANUAL_REVIEW", r["status"], "MANUAL_REVIEW")

print("== B3 R6: NCB at stake > 0 and payout < stake -> customer decides (boundary: equal is NOT R6) ==")
pol_ncb = {**POLICY, "ncb_percent": 20, "base_od_premium_inr": 15000}  # stake 3000
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":3500}]), pol_ncb, GARAGE_NET, [])
check("payout 2500 < stake 3000 -> CUSTOMER_CONFIRMATION_PENDING", r["status"], "CUSTOMER_CONFIRMATION_PENDING")
check("NCB_ADVISORY flagged", "NCB_ADVISORY" in r["flags"], True)
check("ncb_at_stake_inr = 3000", r["ncb_at_stake_inr"], 3000)
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":4000}]), pol_ncb, GARAGE_NET, [])
check("payout 3000 == stake -> NOT R6 (falls to R7)", r["status"], "FAST_TRACK_APPROVED")

print("== B3 R7: payout <= 25000 and network garage (boundary 25000 = fast track) ==")
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":26000}]), POLICY, GARAGE_NET, [])
check("payout exactly 25000 + network -> FAST_TRACK_APPROVED", r["status"], "FAST_TRACK_APPROVED")
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":26001}]), POLICY, GARAGE_NET, [])
check("payout 25001 -> R8 MANUAL_REVIEW", r["status"], "MANUAL_REVIEW")
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":26000}]), POLICY, GARAGE_OFF, [])
check("25000 but out-of-network -> R8 MANUAL_REVIEW", r["status"], "MANUAL_REVIEW")

print("== B4: REJECT_RECOMMENDED -> NO automatic customer notification (only ACK) ==")
r = evaluate(claim(declarations={**CLEAN_DECL,"commercial_use":True}), POLICY, GARAGE_NET, [])
check("rejection notifications = ['ACK'] only", r["notifications"], ["ACK"])
r = evaluate(claim(incident_date="2027-06-15"), POLICY, GARAGE_NET, [])
check("R1 path notifications = ['ACK'] only", r["notifications"], ["ACK"])
r = evaluate(claim(documents_submitted=["RC"]), POLICY, GARAGE_NET, [])
check("DOCS_PENDING -> ACK + DOCS_MISSING", r["notifications"], ["ACK","DOCS_MISSING"])
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":26000}]), POLICY, GARAGE_NET, [])
check("FAST_TRACK -> ACK + APPROVED", r["notifications"], ["ACK","APPROVED"])
r = evaluate(claim(estimate=[{"item":"A","part_type":"glass","amount_inr":3500}]), pol_ncb, GARAGE_NET, [])
check("R6 -> ACK + NCB_ADVISORY", r["notifications"], ["ACK","NCB_ADVISORY"])

print("== B2 ZERO_DEP_EXHAUSTED flag on the claim itself ==")
two = [{"status":"APPROVED","incident_date":"2026-03-01"},{"status":"SETTLED","incident_date":"2026-04-01"}]
r = evaluate(claim(estimate=[{"item":"Bumper","part_type":"plastic","amount_inr":10000}]), pol_zd, GARAGE_NET, two)
check("3rd claim on zero-dep policy -> ZERO_DEP_EXHAUSTED flag", "ZERO_DEP_EXHAUSTED" in r["flags"], True)
check("3rd claim payout uses M-4 depreciation: 4000", r["estimated_payable_inr"], 4000)
r = evaluate(claim(estimate=[{"item":"Bumper","part_type":"plastic","amount_inr":10000}]), pol_zd, GARAGE_NET, [])
check("1st claim no flag, zero-dep payout 9000", (r["flags"], r["estimated_payable_inr"]), ([], 9000))

print("== B5 S1/S2/S3 SLA job boundaries ==")
def sla_claims(status="DOCS_PENDING", updated="2026-12-01T00:00:00", reminders=0, last_rem=None, cid="S-1"):
    return [{"claim_id":cid,"status":status,"status_updated_at":updated,"reminders_sent":reminders,"last_reminder_at":last_rem}]
now = "2026-12-04T00:00:00"  # exactly 72h after updated
check("exactly 72h -> REMINDER_SENT", run_sla(sla_claims(reminders=0), now), [{"claim_id":"S-1","action":"REMINDER_SENT"}])
now_71 = "2026-12-03T23:59:59"
check("71h59m -> no action", run_sla(sla_claims(reminders=0), now_71), [])
now8 = "2026-12-05T00:00:00"  # 96h
check("96h & 1 reminder -> another reminder", run_sla(sla_claims(reminders=1), now8), [{"claim_id":"S-1","action":"REMINDER_SENT"}])
check("3 reminders, <15 days -> nothing", run_sla(sla_claims(reminders=3, updated="2026-12-01T00:00:00"), "2026-12-15T23:59:59"), [])
check("3 reminders, exactly 15 days -> AUTO_CLOSED", run_sla(sla_claims(reminders=3, updated="2026-12-01T00:00:00"), "2026-12-16T00:00:00"), [{"claim_id":"S-1","action":"AUTO_CLOSED"}])
# S1 base restarts from last_reminder_at when one was sent
lr = sla_claims(reminders=1, updated="2026-11-01T00:00:00", last_rem="2026-12-01T00:00:00")
check("reminder clock restarts from last_reminder_at (71h59m since reminder -> nothing)", run_sla(lr, "2026-12-03T23:59:59"), [])
check("72h since reminder -> reminder", run_sla(lr, "2026-12-04T00:00:00"), [{"claim_id":"S-1","action":"REMINDER_SENT"}])
# S3: more than 48h
check("MANUAL_REVIEW exactly 48h -> NO breach", run_sla(sla_claims(status="MANUAL_REVIEW", updated="2026-12-10T00:00:00"), "2026-12-12T00:00:00"), [])
check("MANUAL_REVIEW 48h+1s -> SLA_BREACH", run_sla(sla_claims(status="MANUAL_REVIEW", updated="2026-12-10T00:00:00"), "2026-12-12T00:00:01"), [{"claim_id":"S-1","action":"SLA_BREACH"}])
check("SENIOR_REVIEW also breaches", run_sla(sla_claims(status="SENIOR_REVIEW", updated="2026-12-10T00:00:00"), "2026-12-12T01:00:00"), [{"claim_id":"S-1","action":"SLA_BREACH"}])
check("other statuses never breach", run_sla(sla_claims(status="APPROVED", updated="2026-11-01T00:00:00"), "2026-12-12T01:00:00"), [])

print("== M-4 metal by car age through payout (reg 2024-01-15) ==")
# incident 2024-07-20: 6 full months -> 0%
p = compute_payout(claim(incident_date="2024-07-20", estimate=[{"item":"Hood","part_type":"metal","amount_inr":10000}]), POLICY, False)
check("6mo metal -> 0%", p["lines"][0]["depreciation_pct"], 0)
# incident 2026-06-15: ~28 full months -> 15%
p = compute_payout(claim(estimate=[{"item":"Hood","part_type":"metal","amount_inr":10000}]), POLICY, False)
check("~29mo metal -> 15%", p["lines"][0]["depreciation_pct"], 15)

print()
print(f"RESULT: {PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
