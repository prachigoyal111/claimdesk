"""The copilot's four capabilities. Each has a deterministic path (always
works, used as the fallback and as the facts source) and an LLM phrasing
path (when CLAIMDESK_LLM_API_KEY is set). The LLM receives ONLY the grounded
context — it phrases and reasons, it never invents."""
import re

from .context import context_as_text, _inr
from . import llm

SYSTEM = """You are ClaimDesk Copilot, the assistant inside an insurance ops desk for car claims.
You help a surveyor/claims officer work faster. Rules you never break:
- Use ONLY the CLAIM RECORD given to you. If something isn't in it, say you don't know — never invent policy terms, amounts or dates.
- Never decide a claim yourself, never promise an approval, rejection or payout. The human decides.
- Tone: warm, precise, hopeful. Short paragraphs, no fluff, no headings-for-the-sake-of-headings.
- Money in ₹ with Indian digit grouping. Dates as YYYY-MM-DD.
"""


# ---------- deterministic cores (also the fallbacks) ----------

def _explain_core(ctx: dict) -> str:
    parts = []
    trace_rule = ctx.get("matched_rule")
    if trace_rule:
        parts.append(f"Routing: the engine matched **{trace_rule}** → {ctx['status_label']}.")
    if ctx.get("flags"):
        parts.append(f"Flags: {', '.join(ctx['flags'])}.")
    p = ctx.get("payout_trace") or {}
    if p:
        dep_lines = ", ".join(
            f"{l.get('item') or l.get('part_type')} {l.get('depreciation_pct', 0)}%"
            for l in (ctx.get("estimate_lines") or [])
        )
        parts.append(
            f"Payout math: assessed {_inr(ctx.get('estimate_total'))} → depreciation applies "
            f"({dep_lines or 'none'}) → {_inr(p.get('depreciated_subtotal_inr'))} "
            f"− {_inr(p.get('deductible_inr'))} deductible → **{_inr(ctx.get('estimated_payable'))}**."
        )
    elif ctx.get("estimate_lines"):
        parts.append(
            f"The surveyor's itemised assessment totals {_inr(ctx.get('estimate_total'))} across "
            f"{len(ctx['estimate_lines'])} line(s). The engine hasn't computed the depreciated payout yet — "
            f"it runs the moment this claim is re-routed or a decision is made."
        )
    if ctx.get("doc_validation_notes"):
        notes = "; ".join(f"{d['doc']}: {d['status']}" for d in ctx["doc_validation_notes"])
        parts.append(f"Document checks: {notes}.")
    if ctx.get("integrity_flags"):
        parts.append("Integrity warnings for review: " + "; ".join(
            f if isinstance(f, str) else str(f.get("note", "")) for f in ctx["integrity_flags"]))
    if ctx.get("approved_amount") is not None:
        parts.append(f"Approved amount: {_inr(ctx['approved_amount'])}.")
    return "\n\n".join(parts) or "This claim has no engine assessment yet — the surveyor hasn't submitted an itemised estimate."


def _next_action_core(ctx: dict) -> dict:
    status = ctx["status"]
    sla = ctx.get("sla_clock") or {}
    level = sla.get("level", "OK")
    owner = sla.get("owner", "ops")
    flags = ctx.get("flags") or []

    if status in ("MANUAL_REVIEW", "SENIOR_REVIEW"):
        if level == "BREACHED" and owner == "ops":
            amount = ctx.get("approved_amount") or ctx.get("estimated_payable")
            amount_txt = f"approve {_inr(amount)} with a reason, " if amount else "check the surveyor's assessment and decide, "
            return {"action": "decide_now",
                    "text": f"This claim is **{abs(sla['remaining_h']):.1f}h past the 48h promise**. "
                            f"Open the decision panel and either {amount_txt}"
                            f"or send the customer an honest status update today. This is the reddest item in the queue."}
        if "LATE_INTIMATION" in flags:
            return {"action": "review_intimation",
                    "text": "Intimation was late — check the incident date vs reported date at the top, then decide whether it changes anything material."}
        return {"action": "review_docs",
                "text": f"Within SLA ({sla.get('remaining_h', 0):.1f}h left). Verify the document checks and photo wall, then decide — "
                        f"engine says {_inr(ctx.get('estimated_payable'))} if everything is clean."}
    if status == "REJECT_RECOMMENDED":
        return {"action": "confirm_or_overturn",
                "text": "A rejection is recommended but never automatic — a senior human must confirm. "
                        "Read the exclusion reason in the trace, then confirm or overturn in the decision panel."}
    if status == "SURVEY_PENDING":
        return {"action": "survey",
                "text": "Waiting on the surveyor's itemised assessment (48h clock). When it lands, it satisfies the repair-estimate "
                        "requirement and the engine re-routes automatically."}
    if status == "DOCS_PENDING":
        return {"action": "wait_or_remind",
                "text": f"Waiting on the customer's documents ({ctx['reminders_sent']} reminder(s) sent). "
                        f"The SLA job will auto-close after 3 reminders + 15 days. A short, kind nudge via chat may unstick it faster."}
    if status == "CUSTOMER_CONFIRMATION_PENDING":
        return {"action": "await_customer",
                "text": "The customer must choose (NCB advisory). Don't decide for them — a gentle chat message explaining the trade-off helps."}
    return {"action": "none", "text": f"Claim is {ctx['status_label']} — no action needed, it's flowing."}


_DRAFT_HINTS = [
    (r"late|delay|sla|overdue|apolog", "delay"),
    (r"document|doc|upload|pending", "docs"),
    (r"reject|declin|denied", "rejection_related"),
    (r"approv|payout|amount|money|₹", "approval_related"),
    (r"photo|survey|inspect", "survey"),
]


def _draft_core(ctx: dict, intent: str) -> str:
    name = (ctx.get("policy") or {}).get("holder") or "there"
    kind = "general"
    for pat, k in _DRAFT_HINTS:
        if re.search(pat, intent or "", re.I):
            kind = k
            break
    if kind == "delay":
        return (f"Hi {name}, a quick honest update: your claim {ctx['claim_id']} is taking us a little longer than the 48 hours "
                f"we promised. It's with our senior team right now and nothing is pending on your side. "
                f"We'll reach out the moment there's a decision — thank you for your patience.")
    if kind == "docs":
        missing = ", ".join(ctx.get("missing_documents") or []) or "the pending documents"
        return (f"Hi {name}, your claim {ctx['claim_id']} is ready to move forward — we just need {missing}. "
                f"You can upload them right from the track-claim page, and they're checked automatically the moment they arrive.")
    if kind == "rejection_related":
        return (f"Hi {name}, about your claim {ctx['claim_id']}: our team is completing a careful final review. "
                f"We want to be fair and thorough before anything is finalised, and we'll explain the reasoning fully when we reach out. "
                f"Nothing is needed from you right now.")
    if kind == "approval_related":
        amt = ctx.get("approved_amount") or ctx.get("estimated_payable")
        return (f"Hi {name}, good progress on claim {ctx['claim_id']}: based on the current assessment, the payable amount is around "
                f"{_inr(amt)}. This includes depreciation and the standard deductible — the full line-by-line breakdown is visible "
                f"on your claim page.")
    if kind == "survey":
        return (f"Hi {name}, for claim {ctx['claim_id']} the surveyor's assessment is the next step. "
                f"{ctx['photos_count'] or 'No'} photo(s) are on file — clear photos of all damaged parts help us settle faster.")
    return (f"Hi {name}, an update on claim {ctx['claim_id']}: it's currently {ctx['status_label'].lower()}. "
            f"Nothing is needed from you right now — we'll message you the moment there's movement.")


def _ask_core(ctx: dict, question: str) -> str:
    """Keyword retrieval over the grounded record — honest 'not in the record' when nothing matches."""
    text = context_as_text(ctx)
    words = [w for w in re.findall(r"[a-z₹0-9]{3,}", (question or "").lower()) if w not in
             ("the", "and", "for", "what", "why", "how", "this", "that", "with", "about", "claim", "does", "did")]
    scored = []
    for line in text.splitlines():
        low = line.lower()
        score = sum(1 for w in words if re.search(rf"\b{re.escape(w)}\b", low))
        if score:
            scored.append((score, line.strip()))
    scored.sort(key=lambda x: -x[0])
    top = [l for _, l in scored[:6]]
    if not top:
        return "That isn't in this claim's record, so I won't guess. Try asking about the payout maths, documents, flags, SLA clock or the chat history."
    return "From the claim record:\n" + "\n".join(f"• {l}" for l in top)


# ---------- LLM layer ----------

def _llm(question: str, ctx_text: str, max_tokens: int = 2000) -> str | None:
    return llm.chat(
        [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": f"CLAIM RECORD:\n{ctx_text}\n\nTASK: {question}"},
        ],
        max_tokens=max_tokens,
    )


def _mode(answer, llm_answer) -> str:
    """Honest labeling: 'llm' only when the LLM's words were actually used."""
    return "llm" if llm_answer and answer == llm_answer else "deterministic"


# ---------- public API ----------

def run(db, claim, capability: str, text: str) -> dict:
    from .context import build_context

    ctx = build_context(db, claim)
    ctx_text = context_as_text(ctx)

    if capability == "explain":
        fallback = _explain_core(ctx)
        prompt = ("Explain this claim to the surveyor in 2-4 short sentences: why it is in its current status, "
                  "how the payable amount was computed (depreciation per line, deductible), and anything that needs a human eye "
                  "(flags, document warnings). Use markdown bold for the key number.")
        llm_answer = _llm(prompt, ctx_text)
        answer = llm_answer or fallback
        return {"capability": capability, "text": answer, "mode": _mode(answer, llm_answer)}

    if capability == "next_action":
        core = _next_action_core(ctx)
        prompt = ("What is the single best next action for the surveyor on this claim right now, considering its status, "
                  "SLA clock, flags and document checks? Answer in 2-3 sentences, concrete and calm. "
                  f"(A deterministic policy suggests: {core['text']} — agree, improve, or contradict it from the record.)")
        llm_answer = _llm(prompt, ctx_text)
        answer = llm_answer or core["text"]
        return {"capability": capability, "text": answer, "suggested_action": core["action"],
                "mode": _mode(answer, llm_answer)}

    if capability == "draft":
        fallback = _draft_core(ctx, text)
        prompt = (f"Draft a short message (max 90 words) from the claims desk to the customer. "
                  f"The surveyor's intent: {text or 'general status update'}. "
                  "Ground every fact in the claim record (claim id, status, amounts, what's pending). "
                  "Warm and hopeful, never promising an outcome that isn't decided. Return only the message text.")
        llm_answer = _llm(prompt, ctx_text, max_tokens=2000)
        answer = llm_answer or fallback
        return {"capability": capability, "text": answer, "mode": _mode(answer, llm_answer)}

    if capability == "ask":
        fallback = _ask_core(ctx, text)
        prompt = (f"The surveyor asks: {text}\n"
                  "Answer strictly from the claim record in 1-4 sentences. If the record doesn't contain the answer, say so plainly.")
        llm_answer = _llm(prompt, ctx_text)
        answer = llm_answer or fallback
        return {"capability": capability, "text": answer, "mode": _mode(answer, llm_answer)}

    return {"capability": capability, "text": "Unknown capability.", "mode": "deterministic"}
