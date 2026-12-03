"""
Meeting requests: a startup asks its (accepted) mentor for a meeting slot.

POST /meeting-requests                (JWT, startup) request a date/time with the match's mentor
GET  /meeting-requests                (JWT)          the caller's requests (startup: own; mentor: addressed to them)
POST /meeting-requests/{id}/accept    (JWT, mentor)  creates the Google Calendar event (Meet, startup invited)
POST /meeting-requests/{id}/decline   (JWT, mentor)  declines, startup is emailed

Accepting reuses `schedule_meeting_for_match`, so the match moves to
`meeting_scheduled`, the startup is invited on Google Calendar and emailed.
"""
import html as _html
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException

from app.db.mongo import get_matches_collection, get_meeting_requests_collection
from app.models.schemas import MeetingRequestAccept, MeetingRequestCreate, MeetingRequestDecline
from app.routers.calendar import (
    BOOKABLE_STATUSES,
    _calendar_zone,
    _load_mentor,
    _load_user,
    _mentor_user_doc,
    schedule_meeting_for_match,
)
from app.services import mailer
from app.services.auth_dependency import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(tags=["meeting-requests"])


def _public(doc: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: v for k, v in doc.items() if k != "_id"}
    out["id"] = str(doc["_id"])
    return out


def _oid(raw: str) -> ObjectId:
    try:
        return ObjectId(raw)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Request not found.")


def _mail(to: Optional[str], subject: str, lines: List[str]) -> None:
    """Best-effort notification; never fails the API call."""
    if not to:
        return
    text = "\n".join(lines) + "\n\nSent by Mentora."
    body = "".join(f"<p>{_html.escape(line)}</p>" for line in lines) + "<p style='color:#666'>Sent by Mentora.</p>"
    try:
        mailer.send_email([to], subject, text, body)
    except Exception:
        logger.exception("Failed to send meeting-request email to %s", to)


def _when(doc: Dict[str, Any]) -> str:
    return f"{doc['date']} {doc['start_time']}-{doc['end_time']} ({_calendar_zone().key})"


def _load_for_mentor(request_id: str, user: Dict[str, Any]) -> tuple:
    if user.get("role") != "mentor":
        raise HTTPException(status_code=403, detail="Only mentors can answer meeting requests.")
    mentor_user = _load_user(str(user.get("sub", "")))
    doc = get_meeting_requests_collection().find_one({"_id": _oid(request_id)})
    mentor_id = str(mentor_user.get("mentor_id") or "")
    if not doc or not mentor_id or doc.get("mentor_id") != mentor_id:
        raise HTTPException(status_code=404, detail="Request not found.")
    if doc.get("status") != "pending":
        raise HTTPException(status_code=409, detail=f"This request was already {doc.get('status')}.")
    return mentor_user, doc


@router.post("/meeting-requests", status_code=201)
async def create_meeting_request(body: MeetingRequestCreate, user=Depends(get_current_user)) -> Dict[str, Any]:
    if user.get("role") != "startup":
        raise HTTPException(status_code=403, detail="Only startups can request a meeting.")
    sub = str(user.get("sub", ""))
    match = get_matches_collection().find_one({"match_id": body.match_id})
    if not match or str(match.get("user_id") or "") != sub:
        raise HTTPException(status_code=404, detail="Match not found.")
    if match.get("status") not in BOOKABLE_STATUSES:
        raise HTTPException(status_code=409, detail="You can request a meeting once the mentor has accepted your match.")

    zone = _calendar_zone()
    start = datetime.fromisoformat(f"{body.date}T{body.start_time}").replace(tzinfo=zone)
    if start <= datetime.now(timezone.utc):
        raise HTTPException(status_code=422, detail="That time is in the past. Please pick a future time.")

    col = get_meeting_requests_collection()
    if col.find_one({"match_id": body.match_id, "status": "pending"}):
        raise HTTPException(status_code=409, detail="You already have a pending request for this mentor.")

    mentor_id = str(match.get("mentor_id") or "")
    mentor_doc = _load_mentor(mentor_id)
    startup_user = _load_user(sub)
    startup_name = (startup_user.get("profile") or {}).get("name") or (match.get("startup_profile") or {}).get("domain") or "A startup"
    doc = {
        "match_id": body.match_id,
        "mentor_id": mentor_id,
        "mentor_name": mentor_doc.get("name") or match.get("mentor_name"),
        "startup_user_id": sub,
        "startup_name": startup_name,
        "startup_email": str(startup_user.get("email") or "").lower(),
        "date": body.date,
        "start_time": body.start_time,
        "end_time": body.end_time,
        "message": (body.message or "").strip() or None,
        "status": "pending",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    inserted = col.insert_one(doc)
    doc["_id"] = inserted.inserted_id

    mentor_user = _mentor_user_doc(mentor_id, mentor_doc)
    _mail(
        str((mentor_user or {}).get("email") or "") or None,
        f"Meeting request from {startup_name}",
        [
            f"{startup_name} asked to meet on {_when(doc)}.",
            *([f"Message: {doc['message']}"] if doc["message"] else []),
            "Open your Mentora dashboard to accept or decline.",
        ],
    )
    return _public(doc)


@router.get("/meeting-requests")
async def list_meeting_requests(user=Depends(get_current_user)) -> Dict[str, Any]:
    col = get_meeting_requests_collection()
    if user.get("role") == "mentor":
        mentor_id = str(_load_user(str(user.get("sub", ""))).get("mentor_id") or "")
        query: Dict[str, Any] = {"mentor_id": mentor_id} if mentor_id else {"_id": None}
    else:
        query = {"startup_user_id": str(user.get("sub", ""))}
    docs = list(col.find(query).sort("created_at", -1).limit(200))
    return {"requests": [_public(d) for d in docs]}


@router.post("/meeting-requests/{request_id}/accept")
async def accept_meeting_request(
    request_id: str, body: Optional[MeetingRequestAccept] = None, user=Depends(get_current_user)
) -> Dict[str, Any]:
    mentor_user, doc = _load_for_mentor(request_id, user)
    match = get_matches_collection().find_one({"match_id": doc["match_id"]})
    if not match:
        raise HTTPException(status_code=404, detail="Match not found.")
    result = schedule_meeting_for_match(
        mentor_user,
        match,
        date=doc["date"],
        start_time=doc["start_time"],
        end_time=doc["end_time"],
        description=doc.get("message"),
        notetaker=bool(body and body.notetaker),
    )
    updated = {
        "status": "accepted",
        "responded_at": datetime.now(timezone.utc).isoformat(),
        "event_id": result.event_id,
        "meet_link": result.meet_link,
        "html_link": result.html_link,
    }
    get_meeting_requests_collection().update_one({"_id": doc["_id"]}, {"$set": updated})
    return _public({**doc, **updated})


@router.post("/meeting-requests/{request_id}/decline")
async def decline_meeting_request(
    request_id: str, body: Optional[MeetingRequestDecline] = None, user=Depends(get_current_user)
) -> Dict[str, Any]:
    _, doc = _load_for_mentor(request_id, user)
    reason = ((body.reason if body else None) or "").strip() or None
    updated = {
        "status": "declined",
        "responded_at": datetime.now(timezone.utc).isoformat(),
        "decline_reason": reason,
    }
    get_meeting_requests_collection().update_one({"_id": doc["_id"]}, {"$set": updated})
    _mail(
        doc.get("startup_email"),
        "Your meeting request was declined",
        [
            f"{doc.get('mentor_name') or 'Your mentor'} can't meet on {_when(doc)}.",
            *([f"Reason: {reason}"] if reason else []),
            "You can send a new request with another time.",
        ],
    )
    return _public({**doc, **updated})
