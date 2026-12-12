from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim, ClaimEvent, Garage, Notification, Policy
from ..rules.engine import CAUSE_EXCLUSIONS, evaluate, has_exclusion, integrity_flags, sla_clock
from ..rules.suggest import analyze_description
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
        "doc_uploads": c.doc_uploads or [],
        "policy": policy_dict(policy) if policy else None,
        "sla": sla_clock(
            {
                "status": c.status,
                "status_updated_at": c.status_updated_at,
                "last_reminder_at": c.last_reminder_at,
            },
            now_ist(),
        ),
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


def _has_ack(db, claim_id: str) -> bool:
    return (
        db.query(Notification)
        .filter(Notification.claim_id == claim_id, Notification.template == "ACK")
        .first()
        is not None
    )


def _new_notifications(db, claim_id: str, templates: list) -> list:
    """Drop the ACK on re-triage — the customer already got their acknowledgement."""
    acked = _has_ack(db, claim_id)
    return [t for t in templates if not (acked and t == "ACK")]


def route_claim(claim_input: dict, policy_d: dict, garage_d: dict, prior: list) -> dict:
    """One routing decision used everywhere (filing, doc upload, survey):
    - claim WITH an estimate → full engine triage (judges' contract shape)
    - claim WITHOUT an estimate → docs check, then SURVEY_PENDING
      (the surveyor assesses; the customer never estimates)"""
    from ..rules.vocab import DOC_REQUIREMENTS

    has_estimate = any(int(l.get("amount_inr") or 0) > 0 for l in claim_input.get("estimate") or [])
    if has_estimate:
        result = evaluate(claim_input, policy_d, garage_d, prior)
        result["integrity"] = integrity_flags(claim_input, policy_d)
        return result

    # Customer-side documents only — REPAIR_ESTIMATE is the surveyor's job
    # (their itemised assessment satisfies it at survey time).
    customer_docs = [
        d for d in DOC_REQUIREMENTS.get(claim_input.get("claim_type", ""), [])
        if d != "REPAIR_ESTIMATE"
    ]
    missing = [d for d in customer_docs if d not in (claim_input.get("documents_submitted") or [])]

    # R1/R2 apply even before the surveyor's estimate exists — an expired licence
    # or an inactive policy kills the claim at filing time, not after assessment.
    incident = claim_input.get("incident_date", "")
    policy_active = policy_d.get("start_date", "") <= incident <= policy_d.get("end_date", "")
    if not policy_active:
        return {
            "status": "REJECT_RECOMMENDED",
            "flags": ["POLICY_INACTIVE"],
            "estimated_payable_inr": 0,
            "missing_documents": [],
            "notifications": ["ACK"],
            "trace": [
                {"rule": "R1", "matched": True,
                 "reason": f"R1: policy {policy_d.get('policy_no')} ran {policy_d.get('start_date')} → {policy_d.get('end_date')}, "
                           f"incident {incident} is outside it → REJECT_RECOMMENDED, payout ₹0"},
            ],
            "payout_info": None,
            "ncb_at_stake_inr": None,
            "integrity": [],
        }
    if has_exclusion(claim_input):
        decl = claim_input.get("declarations") or {}
        why = (
            "cause was mechanical/electrical breakdown or wear & tear"
            if (decl.get("cause") or "") in CAUSE_EXCLUSIONS
            else "a policy exclusion applies (M-6: licence / alcohol / commercial use)"
        )
        return {
            "status": "REJECT_RECOMMENDED",
            "flags": ["EXCLUSION"],
            "estimated_payable_inr": 0,
            "missing_documents": [],
            "notifications": ["ACK"],
            "trace": [
                {"rule": "R2", "matched": True,
                 "reason": f"R2: {why} → REJECT_RECOMMENDED, payout ₹0. A human confirms before the customer is told."},
            ],
            "payout_info": None,
            "ncb_at_stake_inr": None,
            "integrity": [],
        }
    if missing:
        return {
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
            "payout_info": None,
            "ncb_at_stake_inr": None,
            "integrity": [],
        }
    return {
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
        "payout_info": None,
        "ncb_at_stake_inr": None,
        "integrity": [],
    }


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
        {"claim_id": c.claim_id, "status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
        for c in db.query(Claim).filter(Claim.policy_no == policy_no).all()
    ]
    garage_dict = {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network}

    result = route_claim(claim_input, policy_dict(policy), garage_dict, prior)
    integrity = result.get("integrity", [])
    analysis = analyze_description(body.get("description", ""), claim_type)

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
            "description_analysis": analysis,
        },
        photos=[],
        doc_uploads=[],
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
        {"claim_id": c.claim_id, "status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
        for c in db.query(Claim).filter(Claim.policy_no == claim.policy_no).all()
        if c.claim_id != claim.claim_id
    ]
    result = route_claim(
        claim_input,
        policy_dict(policy),
        {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network},
        prior,
    )
    integrity = result.get("integrity", [])

    from_status = claim.status
    claim.status = result["status"]
    claim.status_updated_at = now_ist()
    claim.estimated_payable_inr = result["estimated_payable_inr"]
    claim.missing_documents = result["missing_documents"]
    claim.engine_trace = {
        "engine": result["trace"],
        "flags": result["flags"],
        "payout": result.get("payout_info"),
        "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
        "integrity": integrity,
        "description_analysis": analyze_description(claim.description or "", claim.claim_type),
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
        "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
    }
    for template in _new_notifications(db, claim_id, result["notifications"]):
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

    # Incident photos ARE the PHOTOS document — mark it submitted and re-route
    # so DOCS_PENDING clears as soon as the customer's uploads are complete.
    if "PHOTOS" not in (claim.documents_submitted or []):
        claim.documents_submitted = sorted(set(claim.documents_submitted or []) | {"PHOTOS"})
        (claim.doc_uploads or []).append({
            "doc_type": "PHOTOS",
            "name": f"{len(saved)} photo(s)",
            "fields": {"count": len(saved)},
            "status": "verified",
            "note": f"{len(saved)} incident photo(s) uploaded by the customer.",
            "file": None,
        })
        claim.doc_uploads = list(claim.doc_uploads)
    if claim.status == "DOCS_PENDING":
        policy = db.query(Policy).filter(Policy.policy_no == claim.policy_no).first()
        garage = db.query(Garage).filter(Garage.garage_id == claim.garage_id).first()
        prior = [
            {"status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
            for c in db.query(Claim).filter(Claim.policy_no == claim.policy_no).all()
            if c.claim_id != claim.claim_id
        ]
        result = route_claim(
            {
                "claim_id": claim.claim_id,
                "policy_no": claim.policy_no,
                "claim_type": claim.claim_type,
                "incident_date": claim.incident_date,
                "reported_at": claim.reported_at,
                "garage_id": claim.garage_id,
                "declarations": claim.declarations or {},
                "documents_submitted": claim.documents_submitted,
                "estimate": claim.estimate or [],
            },
            policy_dict(policy),
            {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network} if garage else {},
            prior,
        )
        if result["status"] != claim.status:
            from_status = claim.status
            claim.status = result["status"]
            claim.status_updated_at = now_ist()
            claim.estimated_payable_inr = result["estimated_payable_inr"]
            claim.missing_documents = result["missing_documents"]
            trace = dict(claim.engine_trace or {})
            trace.update({"engine": result["trace"], "flags": result["flags"],
                          "payout": result.get("payout_info"),
                          "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
                          "integrity": result.get("integrity", [])})
            claim.engine_trace = trace
            _event(db, claim_id, actor="engine", kind="status_change",
                   message=result["trace"][-1]["reason"],
                   from_status=from_status, to_status=result["status"])
            for template in _new_notifications(db, claim_id, result["notifications"]):
                _notify(db, claim_id, template, {"missing_documents": result["missing_documents"]})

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


# ---------- document upload + automatic validation ----------

TERMINAL_STATUSES = {"APPROVED", "SETTLED", "REJECTED", "AUTO_CLOSED"}


class DocUploadItem(BaseModel):
    doc_type: str
    name: str = ""
    data_base64: str = ""  # optional image of the document
    fields: dict = {}      # key values typed from the document (licence no, expiry, ...)


class DocsUpload(BaseModel):
    documents: list[DocUploadItem]


def _validate_document(doc: DocUploadItem, policy: Policy, incident_date: str) -> dict:
    """Real validation on the document's key fields. The image is stored for the
    ops desk to cross-check; the fields are what the rules act on."""
    f = doc.fields or {}
    entry = {"doc_type": doc.doc_type, "name": doc.name, "fields": f,
             "status": "verified", "note": "", "file": None}

    def warn(text):
        entry["status"] = "warning"
        entry["note"] = (entry["note"] + " " if entry["note"] else "") + text

    def reject(text):
        entry["status"] = "rejected"
        entry["note"] = (entry["note"] + " " if entry["note"] else "") + text

    if doc.doc_type == "DRIVING_LICENCE":
        licence_no = (f.get("licence_no") or "").strip()
        expiry = (f.get("expiry_date") or "").strip()
        issue = (f.get("issue_date") or "").strip()
        holder = (f.get("holder_name") or "").strip().lower()
        if not licence_no:
            reject("Licence number is missing — a valid licence is required (M-6).")
        elif len(licence_no.replace(" ", "")) < 8:
            warn("That licence number looks too short to be complete — double-check it against the card.")
        if issue and issue > incident_date:
            reject(
                f"Licence was issued on {issue}, AFTER the incident on {incident_date} — "
                "the driver wasn't licensed when it happened (M-6)."
            )
        if expiry and expiry < incident_date:
            reject(
                f"Licence expired on {expiry}, before the incident on {incident_date}. "
                "Not a valid licence (M-6)."
            )
        if holder and policy and holder != policy.holder_first_name.lower():
            warn(
                f"Licence name '{f.get('holder_name')}' doesn't match the policyholder "
                f"({policy.holder_first_name}). Verify who was driving."
            )
    elif doc.doc_type == "RC":
        reg = (f.get("reg_no") or "").replace(" ", "").upper()
        vehicle_reg = (policy.vehicle_reg_no if policy else "").replace(" ", "").upper()
        if reg and vehicle_reg and reg != vehicle_reg:
            warn(
                f"RC registration {reg} doesn't match the insured vehicle ({vehicle_reg}). "
                "Verify the vehicle."
            )
        owner = (f.get("owner_name") or "").strip().lower()
        if owner and policy and owner != policy.holder_first_name.lower():
            entry["note"] = (entry["note"] + " " if entry["note"] else "") + \
                f"RC owner '{f.get('owner_name')}' differs from the policyholder ({policy.holder_first_name})."
        vehicle_class = (f.get("vehicle_class") or "").lower()
        if any(k in vehicle_class for k in ("commercial", "taxi", "transport", "goods", "public carrier")):
            warn(
                "RC shows a commercial vehicle class — a private-car policy doesn't cover "
                "commercial use (M-6). Confirm how the car is used."
            )
        fitness = (f.get("fitness_valid_till") or "").strip()
        if fitness and fitness < incident_date:
            warn(f"RC fitness certificate expired on {fitness}, before the incident — the car wasn't roadworthy on paper.")
    elif doc.doc_type == "FIR":
        if not (f.get("fir_no") or "").strip():
            reject("FIR number is missing — theft claims need a filed FIR.")
        fir_date = (f.get("fir_date") or "").strip()
        if fir_date and fir_date < incident_date:
            reject(f"FIR is dated {fir_date}, before the incident on {incident_date} — that can't be right.")
        elif fir_date:
            from datetime import date

            gap = (date.fromisoformat(fir_date) - date.fromisoformat(incident_date)).days
            if gap > 7:
                warn(f"FIR was filed {gap} days after the incident — verify why it was delayed.")
    elif doc.doc_type == "BOTH_KEYS":
        if not f.get("confirmed"):
            reject("Both keys must be available for a theft claim.")
    elif doc.doc_type == "PHOTOS":
        if not f.get("count"):
            warn("No photos attached — without photos the surveyor has nothing to compare the damage against.")
    return entry


@router.post("/claims/{claim_id}/documents")
def upload_documents(claim_id: str, body: DocsUpload, db: Session = Depends(get_db)):
    """Customer uploads required documents. Each is auto-validated on its key
    fields (expired licence → exclusion → REJECT_RECOMMENDED per M-6);
    images are stored for the ops desk to view. The claim is re-routed after."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if claim.status in TERMINAL_STATUSES:
        raise HTTPException(status_code=422, detail="This claim is closed — documents can't be added.")
    if not body.documents:
        raise HTTPException(status_code=422, detail="No documents were provided.")

    policy = db.query(Policy).filter(Policy.policy_no == claim.policy_no).first()
    dest = UPLOADS / claim_id / "docs"
    dest.mkdir(parents=True, exist_ok=True)

    updated = list(claim.doc_uploads or [])
    submitted = list(claim.documents_submitted or [])
    licence_rejected = False
    for doc in body.documents:
        entry = _validate_document(doc, policy, claim.incident_date)
        if doc.data_base64:
            import base64

            raw = doc.data_base64
            if "," in raw:
                raw = raw.split(",", 1)[1]
            try:
                data = base64.b64decode(raw)
            except Exception:
                raise HTTPException(status_code=422, detail=f"Couldn't read {doc.name or doc.doc_type}.")
            suffix = Path(doc.name or "doc.jpg").suffix or ".jpg"
            fname = f"doc_{len(updated)}_{datetime.now().strftime('%H%M%S%f')}{suffix}"
            (dest / fname).write_bytes(data)
            entry["file"] = f"/api/uploads/{claim_id}/docs/{fname}"
        if entry["status"] != "rejected":
            submitted = sorted(set(submitted) | {doc.doc_type})
        if entry["status"] == "rejected" and doc.doc_type == "DRIVING_LICENCE":
            licence_rejected = True
        updated.append(entry)

    claim.doc_uploads = updated
    claim.documents_submitted = submitted

    # An invalid licence is an M-6 exclusion: the declaration changes, the engine re-routes.
    if licence_rejected:
        decl = dict(claim.declarations or {})
        decl["driver_had_valid_licence"] = False
        claim.declarations = decl

    claim_input = {
        "claim_id": claim.claim_id,
        "policy_no": claim.policy_no,
        "claim_type": claim.claim_type,
        "incident_date": claim.incident_date,
        "reported_at": claim.reported_at,
        "garage_id": claim.garage_id,
        "declarations": claim.declarations or {},
        "documents_submitted": submitted,
        "estimate": claim.estimate or [],
    }
    garage = db.query(Garage).filter(Garage.garage_id == claim.garage_id).first()
    prior = [
        {"claim_id": c.claim_id, "status": c.status, "incident_date": c.incident_date, "policy_no": c.policy_no}
        for c in db.query(Claim).filter(Claim.policy_no == claim.policy_no).all()
        if c.claim_id != claim.claim_id
    ]
    result = route_claim(
        claim_input,
        policy_dict(policy),
        {"garage_id": garage.garage_id, "name": garage.name, "network": garage.network} if garage else {},
        prior,
    )

    from_status = claim.status
    # Always apply the routing outcome: docs may clear part of the missing list
    # even when the status stays DOCS_PENDING.
    if result["status"] != from_status:
        claim.status = result["status"]
        claim.status_updated_at = now_ist()
        claim.estimated_payable_inr = result["estimated_payable_inr"]
        trace = dict(claim.engine_trace or {})
        trace.update(
            {
                "engine": result["trace"],
                "flags": result["flags"],
                "payout": result.get("payout_info"),
                "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
                "integrity": result.get("integrity", []),
            }
        )
        claim.engine_trace = trace
        _event(db, claim_id, actor="engine", kind="status_change",
               message=result["trace"][-1]["reason"],
               from_status=from_status, to_status=result["status"])
    claim.estimated_payable_inr = result["estimated_payable_inr"]
    claim.missing_documents = result["missing_documents"]
    if result["status"] != from_status:
        payload = {
            "missing_documents": result["missing_documents"],
            "estimated_payable_inr": result["estimated_payable_inr"],
            "ncb_at_stake_inr": result.get("ncb_at_stake_inr"),
        }
        for template in _new_notifications(db, claim_id, result["notifications"]):
            _notify(db, claim_id, template, payload)

    for entry in updated:
        if entry["status"] == "rejected":
            _event(db, claim_id, actor="system", kind="note",
                   message=f"{entry['doc_type'].replace('_', ' ')} failed verification: {entry['note']}")
    received = [e["doc_type"] for e in updated if e["status"] in ("verified", "warning")]
    if received:
        _event(db, claim_id, actor="customer", kind="docs_received",
               message=f"Documents uploaded: {', '.join(received)}")
        _notify(db, claim_id, "DOCS_RECEIVED", {"received": received})
    db.commit()
    return get_claim(claim_id, db)


# ---------- ops decision: approve with amount / reject ----------


class DecisionBody(BaseModel):
    decision: str  # approve | reject
    amount: Optional[int] = None  # approved payout (approve only)
    note: str


@router.post("/claims/{claim_id}/decision")
def decide_claim(claim_id: str, body: DecisionBody, db: Session = Depends(get_db)):
    """The human decision at the end of a review: approve a specific payout
    (based on the surveyor's itemised copy — editable down or up) or reject.
    This is the ONLY path that moves a reviewed claim to APPROVED/REJECTED,
    and the amount + reason go to the customer verbatim."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if body.decision not in ("approve", "reject"):
        raise HTTPException(status_code=422, detail="Decision must be approve or reject.")
    if claim.status in TERMINAL_STATUSES:
        raise HTTPException(status_code=422, detail="This claim is already closed.")
    if not body.note.strip():
        raise HTTPException(status_code=422,
                            detail="Add a reason — the customer will see it word for word.")
    if body.decision == "approve" and claim.status not in (
        "MANUAL_REVIEW", "SENIOR_REVIEW", "FAST_TRACK_APPROVED",
        "CUSTOMER_CONFIRMATION_PENDING", "REJECT_RECOMMENDED",
    ):
        raise HTTPException(
            status_code=422,
            detail=f"Claim is {claim.status} — complete the survey before approving a payout.",
        )

    from_status = claim.status
    reason = body.note.strip()
    if body.decision == "approve":
        amount = int(body.amount) if body.amount is not None else (claim.estimated_payable_inr or 0)
        if amount <= 0:
            raise HTTPException(status_code=422,
                                detail="Enter the approved payout amount (from the itemised copy).")
        claim.status = "APPROVED"
        claim.approved_amount_inr = amount
        _event(db, claim_id, actor="ops", kind="status_change",
               message=f"Approved ₹{amount:,} — {reason}",
               from_status=from_status, to_status="APPROVED")
        _notify(db, claim_id, "APPROVED", {"amount_inr": amount, "reason": reason})
    else:
        claim.status = "REJECTED"
        _event(db, claim_id, actor="ops", kind="status_change",
               message=f"Rejected — {reason}",
               from_status=from_status, to_status="REJECTED")
        _notify(db, claim_id, "REJECTED", {"reason": reason})

    claim.status_updated_at = now_ist()
    db.commit()
    return get_claim(claim_id, db)


# ---------- customer ↔ ops chat ----------


class ChatBody(BaseModel):
    message: str
    from_role: str = "customer"  # customer | ops


@router.post("/claims/{claim_id}/chat")
def chat(claim_id: str, body: ChatBody, db: Session = Depends(get_db)):
    """Two-way conversation between the customer and the claims desk, open until
    the claim is approved/settled/closed."""
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if claim.status in TERMINAL_STATUSES:
        raise HTTPException(
            status_code=422,
            detail="This claim is closed — the conversation is read-only. Please contact support for anything further.",
        )
    if not body.message.strip():
        raise HTTPException(status_code=422, detail="Message cannot be empty.")
    if body.from_role not in ("customer", "ops"):
        raise HTTPException(status_code=422, detail="Unknown sender.")

    _event(db, claim_id, actor=body.from_role, kind="chat", message=body.message.strip())
    if body.from_role == "ops":
        _notify(db, claim_id, "CUSTOM_MESSAGE", {"message": body.message.strip()})
    db.commit()
    return get_claim(claim_id, db)
