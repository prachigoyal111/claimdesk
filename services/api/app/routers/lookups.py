from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Garage, Policy

router = APIRouter(prefix="/api", tags=["lookups"])


def policy_dict(p: Policy) -> dict:
    return {
        "policy_no": p.policy_no,
        "holder_first_name": p.holder_first_name,
        "city": p.city,
        "vehicle": {
            "make_model": p.vehicle_make_model,
            "reg_no": p.vehicle_reg_no,
            "first_registration_date": p.first_registration_date,
        },
        "idv_inr": p.idv_inr,
        "start_date": p.start_date,
        "end_date": p.end_date,
        "zero_dep_addon": p.zero_dep_addon,
        "ncb_percent": p.ncb_percent,
        "base_od_premium_inr": p.base_od_premium_inr,
    }


@router.get("/policies/lookup")
def lookup_policy(
    policy_no: str = Query(...),
    reg_no: str = Query(...),
    db: Session = Depends(get_db),
):
    """Customer app step 1: policy number + vehicle registration must match."""
    policy = db.query(Policy).filter(Policy.policy_no == policy_no.strip().upper()).first()
    if not policy:
        raise HTTPException(
            status_code=404,
            detail=f"We couldn't find a policy with number {policy_no.strip().upper()}. Check your policy card and try again.",
        )
    if policy.vehicle_reg_no != reg_no.strip().upper():
        raise HTTPException(
            status_code=404,
            detail=f"That registration doesn't match policy {policy.policy_no} (we have {policy.vehicle_reg_no}). Check your policy card and try again.",
        )
    return {"found": True, "policy": policy_dict(policy)}


@router.get("/garages")
def list_garages(db: Session = Depends(get_db)):
    garages = db.query(Garage).order_by(Garage.city, Garage.name).all()
    return [
        {
            "garage_id": g.garage_id,
            "name": g.name,
            "city": g.city,
            "network": g.network,
        }
        for g in garages
    ]
