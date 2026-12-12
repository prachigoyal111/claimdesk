# ClaimDesk

**Car insurance claims without the runaround** — for the customer on their worst day,
and the ops person handling claim #200.

Built for the ACKO AI-led Buildathon (12 Dec 2026):

| Level | What | Status |
|---|---|---|
| **L1** (50%) | The product itself: a customer app, an ops desk, everything wired end to end | ✅ |
| **L2** (30%) | The claims playbook automated as pure Python: payouts, flags, triage, notifications, SLA | ✅ |
| **L3** (20%) | A copilot for the ops desk that reads the claim so the human can decide faster | ✅ |

---

## Run it (3 commands)

```bash
make install   # once: python deps + npm deps
make reset     # seed the database from data/*.json
make dev       # customer :3000 · ops :3001 · API :8000
```

Then:

- **Customer app** — http://localhost:3000 — file a claim, upload documents, chat, watch the payout break down
- **Ops desk** — http://localhost:3001 — the queue, the surveyor workspace, the decision panel, the copilot
- **API docs** — http://localhost:8000/docs (interactive OpenAPI)

The database comes pre-seeded with a dozen policies and a handful of claims in
various states, so there's something to look at right away.

---

## Architecture

```mermaid
flowchart LR
    subgraph apps
        C[Customer app\nReact+Vite :3000]
        O[Ops desk\nReact+Vite :3001]
    end
    C -- HTTP/JSON --> A[FastAPI :8000]
    O -- HTTP/JSON --> A
    A --> DB[(SQLite\nclaimdesk.db)]
    A --> E[rules/ engine\npure Python, no LLM, no DB]
    A --> G[agent/\ncopilot - grounded on the record]
    E --> DB
```

One shared database, three processes. The heart of the project is
`services/api/app/rules/engine.py` — a pure Python module that takes dicts in and
returns dicts out, with no database, no HTTP and no LLM inside it. Filing a claim,
uploading documents, submitting a survey, making a decision, running the SLA job —
all of them end up in the same `evaluate()` call. One engine, used everywhere, which
is what makes the whole thing testable.

### Why the customer never fills an estimate

Early versions put the repair-estimate burden on the customer, which felt wrong —
nobody getting a bumper fixed knows what a grille costs. So the flow works like a
real claims desk instead: the customer describes what happened in their own words,
picks a garage, uploads documents and photos. A **surveyor** then validates the
documents, goes through the photo wall and files the itemised damage copy from the
ops side. Their assessment doubles as the `REPAIR_ESTIMATE` document, so the customer
is never asked to chase a garage for paperwork.

---

## The playbook, automated (L2)

The whole ops playbook lives in `rules/engine.py` as plain code — same rules every
time, and every answer can be traced back to a line of Python.

**Payout (Part A of the playbook)**
- M-2/M-3: ₹1,000 compulsory deductible; theft pays IDV − ₹1,000; result clamped to [0, IDV]
- M-4: depreciation per part type — plastic/rubber 50%, fibreglass 30%, glass 0%,
  paint 25%, labour 0%, metal by car age in **full months** (a month counts only when
  the day of month is reached), bands 0/5/10/15/25/35/40%
- M-5: zero-dep add-on kills depreciation for the **first 2 approved claims** in the
  policy year; from the 3rd, M-4 applies again (`ZERO_DEP_EXHAUSTED` flag)
- M-9: NCB at stake = ncb_percent × base OD premium; when the payout is worth less
  than the bonus, the customer decides (R6)

**Triage (B3, first match wins)**

| Rule | Condition | Status |
|---|---|---|
| R1 | policy not active on incident date | REJECT_RECOMMENDED, payout 0 |
| R2 | any M-6 exclusion (licence/alcohol/commercial/breakdown) | REJECT_RECOMMENDED, payout 0 |
| R3 | required documents missing | DOCS_PENDING (lists exactly what's missing) |
| R4 | theft, total loss (>75% IDV), or payout > ₹1,00,000 | SENIOR_REVIEW |
| R5 | early claim (<15d), late intimation (>7d), duplicate (≤3d) | MANUAL_REVIEW |
| R6 | payout < NCB at stake | CUSTOMER_CONFIRMATION_PENDING |
| R7 | payout ≤ ₹25,000 and in-network garage | FAST_TRACK_APPROVED |
| R8 | anything else | MANUAL_REVIEW |

**On rejections (B4):** nothing is ever rejected automatically. A claim that trips an
exclusion lands in `REJECT_RECOMMENDED` and waits there — the customer sees nothing,
the ops desk sees everything. A human confirms through the decision panel, and whatever
reason they write goes to the customer word for word. The same philosophy applies to
estimate warnings (a line listed twice, labour eating 40% of the bill, suspicious
"handling charges"): the engine flags them for a person to judge, never acts alone.

**SLA (B5), plus a nudge before things go wrong**
- S1/S2: a claim waiting on documents gets a reminder every 72 hours (three at most),
  then closes itself after 15 quiet days
- S3: a review that sits past 48 hours is a breach — the ops lead finds out, and the
  customer gets one honest "running late" message. Once, not every time the job runs.
- We also added a layer the playbook doesn't ask for: every open claim carries a
  countdown. When a claim burns through 80% of its time, it appears in an
  **Urgent attention** bar at the top of the ops queue — red when we've broken a
  promise to a customer, amber when we're simply waiting on one. Better to see the
  deadline coming than to meet it by surprise.

---

## What each app does

**Customer app (:3000)** — the customer describes what happened in their own words
(the description alone suggests likely parts and prices), picks a garage, uploads
documents and photos. Documents are genuinely checked as they arrive: a licence that
expired before the incident gets flagged as an exclusion on the spot, an FIR dated
before the accident is bounced back, a commercial vehicle class raises a warning. The
payout preview updates line by line as the claim takes shape, chat stays open
throughout, and the tracking page shows every notification, every document's status
and the full payout maths.

**Ops desk (:3001)** — the queue in four lanes, with the Urgent attention bar above
them when deadlines get close. The surveyor's workspace parses garage copies and helps
build the itemised estimate. Document checks, the photo wall, and a decision panel
that is the only road to approved or rejected — the amount and reason written there
reach the customer exactly as typed. And the copilot, described below.

**Copilot (L3, `agent/`)** — a small assistant built into every claim page. It can
explain the claim (why it's stuck here, how the payout was computed), suggest the next
step, draft a reply to the customer from a one-line instruction, and answer questions
about the record. Two things keep it trustworthy: it only ever sees the claim's own
data — engine trace, payout maths, document checks, chat history — and it can't change
anything. Drafts don't send until a human presses Send; decisions still happen only in
the decision panel. If an LLM endpoint is configured, it phrases the answers; if not,
the same answers come from plain code, and the UI says which one you're reading.

---

## Verification

```bash
# Runs the seven practice claims from the playbook and compares every
# result (status, flags, payout, missing docs, notifications) with the
# expected answers, plus the scheduled SLA job. Everything must match.
services/api/venv/bin/python scripts/check_practice.py

# Pokes at the engine directly: depreciation tables, the zero-dep limit,
# every flag and triage rule, the SLA job — including the awkward
# boundary values where rules are easy to get subtly wrong.
services/api/venv/bin/python scripts/audit_rules.py

# Same idea, but through the running API, so the wiring gets tested too.
python3 scripts/audit_api.py   # needs the API up on :8000
```

The API audit exists for a reason. At one point the engine flagged duplicate
claims perfectly in tests, but the live API never did — the two were passing
slightly different data. It took this audit to catch that, which is why both
suites stayed in the repo.

---

## API

The three endpoints the playbook specifies, with field names exactly as required:

| Endpoint | Body | Returns |
|---|---|---|
| `POST /api/admin/reset` | `{}` | resets DB to exactly `seed_claims.json` |
| `POST /api/claims` | one claim, `practice_claims.json` shape | `{claim_id, status, flags, estimated_payable_inr, missing_documents, notifications}` |
| `POST /api/admin/run-sla` | `{"now": "2026-12-12T18:00:00"}` | `{actions: [{claim_id, action}]}` |

Beyond those, the apps talk to the API through endpoints for claim detail, survey
submission, document upload and validation, the decision panel, two-way chat, photos,
estimate tools and the copilot. Interactive docs for all of it live at
http://localhost:8000/docs. All timestamps are IST without a timezone suffix.

---

## Copilot model configuration

The copilot talks to any OpenAI-compatible endpoint. Configuration lives in the
gitignored `services/api/.env` (environment variables work too, and win if both exist):

```
CLAIMDESK_LLM_BASE_URL=https://...   # any OpenAI-compatible gateway
CLAIMDESK_LLM_API_KEY=sk-...
CLAIMDESK_LLM_MODEL=vultr/glm-5.3-flash
```

No key? Everything still works — the copilot answers from its deterministic path
instead, and the UI shows which mode produced each answer. One note for anyone wiring
up a reasoning model: they spend tokens thinking before they answer, so the token
budget needs headroom. The client already accounts for this.

---

## What it can't do (yet)

- The models available for this buildathon are text-only, so there's no real OCR or
  image understanding. Document checks run on the fields a customer types (licence
  number, expiry, issue date, FIR date, RC class) while the uploaded image is kept
  for the ops desk to look at. Photo review is a gallery and an audit trail, not
  computer vision. Both are the first things we'd add with a multimodal model.
- The copilot's phrasing quality depends on the configured endpoint; without one it
  speaks in plainer, more mechanical sentences.
- Zero-dep exhaustion is counted from claim statuses within the policy year, per the
  playbook's definition of "approved".

---

## Database

One SQLite file (`claimdesk.db`), five tables. The schema is deliberately boring —
plain columns for the things we filter on (status, policy, dates), JSON columns for
the things only the engine and the UI read (estimate lines, traces, uploads). No
migrations to babysit; `make reset` rebuilds it from `data/*.json` in one second.

```mermaid
erDiagram
    POLICY ||--o{ CLAIM : "files"
    GARAGE ||--o{ CLAIM : "handles"
    CLAIM ||--o{ CLAIM_EVENT : "audit trail"
    CLAIM ||--o{ NOTIFICATION : "outbox"

    POLICY {
        string policy_no UK
        string holder_first_name
        string vehicle_reg_no
        string first_registration_date
        int idv_inr
        string start_date
        string end_date
        bool zero_dep_addon
        int ncb_percent
        int base_od_premium_inr
    }
    GARAGE {
        string garage_id UK
        string name
        string city
        bool network "cashless only if true"
    }
    CLAIM {
        string claim_id PK
        string policy_no FK
        string garage_id FK
        string claim_type "accident | theft | flood | glass"
        string incident_date
        string reported_at
        string status
        string status_updated_at
        json declarations "licence, alcohol, commercial use, cause"
        json documents_submitted
        json missing_documents
        json estimate "surveyor's itemised lines"
        json engine_trace "flags, payout, matched rule, integrity"
        json doc_uploads "files + per-document validation notes"
        json photos
        int estimated_payable_inr
        int approved_amount_inr
        int reminders_sent
    }
    CLAIM_EVENT {
        int id PK
        string claim_id FK
        string actor "customer | ops | engine | system"
        string kind "filed | status_change | chat | note | reminder"
        string from_status
        string to_status
        string message
    }
    NOTIFICATION {
        int id PK
        string claim_id FK
        string to_role "customer | ops_lead"
        string template "ACK | DOCS_MISSING | APPROVED | SLA_BREACH | ..."
        json payload "amounts, reasons, missing docs"
    }
```

A few choices worth explaining:

- **`claim_events` powers two views.** The ops audit trail and the customer timeline
  read the same rows, filtered by kind — so nothing that happened to a claim can ever
  disagree between the two apps.
- **`notifications` is a real outbox, not a log.** Rejections produce no customer row
  until a human decides; the SLA job dedupes by template before inserting, which is
  why a breached claim gets exactly one "running late" message no matter how many
  times the job runs.
- **`engine_trace` keeps the full reasoning** — matched rule, per-line payout maths,
  integrity warnings — so any decision can be explained later, months after filing.
- Statuses, amounts and dates are plain strings/ints because every consumer of this
  database (engine, API, judges' script) speaks ISO dates and IST timestamps with no
  timezone suffix. Simple on purpose.

---

## Repo structure

```
apps/customer/     React app — file & track a claim (:3000)
apps/ops/          React app — queue, survey workspace, decisions, copilot (:3001)
services/api/
  app/rules/       engine.py (the whole playbook, pure Python) · vocab.py · suggest.py (parts catalog & parsing)
  app/agent/       llm.py (model client) · context.py (the claim digest the copilot reads) · copilot.py
  app/routers/     claims · estimate · lookups · admin · agent
  app/models.py    SQLAlchemy models (SQLite)
data/              seed data and the practice claims with their expected answers
scripts/           check_practice.py · audit_rules.py · audit_api.py
DECISION_LOG.md    a dated log of every design decision and why we made it
```

## Stack

FastAPI · SQLAlchemy · SQLite · React + Vite + Tailwind · plain JSX ·
stdlib-only LLM client (no extra pip deps) · Makefile orchestration.
