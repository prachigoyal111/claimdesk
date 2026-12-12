from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim, ClaimEvent, Garage, Notification, Policy
from ..rules.engine import evaluate, integrity_flags
from ..rules.vocab import ALLOWED_STATUSES, DOC_REQUIREMENTS, STATUS_INFO
from ..utils import now_ist
from .lookups import policy_dict

router = APIRouter(prefix="/api", tags=["claims"])

UPLOADS = Path(__file__).resolve().parents[3] / "uploads"


# ---------- serialization ----------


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
        "photos": c.photos or [],
        "docs_verified": c.docs_verified or {},
        "policy": policy_dict(policy) if policy else None,
    }


def _next_claim_id(db: Session) -> str:
    nums = [
        int(c.claim_id.split("-")[1])
        for c in db.query(Claim.claim_id).all()
        if c.claim_id.startswith("CL-") and c.claim_id.split("-")[1].isdigit()
    ]
    return f"CL-{max(nums + [200]) + 1:04d}"


def _event(db, claim_id, actor, kind, message, from_status=None, to_status=None, detail=None, created_at=None):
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


def _notify(db, claim_id, template, payload=None, to_role="customer"):
    db.add(
        Notification(
            claim_id=claim_id,
            created_at=now_ist(),
            to_role=to_role,
            template=template,
            payload=payload,
        )
    )


def claim_events(db, claim_id):
    events = (
        db.query(ClaimEvent)
        .filter(ClaimEvent.claim_id == claim_id)
        .order_by(ClaimEvent.created_at.asc(), ClaimEvent.id.asc())
        .all()
    )
    return [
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


def claim_notifications(db, claim_id):
    notifications = (
        db.query(Notification)
        .filter(Notification.claim_id == claim_id)
        .order_by(Notification.created_at.asc(), Notification.id.asc())
        .all()
    )
    return [
        {
            "id": n.id,
            "created_at": n.created_at,
            "to_role": n.to_role,
            "template": n.template,
            "payload": n.payload,
        }
        for n in notifications
    ]


# ---------- queue & detail ----------


@router.get("/claims")
def list_claims(status: Optional[str] = None, q: Optional[str] = None, db: Session = Depends(get_db)):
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
    row = claim_row(claim, db)
    row["events"] = claim_events(db, claim_id)
    row["notifications"] = claim_notifications(db, claim_id)
    return row


# ---------- filing ----------


@router.post("/claims")
def file_claim(body: dict, db: Session = Depends(get_db)):
    """File a claim. Body shape matches practice_claims.json entries (contract endpoint)."""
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

    prior = [
        {"status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
        for c in db.query(Claim).filter(Claim.policy_no == policy_no).all()
    ]
    garage_dict = {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network}

    # Contract path: a claim WITH an estimate triages immediately (judges' script shape).
    # Customer path: no estimate yet → the claim waits for the surveyor, who validates
    # the documents, inspects and adds the itemised assessment (POST /claims/{id}/survey).
    has_estimate = any(int(l.get("amount_inr") or 0) > 0 for l in claim_input["estimate"])
    if not has_estimate:
        from ..rules.vocab import DOC_REQUIREMENTS

        missing = [
            d for d in DOC_REQUIREMENTS.get(claim_type, [])
            if d not in claim_input["documents_submitted"]
        ]
        if missing:
            result = {
                "status": "DOCS_PENDING",
                "flags": [],
                "estimated_payable_inr": None,
                "missing_documents": missing,
                "notifications": ["ACK", "DOCS_MISSING"],
                "trace": [
                    {"rule": "B1-docs", "matched": True,
                     "reason": f"required documents missing ({', '.join(missing)}) → DOCS_PENDING"},
                    {"rule": "survey", "matched": True,
                     "reason": "no repair estimate yet — after the documents arrive, the surveyor inspects and assesses"},
                ],
            }
        else:
            result = {
                "status": "SURVEY_PENDING",
                "flags": [],
                "estimated_payable_inr": None,
                "missing_documents": [],
                "notifications": ["ACK"],
                "trace": [
                    {"rule": "B1-docs", "matched": False, "reason": "all required documents present"},
                    {"rule": "survey", "matched": True,
                     "reason": "no repair estimate yet — surveyor will validate documents, review photos and assess the damage"},
                ],
            }
        integrity = []
    else:
        result = evaluate(claim_input, policy_dict(policy), garage_dict, prior)
        integrity = integrity_flags(claim_input, policy_dict(policy))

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
        engine_trace={
            "engine": result["trace"],
            "flags": result["flags"],
            "payout": result.get("payout_info"),
            "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
            "integrity": integrity,
        },
        photos=[],
    )
    db.add(claim)

    _event(db, claim_id, actor="customer", kind="filed", message="Claim filed",
           to_status=result["status"], created_at=reported_at)
    _event(db, claim_id, actor="engine", kind="status_change",
           message=result["trace"][-1]["reason"], to_status=result["status"], created_at=reported_at)

    payload = {
        "missing_documents": result["missing_documents"],
        "estimated_payable_inr": result["estimated_payable_inr"],
        "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
    }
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


# ---------- ops actions ----------

class StatusUpdate(BaseModel):
    status: str
    note: str = ""


def _customer_notification_for_status(db, claim, new_status, reason):
    """Every ops decision reaches the customer, in words, with the reason.
    REJECT_RECOMMENDED stays silent (B4): a human must confirm first — that's
    the REJECTED transition below."""
    if new_status == "REJECT_RECOMMENDED":
        return  # human confirmation pending — no automatic message
    if new_status == "REJECTED":
        _notify(db, claim.claim_id, "REJECTED", {"reason": reason})
    elif new_status in ("APPROVED", "FAST_TRACK_APPROVED"):
        amount = claim.approved_amount_inr or claim.estimated_payable_inr
        _notify(db, claim.claim_id, "APPROVED", {"amount_inr": amount, "reason": reason})
    elif new_status == "SETTLED":
        amount = claim.approved_amount_inr or claim.estimated_payable_inr
        _notify(db, claim.claim_id, "SETTLED", {"amount_inr": amount, "reason": reason})
    elif new_status == "DOCS_PENDING":
        _notify(db, claim.claim_id, "DOCS_MISSING", {"missing_documents": claim.missing_documents})
    elif new_status == "AUTO_CLOSED":
        _notify(db, claim.claim_id, "AUTO_CLOSED")
    else:
        label = STATUS_INFO.get(new_status, {}).get("label", new_status)
        _notify(db, claim.claim_id, "STATUS_UPDATE", {"status": new_status, "label": label, "reason": reason})


@router.patch("/claims/{claim_id}/status")
def update_status(claim_id: str, body: StatusUpdate, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if body.status not in ALLOWED_STATUSES:
        raise HTTPException(status_code=422, detail=f"Unknown status {body.status}.")
    if body.status == claim.status:
        raise HTTPException(status_code=422, detail="Claim is already in that status.")
    if not body.note.strip():
        raise HTTPException(
            status_code=422,
            detail="Add a short reason — the customer will see it, and it goes into the audit trail.",
        )

    from_status = claim.status
    claim.status = body.status
    claim.status_updated_at = now_ist()
    reason = body.note.strip()
    _event(db, claim_id, actor="ops", kind="status_change", message=reason,
           from_status=from_status, to_status=body.status)
    _customer_notification_for_status(db, claim, body.status, reason)
    db.commit()
    return get_claim(claim_id, db)


class SurveyBody(BaseModel):
    """The surveyor's on-site assessment: itemised damage copy + document validation."""
    estimate: list = []       # [{item, part_type, amount_inr}]
    docs_verified: dict = {}  # {"RC": true, "DRIVING_LICENCE": true, ...}
    note: str = ""


@router.post("/claims/{claim_id}/survey")
def submit_survey(claim_id: str, body: SurveyBody, db: Session = Depends(get_db)):
    """Surveyor completes the assessment → the engine triages the now-complete claim."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if claim.status not in ("SURVEY_PENDING", "DOCS_PENDING"):
        raise HTTPException(
            status_code=422,
            detail=f"Claim is {claim.status} — only claims awaiting survey or documents can be surveyed.",
        )

    # Documents the surveyor validated count as held (they've seen the physical copies).
    # The surveyor's own itemised assessment satisfies REPAIR_ESTIMATE — the customer
    # never had to chase a garage estimate in the first place.
    verified = {k: v for k, v in (body.docs_verified or {}).items() if v}
    docs_submitted = sorted(set(claim.documents_submitted or []) | set(verified.keys()))
    if any(int(l.get("amount_inr") or 0) > 0 for l in (body.estimate or [])):
        docs_submitted = sorted(set(docs_submitted) | {"REPAIR_ESTIMATE"})
        verified["REPAIR_ESTIMATE"] = True

    claim.estimate = body.estimate or []
    claim.documents_submitted = docs_submitted
    claim.docs_verified = body.docs_verified or {}

    policy = db.query(Policy).filter(Policy.policy_no == claim.policy_no).first()
    garage = db.query(Garage).filter(Garage.garage_id == claim.garage_id).first()
    claim_input = {
        "claim_id": claim.claim_id,
        "policy_no": claim.policy_no,
        "claim_type": claim.claim_type,
        "incident_date": claim.incident_date,
        "reported_at": claim.reported_at,
        "garage_id": claim.garage_id,
        "declarations": claim.declarations or {},
        "documents_submitted": docs_submitted,
        "estimate": claim.estimate,
    }
    prior = [
        {"status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
        for c in db.query(Claim).filter(Claim.policy_no == claim.policy_no).all()
        if c.claim_id != claim.claim_id
    ]
    result = evaluate(
        claim_input,
        policy_dict(policy),
        {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network},
        prior,
    )
    integrity = integrity_flags(claim_input, policy_dict(policy))

    from_status = claim.status
    claim.status = result["status"]
    claim.status_updated_at = now_ist()
    claim.estimated_payable_inr = result["estimated_payable_inr"]
    claim.missing_documents = result["missing_documents"]
    claim.engine_trace = {
        "engine": result["trace"],
        "flags": result["flags"],
        "payout": result["payout_info"],
        "ncb_at_stake_inr": result["ncb_at_stake_inr"],
        "integrity": integrity,
        "survey": {
            "docs_verified": verified,
            "note": body.note.strip(),
            "completed_at": now_ist(),
        },
    }

    _event(db, claim_id, actor="ops", kind="survey",
           message=body.note.strip() or "Survey completed — documents verified, itemised assessment added",
           from_status=from_status, to_status=result["status"])
    _event(db, claim_id, actor="engine", kind="status_change",
           message=result["trace"][-1]["reason"], from_status=from_status, to_status=result["status"])

    payload = {
        "missing_documents": result["missing_documents"],
        "estimated_payable_inr": result["estimated_payable_inr"],
        "ncb_at_stake_inr": result["ncb_at_stake_inr"],
    }
    for template in result["notifications"]:
        _notify(db, claim_id, template, payload)

    db.commit()
    return get_claim(claim_id, db)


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
    return get_claim(claim_id, db)


class MessageBody(BaseModel):
    message: str


@router.post("/claims/{claim_id}/message")
def message_customer(claim_id: str, body: MessageBody, db: Session = Depends(get_db)):
    """Ops → customer free-form message, delivered to the customer's inbox."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if not body.message.strip():
        raise HTTPException(status_code=422, detail="Message cannot be empty.")
    _notify(db, claim_id, "CUSTOM_MESSAGE", {"message": body.message.strip()})
    _event(db, claim_id, actor="ops", kind="note", message=f"Message to customer: {body.message.strip()}")
    db.commit()
    return get_claim(claim_id, db)


@router.post("/claims/{claim_id}/docs-received")
def docs_received(claim_id: str, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if claim.status != "DOCS_PENDING":
        raise HTTPException(status_code=422, detail="Claim is not waiting for documents.")

    claim.documents_submitted = sorted(set(claim.documents_submitted) | set(claim.missing_documents))
    claim.missing_documents = []
    from_status = claim.status
    claim.status = "SURVEY_PENDING" if not claim.estimate else "MANUAL_REVIEW"
    claim.status_updated_at = now_ist()
    _event(db, claim_id, actor="ops", kind="docs_received",
           message="Documents received — moved to survey" if claim.status == "SURVEY_PENDING" else "Documents received — moved to review",
           from_status=from_status, to_status=claim.status)
    _notify(db, claim_id, "STATUS_UPDATE", {
        "status": claim.status,
        "label": STATUS_INFO[claim.status]["label"],
        "reason": "Thanks — we've got your documents."
                  + (" A surveyor will now inspect and assess the damage." if claim.status == "SURVEY_PENDING" else " The review has started."),
    })
    db.commit()
    return get_claim(claim_id, db)


# ---------- photos ----------


class PhotoUpload(BaseModel):
    files: list[dict]  # [{name, data_base64}]


@router.post("/claims/{claim_id}/photos")
def upload_photos(claim_id: str, body: PhotoUpload, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if not body.files:
        raise HTTPException(status_code=422, detail="Pick at least one photo.")

    import base64

    dest = UPLOADS / claim_id
    dest.mkdir(parents=True, exist_ok=True)
    saved = []
    updated = list(claim.photos or [])
    for f in body.files:
        raw = f.get("data_base64") or ""
        if "," in raw:  # strip data URL prefix
            raw = raw.split(",", 1)[1]
        try:
            data = base64.b64decode(raw)
        except Exception:
            raise HTTPException(status_code=422, detail=f"Couldn't read {f.get('name', 'a photo')}.")
        suffix = Path(f.get("name") or "photo.jpg").suffix or ".jpg"
        name = f"{datetime.now().strftime('%H%M%S%f')}_{len(updated)}{suffix}"
        (dest / name).write_bytes(data)
        entry = {"file": f"/api/uploads/{claim_id}/{name}", "name": f.get("name"), "uploaded_at": now_ist()}
        saved.append(entry)
        updated.append(entry)
    claim.photos = updated

    _event(db, claim_id, actor="customer", kind="note",
           message=f"{len(saved)} incident photo{'s' if len(saved) != 1 else ''} uploaded")
    db.commit()
    return get_claim(claim_id, db)


@router.post("/claims/{claim_id}/photos-reviewed")
def photos_reviewed(claim_id: str, db: Session = Depends(get_db)):
    """Reviewer confirms they looked at the photos (audit, not CV)."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    _event(db, claim_id, actor="ops", kind="note", message="Incident photos reviewed")
    db.commit()
    return get_claim(claim_id, db)
