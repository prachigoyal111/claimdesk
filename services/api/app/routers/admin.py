from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim, ClaimEvent, Notification
from ..rules.engine import run_sla
from ..rules.vocab import STATUS_INFO
from ..seed import seed_db
from ..utils import now_ist

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/reset")
def reset():
    """Restore the database to exactly the seed data."""
    counts = seed_db()
    return {"status": "ok", "counts": counts}


@router.post("/run-sla")
def run_sla_endpoint(body: dict, db: Session = Depends(get_db)):
    """B5: SLA job on demand with a given 'now' (or real IST time).
    Returns the contract shape {actions: [{claim_id, action}]}."""
    now = body.get("now") or now_ist()
    claims = [
        {
            "claim_id": c.claim_id,
            "status": c.status,
            "status_updated_at": c.status_updated_at,
            "reminders_sent": c.reminders_sent,
            "last_reminder_at": c.last_reminder_at,
        }
        for c in db.query(Claim).all()
    ]
    actions = run_sla(claims, now)

    for a in actions:
        claim = db.query(Claim).filter(Claim.claim_id == a["claim_id"]).first()
        if not claim:
            continue
        if a["action"] == "REMINDER_SENT":
            claim.reminders_sent += 1
            claim.last_reminder_at = now
            db.add(Notification(claim_id=claim.claim_id, created_at=now, to_role="customer",
                                template="REMINDER", payload={"missing_documents": claim.missing_documents}))
            db.add(ClaimEvent(claim_id=claim.claim_id, created_at=now, actor="system", kind="reminder",
                              message="Reminder sent: documents still pending"))
        elif a["action"] == "AUTO_CLOSED":
            claim.status = "AUTO_CLOSED"
            claim.status_updated_at = now
            db.add(Notification(claim_id=claim.claim_id, created_at=now, to_role="customer",
                                template="AUTO_CLOSED"))
            db.add(ClaimEvent(claim_id=claim.claim_id, created_at=now, actor="system", kind="status_change",
                              message="Auto-closed: 3 reminders sent and 15 days passed with no documents",
                              from_status="DOCS_PENDING", to_status="AUTO_CLOSED"))
        elif a["action"] == "SLA_BREACH":
            # Ops escalation — once, not on every subsequent run of the job.
            already_ops = (
                db.query(Notification)
                .filter(
                    Notification.claim_id == claim.claim_id,
                    Notification.template == "SLA_BREACH",
                    Notification.to_role == "ops_lead",
                )
                .first()
            )
            if not already_ops:
                db.add(Notification(claim_id=claim.claim_id, created_at=now, to_role="ops_lead",
                                    template="SLA_BREACH", payload={"status": claim.status}))
                db.add(ClaimEvent(claim_id=claim.claim_id, created_at=now, actor="system", kind="sla_breach",
                                  message=f"SLA breach: {STATUS_INFO.get(claim.status, {}).get('label', claim.status)} for over 48 hours"))
            # Customer hears it from us first (B4 spirit: honest, never silent) —
            # a proactive status update, once, even though no decision is made yet.
            already_customer = (
                db.query(Notification)
                .filter(
                    Notification.claim_id == claim.claim_id,
                    Notification.template == "SLA_DELAY",
                    Notification.to_role == "customer",
                )
                .first()
            )
            if not already_customer:
                db.add(Notification(
                    claim_id=claim.claim_id, created_at=now, to_role="customer",
                    template="SLA_DELAY",
                    payload={"status": claim.status, "reason": "We promised you an update within 48 hours, and we're a little past that — "
                                       "your claim is with our senior team right now and it's the next thing on their desk. "
                                       "Nothing is needed from you; we'll reach out the moment there's a decision."}))
    db.commit()
    return {"actions": actions}
