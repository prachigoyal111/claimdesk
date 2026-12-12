# ClaimDesk

**Car insurance claims without the runaround** — for the customer on their worst day,
and the ops person handling claim #200.

Built for the ACKO AI-led Buildathon (12 Dec 2026). Three gated levels, all shipped:

| Level | What | Status |
|---|---|---|
| **L1** (50%) | End-to-end product: customer files → ops works → customer sees every update | ✅ |
| **L2** (30%) | The claims playbook automated in pure code: payout, flags, triage R1–R8, notifications, SLA | ✅ golden-checked |
| **L3** (20%) | Ops copilot agent: explains claims, drafts replies, answers questions — grounded, read-only | ✅ |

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

Seeded identities to try: `MP-1004` / reg `TN-10-GH-1357` (Kavya, clean policy) ·
`MP-1005` (expired policy → R1) · `MP-1008` (zero-dep exhausted, 2 approved claims).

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

One shared database, three processes. The heart is `services/api/app/rules/engine.py` —
a **pure module** (dicts in, dicts out; no DB, no HTTP, no LLM). Filing, document
uploads, survey submissions, decisions and the SLA job all route through the same
`evaluate()` — one source of truth, which is why the golden check can be exact.

### Surveyor-first model (the design decision that shaped the UX)

The customer never provides estimates. They describe what happened in their own words,
pick a garage, upload documents and photos. A **surveyor** validates documents, reviews
the photo wall and files the itemised damage copy from the ops side. Their assessment
automatically satisfies the `REPAIR_ESTIMATE` document requirement. The judges'
contract (a claim filed *with* an estimate triages instantly) is untouched.

---

## The playbook, automated (L2)

Everything below is pure code in `rules/engine.py` — deterministic, explainable, instant.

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

**B4 discipline**: rejections are **never** automatic. A `REJECT_RECOMMENDED` claim
notifies nobody but the ops desk; a human confirms through the decision panel, and
the reason goes to the customer verbatim. Integrity warnings (duplicate lines,
labour-heavy estimates, job-card padding, part mismatch) warn ops — they never auto-decide.

**SLA (B5) + escalation layer on top**
- S1/S2: docs-pending claims get a reminder every 72h (max 3), then auto-close at 15 days
- S3: reviews pending > 48h breach → ops lead notified, and the customer gets one
  honest "running late" update (deduped — sent once, even if the job runs a hundred times)
- **Pre-breach clocks**: every non-terminal status has a countdown (48h reviews, 24h
  rejection confirmations, 48h surveys, 72h customer waits). At 80% of the limit a claim
  enters the **Urgent attention** bar pinned atop the ops queue — red for company-side
  breaches, amber for customer-side waits. The system speaks *before* the promise breaks.

---

## What each app does

**Customer app (:3000)** — file in plain language (description keywords pre-suggest
parts), upload documents with **real backend validation** (expired licence → flagged
as an M-6 exclusion at filing time; FIR before the incident → rejected; RC commercial
class → warning), live depreciated payout preview while typing, two-way chat, and a
track page with the full notification outbox, per-line payout breakdown and document status.

**Ops desk (:3001)** — 4-lane queue + the Urgent attention bar; surveyor workspace with
garage-copy parsing and itemised estimate tools; document validation notes; photo wall
with review audit; the decision panel (the only path to APPROVED/REJECTED — amount +
reason go to the customer verbatim); and the **copilot**.

**Copilot (L3, `agent/`)** — four capabilities, each with an LLM path and a
deterministic fallback: *Explain* (why is this claim here, how was the payout computed),
*Next step* (one concrete action, SLA-aware), *Draft reply* (you type intent, it writes
the message, you press Send), *Ask* (free Q&A over the record). Grounding is structural:
the model receives a serialized digest of the claim — trace, payout, document checks,
SLA clock, chat — and never claim-state write access. Answers are labelled
`✨ <model>` or `⚙️ deterministic` honestly.

---

## Verification

```bash
# Golden check — the judges' shape: 7 practice claims + SLA actions, exact match
services/api/venv/bin/python scripts/check_practice.py

# Rule audit — 111 boundary checks on the pure engine (every M-rule, flag boundary, R-order, S-rule)
services/api/venv/bin/python scripts/audit_rules.py

# API audit — 19 router-level checks (contract shape, live zero-dep counter, duplicate detection, reset fidelity)
python3 scripts/audit_api.py   # with the API running
```

`audit_rules.py` exists because a pure-unit test with hand-built fixtures once passed
while the wired API missed the same rule (DUPLICATE_SUSPECTED never fired through the
router — the audit caught it, the fix is in). Both suites are kept as regression fences.

---

## API (Part C contract + app endpoints)

Contract endpoints (field names exactly as the playbook requires):

| Endpoint | Body | Returns |
|---|---|---|
| `POST /api/admin/reset` | `{}` | resets DB to exactly `seed_claims.json` |
| `POST /api/claims` | one claim, `practice_claims.json` shape | `{claim_id, status, flags, estimated_payable_inr, missing_documents, notifications}` |
| `POST /api/admin/run-sla` | `{"now": "2026-12-12T18:00:00"}` | `{actions: [{claim_id, action}]}` |

App endpoints: `/api/claims/{id}` (detail), `/survey`, `/documents` (upload +
validation), `/decision` (approve with amount / reject — the only path to a terminal
review state), `/chat`, `/photos`, `/message`, `/estimate/preview`, `/estimate/suggest`,
`/estimate/parse-garage-copy`, `/claims/{id}/copilot` (L3), `/copilot/status`.

All timestamps IST, no timezone suffix.

---

## Copilot model configuration

OpenAI-compatible, pluggable via the gitignored `services/api/.env` (real env vars win):

```
CLAIMDESK_LLM_BASE_URL=https://...   # any OpenAI-compatible gateway
CLAIMDESK_LLM_API_KEY=sk-...
CLAIMDESK_LLM_MODEL=vultr/glm-5.3-flash
```

No key? Every capability falls back to its deterministic path — **the demo cannot
break on stage**. Reasoning models need token headroom; the client handles it.

---

## Honest limitations

- The provided buildathon models are **text-only** — so there is no real OCR or
  computer vision. Document "validation" runs on typed key fields (licence number,
  expiry, issue date, FIR date, RC class); the uploaded image is stored for the ops
  desk to cross-check. Photo "review" is a human gallery + audit, not CV.
- The copilot's LLM phrasing depends on an external endpoint; without it, answers come
  from the deterministic path (labelled as such in the UI).
- Zero-dep exhaustion currently counts approvals by claim status + policy year; the
  policy-year window is per the playbook (start_date → end_date).

## Repo structure

```
apps/customer/     React app — file & track (:3000)
apps/ops/          React app — queue, survey, decide, copilot (:3001)
services/api/
  app/rules/       engine.py (pure L2 engine) · vocab.py · suggest.py (deterministic catalogs)
  app/agent/       llm.py · context.py (grounded digest) · copilot.py
  app/routers/     claims · estimate · lookups · admin · agent
  app/models.py    SQLAlchemy models (SQLite)
data/              seed + practice data (incl. practice_expected.json)
scripts/           check_practice.py (golden) · audit_rules.py · audit_api.py
DECISION_LOG.md    every design decision, dated, with the reasoning
```

## Stack

FastAPI · SQLAlchemy · SQLite · React + Vite + Tailwind · plain JSX ·
stdlib-only LLM client (no extra pip deps) · Makefile orchestration.
