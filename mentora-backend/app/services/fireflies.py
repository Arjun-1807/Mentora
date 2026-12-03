"""
Minimal Fireflies.ai GraphQL client (https://docs.fireflies.ai).

Used to send the notetaker bot into a live Meet (`addToLiveMeeting`) and to
read the finished transcript. Free-tier limits to respect: addToLiveMeeting
is capped at 3 requests / 20 minutes, and the daily API quota is small.

The query/mutation shapes follow the public Fireflies docs; they have not
been exercised against the live API from this repo's tests (HTTP is mocked).
"""
import hashlib
import hmac
import logging
from typing import Any, Dict, List, Optional

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

API_URL = "https://api.fireflies.ai/graphql"


class FirefliesError(Exception):
    def __init__(self, message: str, *, rate_limited: bool = False):
        super().__init__(message)
        self.message = message
        self.rate_limited = rate_limited


def is_configured() -> bool:
    return bool(settings.NOTETAKER_ENABLED and settings.FIREFLIES_API_KEY.strip())


def _post(query: str, variables: Dict[str, Any]) -> Dict[str, Any]:
    try:
        response = httpx.post(
            API_URL,
            json={"query": query, "variables": variables},
            headers={"Authorization": f"Bearer {settings.FIREFLIES_API_KEY}"},
            timeout=30,
        )
    except httpx.HTTPError as exc:
        raise FirefliesError(f"Could not reach Fireflies: {exc}") from exc

    try:
        payload = response.json()
    except ValueError:
        payload = {}
    errors = payload.get("errors") or []
    if response.status_code == 429 or any(
        "too_many_requests" in str(e).lower() or "rate limit" in str(e).lower() for e in errors
    ):
        raise FirefliesError("Fireflies rate limit reached.", rate_limited=True)
    if response.status_code >= 400 or errors:
        message = (errors[0].get("message") if errors and isinstance(errors[0], dict) else None) or (
            f"HTTP {response.status_code}"
        )
        raise FirefliesError(f"Fireflies request failed: {message}")
    return payload.get("data") or {}


ADD_TO_LIVE = """
mutation AddToLive($link: String!, $title: String, $attendees: [AttendeeInput!]) {
  addToLiveMeeting(meeting_link: $link, title: $title, attendees: $attendees) { success }
}
"""


def add_to_live_meeting(meeting_link: str, title: str, attendees: List[str]) -> None:
    data = _post(
        ADD_TO_LIVE,
        {
            "link": meeting_link,
            "title": title,
            "attendees": [{"displayName": email.split("@")[0], "email": email} for email in attendees],
        },
    )
    if not (data.get("addToLiveMeeting") or {}).get("success"):
        raise FirefliesError("Fireflies did not accept the meeting.")


TRANSCRIPT = """
query Transcript($id: String!) {
  transcript(id: $id) {
    id
    title
    meeting_link
    sentences { speaker_name text }
    summary { overview action_items }
  }
}
"""


def get_transcript(transcript_id: str) -> Dict[str, Any]:
    """Return `{id, meeting_link, lines: [{speaker, text}], overview, action_items}`."""
    raw = _post(TRANSCRIPT, {"id": transcript_id}).get("transcript")
    if not raw:
        raise FirefliesError("Transcript not found.")
    summary = raw.get("summary") or {}
    return {
        "id": raw.get("id") or transcript_id,
        "meeting_link": raw.get("meeting_link"),
        "lines": [
            {"speaker": s.get("speaker_name") or "Speaker", "text": s.get("text") or ""}
            for s in raw.get("sentences") or []
            if (s.get("text") or "").strip()
        ],
        "overview": summary.get("overview") or "",
        "action_items": summary.get("action_items") or "",
    }


RECENT = "query Recent { transcripts(limit: 25) { id meeting_link } }"


def recent_transcripts() -> List[Dict[str, Any]]:
    return _post(RECENT, {}).get("transcripts") or []


def verify_signature(raw_body: bytes, header: Optional[str]) -> bool:
    """Check Fireflies' `x-hub-signature: sha256=<hmac of raw body>` header."""
    secret = settings.FIREFLIES_WEBHOOK_SECRET
    if not secret or not header:
        return False
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    received = header.split("=", 1)[-1].strip().lower()
    return hmac.compare_digest(expected, received)
