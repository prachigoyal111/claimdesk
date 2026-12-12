from datetime import datetime, timezone, timedelta

# All timestamps in ClaimDesk are naive IST strings, e.g. "2026-12-12T18:00:00".
IST = timezone(timedelta(hours=5, minutes=30))


def now_ist() -> str:
    return datetime.now(IST).replace(tzinfo=None).isoformat(timespec="seconds")
