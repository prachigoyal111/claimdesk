"""Shared vocabulary: statuses, documents, claim types.

Kept in one module so the API, the engine and both frontends (via /api/meta)
never disagree about what a status is called.
"""

ALLOWED_STATUSES = [
    "SURVEY_PENDING",
    "DOCS_PENDING",
    "MANUAL_REVIEW",
    "SENIOR_REVIEW",
    "CUSTOMER_CONFIRMATION_PENDING",
    "FAST_TRACK_APPROVED",
    "REJECT_RECOMMENDED",
    "APPROVED",
    "SETTLED",
    "REJECTED",
    "AUTO_CLOSED",
]

# B1: documents required by claim type
DOC_REQUIREMENTS = {
    "accident": ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
    "theft": ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
    "flood": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
    "glass": ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
}

CLAIM_TYPES = ["accident", "theft", "flood", "glass"]

DOC_LABELS = {
    "RC": "Registration certificate (RC)",
    "DRIVING_LICENCE": "Driving licence",
    "REPAIR_ESTIMATE": "Repair estimate",
    "PHOTOS": "Photos of the damage",
    "FIR": "FIR copy",
    "BOTH_KEYS": "Both car keys",
}

# Customer-facing copy per status: what is happening + what happens next.
STATUS_INFO = {
    "SURVEY_PENDING": {
        "label": "Surveyor inspection in progress",
        "next": "A surveyor will verify your documents, go through the photos and prepare the itemised assessment. Nothing needed from you right now.",
    },
    "DOCS_PENDING": {
        "label": "Waiting for documents",
        "next": "Send the missing documents listed below. We'll remind you if anything is still open.",
    },
    "MANUAL_REVIEW": {
        "label": "Under review",
        "next": "Our claims team is reviewing your claim. We usually respond within 48 hours.",
    },
    "SENIOR_REVIEW": {
        "label": "Senior review in progress",
        "next": "A senior officer is checking the details. We'll update you within 48 hours.",
    },
    "CUSTOMER_CONFIRMATION_PENDING": {
        "label": "Your confirmation needed",
        "next": "We need your decision before we proceed — see the message in your inbox.",
    },
    "FAST_TRACK_APPROVED": {
        "label": "Approved — fast track",
        "next": "Good news: your claim is approved. Cashless repair can go ahead at your network garage.",
    },
    "REJECT_RECOMMENDED": {
        "label": "Final check in progress",
        "next": "Nothing is decided yet. A senior officer is doing a final check and we will contact you.",
    },
    "APPROVED": {
        "label": "Approved",
        "next": "Your claim is approved and the payout is being processed.",
    },
    "SETTLED": {
        "label": "Settled",
        "next": "Done — payment is on its way to you.",
    },
    "REJECTED": {
        "label": "Rejected",
        "next": "Your claim was rejected. Open the message in your inbox for the reason, or contact us to talk it through.",
    },
    "AUTO_CLOSED": {
        "label": "Closed automatically",
        "next": "This claim was closed because documents never arrived. Contact us if you'd like to reopen it.",
    },
}
