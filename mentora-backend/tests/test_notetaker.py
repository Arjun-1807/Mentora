"""Mentora Notetaker: Fireflies, Groq and SMTP are always mocked."""
import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

from app.config import settings
from app.services import fireflies, mailer, notes as notes_service, notetaker
from app.services import google_calendar as gcal
from tests.conftest import STARTUP_PAYLOAD, MENTOR_PAYLOAD, auth_header, db, me, register
from tests.test_calendar import SLOT, TOKENS, _connect, configured  # noqa: F401

NOW = datetime(2099, 1, 5, 4, 0, tzinfo=timezone.utc)
LINK = "https://meet.google.com/abc-defg-hij"
GOOD_NOTES = {
    "summary": "They discussed pricing.",
    "key_points": ["Pricing"],
    "decisions": ["Raise prices"],
    "action_items": [{"owner": "Ada", "task": "Draft plan"}],
}
TRANSCRIPT = {
    "id": "ff-1",
    "meeting_link": LINK + "?authuser=0",
    "lines": [{"speaker": "Ada", "text": "Let's raise prices."}],
    "overview": "",
    "action_items": "",
}


@pytest.fixture(autouse=True)
def reset_state(monkeypatch):
    notetaker._join_times.clear()
    monkeypatch.setattr(settings, "FIREFLIES_API_KEY", "ff-key")
    monkeypatch.setattr(settings, "FIREFLIES_WEBHOOK_SECRET", "whsec")


@pytest.fixture
def sent_mail(monkeypatch):
    sent = []

    def fake_send(to, subject, text, html):
        sent.append({"to": sorted(to), "subject": subject, "text": text})
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)
    return sent


def _meeting(fake_mongo, **over):
    doc = notetaker.create_meeting_record(
        event_id="evt-1",
        created_by="u1",
        creator_email="Founder@Example.com",
        title="Sync",
        attendees=["mentor@example.com", "founder@example.com"],
        meet_link=LINK,
        start=NOW + timedelta(minutes=1),
        end=NOW + timedelta(minutes=31),
    )
    if over:
        db(fake_mongo)["meetings"].update_one({"_id": doc["_id"]}, {"$set": over})
    return doc["_id"]


def _status(fake_mongo, mid):
    return db(fake_mongo)["meetings"].find_one({"_id": mid})


# --- records / scheduler ---------------------------------------------------------

def test_record_dedupes_participants_and_needs_meet_link(fake_mongo):
    mid = _meeting(fake_mongo)
    assert _status(fake_mongo, mid)["participants"] == ["founder@example.com", "mentor@example.com"]
    assert notetaker.create_meeting_record(
        event_id="e", created_by="u", creator_email="a@b.co", title="t", attendees=[],
        meet_link=None, start=NOW, end=NOW,
    ) is None


def test_join_due_meetings_only_joins_due_ones(fake_mongo, monkeypatch):
    due = _meeting(fake_mongo)
    later = _meeting(fake_mongo, start=NOW + timedelta(hours=3), end=NOW + timedelta(hours=4))
    calls = []
    monkeypatch.setattr(fireflies, "add_to_live_meeting", lambda link, title, att: calls.append((link, title, att)))
    assert notetaker.join_due_meetings(NOW) == 1
    assert calls[0][0] == LINK
    assert _status(fake_mongo, due)["status"] == "joining"
    assert _status(fake_mongo, later)["status"] == "scheduled"


def test_join_respects_free_tier_budget(fake_mongo, monkeypatch):
    ids = [_meeting(fake_mongo) for _ in range(5)]
    monkeypatch.setattr(fireflies, "add_to_live_meeting", lambda *a: None)
    assert notetaker.join_due_meetings(NOW) == 3
    assert sum(_status(fake_mongo, i)["status"] == "scheduled" for i in ids) == 2


def test_rate_limited_join_stays_scheduled(fake_mongo, monkeypatch):
    mid = _meeting(fake_mongo)

    def limited(*a):
        raise fireflies.FirefliesError("slow down", rate_limited=True)

    monkeypatch.setattr(fireflies, "add_to_live_meeting", limited)
    assert notetaker.join_due_meetings(NOW) == 0
    assert _status(fake_mongo, mid)["status"] == "scheduled"
    assert _status(fake_mongo, mid)["join_attempts"] == 0


def test_join_fails_after_max_attempts_and_missed_meetings_fail(fake_mongo, monkeypatch):
    mid = _meeting(fake_mongo, join_attempts=2)
    missed = _meeting(fake_mongo, start=NOW - timedelta(hours=2), end=NOW - timedelta(hours=1))

    def boom(*a):
        raise fireflies.FirefliesError("nope")

    monkeypatch.setattr(fireflies, "add_to_live_meeting", boom)
    notetaker.join_due_meetings(NOW)
    assert _status(fake_mongo, mid)["status"] == "failed"
    assert _status(fake_mongo, missed)["status"] == "failed"


def test_scheduler_noop_when_unconfigured(fake_mongo, monkeypatch):
    _meeting(fake_mongo)
    monkeypatch.setattr(settings, "FIREFLIES_API_KEY", "")
    assert notetaker.join_due_meetings(NOW) == 0


# --- notes ---------------------------------------------------------------------

def test_parse_notes_handles_fences_and_rejects_empty():
    parsed = notes_service.parse_notes("```json\n" + json.dumps(GOOD_NOTES) + "\n```")
    assert parsed["action_items"] == [{"owner": "Ada", "task": "Draft plan"}]
    with pytest.raises(notes_service.NotesError):
        notes_service.parse_notes('{"summary": ""}')
    with pytest.raises(notes_service.NotesError):
        notes_service.parse_notes("not json")


def test_generate_notes_retries_once_on_bad_json(monkeypatch):
    outputs = iter(["garbage", json.dumps(GOOD_NOTES)])
    monkeypatch.setattr(notes_service, "_call_groq", lambda *a: next(outputs))
    assert notes_service.generate_notes("t", TRANSCRIPT["lines"])["summary"] == "They discussed pricing."


def test_generate_notes_empty_transcript():
    with pytest.raises(notes_service.NotesError):
        notes_service.generate_notes("t", [])


# --- completion -----------------------------------------------------------------

def test_process_transcript_stores_notes_and_emails_once(fake_mongo, monkeypatch, sent_mail):
    mid = _meeting(fake_mongo, status="joining")
    monkeypatch.setattr(notes_service, "generate_notes", lambda *a: dict(GOOD_NOTES))
    assert notetaker.process_transcript(mid, TRANSCRIPT) == "ready"
    doc = _status(fake_mongo, mid)
    assert doc["notes"]["summary"] and doc["emailed_at"] is not None and doc["fireflies_id"] == "ff-1"
    assert len(sent_mail) == 1
    assert sent_mail[0]["to"] == ["founder@example.com", "mentor@example.com"]
    notetaker.process_transcript(mid, TRANSCRIPT)  # duplicate webhook
    assert len(sent_mail) == 1


def test_log_mode_does_not_mark_emailed(fake_mongo, monkeypatch):
    mid = _meeting(fake_mongo, status="joining")
    monkeypatch.setattr(notes_service, "generate_notes", lambda *a: dict(GOOD_NOTES))
    monkeypatch.setattr(settings, "GMAIL_USER", "")
    notetaker.process_transcript(mid, TRANSCRIPT)
    doc = _status(fake_mongo, mid)
    assert doc["status"] == "ready" and doc["emailed_at"] is None


def test_notes_failure_marks_failed(fake_mongo, monkeypatch, sent_mail):
    mid = _meeting(fake_mongo, status="joining")

    def boom(*a):
        raise notes_service.NotesError("bad")

    monkeypatch.setattr(notes_service, "generate_notes", boom)
    assert notetaker.process_transcript(mid, TRANSCRIPT) == "failed"
    assert _status(fake_mongo, mid)["status"] == "failed" and not sent_mail


def test_fallback_poll_processes_missed_webhook(fake_mongo, monkeypatch, sent_mail):
    mid = _meeting(fake_mongo, status="joining", start=NOW - timedelta(hours=1), end=NOW - timedelta(minutes=30))
    monkeypatch.setattr(fireflies, "recent_transcripts", lambda: [{"id": "ff-1", "meeting_link": LINK}])
    monkeypatch.setattr(fireflies, "get_transcript", lambda tid: dict(TRANSCRIPT))
    monkeypatch.setattr(notes_service, "generate_notes", lambda *a: dict(GOOD_NOTES))
    assert notetaker.poll_transcripts(NOW) == 1
    assert _status(fake_mongo, mid)["status"] == "ready"


def test_mailer_log_mode_and_smtp(monkeypatch):
    monkeypatch.setattr(settings, "GMAIL_USER", "")
    assert mailer.send_email(["a@b.co"], "s", "t", "<p>t</p>") is False

    monkeypatch.setattr(settings, "GMAIL_USER", "bot@example.com")
    monkeypatch.setattr(settings, "GMAIL_APP_PASSWORD", "app-pass")
    sent = []

    class FakeSMTP:
        def __init__(self, host, port, timeout=None):
            sent.append(("connect", host, port))

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def login(self, user, pw):
            sent.append(("login", user))

        def send_message(self, msg):
            sent.append(("to", msg["To"]))

    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", FakeSMTP)
    assert mailer.send_email(["b@x.co", "a@x.co", "a@x.co"], "s", "t", "<p>t</p>") is True
    assert [e for e in sent if e[0] == "to"] == [("to", "a@x.co"), ("to", "b@x.co")]


# --- webhook + API ------------------------------------------------------------------

def _signed(client, body: dict, secret="whsec"):
    raw = json.dumps(body).encode()
    sig = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return client.post("/notetaker/webhook", content=raw, headers={"x-hub-signature": sig, "content-type": "application/json"})


def test_webhook_rejects_bad_signature(client, fake_mongo):
    assert _signed(client, {"eventType": "Transcription completed", "meetingId": "x"}, secret="wrong").status_code == 401
    assert client.post("/notetaker/webhook", json={}).status_code == 401


def test_webhook_processes_matching_meeting(client, fake_mongo, monkeypatch, sent_mail):
    mid = _meeting(fake_mongo, status="joining")
    monkeypatch.setattr(fireflies, "get_transcript", lambda tid: dict(TRANSCRIPT))
    monkeypatch.setattr(notes_service, "generate_notes", lambda *a: dict(GOOD_NOTES))
    response = _signed(client, {"eventType": "Transcription completed", "meetingId": "ff-1"})
    assert response.status_code == 200 and response.json()["status"] == "ready"
    assert _status(fake_mongo, mid)["status"] == "ready"


def test_webhook_ignores_unknown_meetings_and_other_events(client, fake_mongo, monkeypatch):
    monkeypatch.setattr(fireflies, "get_transcript", lambda tid: {**TRANSCRIPT, "meeting_link": "https://meet.google.com/zzz"})
    assert _signed(client, {"eventType": "Transcription completed", "meetingId": "ff-9"}).json()["matched"] is False
    assert _signed(client, {"eventType": "Something else", "meetingId": "ff-9"}).json()["ignored"] is True


def _meeting_for(fake_mongo, user_id, **over):
    return _meeting(fake_mongo, created_by=user_id, **over)


def test_meeting_access_is_limited_to_creator_and_participants(client, fake_mongo, sent_mail):
    founder = register(client, STARTUP_PAYLOAD)
    founder_doc = me(client, founder)
    mentor = register(client, MENTOR_PAYLOAD)
    outsider_payload = {**STARTUP_PAYLOAD, "email": "outsider@example.com"}
    outsider = register(client, outsider_payload)

    mid = str(_meeting_for(fake_mongo, founder_doc["user_id"], notes=dict(GOOD_NOTES), status="ready"))
    db(fake_mongo)["meetings"].update_one(
        {"_id": ObjectId(mid)}, {"$set": {"participants": [STARTUP_PAYLOAD["email"].lower(), MENTOR_PAYLOAD["email"].lower()]}}
    )

    assert client.get(f"/notetaker/meetings/{mid}", headers=auth_header(founder)).status_code == 200
    assert client.get(f"/notetaker/meetings/{mid}", headers=auth_header(mentor)).status_code == 200
    assert client.get(f"/notetaker/meetings/{mid}", headers=auth_header(outsider)).status_code == 404
    assert client.get("/notetaker/meetings/not-an-id", headers=auth_header(founder)).status_code == 404
    assert [m["id"] for m in client.get("/notetaker/meetings", headers=auth_header(mentor)).json()["meetings"]] == [mid]
    assert client.get("/notetaker/meetings", headers=auth_header(outsider)).json()["meetings"] == []
    assert client.get("/notetaker/meetings").status_code == 401
    # only the organizer may resend
    assert client.post(f"/notetaker/meetings/{mid}/resend", headers=auth_header(mentor)).status_code == 403


# --- calendar integration ------------------------------------------------------------

def test_create_event_with_notetaker_registers_meeting(client, fake_mongo, configured, monkeypatch):  # noqa: F811
    token = register(client, MENTOR_PAYLOAD)
    _connect(fake_mongo, me(client, token)["user_id"])
    captured = {}

    def fake_create(tokens, **kwargs):
        captured.update(kwargs)
        return {"event_id": "evt-7", "meet_link": LINK, "html_link": None}

    monkeypatch.setattr(gcal, "create_meet_event", fake_create)
    body = {**SLOT, "title": "Prep", "attendees": ["mentor@example.com"], "add_meet": False, "notetaker": True}
    response = client.post("/calendar/events", json=body, headers=auth_header(token))
    assert response.status_code == 200, response.text
    assert response.json()["notetaker"] == "scheduled"
    assert captured["with_meet"] is True and "Notetaker" in captured["description"]
    stored = db(fake_mongo)["meetings"].find_one({"event_id": "evt-7"})
    assert stored["status"] == "scheduled" and "mentor@example.com" in stored["participants"]


def test_create_event_notetaker_requires_configuration(client, fake_mongo, configured, monkeypatch):  # noqa: F811
    monkeypatch.setattr(settings, "FIREFLIES_API_KEY", "")
    token = register(client, MENTOR_PAYLOAD)
    _connect(fake_mongo, me(client, token)["user_id"])
    body = {**SLOT, "title": "Prep", "notetaker": True}
    assert client.post("/calendar/events", json=body, headers=auth_header(token)).status_code == 503


def test_poll_backs_off_then_gives_up(fake_mongo, monkeypatch):
    mid = _meeting(fake_mongo, status="joining", start=NOW - timedelta(hours=1), end=NOW - timedelta(minutes=30))
    calls = []
    monkeypatch.setattr(fireflies, "recent_transcripts", lambda: calls.append(1) or [])
    assert notetaker.poll_transcripts(NOW) == 0 and len(calls) == 1
    doc = _status(fake_mongo, mid)
    assert doc["poll_count"] == 1 and doc["status"] == "joining"
    notetaker.poll_transcripts(NOW + timedelta(minutes=1))  # not due yet: no API call
    assert len(calls) == 1
    t = NOW
    for _ in range(notetaker.MAX_POLLS):
        t += timedelta(minutes=20)
        notetaker.poll_transcripts(t)
    assert _status(fake_mongo, mid)["status"] == "failed"
