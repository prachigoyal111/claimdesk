import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .database import Base, SessionLocal, engine
from .models import Claim, Policy
from .routers import admin, agent, claims, estimate, lookups
from .seed import seed_db
from .utils import now_ist

UPLOADS = Path(__file__).resolve().parents[2] / "uploads"
UPLOADS.mkdir(exist_ok=True)


async def sla_scheduler():
    """Runs the B5 SLA job every 5 minutes with the real IST time, in addition
    to the on-demand endpoint the judges call with their own 'now'."""
    while True:
        await asyncio.sleep(300)
        try:
            db = SessionLocal()
            try:
                body = {"now": now_ist()}
                await admin.run_sla_endpoint(body, db)  # type: ignore[arg-type]
            finally:
                db.close()
        except Exception:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        if db.query(Policy).count() == 0:
            seed_db()
    finally:
        db.close()
    task = asyncio.create_task(sla_scheduler())
    yield
    task.cancel()


app = FastAPI(title="ClaimDesk API", version="0.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(lookups.router)
app.include_router(claims.router)
app.include_router(estimate.router)
app.include_router(admin.router)
app.include_router(agent.router)
app.mount("/api/uploads", StaticFiles(directory=str(UPLOADS)), name="uploads")


@app.get("/api/health")
def health():
    return {"status": "ok"}
