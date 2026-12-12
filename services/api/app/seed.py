import json
from pathlib import Path

from .database import Base, SessionLocal, engine
from .models import Claim, ClaimEvent, Garage, Policy

DATA = Path(__file__).resolve().parents[3] / "data"


def _load(name: str):
    with open(DATA / name) as f:
        return json.load(f)


def seed_db() -> dict:
    """Reset the database to exactly the seed data (idempotent, used by /api/admin/reset)."""
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        for p in _load("policies.json")["policies"]:
            v = p["vehicle"]
            db.add(
                Policy(
                    policy_no=p["policy_no"],
                    holder_first_name=p["holder_first_name"],
                    city=p["city"],
                    vehicle_make_model=v["make_model"],
                    vehicle_reg_no=v["reg_no"],
                    first_registration_date=v["first_registration_date"],
                    idv_inr=p["idv_inr"],
                    start_date=p["start_date"],
                    end_date=p["end_date"],
                    zero_dep_addon=p["zero_dep_addon"],
                    ncb_percent=p["ncb_percent"],
                    base_od_premium_inr=p["base_od_premium_inr"],
                )
            )

        for g in _load("garages.json")["garages"]:
            db.add(
                Garage(
                    garage_id=g["garage_id"],
                    name=g["name"],
                    city=g["city"],
                    network=g["network"],
                )
            )

        for c in _load("seed_claims.json")["claims"]:
            db.add(
                Claim(
                    claim_id=c["claim_id"],
                    policy_no=c["policy_no"],
                    claim_type=c["claim_type"],
                    incident_date=c["incident_date"],
                    reported_at=c["reported_at"],
                    garage_id=c["garage_id"],
                    description=c.get("description", ""),
                    declarations=c.get("declarations", {}),
                    documents_submitted=c.get("documents_submitted", []),
                    estimate=c.get("estimate", []),
                    status=c["status"],
                    status_updated_at=c["status_updated_at"],
                    reminders_sent=c.get("reminders_sent", 0),
                    last_reminder_at=c.get("last_reminder_at"),
                    approved_amount_inr=c.get("approved_amount_inr"),
                    missing_documents=[],
                    engine_trace=None,
                )
            )
            db.add(
                ClaimEvent(
                    claim_id=c["claim_id"],
                    created_at=c["reported_at"],
                    actor="customer",
                    kind="filed",
                    message="Claim filed",
                    to_status=c["status"],
                )
            )

        db.commit()
        return {
            "policies": db.query(Policy).count(),
            "garages": db.query(Garage).count(),
            "claims": db.query(Claim).count(),
        }
    finally:
        db.close()
