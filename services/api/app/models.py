from typing import List, Optional

from sqlalchemy import JSON, Boolean, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


class Policy(Base):
    __tablename__ = "policies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    policy_no: Mapped[str] = mapped_column(String, unique=True, index=True)
    holder_first_name: Mapped[str] = mapped_column(String)
    city: Mapped[str] = mapped_column(String)
    vehicle_make_model: Mapped[str] = mapped_column(String)
    vehicle_reg_no: Mapped[str] = mapped_column(String, index=True)
    first_registration_date: Mapped[str] = mapped_column(String)
    idv_inr: Mapped[int] = mapped_column(Integer)
    start_date: Mapped[str] = mapped_column(String)
    end_date: Mapped[str] = mapped_column(String)
    zero_dep_addon: Mapped[bool] = mapped_column(Boolean, default=False)
    ncb_percent: Mapped[int] = mapped_column(Integer, default=0)
    base_od_premium_inr: Mapped[int] = mapped_column(Integer, default=0)


class Garage(Base):
    __tablename__ = "garages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    garage_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    name: Mapped[str] = mapped_column(String)
    city: Mapped[str] = mapped_column(String)
    network: Mapped[bool] = mapped_column(Boolean, default=False)


class Claim(Base):
    __tablename__ = "claims"

    claim_id: Mapped[str] = mapped_column(String, primary_key=True)
    policy_no: Mapped[str] = mapped_column(String, index=True)
    claim_type: Mapped[str] = mapped_column(String)
    incident_date: Mapped[str] = mapped_column(String)
    reported_at: Mapped[str] = mapped_column(String)
    garage_id: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(Text, default="")
    declarations: Mapped[dict] = mapped_column(JSON, default=dict)
    documents_submitted: Mapped[List] = mapped_column(JSON, default=list)
    estimate: Mapped[List] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String, index=True)
    status_updated_at: Mapped[str] = mapped_column(String)
    reminders_sent: Mapped[int] = mapped_column(Integer, default=0)
    last_reminder_at: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    estimated_payable_inr: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    approved_amount_inr: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    missing_documents: Mapped[List] = mapped_column(JSON, default=list)
    engine_trace: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    photos: Mapped[List] = mapped_column(JSON, default=list)
    docs_verified: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    doc_uploads: Mapped[List] = mapped_column(JSON, default=list)


class ClaimEvent(Base):
    """One table powers both the audit trail (ops) and the timeline (customer)."""

    __tablename__ = "claim_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    claim_id: Mapped[str] = mapped_column(String, index=True)
    created_at: Mapped[str] = mapped_column(String)
    actor: Mapped[str] = mapped_column(String)  # customer | ops | engine | system
    kind: Mapped[str] = mapped_column(String)  # filed | status_change | note | docs_received
    from_status: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    to_status: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    message: Mapped[str] = mapped_column(Text)
    detail: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)


class Notification(Base):
    """The B4 outbox. Rendered as the customer inbox and the ops "messages sent" list."""

    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    claim_id: Mapped[str] = mapped_column(String, index=True)
    created_at: Mapped[str] = mapped_column(String)
    to_role: Mapped[str] = mapped_column(String)  # customer | ops_lead
    template: Mapped[str] = mapped_column(String)  # ACK | DOCS_MISSING | APPROVED | ...
    payload: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
