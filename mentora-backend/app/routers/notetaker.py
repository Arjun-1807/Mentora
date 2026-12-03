"""
Mentora Notetaker endpoints.

GET  /notetaker/meetings              (JWT) the caller's meetings (creator or participant)
GET  /notetaker/meetings/{id}         (JWT) one meeting with notes + transcript
POST /notetaker/meetings/{id}/resend  (JWT, creator) email the notes again
POST /notetaker/webhook               (HMAC) Fireflies "Transcription completed"
"""
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from app.db.mongo import get_meetings_collection, get_users_collection
from app.services import fireflies, mailer, notetaker
from app.services.auth_dependency import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["notetaker"])


def _oid(raw: str) -> ObjectId:
    try:
        return ObjectId(raw)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Meeting not found.")


def _caller_email(user: Dict[str, Any]) -> str:
    try:
        doc = get_users_collection().find_one({"_id": ObjectId(str(user.get("sub", "")))}, {"email": 1})
    except Exception:
        doc = None
    return str((doc or {}).get("email") or "").lower()


def _iso(value: Any) -> Optional[str]:
    return value.replace(tzinfo=timezone.utc).isoformat() if isinstance(value, datetime) and value.tzinfo is None else (
        value.isoformat() if isinstance(value, datetime) else None
    )


def _public(meeting: Dict[str, Any], *, detail: bool) -> Dict[str, Any]:
    out = {
        "id": str(meeting["_id"]),
        "event_id": meeting.get("event_id"),
        "title": meeting.get("title"),
        "participants": meeting.get("participants") or [],
        "meet_link": meeting.get("meet_link"),
        "start": _iso(meeting.get("start")),
        "end": _iso(meeting.get("end")),
        "status": meeting.get("status"),
        "error": meeting.get("error"),
        "notes": meeting.get("notes"),
        "emailed": bool(meeting.get("emailed_at")),
    }
    if detail:
        out["transcript"] = meeting.get("transcript") or []
    return out


def _load_accessible(meeting_id: str, user: Dict[str, Any]) -> Dict[str, Any]:
    meeting = get_meetings_collection().find_one({"_id": _oid(meeting_id)})
    email = _caller_email(user)
    mine = meeting and (
        meeting.get("created_by") == str(user.get("sub", "")) or (email and email in (meeting.get("participants") or []))
    )
    if not mine:
        # Same answer for "missing" and "not yours" so ids can't be probed.
        raise HTTPException(status_code=404, detail="Meeting not found.")
    return meeting


@router.get("/notetaker/meetings")
async def list_meetings(user=Depends(get_current_user)) -> Dict[str, List[Dict[str, Any]]]:
    email = _caller_email(user)
    query: Dict[str, Any] = {"$or": [{"created_by": str(user.get("sub", ""))}]}
    if email:
        query["$or"].append({"participants": email})
    docs = get_meetings_collection().find(query, {"transcript": 0}).sort("start", -1).limit(100)
    return {"meetings": [_public(d, detail=False) for d in docs]}


@router.get("/notetaker/meetings/{meeting_id}")
async def get_meeting(meeting_id: str, user=Depends(get_current_user)) -> Dict[str, Any]:
    return _public(_load_accessible(meeting_id, user), detail=True)


@router.post("/notetaker/meetings/{meeting_id}/resend")
async def resend_notes(meeting_id: str, user=Depends(get_current_user)) -> Dict[str, Any]:
    meeting = _load_accessible(meeting_id, user)
    if meeting.get("created_by") != str(user.get("sub", "")):
        raise HTTPException(status_code=403, detail="Only the meeting organizer can resend the notes.")
    if not meeting.get("notes"):
        raise HTTPException(status_code=409, detail="The notes are not ready yet.")
    if not mailer.is_configured():
        raise HTTPException(status_code=503, detail="Email is not configured on this server.")
    get_meetings_collection().update_one({"_id": meeting["_id"]}, {"$set": {"emailed_at": None}})
    sent = await run_in_threadpool(notetaker.send_notes_email, meeting["_id"])
    if not sent:
        raise HTTPException(status_code=502, detail="Could not send the notes email. Please try again shortly.")
    return {"success": True}


@router.post("/notetaker/webhook")
async def fireflies_webhook(request: Request) -> Dict[str, Any]:
    raw = await request.body()
    if not fireflies.verify_signature(raw, request.headers.get("x-hub-signature")):
        raise HTTPException(status_code=401, detail="Invalid signature.")
    try:
        payload = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON.")
    if "completed" not in str(payload.get("eventType", "")).lower():
        return {"ok": True, "ignored": True}
    transcript_id = payload.get("meetingId")
    if not transcript_id:
        raise HTTPException(status_code=400, detail="meetingId is missing.")

    try:
        transcript = await run_in_threadpool(fireflies.get_transcript, str(transcript_id))
    except fireflies.FirefliesError as exc:
        logger.warning("Webhook transcript fetch failed: %s", exc.message)
        raise HTTPException(status_code=502, detail="Could not fetch the transcript.")

    meeting = await run_in_threadpool(notetaker.find_meeting_for_link, transcript.get("meeting_link"))
    if not meeting:
        return {"ok": True, "matched": False}  # not a Mentora meeting
    status = await run_in_threadpool(notetaker.process_transcript, meeting["_id"], transcript)
    return {"ok": True, "matched": True, "status": status}
