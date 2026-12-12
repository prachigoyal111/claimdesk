from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim, ClaimEvent, Notification, Policy, Garage
from ..rules.engine import triage
from ..rules.vocab import ALLOWED_STATUSES, STATUS_INFO
from ..utils import now_ist
from .lookups import policy_dict

router = APIRouter(prefix="/api", tags=["claims"])


# ---------- serialization helpers ----------


def claim_row(c: Claim, db: Session) -> dict:
    policy = db.query(Policy).filter(Policy.policy_no == c.policy_no).first()
    garage = db.query(Garage).filter(Garage.garage_id == c.garage_id).first()
    return {
        "claim_id": c.claim_id,
        "policy_no": c.policy_no,
        "claim_type": c.claim_type,
        "incident_date": c.incident_date,
        "reported_at": c.reported_at,
        "garage_id": c.garage_id,
        "garage": {
            "name": garage.name,
            "city": garage.city,
            "network": garage.network,
        }
        if garage
        else None,
        "description": c.description,
        "declarations": c.declarations,
        "documents_submitted": c.documents_submitted,
        "missing_documents": c.missing_documents,
        "estimate": c.estimate,
        "estimate_total_inr": sum(int(e.get("amount_inr", 0)) for e in (c.estimate or [])),
        "status": c.status,
        "status_info": STATUS_INFO.get(c.status),
        "status_updated_at": c.status_updated_at,
        "reminders_sent": c.reminders_sent,
        "last_reminder_at": c.last_reminder_at,
        "estimated_payable_inr": c.estimated_payable_inr,
        "approved_amount_inr": c.approved_amount_inr,
        "engine_trace": c.engine_trace,
        "policy": policy_dict(policy) if policy else None,
    }


def _next_claim_id(db: Session) -> str:
    nums = [
        int(c.claim_id.split("-")[1])
        for c in db.query(Claim.claim_id).all()
        if c.claim_id.startswith("CL-") and c.claim_id.split("-")[1].isdigit()
    ]
    return f"CL-{max(nums + [200]) + 1:04d}"


def _event(
    db: Session,
    claim_id: str,
    actor: str,
    kind: str,
    message: str,
    from_status: Optional[str] = None,
    to_status: Optional[str] = None,
    detail: Optional[dict] = None,
    created_at: Optional[str] = None,
):
    db.add(
        ClaimEvent(
            claim_id=claim_id,
            created_at=created_at or now_ist(),
            actor=actor,
            kind=kind,
            from_status=from_status,
            to_status=to_status,
            message=message,
            detail=detail,
        )
    )


def _notify(db: Session, claim_id: str, template: str, payload: Optional[dict] = None):
    db.add(
        Notification(
            claim_id=claim_id,
            created_at=now_ist(),
            to_role="customer",
            template=template,
            payload=payload,
        )
    )


# ---------- endpoints ----------


@router.get("/claims")
def list_claims(
    status: Optional[str] = None,
    q: Optional[str] = None,
    db: Session = Depends(get_db),
):
    query = db.query(Claim)
    if status:
        query = query.filter(Claim.status == status)
    claims = query.order_by(Claim.reported_at.desc()).all()
    rows = [claim_row(c, db) for c in claims]
    if q:
        needle = q.strip().lower()
        rows = [
            r
            for r in rows
            if needle in r["claim_id"].lower()
            or needle in r["policy_no"].lower()
            or needle in (r["policy"] or {}).get("vehicle", {}).get("reg_no", "").lower()
            or needle in (r["policy"] or {}).get("holder_first_name", "").lower()
            or needle in (r["garage"] or {}).get("name", "").lower()
        ]
    return rows


@router.get("/claims/{claim_id}")
def get_claim(claim_id: str, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    events = (
        db.query(ClaimEvent)
        .filter(ClaimEvent.claim_id == claim_id)
        .order_by(ClaimEvent.created_at.asc(), ClaimEvent.id.asc())
        .all()
    )
    notifications = (
        db.query(Notification)
        .filter(Notification.claim_id == claim_id)
        .order_by(Notification.created_at.asc(), Notification.id.asc())
        .all()
    )
    row = claim_row(claim, db)
    row["events"] = [
        {
            "id": e.id,
            "created_at": e.created_at,
            "actor": e.actor,
            "kind": e.kind,
            "from_status": e.from_status,
            "to_status": e.to_status,
            "message": e.message,
            "detail": e.detail,
        }
        for e in events
    ]
    row["notifications"] = [
        {
            "id": n.id,
            "created_at": n.created_at,
            "to_role": n.to_role,
            "template": n.template,
            "payload": n.payload,
        }
        for n in notifications
    ]
    return row


@router.post("/claims")
def file_claim(body: dict, db: Session = Depends(get_db)):
    """File a claim. Body shape matches practice_claims.json entries."""
    policy_no = (body.get("policy_no") or "").strip().upper()
    if not policy_no:
        raise HTTPException(status_code=422, detail="Policy number is required.")
    policy = db.query(Policy).filter(Policy.policy_no == policy_no).first()
    if not policy:
        raise HTTPException(
            status_code=422,
            detail=f"We couldn't find policy {policy_no}. Check the policy number and try again.",
        )

    claim_type = body.get("claim_type") or ""
    if claim_type not in ("accident", "theft", "flood", "glass"):
        raise HTTPException(status_code=422, detail="Please choose what happened to your car.")

    if not body.get("incident_date"):
        raise HTTPException(status_code=422, detail="Please tell us the date of the incident.")

    garage_id = body.get("garage_id") or ""
    garage = db.query(Garage).filter(Garage.garage_id == garage_id).first()
    if not garage:
        raise HTTPException(status_code=422, detail="Please pick a garage.")

    claim_id = _next_claim_id(db)
    reported_at = body.get("reported_at") or now_ist()

    claim_input = {
        "claim_id": claim_id,
        "policy_no": policy_no,
        "claim_type": claim_type,
        "incident_date": body["incident_date"],
        "reported_at": reported_at,
        "garage_id": garage_id,
        "declarations": body.get("declarations", {}),
        "documents_submitted": body.get("documents_submitted", []),
        "estimate": body.get("estimate", []),
    }
    result = triage(
        claim_input,
        policy_dict(policy),
        {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network},
        [],
    )

    claim = Claim(
        claim_id=claim_id,
        policy_no=policy_no,
        claim_type=claim_type,
        incident_date=body["incident_date"],
        reported_at=reported_at,
        garage_id=garage_id,
        description=body.get("description", ""),
        declarations=body.get("declarations", {}),
        documents_submitted=body.get("documents_submitted", []),
        estimate=body.get("estimate", []),
        status=result["status"],
        status_updated_at=reported_at,
        estimated_payable_inr=result["estimated_payable_inr"],
        missing_documents=result["missing_documents"],
        engine_trace={"engine": result["trace"]},
    )
    db.add(claim)

    _event(
        db,
        claim_id,
        actor="customer",
        kind="filed",
        message="Claim filed",
        to_status=result["status"],
        created_at=reported_at,
    )
    _event(
        db,
        claim_id,
        actor="engine",
        kind="status_change",
        message=result["trace"][-1]["reason"],
        from_status=None,
        to_status=result["status"],
        created_at=reported_at,
    )

    payload = {"missing_documents": result["missing_documents"]}
    for template in result["notifications"]:
        _notify(db, claim_id, template, payload)

    db.commit()
    return {
        "claim_id": claim_id,
        "status": result["status"],
        "flags": result["flags"],
        "estimated_payable_inr": result["estimated_payable_inr"],
        "missing_documents": result["missing_documents"],
        "notifications": result["notifications"],
    }


class StatusUpdate(BaseModel):
    status: str
    note: Optional[str] = None


@router.patch("/claims/{claim_id}/status")
def update_status(claim_id: str, body: StatusUpdate, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if body.status not in ALLOWED_STATUSES:
        raise HTTPException(status_code=422, detail=f"Unknown status {body.status}.")
    if body.status == claim.status:
        raise HTTPException(status_code=422, detail="Claim is already in that status.")

    from_status = claim.status
    claim.status = body.status
    claim.status_updated_at = now_ist()
    message = body.note.strip() if body.note and body.note.strip() else f"Status changed to {body.status}"
    _event(db, claim_id, actor="ops", kind="status_change", message=message,
           from_status=from_status, to_status=body.status)

    db.commit()
    return claim_row(claim, db)


class NoteAdd(BaseModel):
    note: str


@router.post("/claims/{claim_id}/notes")
def add_note(claim_id: str, body: NoteAdd, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if not body.note.strip():
        raise HTTPException(status_code=422, detail="Note cannot be empty.")
    _event(db, claim_id, actor="ops", kind="note", message=body.note.strip())
    db.commit()
    return claim_row(claim, db)


@router.post("/claims/{claim_id}/docs-received")
def docs_received(claim_id: str, db: Session = Depends(get_db)):
    """Ops confirms the missing documents arrived → move out of DOCS_PENDING."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if claim.status != "DOCS_PENDING":
        raise HTTPException(status_code=422, detail="Claim is not waiting for documents.")

    claim.documents_submitted = sorted(
        set(claim.documents_submitted) | set(claim.missing_documents)
    )
    claim.missing_documents = []
    from_status = claim.status
    claim.status = "MANUAL_REVIEW"
    claim.status_updated_at = now_ist()
    _event(db, claim_id, actor="ops", kind="docs_received",
           message="Documents received — moved to review",
           from_status=from_status, to_status="MANUAL_REVIEW")
    db.commit()
    return claim_row(claim, db)


@router.get("/notifications")
def list_notifications(claim_id: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(Notification)
    if claim_id:
        query = query.filter(Notification.claim_id == claim_id)
    notifications = query.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(100).all()
    return [
        {
            "id": n.id,
            "claim_id": n.claim_id,
            "created_at": n.created_at,
            "to_role": n.to_role,
            "template": n.template,
            "payload": n.payload,
        }
        for n in notifications
    ]
