from fastapi import APIRouter

from ..seed import seed_db

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.post("/reset")
def reset():
    """Restore the database to exactly the seed data."""
    counts = seed_db()
    return {"status": "ok", "counts": counts}
