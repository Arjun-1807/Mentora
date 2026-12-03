"""
Outgoing email over Gmail SMTP (SSL) with a Google App Password.

With no GMAIL_USER / GMAIL_APP_PASSWORD configured the mailer is in "log"
mode: nothing is sent, the message is only logged, and `send_email` returns
False so callers do not mark it as delivered.
"""
import logging
import smtplib
from email.message import EmailMessage
from email.utils import formataddr
from typing import Iterable

from app.config import settings

logger = logging.getLogger(__name__)


def is_configured() -> bool:
    return bool(settings.GMAIL_USER.strip() and settings.GMAIL_APP_PASSWORD.strip())


def send_email(to: Iterable[str], subject: str, text: str, html: str) -> bool:
    """Send one message to all `to` recipients (each sees only themselves).
    Returns True when sent, False in log mode. Raises on SMTP failure."""
    recipients = sorted({r.strip() for r in to if r and r.strip()})
    if not recipients:
        return False
    if not is_configured():
        logger.warning("Email in log mode (no SMTP credentials): %r -> %s", subject, ", ".join(recipients))
        return False

    with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=30) as smtp:
        smtp.login(settings.GMAIL_USER, settings.GMAIL_APP_PASSWORD)
        for recipient in recipients:
            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = formataddr((settings.EMAIL_FROM_NAME, settings.GMAIL_USER))
            msg["To"] = recipient
            msg.set_content(text)
            msg.add_alternative(html, subtype="html")
            smtp.send_message(msg)
    return True
