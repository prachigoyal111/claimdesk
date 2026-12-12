from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import Base, SessionLocal, engine
from .models import Policy
from .routers import admin, claims, lookups
from .seed import seed_db

app = FastAPI(title="ClaimDesk API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(lookups.router)
app.include_router(claims.router)
app.include_router(admin.router)


@app.on_event("startup")
def ensure_seeded():
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        if db.query(Policy).count() == 0:
            seed_db()
    finally:
        db.close()


@app.get("/api/health")
def health():
    return {"status": "ok"}
