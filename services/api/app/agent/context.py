"""Builds the grounded context for the copilot: a compact, factual digest of
one claim. This is ALL the agent knows — no invented policy facts. Reuses
claim_row (single source of truth) plus events and notifications."""
from ..models import Claim, Policy, Garage
from ..rules.engine import sla_clock
from ..rules.vocab import STATUS_INFO
from ..utils import now_ist
from ..routers.lookups import policy_dict


def _inr(n) -> str:
    return f"₹{(n or 0):,.0f}"


def build_context(db, claim: Claim) -> dict:
    from ..routers.claims import claim_row  # local import: avoid circular

    row = claim_row(claim, db)
    events = [
        {"at": e.created_at, "actor": e.actor, "kind": e.kind, "message": e.message}
        for e in sorted(claim.events, key=lambda x: x.created_at)[-25:]
    ] if hasattr(claim, "events") else []
    chat = [e for e in events if e["kind"] == "chat"][-12:]

    policy = db.query(Policy).filter(Policy.policy_no == claim.policy_no).first()
    garage = db.query(Garage).filter(Garage.garage_id == claim.garage_id).first()
    trace = claim.engine_trace or {}

    doc_notes = [
        {"doc": d.get("doc_type"), "status": d.get("status"), "note": d.get("note")}
        for d in (claim.doc_uploads or [])
        if d.get("note")
    ]

    sla = sla_clock(
        {
            "status": claim.status,
            "status_updated_at": claim.status_updated_at,
            "last_reminder_at": claim.last_reminder_at,
        },
        now_ist(),
    )

    return {
        "claim_id": claim.claim_id,
        "status": claim.status,
        "status_label": (STATUS_INFO.get(claim.status) or {}).get("label", claim.status),
        "claim_type": claim.claim_type,
        "incident_date": claim.incident_date,
        "reported_at": claim.reported_at,
        "description": claim.description,
        "declarations": claim.declarations or {},
        "policy": {
            "policy_no": claim.policy_no,
            "holder": (policy.holder_first_name if policy else None),
            "idv": (policy.idv_inr if policy else None),
            "policy_active": bool(policy and policy.end_date and str(policy.end_date) >= claim.incident_date),
            "zero_dep": (policy.zero_dep_addon if policy else None),
            "ncb_percent": (policy.ncb_percent if policy else None),
        },
        "vehicle_reg": (policy.vehicle_reg_no if policy else None),
        "garage": ({"name": garage.name, "network": garage.network} if garage else None),
        "estimate_lines": claim.estimate or [],
        "estimate_total": row["estimate_total_inr"],
        "estimated_payable": claim.estimated_payable_inr,
        "approved_amount": claim.approved_amount_inr,
        "payout_trace": trace.get("payout"),
        "matched_rule": trace.get("matched_rule"),
        "flags": trace.get("flags") or [],
        "integrity_flags": trace.get("integrity") or [],
        "documents_submitted": claim.documents_submitted or [],
        "missing_documents": claim.missing_documents or [],
        "doc_validation_notes": doc_notes,
        "photos_count": len(claim.photos or []),
        "photos_reviewed": bool((claim.docs_verified or {}).get("photos_reviewed")),
        "sla_clock": sla,
        "reminders_sent": claim.reminders_sent,
        "recent_events": events,
        "recent_chat": chat,
        "customer_notifications": [
            {"template": n.template, "message": (n.payload or {}).get("reason") or (n.payload or {}).get("message")}
            for n in claim.notifications
            if n.to_role == "customer"
        ][-8:] if hasattr(claim, "notifications") else [],
    }


def context_as_text(ctx: dict) -> str:
    """The claim digest as readable text for the LLM prompt."""
    p = ctx.get("payout_trace") or {}
    lines = "\n".join(
        f"  - {l.get('item') or l.get('part_type')}: assessed {_inr(l.get('amount_inr'))}, "
        f"depreciation {l.get('depreciation_pct', 0)}%, payable {_inr(l.get('payable_inr') or l.get('amount_inr'))}"
        for l in (ctx.get("estimate_lines") or [])
    )
    flags = ", ".join(ctx.get("flags") or []) or "none"
    integrity = "; ".join(
        f if isinstance(f, str) else f.get("note", "") for f in (ctx.get("integrity_flags") or [])
    ) or "none"
    doc_notes = "\n".join(
        f"  - {d['doc']}: {d['status']} — {d['note']}" for d in (ctx.get("doc_validation_notes") or [])
    ) or "  - none"
    sla = ctx.get("sla_clock")
    if sla:
        left = "overdue" if sla["remaining_h"] < 0 else f"{sla['remaining_h']}h left"
        sla_txt = (
            f"{sla['level']} — {sla['elapsed_h']}h elapsed of {sla['limit_h']}h limit "
            f"({left}), on the {sla['owner']} side"
        )
    else:
        sla_txt = "no clock (terminal or flowing)"
    chat_txt = "\n".join(f"  [{e['actor']}] {e['message'][:160]}" for e in (ctx.get("recent_chat") or [])) or "  - none"
    notifs = "\n".join(
        f"  - {n['template']}: {(n.get('message') or '')[:120]}" for n in (ctx.get("customer_notifications") or [])
    ) or "  - none"

    return f"""CLAIM {ctx['claim_id']} — {ctx['status']} ({ctx['status_label']})
Type: {ctx['claim_type']} · incident {ctx['incident_date']} · reported {ctx['reported_at']}
Customer: {ctx['policy'].get('holder')} · vehicle {ctx['vehicle_reg']} · policy {ctx['policy'].get('policy_no')}
Policy: IDV {_inr(ctx['policy'].get('idv'))}, active={ctx['policy'].get('policy_active')}, zero-dep addon={ctx['policy'].get('zero_dep')}, NCB {ctx['policy'].get('ncb_percent')}%
Garage: {ctx['garage']}
Description: {ctx['description']}
Declarations: {ctx['declarations']}

SLA CLOCK: {sla_txt}
RULE FLAGS: {flags}
INTEGRITY WARNINGS: {integrity}
Matched routing rule: {ctx.get('matched_rule') or 'n/a'}

Estimate ({len(ctx.get('estimate_lines') or [])} lines, total {_inr(ctx['estimate_total'])}):
{lines or '  - none yet (surveyor has not assessed)'}
Engine payout: depreciation {_inr(p.get('depreciated_subtotal_inr'))} − deductible {_inr(p.get('deductible_inr'))} → payable {_inr(ctx['estimated_payable'])}
Approved amount: {_inr(ctx['approved_amount']) if ctx['approved_amount'] is not None else 'not decided yet'}

Documents submitted: {', '.join(ctx['documents_submitted']) or 'none'}
Documents missing: {', '.join(ctx['missing_documents']) or 'none'}
Document validation notes:
{doc_notes}
Photos: {ctx['photos_count']} attached, reviewed={ctx['photos_reviewed']}
Reminders sent to customer: {ctx['reminders_sent']}

Recent chat with customer:
{chat_txt}
Recent customer notifications:
{notifs}"""
