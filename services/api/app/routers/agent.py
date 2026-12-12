"""L3 agent endpoints. Read-only over claim state — the copilot explains,
suggests and drafts; humans decide and send (B4)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Claim
from ..agent import copilot, llm

router = APIRouter(prefix="/api", tags=["agent"])


class CopilotBody(BaseModel):
    capability: str          # explain | next_action | draft | ask
    text: str = ""           # intent / question for draft & ask


@router.post("/claims/{claim_id}/copilot")
def copilot_endpoint(claim_id: str, body: CopilotBody, db: Session = Depends(get_db)):
    claim = db.query(Claim).filter(Claim.claim_id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Claim not found.")
    if body.capability not in ("explain", "next_action", "draft", "ask"):
        raise HTTPException(status_code=422, detail="Unknown copilot capability.")
    if body.capability in ("draft", "ask") and not body.text.strip():
        raise HTTPException(status_code=422, detail="Give the copilot something to work with.")

    result = copilot.run(db, claim, body.capability, body.text.strip())
    result["llm_configured"] = llm.llm_configured()
    result["model"] = llm.llm_model_name() if llm.llm_configured() else None
    return result


@router.get("/copilot/status")
def copilot_status():
    """Lets the UI show honestly whether the LLM is plugged in."""
    return {"llm_configured": llm.llm_configured(), "model": llm.llm_model_name()}
