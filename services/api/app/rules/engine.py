"""Claim triage engine — Level 2.

Pure module: no DB, no HTTP, no LLM. Takes dicts in, returns dicts out.
Everything here is testable against data/practice_expected.json.
"""

from datetime import date

from .vocab import DOC_REQUIREMENTS

APPROVED_STATUSES = {"FAST_TRACK_APPROVED", "APPROVED", "SETTLED"}
IGNORED_FOR_DUPLICATE = {"REJECTED", "AUTO_CLOSED"}

CAUSE_EXCLUSIONS = {
    "mechanical_breakdown",
    "electrical_breakdown",
    "wear_and_tear",
}

# M-4 depreciation by part type (metal is age-dependent, see metal_dep_pct)
LINE_DEP_PCT = {
    "plastic": 50,
    "rubber": 50,
    "fibreglass": 30,
    "glass": 0,
    "paint": 25,
    "labour": 0,
    "total": 0,  # theft / total-loss single line
}

DEDUCTIBLE = 1000
FAST_TRACK_LIMIT = 25000
HIGH_VALUE_LIMIT = 100_000
TOTAL_LOSS_RATIO = 0.75


def _d(s: str) -> date:
    return date.fromisoformat(str(s)[:10])


def _trace(rule: str, matched: bool, reason: str) -> dict:
    return {"rule": rule, "matched": matched, "reason": reason}


def car_age_months(first_registration_date: str, incident_date: str) -> int:
    """Full months from registration to incident. A month counts only when
    the day of the month has been reached (M-4)."""
    d0 = _d(first_registration_date)
    d1 = _d(incident_date)
    months = (d1.year - d0.year) * 12 + (d1.month - d0.month)
    if d1.day < d0.day:
        months -= 1
    return max(months, 0)


def metal_dep_pct(age_months: int) -> int:
    if age_months <= 6:
        return 0
    if age_months <= 12:
        return 5
    if age_months <= 24:
        return 10
    if age_months <= 36:
        return 15
    if age_months <= 48:
        return 25
    if age_months <= 60:
        return 35
    return 40


def zero_dep_state(policy: dict, prior_claims: list) -> dict:
    """M-5: zero-dep applies to this claim only if the policy has the add-on
    and fewer than 2 approved claims exist in this policy year."""
    if not policy.get("zero_dep_addon"):
        return {"applies": False, "exhausted": False, "approved_count": 0}
    start, end = policy["start_date"], policy["end_date"]
    approved = [
        c
        for c in prior_claims
        if c.get("status") in APPROVED_STATUSES
        and start <= str(c.get("incident_date", ""))[:10] <= end
    ]
    exhausted = len(approved) >= 2
    return {"applies": not exhausted, "exhausted": exhausted, "approved_count": len(approved)}


def compute_payout(claim: dict, policy: dict, zd_applies: bool) -> dict:
    """Part A payout. Returns per-line depreciation breakdown and the total."""
    lines = claim.get("estimate") or []
    age = car_age_months(policy["vehicle"]["first_registration_date"], claim["incident_date"])
    breakdown = []
    for l in lines:
        part_type = (l.get("part_type") or "other").lower()
        amount = int(l.get("amount_inr") or 0)
        if claim.get("claim_type") == "theft" or part_type == "total":
            pct = 0
        elif zd_applies:
            pct = 0
        elif part_type == "metal":
            pct = metal_dep_pct(age)
        else:
            pct = LINE_DEP_PCT.get(part_type, 0)
        depreciated = round(amount * (100 - pct) / 100)
        breakdown.append(
            {
                "item": l.get("item", ""),
                "part_type": part_type,
                "amount_inr": amount,
                "depreciation_pct": pct,
                "depreciated_inr": depreciated,
            }
        )

    subtotal = sum(b["depreciated_inr"] for b in breakdown)
    gross = sum(int(l.get("amount_inr") or 0) for l in lines)

    if claim.get("claim_type") == "theft":
        payout = max(policy["idv_inr"] - DEDUCTIBLE, 0)
    else:
        payout = min(max(subtotal - DEDUCTIBLE, 0), policy["idv_inr"])

    return {
        "car_age_months": age,
        "zero_dep_applies": zd_applies,
        "lines": breakdown,
        "gross_estimate_inr": gross,
        "depreciated_subtotal_inr": subtotal,
        "deductible_inr": DEDUCTIBLE,
        "estimated_payable_inr": payout,
        "capped_at_idv": subtotal - DEDUCTIBLE > policy["idv_inr"],
    }


def ncb_at_stake(policy: dict) -> int:
    """M-9: what the customer loses at next renewal if this claim is paid."""
    return round(policy.get("ncb_percent", 0) / 100 * policy.get("base_od_premium_inr", 0))


def has_exclusion(claim: dict) -> bool:
    decl = claim.get("declarations") or {}
    return bool(
        decl.get("driver_had_valid_licence") is False
        or decl.get("alcohol_involved")
        or decl.get("commercial_use")
        or (decl.get("cause") or "") in CAUSE_EXCLUSIONS
    )


def compute_flags(claim: dict, policy: dict, garage: dict, prior_claims: list, payout: int) -> dict:
    """B2 flags, computed on every new claim."""
    flags = []
    incident = _d(claim["incident_date"])
    start = _d(policy["start_date"])
    end = _d(policy["end_date"])

    active = start <= incident <= end
    if not active:
        flags.append("POLICY_INACTIVE")

    if has_exclusion(claim):
        flags.append("EXCLUSION")

    if (incident - start).days < 15:
        flags.append("EARLY_CLAIM")

    reported_day = _d(str(claim.get("reported_at", claim["incident_date"])))
    if (reported_day - incident).days > 7:
        flags.append("LATE_INTIMATION")

    duplicate_of = None
    dup_found = False
    for c in prior_claims:
        if c.get("policy_no") != claim.get("policy_no"):
            continue
        if c.get("status") in IGNORED_FOR_DUPLICATE:
            continue
        other = _d(str(c.get("incident_date")))
        if abs((incident - other).days) <= 3:
            duplicate_of = c.get("claim_id")
            dup_found = True
            break
    if dup_found:
        flags.append("DUPLICATE_SUSPECTED")

    gross = sum(int(l.get("amount_inr") or 0) for l in (claim.get("estimate") or []))
    total_loss = claim.get("claim_type") != "theft" and gross > TOTAL_LOSS_RATIO * policy["idv_inr"]
    if total_loss:
        flags.append("TOTAL_LOSS_CANDIDATE")

    if payout > HIGH_VALUE_LIMIT:
        flags.append("HIGH_VALUE")

    return {
        "flags": flags,
        "policy_active": active,
        "duplicate_of": duplicate_of,
        "total_loss": total_loss,
        "gross_estimate_inr": gross,
    }


def integrity_flags(claim: dict, policy: dict) -> list:
    """Estimate sanity checks (job-card padding, duplicate lines, etc).
    Internal signals for the ops desk — they never auto-reject; a human decides."""
    out = []
    lines = claim.get("estimate") or []

    names = [(l.get("item") or "").strip().lower() for l in lines]
    dupes = sorted({n for n in names if n and names.count(n) > 1})
    if dupes:
        out.append(
            {
                "code": "ESTIMATE_DUPLICATE_LINES",
                "reason": f"The same item is listed more than once: {', '.join(dupes)}. Possible job-card padding.",
            }
        )

    gross = sum(int(l.get("amount_inr") or 0) for l in lines)
    labour = sum(
        int(l.get("amount_inr") or 0) for l in lines if (l.get("part_type") or "").lower() == "labour"
    )
    if gross > 0 and labour / gross > 0.4:
        out.append(
            {
                "code": "LABOUR_HEAVY_ESTIMATE",
                "reason": f"Labour is ₹{labour:,} of the ₹{gross:,} estimate ({labour / gross:.0%}). Above the 40% norm.",
            }
        )

    questionable = [
        l
        for l in lines
        if any(k in (l.get("item") or "").lower() for k in
               ("job card", "handling", "consumable", "polishing", "washing", "cleaning", "service charge"))
    ]
    if questionable:
        items = ", ".join(l.get("item", "") for l in questionable)
        out.append(
            {
                "code": "QUESTIONABLE_CHARGES",
                "reason": f"Garage added admin-style charges ({items}). Verify these are real repair work.",
            }
        )

    claim_type = claim.get("claim_type")
    if claim_type == "glass":
        mismatched = [l for l in lines if (l.get("part_type") or "").lower() in ("metal", "plastic")]
        if mismatched:
            out.append(
                {
                    "code": "PART_MISMATCH",
                    "reason": "Glass-only claim includes metal/plastic lines. Check the garage's copy.",
                }
            )
    if claim_type == "theft":
        repair = [l for l in lines if (l.get("part_type") or "").lower() != "total"]
        if repair:
            out.append(
                {
                    "code": "THEFT_WITH_REPAIR_LINES",
                    "reason": "Theft claim carries itemised repair lines — theft pays IDV minus deductible.",
                }
            )

    for l in lines:
        if int(l.get("amount_inr") or 0) > policy["idv_inr"]:
            out.append(
                {
                    "code": "LINE_EXCEEDS_IDV",
                    "reason": f"'{l.get('item', '')}' costs more than the car's IDV (₹{policy['idv_inr']:,}).",
                }
            )
            break

    return out


def evaluate(claim: dict, policy: dict, garage: dict, prior_claims: list) -> dict:
    """Full playbook: payout + flags + triage (R1–R8, first match wins) + notifications.
    Returns the contract shape plus a transparent trace."""
    trace = []

    zd = zero_dep_state(policy, prior_claims)
    payout_info = compute_payout(claim, policy, zd["applies"])
    payout = payout_info["estimated_payable_inr"]
    f = compute_flags(claim, policy, garage, prior_claims, payout)

    flags = list(f["flags"])
    if zd["exhausted"]:
        flags.append("ZERO_DEP_EXHAUSTED")

    missing = [
        d for d in DOC_REQUIREMENTS.get(claim.get("claim_type", ""), [])
        if d not in (claim.get("documents_submitted") or [])
    ]

    ncb_stake = ncb_at_stake(policy)

    # ---- triage: first matching rule wins (B3) ----
    if not f["policy_active"]:
        status = "REJECT_RECOMMENDED"
        payout = 0
        reason = (
            f"R1: policy {policy['policy_no']} ran {policy['start_date']} → {policy['end_date']}, "
            f"incident {claim['incident_date']} is outside it → REJECT_RECOMMENDED, payout ₹0"
        )
        rule = "R1"
    elif has_exclusion(claim):
        status = "REJECT_RECOMMENDED"
        payout = 0
        decl = claim.get("declarations") or {}
        why = (
            "cause was mechanical/electrical breakdown or wear & tear"
            if (decl.get("cause") or "") in CAUSE_EXCLUSIONS
            else "a policy exclusion applies (M-6: licence / alcohol / commercial use)"
        )
        reason = f"R2: {why} → REJECT_RECOMMENDED, payout ₹0. A human confirms before the customer is told."
        rule = "R2"
    elif missing:
        status = "DOCS_PENDING"
        reason = f"R3: required documents missing ({', '.join(missing)}) → DOCS_PENDING. Payout still estimated at ₹{payout:,}."
        rule = "R3"
    elif claim.get("claim_type") == "theft" or f["total_loss"] or payout > HIGH_VALUE_LIMIT:
        bits = []
        if claim.get("claim_type") == "theft":
            bits.append("theft claim")
        if f["total_loss"]:
            bits.append(f"gross estimate ₹{f['gross_estimate_inr']:,} > 75% of IDV ₹{policy['idv_inr']:,}")
        if payout > HIGH_VALUE_LIMIT:
            bits.append(f"payout ₹{payout:,} > ₹1,00,000")
        status = "SENIOR_REVIEW"
        reason = f"R4: {'; '.join(bits)} → SENIOR_REVIEW"
        rule = "R4"
    elif "EARLY_CLAIM" in flags or "LATE_INTIMATION" in flags or "DUPLICATE_SUSPECTED" in flags:
        bits = [b for b in ("EARLY_CLAIM", "LATE_INTIMATION", "DUPLICATE_SUSPECTED") if b in flags]
        status = "MANUAL_REVIEW"
        reason = f"R5: {', '.join(bits)} → MANUAL_REVIEW"
        rule = "R5"
    elif ncb_stake > 0 and payout < ncb_stake:
        status = "CUSTOMER_CONFIRMATION_PENDING"
        flags.append("NCB_ADVISORY")
        reason = (
            f"R6: payout ₹{payout:,} < NCB at stake ₹{ncb_stake:,} → the customer decides "
            f"whether claiming is worth losing the no-claim bonus"
        )
        rule = "R6"
    elif payout <= FAST_TRACK_LIMIT and garage and garage.get("network"):
        status = "FAST_TRACK_APPROVED"
        reason = (
            f"R7: payout ₹{payout:,} ≤ ₹{FAST_TRACK_LIMIT:,} and garage "
            f"{garage.get('name', garage.get('garage_id', ''))} is in-network → FAST_TRACK_APPROVED"
        )
        rule = "R7"
    else:
        status = "MANUAL_REVIEW"
        why = []
        if garage and not garage.get("network"):
            why.append(f"garage {garage.get('name', '')} is out of network (reimbursement)")
        if payout > FAST_TRACK_LIMIT:
            why.append(f"payout ₹{payout:,} above the ₹{FAST_TRACK_LIMIT:,} fast-track limit")
        reason = f"R8: {'; '.join(why) or 'no fast-track rule matched'} → MANUAL_REVIEW"
        rule = "R8"

    trace.append(_trace("payout", True, _payout_reason(payout_info, zd)))
    trace.append(_trace(rule, True, reason))

    # ---- notifications (B4): rejections are never sent automatically ----
    notifications = ["ACK"]
    if status == "DOCS_PENDING":
        notifications.append("DOCS_MISSING")
    elif status == "FAST_TRACK_APPROVED":
        notifications.append("APPROVED")
    elif status == "CUSTOMER_CONFIRMATION_PENDING":
        notifications.append("NCB_ADVISORY")

    return {
        "claim_id": claim.get("claim_id"),
        "status": status,
        "flags": flags,
        "estimated_payable_inr": payout,
        "missing_documents": missing,
        "notifications": notifications,
        "trace": trace,
        "payout_info": payout_info,
        "ncb_at_stake_inr": ncb_stake,
        "zero_dep": zd,
        "duplicate_of": f["duplicate_of"],
    }


def _payout_reason(payout_info: dict, zd: dict) -> str:
    if payout_info["zero_dep_applies"]:
        return (
            f"Zero-dep add-on applies (no depreciation, {zd['approved_count']}/2 claims used). "
            f"₹{payout_info['depreciated_subtotal_inr']:,} − ₹1,000 deductible → ₹{payout_info['estimated_payable_inr']:,}"
        )
    lines_txt = ", ".join(
        f"{b['item'] or b['part_type']} {b['depreciation_pct']}%" for b in payout_info["lines"]
    )
    return (
        f"Depreciation applied ({lines_txt or 'no lines'}). "
        f"₹{payout_info['depreciated_subtotal_inr']:,} − ₹1,000 deductible → ₹{payout_info['estimated_payable_inr']:,}"
    )


def run_sla(claims: list, now: str) -> list:
    """B5 SLA job. Pure: takes claim dicts + a given 'now', returns actions.
    S1 reminder, S2 auto-close, S3 breach."""
    from datetime import datetime

    def _dt(s):
        return datetime.fromisoformat(str(s))

    now_dt = _dt(now)
    actions = []
    for c in claims:
        if c.get("status") == "DOCS_PENDING":
            base = c.get("last_reminder_at") or c.get("status_updated_at")
            hours = (now_dt - _dt(base)).total_seconds() / 3600
            days_since_update = (now_dt - _dt(c["status_updated_at"])).total_seconds() / 86400
            if c.get("reminders_sent", 0) < 3 and hours >= 72:
                actions.append({"claim_id": c["claim_id"], "action": "REMINDER_SENT"})
            elif c.get("reminders_sent", 0) >= 3 and days_since_update >= 15:
                actions.append({"claim_id": c["claim_id"], "action": "AUTO_CLOSED"})
        elif c.get("status") in ("MANUAL_REVIEW", "SENIOR_REVIEW"):
            hours = (now_dt - _dt(c["status_updated_at"])).total_seconds() / 3600
            if hours > 48:
                actions.append({"claim_id": c["claim_id"], "action": "SLA_BREACH"})
    return actions


# Pre-breach escalation clocks (B5 companion): how long each non-terminal
# status may sit before it needs urgent attention. limit_h is the promise
# we made (or the cadence for customer-side waits); APPROACHING starts at
# 80% of the limit — that's the "urgent attention" bar, before any breach.
SLA_CLOCKS = {
    "MANUAL_REVIEW": {"limit_h": 48, "owner": "ops", "watch": "Decision promised within 48 hours"},
    "SENIOR_REVIEW": {"limit_h": 48, "owner": "ops", "watch": "Decision promised within 48 hours"},
    "REJECT_RECOMMENDED": {"limit_h": 24, "owner": "ops", "watch": "Senior confirmation expected within 24 hours"},
    "SURVEY_PENDING": {"limit_h": 48, "owner": "surveyor", "watch": "Surveyor assessment expected within 48 hours"},
    "CUSTOMER_CONFIRMATION_PENDING": {"limit_h": 72, "owner": "customer", "watch": "Waiting for the customer's confirmation"},
    "DOCS_PENDING": {"limit_h": 72, "owner": "customer", "watch": "Documents requested — reminder cadence is 72 hours"},
}

APPROACHING_AT = 0.8


def sla_clock(claim: dict, now: str) -> dict | None:
    """Pre-breach escalation clock. Pure, like run_sla. Returns None for
    statuses without a clock (terminal / flowing claims).
    level: OK → APPROACHING (>=80% of the limit, the urgent-attention bar)
    → BREACHED (past the promise)."""
    from datetime import datetime

    cfg = SLA_CLOCKS.get(claim.get("status"))
    if not cfg:
        return None

    def _dt(s):
        return datetime.fromisoformat(str(s))

    # DOCS_PENDING's reminder clock restarts on every reminder (mirrors run_sla).
    if claim.get("status") == "DOCS_PENDING":
        base = claim.get("last_reminder_at") or claim.get("status_updated_at")
    else:
        base = claim.get("status_updated_at")
    if not base:
        return None

    elapsed_h = (datetime.fromisoformat(str(now)) - _dt(base)).total_seconds() / 3600
    remaining_h = cfg["limit_h"] - elapsed_h
    if remaining_h <= 0:
        level = "BREACHED"
    elif elapsed_h >= cfg["limit_h"] * APPROACHING_AT:
        level = "APPROACHING"
    else:
        level = "OK"
    return {
        "limit_h": cfg["limit_h"],
        "elapsed_h": round(elapsed_h, 2),
        "remaining_h": round(remaining_h, 2),
        "level": level,
        "owner": cfg["owner"],
        "watch": cfg["watch"],
    }
