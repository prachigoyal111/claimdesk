"""Minimal OpenAI-compatible chat client, stdlib only (urllib), so no new
pip dependencies are needed. Configuration comes from env vars:

    CLAIMDESK_LLM_BASE_URL  e.g. https://api.openai.com/v1  (or the
                            buildathon's bifrost/vultr endpoint)
    CLAIMDESK_LLM_API_KEY   bearer token
    CLAIMDESK_LLM_MODEL     e.g. vultr/glm-5.3-flash

chat() returns None on ANY failure (not configured, network down, bad
response) so callers can fall back to their deterministic path — the demo
never breaks because the model is missing.
"""
import json
import os
import urllib.request


def llm_configured() -> bool:
    return bool(os.environ.get("CLAIMDESK_LLM_API_KEY"))


def llm_model_name() -> str:
    return os.environ.get("CLAIMDESK_LLM_MODEL") or "vultr/glm-5.3-flash"


def chat(messages: list, max_tokens: int = 500) -> str | None:
    """One chat completion. None on any failure — callers must fall back."""
    base = (os.environ.get("CLAIMDESK_LLM_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    key = os.environ.get("CLAIMDESK_LLM_API_KEY")
    if not key:
        return None
    payload = {
        "model": llm_model_name(),
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": 0.3,
    }
    req = urllib.request.Request(
        f"{base}/chat/completions",
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.load(resp)
        text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
        return text.strip() or None
    except Exception:
        return None
