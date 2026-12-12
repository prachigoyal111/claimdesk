# ClaimDesk

Car insurance claims without the runaround — for the customer on their worst day
and the ops person handling claim #200.

Two separate apps, one backend, one database:

| What | Who | Port |
|---|---|---|
| Customer app | policyholder filing & tracking a claim | http://localhost:3000 |
| Ops app | the claims team working the queue | http://localhost:3001 |
| Backend API + DB | both apps | http://localhost:8000 |

## Run it (3 commands)

```bash
make install   # once: python deps + npm deps
make reset     # seed the database (data/*.json)
make dev       # starts customer :3000, ops :3001, api :8000
```

## Architecture

(customer :3000) ─┐
                  ├─ HTTP/JSON ─▶ FastAPI :8000 ─▶ SQLite (claimdesk.db)
(ops :3001) ──────┘                     │
                                  rules/ engine (pure Python, no LLM)

Detailed diagram: see README section "Architecture diagram" (Mermaid) — added at code freeze.

## Status

- [x] Level 1: end-to-end flow (customer files → ops queue → ops acts → customer sees update), audit trail, outbox, reset, durability
- [ ] Level 2: rules R1–R8, payout engine, flags, SLA job (engine module scaffolded, golden tests to come)
- [ ] Level 3: agent (planned: ops reviewer copilot, only after PO go-ahead)

## API

Base URL: http://localhost:8000 — full endpoint documentation at code freeze,
interactive docs meanwhile at http://localhost:8000/docs
