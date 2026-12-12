# Decision log — ClaimDesk

Each line: time — the decision, what it was chosen over, and why.

- (setup) Chose a three-process architecture (customer :3000, ops :3001, API :8000) over a single app with a role toggle, because the buildathon explicitly requires two separate apps sharing one backend and database.
- (setup) Chose FastAPI + SQLite over Node for the backend because the rules engine, judges' tooling (check_practice.py) and the starter stub are Python; SQLite because the requirement is durability across restarts, not concurrency.
- (setup) Kept both frontends in plain-JSX React + Tailwind (no TypeScript) because the build-day constraint is product polish, not type safety; one language I can fully explain beats two.
- (setup) Chose one peach design language across both apps: the ops desk and the customer are the same product in two doors; calm colour for a product used on someone's worst day.
- (Level 1) The Level 1 engine deliberately runs only the B1 document check and files complete claims to MANUAL_REVIEW — end-to-end flow first, R1–R8 automation lands in Level 2 inside the same pure `rules/` module.
- (Level 1) The API's `/api/claims` response already returns the exact contract shape (claim_id, status, flags, estimated_payable_inr, missing_documents, notifications) so Level 2 work is additive, not a rewrite.
- (Level 1) One `claim_events` table powers both the customer timeline and the ops audit trail — same truth, two renderings; ops actions are `actor: ops`, engine decisions are `actor: engine`.
- (Level 1) Customer-facing statuses are translated to plain language ("Waiting for documents", not "DOCS_PENDING") via a STATUS_INFO map in the API — copy lives next to the rules, not scattered in UI code.
