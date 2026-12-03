"""Startup -> mentor meeting requests; accepting creates the calendar event."""
from tests.conftest import auth_header, db
from tests.test_calendar import SLOT, STARTUP_PAYLOAD, configured, mentor_flow  # noqa: F401  (fixtures)


def _request(flow, token_key="startup_token", **over):
    body = {"match_id": flow["match"]["match_id"], **SLOT, "message": "Pitch review", **over}
    return flow["client"].post("/meeting-requests", json=body, headers=auth_header(flow[token_key]))


def _answer(flow, rid, action, token_key="mentor_token", **body):
    return flow["client"].post(f"/meeting-requests/{rid}/{action}", json=body, headers=auth_header(flow[token_key]))


def test_request_accept_creates_event_and_updates_match(mentor_flow):
    created = _request(mentor_flow)
    assert created.status_code == 201, created.text
    rid = created.json()["id"]
    assert any("Meeting request" in m[1] for m in mentor_flow["mails"])

    listed = mentor_flow["client"].get("/meeting-requests", headers=auth_header(mentor_flow["mentor_token"]))
    assert [r["id"] for r in listed.json()["requests"]] == [rid]

    done = _answer(mentor_flow, rid, "accept")
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "accepted" and done.json()["meet_link"]
    assert mentor_flow["captured"]["attendees"] == [STARTUP_PAYLOAD["email"].lower()]
    stored = db(mentor_flow["fake_mongo"])["matches"].find_one({"match_id": mentor_flow["match"]["match_id"]})
    assert stored["status"] == "meeting_scheduled"
    assert _answer(mentor_flow, rid, "accept").status_code == 409


def test_decline_emails_startup_and_creates_no_event(mentor_flow):
    rid = _request(mentor_flow).json()["id"]
    done = _answer(mentor_flow, rid, "decline", reason="Travelling")
    assert done.status_code == 200 and done.json()["status"] == "declined"
    assert not mentor_flow["captured"]
    assert any("declined" in m[1] for m in mentor_flow["mails"])
    assert _request(mentor_flow).status_code == 201  # may re-request after a decline


def test_request_rules(mentor_flow):
    assert _request(mentor_flow, "mentor_token").status_code == 403
    assert _request(mentor_flow, date="2000-01-03").status_code == 422
    assert _request(mentor_flow, match_id="nope").status_code == 404
    assert _request(mentor_flow).status_code == 201
    assert _request(mentor_flow).status_code == 409  # one pending per match


def test_startup_cannot_answer_and_sees_own_requests(mentor_flow):
    rid = _request(mentor_flow).json()["id"]
    assert _answer(mentor_flow, rid, "accept", "startup_token").status_code == 403
    mine = mentor_flow["client"].get("/meeting-requests", headers=auth_header(mentor_flow["startup_token"]))
    assert len(mine.json()["requests"]) == 1


def test_request_needs_accepted_match(mentor_flow):
    db(mentor_flow["fake_mongo"])["matches"].update_one(
        {"match_id": mentor_flow["match"]["match_id"]}, {"$set": {"status": "pending"}}
    )
    assert _request(mentor_flow).status_code == 409


def test_repeat_meetings_are_all_kept(mentor_flow):
    from tests.test_calendar import _schedule

    assert _schedule(mentor_flow).status_code == 200
    assert _schedule(mentor_flow, date="2099-01-06").status_code == 200
    stored = db(mentor_flow["fake_mongo"])["matches"].find_one({"match_id": mentor_flow["match"]["match_id"]})
    assert [m["date"] for m in stored["meetings"]] == ["2099-01-05", "2099-01-06"]
    assert stored["meeting"]["date"] == "2099-01-06"
