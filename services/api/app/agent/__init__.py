"""Ops copilot agent — L3.

Grounded on the claim's real record (engine trace, docs, chat, SLA clock).
The LLM only phrases and reasons over facts we hand it; it can never change
claim state, and every outbound word is sent by a human through the existing
decision/chat endpoints (B4).
"""
