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
- [x] Level 2: full playbook engine — payout with depreciation/zero-dep/deductible/IDV cap, B2 flags, triage R1–R8 (first match wins), NCB advisory, notifications outbox, SLA job (S1–S3, scheduled + on-demand), API contract — **golden-checked: all 7 practice claims + SLA actions match `practice_expected.json`** (run `services/api/venv/bin/python scripts/check_practice.py`)
- [x] Level 3: agent — ops copilot (explain the claim · next-best-action · draft customer reply · free Q&A), grounded on the claim record, read-only over claim state (drafts send only via a human press), pluggable LLM via env vars with a deterministic fallback so the demo never breaks

## Customer tools (all served by the same pure engine as triage)

- **Live payout preview** — `POST /api/estimate/preview`: line-by-line depreciation while the form is filled, plus NCB trade-off warning before filing.
- **Description → suggested parts** — `POST /api/estimate/suggest`: deterministic parts catalog ("rear bumper cracked" → Rear bumper ₹7,000), editable chips.
- **Itemised garage copy parsing** — `POST /api/estimate/parse-garage-copy`: paste or upload .csv/.txt, lines auto-typed (item/part/amount).
- **Incident photos** — base64 JSON upload, reviewer gallery in ops with review audit. CV analysis is a declared stretch (provided models are text-only).
- **Estimate integrity checks** — duplicate lines, labour-heavy estimates, job-card/admin charges, part-type mismatch, line > IDV → ops warnings; a human decides, never the engine.

## API

Base URL: http://localhost:8000 — full endpoint documentation at code freeze,
interactive docs meanwhile at http://localhost:8000/docs
