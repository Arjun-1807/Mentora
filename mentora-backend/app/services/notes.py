"""
Turns a meeting transcript into structured notes with Groq (same client and
JSON-output pattern as app.services.email_gen).

Speech-to-text is done by Fireflies; Groq only writes the notes. When Fireflies
supplied its own overview/action items they are passed along as hints.
"""
import json
import logging
from typing import Any, Dict, List

from groq import Groq

from app.config import settings

logger = logging.getLogger(__name__)

MAX_TRANSCRIPT_CHARS = 60_000

SYSTEM_PROMPT = (
    "You write concise, accurate meeting notes from a transcript of a mentorship "
    "call between a startup founder and a mentor. Only use facts present in the "
    "transcript; never invent names, numbers or commitments. Return ONLY a JSON "
    "object with exactly these fields:\n"
    '  "summary": 2-4 sentence overview (string)\n'
    '  "key_points": list of short strings\n'
    '  "decisions": list of short strings (may be empty)\n'
    '  "action_items": list of {"owner": string, "task": string} (owner "Unassigned" if unclear)\n'
    "Return valid JSON and nothing else."
)


class NotesError(Exception):
    pass


def transcript_text(lines: List[Dict[str, str]]) -> str:
    text = "\n".join(f"{l['speaker']}: {l['text']}" for l in lines)
    return text[:MAX_TRANSCRIPT_CHARS]


def _clean_list(value: Any) -> List[str]:
    if not isinstance(value, list):
        return []
    return [str(v).strip() for v in value if str(v).strip()]


def parse_notes(raw: str) -> Dict[str, Any]:
    try:
        data = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        cleaned = (raw or "").strip().strip("`")
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
        try:
            data = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            raise NotesError("Notes were not valid JSON.") from exc
    if not isinstance(data, dict) or not str(data.get("summary") or "").strip():
        raise NotesError("Notes were missing a summary.")
    items = []
    for item in data.get("action_items") or []:
        if isinstance(item, dict) and str(item.get("task") or "").strip():
            items.append({"owner": str(item.get("owner") or "Unassigned").strip(), "task": str(item["task"]).strip()})
    return {
        "summary": str(data["summary"]).strip(),
        "key_points": _clean_list(data.get("key_points")),
        "decisions": _clean_list(data.get("decisions")),
        "action_items": items,
    }


def _call_groq(title: str, transcript: str, hint: str) -> str:
    if not settings.GROQ_API_KEY:
        raise NotesError("GROQ_API_KEY is not configured.")
    user = f"Meeting: {title}\n\n"
    if hint:
        user += f"Automatic summary (may be incomplete):\n{hint}\n\n"
    user += f"Transcript:\n{transcript}"
    try:
        completion = Groq(api_key=settings.GROQ_API_KEY).chat.completions.create(
            model=settings.GROQ_MODEL,
            messages=[{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}],
            temperature=0.2,
            response_format={"type": "json_object"},
        )
        return completion.choices[0].message.content or ""
    except Exception as exc:
        logger.exception("Groq call failed while writing meeting notes")
        raise NotesError("Groq request failed.") from exc


def generate_notes(title: str, lines: List[Dict[str, str]], hint: str = "") -> Dict[str, Any]:
    """Structured notes for a transcript; retries once on unusable output."""
    if not lines:
        raise NotesError("The transcript is empty.")
    transcript = transcript_text(lines)
    try:
        return parse_notes(_call_groq(title, transcript, hint))
    except NotesError as first:
        if "Groq" in str(first) or "GROQ" in str(first):
            raise
        logger.warning("Notes response unusable, retrying once: %s", first)
        return parse_notes(_call_groq(title, transcript, hint))
