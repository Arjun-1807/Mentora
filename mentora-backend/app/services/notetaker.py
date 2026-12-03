"""
Mentora Notetaker orchestration.

Meeting lifecycle (`meetings.status`):
  scheduled -> joining   the Fireflies bot was sent into the Meet
            -> ready     transcript arrived, notes written, participants emailed
            -> failed    bot could not join / transcript or notes unusable

A background loop (scheduler_loop) sends the bot for meetings about to start
and then polls Fireflies for the transcript of ended meetings. No public URL
is needed. The webhook (POST /notetaker/webhook) is an optional speed-up.
"""
import asyncio
import html
import logging
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Any, Deque, Dict, List, Optional
from urllib.parse import urlsplit

from bson import ObjectId

from app.config import settings
from app.db.mongo import get_meetings_collection
from app.services import fireflies, mailer, notes as notes_service

logger = logging.getLogger(__name__)

MAX_JOIN_ATTEMPTS = 3
JOIN_WINDOW_SECONDS = 20 * 60
JOIN_WINDOW_LIMIT = 3  # Fireflies free tier: 3 addToLiveMeeting per 20 minutes
POLL_START_DELAY = timedelta(minutes=2)  # Fireflies needs a moment after the call ends
MAX_POLLS = 10

_join_times: Deque[float] = deque()


def _utc(value: Any) -> Optional[datetime]:
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def normalize_link(link: Optional[str]) -> str:
    parts = urlsplit((link or "").strip().lower())
    return f"{parts.netloc}{parts.path}".rstrip("/")


def create_meeting_record(
    *,
    event_id: str,
    created_by: str,
    creator_email: str,
    title: str,
    attendees: List[str],
    meet_link: Optional[str],
    start: datetime,
    end: datetime,
) -> Optional[Dict[str, Any]]:
    """Register an event for the notetaker. Returns None (nothing stored) when
    the event has no Meet link, since the bot has nowhere to join."""
    if not meet_link:
        return None
    participants = sorted({e.strip().lower() for e in [creator_email, *attendees] if e and e.strip()})
    doc = {
        "event_id": event_id,
        "created_by": created_by,
        "title": title,
        "participants": participants,
        "meet_link": meet_link,
        "start": start.astimezone(timezone.utc),
        "end": end.astimezone(timezone.utc),
        "status": "scheduled",
        "fireflies_id": None,
        "transcript": [],
        "notes": None,
        "emailed_at": None,
        "join_attempts": 0,
        "error": None,
        "created_at": datetime.now(timezone.utc),
    }
    result = get_meetings_collection().insert_one(doc)
    doc["_id"] = result.inserted_id
    return doc


def _set(meeting_id: ObjectId, **fields: Any) -> None:
    get_meetings_collection().update_one({"_id": meeting_id}, {"$set": fields})


def _join_budget_ok(now_monotonic: float) -> bool:
    while _join_times and now_monotonic - _join_times[0] > JOIN_WINDOW_SECONDS:
        _join_times.popleft()
    return len(_join_times) < JOIN_WINDOW_LIMIT


def join_due_meetings(now: Optional[datetime] = None) -> int:
    """Send the bot into every scheduled meeting that starts soon. Returns joins sent."""
    if not fireflies.is_configured():
        return 0
    now = now or datetime.now(timezone.utc)
    meetings = get_meetings_collection()
    horizon = now + timedelta(seconds=settings.NOTETAKER_JOIN_LEAD_SECONDS)
    sent = 0

    # Meetings that ended before the bot could be sent can never be recorded.
    meetings.update_many(
        {"status": "scheduled", "end": {"$lt": now}},
        {"$set": {"status": "failed", "error": "The meeting ended before the notetaker could join."}},
    )

    for meeting in meetings.find({"status": "scheduled", "start": {"$lte": horizon}}).sort("start", 1):
        if not _join_budget_ok(time.monotonic()):
            logger.warning("Notetaker join budget exhausted; deferring remaining meetings")
            break
        try:
            _join_times.append(time.monotonic())
            fireflies.add_to_live_meeting(meeting["meet_link"], meeting["title"], meeting.get("participants") or [])
            _set(meeting["_id"], status="joining", error=None)
            sent += 1
        except fireflies.FirefliesError as exc:
            attempts = int(meeting.get("join_attempts") or 0) + 1
            logger.warning("Notetaker join failed for %s (attempt %s): %s", meeting["_id"], attempts, exc.message)
            if exc.rate_limited:
                break  # leave scheduled; retry next tick
            if attempts >= MAX_JOIN_ATTEMPTS:
                _set(meeting["_id"], status="failed", join_attempts=attempts, error=exc.message)
            else:
                _set(meeting["_id"], join_attempts=attempts, error=exc.message)
    return sent


# --- completion ----------------------------------------------------------------

def render_notes_email(meeting: Dict[str, Any], notes: Dict[str, Any]) -> Dict[str, str]:
    e = html.escape
    when = _utc(meeting.get("start"))
    when_text = when.strftime("%A, %d %B %Y %H:%M UTC") if when else ""
    subject = f"Meeting notes: {meeting['title']}"

    def bullets(items: List[str]) -> str:
        return "<ul>" + "".join(f"<li>{e(i)}</li>" for i in items) + "</ul>" if items else "<p>None.</p>"

    actions = [f"{a['owner']}: {a['task']}" for a in notes.get("action_items") or []]
    text = "\n".join(
        [
            f"Notes for {meeting['title']} ({when_text})",
            "",
            "Summary",
            notes["summary"],
            "",
            "Key points",
            *[f"- {p}" for p in notes.get("key_points") or []],
            "",
            "Decisions",
            *[f"- {d}" for d in notes.get("decisions") or []],
            "",
            "Action items",
            *[f"- {a}" for a in actions],
            "",
            "Written by Mentora Notetaker.",
        ]
    )
    body = (
        f"<h2>{e(meeting['title'])}</h2><p style='color:#666'>{e(when_text)}</p>"
        f"<h3>Summary</h3><p>{e(notes['summary'])}</p>"
        f"<h3>Key points</h3>{bullets(notes.get('key_points') or [])}"
        f"<h3>Decisions</h3>{bullets(notes.get('decisions') or [])}"
        f"<h3>Action items</h3>{bullets(actions)}"
        "<p style='color:#666'>Written by Mentora Notetaker.</p>"
    )
    return {"subject": subject, "text": text, "html": body}


def send_notes_email(meeting_id: ObjectId) -> bool:
    """Email the notes to every participant exactly once. Returns True if sent."""
    meetings = get_meetings_collection()
    now = datetime.now(timezone.utc)
    claimed = meetings.find_one_and_update(
        {"_id": meeting_id, "emailed_at": None, "notes": {"$ne": None}},
        {"$set": {"emailed_at": now}},
    )
    if not claimed:
        return False
    try:
        rendered = render_notes_email(claimed, claimed["notes"])
        sent = mailer.send_email(claimed.get("participants") or [], rendered["subject"], rendered["text"], rendered["html"])
    except Exception:
        logger.exception("Sending meeting notes failed for %s", meeting_id)
        sent = False
    if not sent:
        meetings.update_one({"_id": meeting_id}, {"$set": {"emailed_at": None}})
    return sent


def process_transcript(meeting_id: ObjectId, transcript: Dict[str, Any]) -> str:
    """Store the transcript, write notes with Groq, email participants.
    Returns the resulting status (`ready` or `failed`). Idempotent."""
    meetings = get_meetings_collection()
    meeting = meetings.find_one({"_id": meeting_id})
    if not meeting or meeting.get("status") == "ready":
        return (meeting or {}).get("status", "failed")

    _set(meeting_id, fireflies_id=transcript.get("id"), transcript=transcript.get("lines") or [])
    hint = "\n".join(p for p in (transcript.get("overview"), transcript.get("action_items")) if p)
    try:
        notes = notes_service.generate_notes(meeting["title"], transcript.get("lines") or [], hint)
    except notes_service.NotesError as exc:
        _set(meeting_id, status="failed", error=str(exc))
        return "failed"

    _set(meeting_id, status="ready", notes=notes, error=None)
    send_notes_email(meeting_id)
    return "ready"


def find_meeting_for_link(link: Optional[str]) -> Optional[Dict[str, Any]]:
    key = normalize_link(link)
    if not key:
        return None
    candidates = list(get_meetings_collection().find({"status": {"$in": ["scheduled", "joining"]}}).sort("start", -1))
    return next((m for m in candidates if normalize_link(m.get("meet_link")) == key), None)


def _next_poll_delay(polls_done: int) -> timedelta:
    """Back off 2, 4, 6 ... 15 minutes so the free Fireflies quota is not burned."""
    return timedelta(minutes=min(2 * (polls_done + 1), 15))


def poll_transcripts(now: Optional[datetime] = None) -> int:
    """Primary completion path (the webhook is an optional speed-up): once a
    meeting has ended, ask Fireflies for recent transcripts, matching them to
    our meetings by Meet link. Each meeting is polled on a back-off schedule
    and given up on after MAX_POLLS. Returns meetings processed."""
    if not fireflies.is_configured():
        return 0
    now = now or datetime.now(timezone.utc)
    meetings = get_meetings_collection()
    pending = [
        m
        for m in meetings.find({"status": "joining", "end": {"$lt": now - POLL_START_DELAY}})
        if (_utc(m.get("next_poll_at")) or now) <= now
    ]
    if not pending:
        return 0
    try:
        recent = fireflies.recent_transcripts()
    except fireflies.FirefliesError as exc:
        logger.warning("Transcript poll failed: %s", exc.message)
        for m in pending:  # a failed call still counts, so quota errors back off too
            _set(m["_id"], next_poll_at=now + _next_poll_delay(int(m.get("poll_count") or 0)),
                 poll_count=int(m.get("poll_count") or 0) + 1)
        return 0
    by_link = {normalize_link(t.get("meeting_link")): t.get("id") for t in recent if t.get("id")}
    done = 0
    for meeting in pending:
        polls = int(meeting.get("poll_count") or 0)
        transcript_id = by_link.get(normalize_link(meeting.get("meet_link")))
        if transcript_id:
            try:
                process_transcript(meeting["_id"], fireflies.get_transcript(transcript_id))
                done += 1
                continue
            except fireflies.FirefliesError as exc:
                logger.warning("Could not fetch transcript %s: %s", transcript_id, exc.message)
        if polls + 1 >= MAX_POLLS:
            _set(meeting["_id"], status="failed", poll_count=polls + 1,
                 error="No transcript was received for this meeting. Was the notetaker admitted?")
        else:
            _set(meeting["_id"], poll_count=polls + 1, next_poll_at=now + _next_poll_delay(polls))
    return done


async def scheduler_loop() -> None:
    """Runs forever inside the API process (single worker only)."""
    while True:
        try:
            await asyncio.to_thread(join_due_meetings)
            await asyncio.to_thread(poll_transcripts)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Notetaker scheduler tick failed")
        await asyncio.sleep(max(5, settings.NOTETAKER_POLL_SECONDS))
