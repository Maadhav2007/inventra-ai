import logging
import smtplib
from email.message import EmailMessage
from typing import Optional

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import get_db
from app.models.entities import ContactMessage

router = APIRouter(prefix="/public", tags=["Public Website"])
logger = logging.getLogger("inventra.public")


class ContactInquiryRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    company: Optional[str] = Field(default=None, max_length=200)
    subject: str = Field(min_length=3, max_length=200)
    message: str = Field(min_length=10, max_length=3000)


@router.post("/contact", status_code=status.HTTP_201_CREATED)
def submit_contact_inquiry(
    payload: ContactInquiryRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    """Persists real contact inquiries in MySQL; forwards via SMTP only if configured."""
    forwarded = request.headers.get("x-forwarded-for", "")
    ip_addr = (
        forwarded.split(",")[0].strip()
        if forwarded
        else (request.client.host if request.client else None)
    )
    record = ContactMessage(
        full_name=payload.full_name.strip(),
        email=payload.email.lower().strip(),
        company=payload.company.strip() if payload.company else None,
        subject=payload.subject.strip(),
        message=payload.message.strip(),
        status="received",
        ip_address=ip_addr,
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    email_sent = False
    if settings.smtp_configured:
        msg = EmailMessage()
        msg["Subject"] = f"[INVENTRA AI Inquiry] {record.subject}"
        msg["From"] = settings.SMTP_FROM_EMAIL
        msg["To"] = settings.SMTP_FROM_EMAIL
        msg["Reply-To"] = record.email
        msg.set_content(
            f"Name: {record.full_name}\nEmail: {record.email}\nCompany: {record.company or '—'}\n\n{record.message}"
        )
        try:
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as s:
                if settings.SMTP_USE_TLS:
                    s.starttls()
                if settings.SMTP_USER and settings.SMTP_PASSWORD:
                    s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                s.send_message(msg)
            email_sent = True
        except Exception as exc:
            logger.warning("Contact SMTP dispatch failed: %s", type(exc).__name__)

    return {
        "id": record.id,
        "status": "received",
        "email_forwarded": email_sent,
        "message": "Thank you! Your inquiry has been saved securely and recorded by our system.",
    }
