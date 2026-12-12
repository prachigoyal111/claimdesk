"""Minimal OpenAI-compatible chat client, stdlib only (urllib), so no new
pip dependencies are needed. Configuration comes from env vars or the
gitignored services/api/.env file:

    CLAIMDESK_LLM_BASE_URL  e.g. https://your-gateway.example.com/openai
    CLAIMDESK_LLM_API_KEY   bearer token
    CLAIMDESK_LLM_MODEL     e.g. vultr/glm-5.3-flash

chat() returns None on ANY failure (not configured, network down, bad
response) so callers can fall back to their deterministic path — the demo
never breaks because the model is missing.

Note: the provided models are reasoning models — they spend tokens on
hidden reasoning before answering, so max_tokens needs headroom (2000+)
or content comes back empty with finish_reason "length".
"""
import json
import os
import urllib.request
from pathlib import Path

_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


def _load_env_file() -> None:
    """Tiny .env loader (KEY=VALUE lines); real env vars take precedence."""
    if not _ENV_FILE.exists():
        return
    for line in _ENV_FILE.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_env_file()


def llm_configured() -> bool:
    return bool(os.environ.get("CLAIMDESK_LLM_API_KEY"))


def llm_model_name() -> str:
    return os.environ.get("CLAIMDESK_LLM_MODEL") or "vultr/glm-5.3-flash"


def chat(messages: list, max_tokens: int = 2000) -> str | None:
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
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = json.load(resp)
        text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
        return text.strip() or None
    except Exception:
        return None
