"""Claim triage engine.

Level 1 status (by design, see DECISION_LOG):
    Only the B1 document check runs, so the end-to-end flow is real —
    a filed claim lands in the ops queue with the right status and the
    customer sees exactly which documents are missing.

Level 2 will extend this same pure module (no DB, no HTTP, no LLM):
    depreciation + zero-dep + deductible payout (Part A),
    flags (B2), triage rules R1–R8 (B3). Golden tests will pin all of it.
"""

from .vocab import DOC_REQUIREMENTS


def _trace(rule: str, matched: bool, reason: str) -> dict:
    return {"rule": rule, "matched": matched, "reason": reason}


def triage(claim: dict, policy: dict, garage: dict, prior_claims: list) -> dict:
    """Run the playbook on one new claim. Pure function — no side effects.

    Returns the contract shape:
    {status, flags, estimated_payable_inr, missing_documents, notifications, trace}
    """
    trace = []

    # --- B1: document check -------------------------------------------------
    required = DOC_REQUIREMENTS.get(claim.get("claim_type", ""), [])
    submitted = claim.get("documents_submitted", [])
    missing = [d for d in required if d not in submitted]
    trace.append(
        _trace(
            "B1-docs",
            bool(missing),
            f"missing: {', '.join(missing)}" if missing else "all required documents present",
        )
    )

    if missing:
        status = "DOCS_PENDING"
        notifications = ["ACK", "DOCS_MISSING"]
        reason = f"R3: required documents missing ({', '.join(missing)}) → DOCS_PENDING"
    else:
        # Level 1 placeholder: a complete claim waits for a human.
        # Level 2 replaces this with flags + payout + rules R1–R8.
        status = "MANUAL_REVIEW"
        notifications = ["ACK"]
        reason = "Level 1 placeholder: documents complete → MANUAL_REVIEW (engine R1–R8 arrives in Level 2)"

    trace.append(_trace("triage", True, reason))

    return {
        "status": status,
        "flags": [],
        "estimated_payable_inr": None,
        "missing_documents": missing,
        "notifications": notifications,
        "trace": trace,
    }
