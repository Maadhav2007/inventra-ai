import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.deps import (
    ROLE_SUPER_ADMIN,
    AuthContext,
    get_auth_context,
    get_current_user,
    log_audit,
    require_roles,
)
from app.core.security import (
    create_access_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.database.bootstrap import ensure_org_settings
from app.database.session import get_db
from app.models.entities import (
    AuditLog,
    Invitation,
    Organization,
    OrganizationMembership,
    PasswordResetToken,
    RefreshToken,
    Role,
    User,
)
from app.schemas.common import (
    AcceptInvitationRequest,
    AdminCreateUserRequest,
    AuthSessionResponse,
    CreateOrganizationRequest,
    ForgotPasswordRequest,
    InviteMemberRequest,
    LoginRequest,
    LogoutRequest,
    OrganizationOut,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    RoleOut,
    SwitchOrganizationRequest,
    UpdateMembershipRequest,
    UpdateOrganizationRequest,
    UpdateProfileRequest,
    UserOut,
)

router = APIRouter(prefix="/auth", tags=["Authentication, Users & Organisations"])


def _slugify(name: str, db: Session) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "workspace"
    candidate = base
    for _ in range(10):
        if not db.query(Organization).filter(Organization.slug == candidate).first():
            return candidate
        candidate = f"{base}-{uuid.uuid4().hex[:5]}"
    return f"org-{uuid.uuid4().hex[:8]}"


def _set_refresh_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key="sw_refresh_token",
        value=raw_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path="/",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(key="sw_refresh_token", path="/")


def _issue_session(
    db: Session,
    response: Response,
    user: User,
    active_org_id: Optional[int],
    request: Optional[Request] = None,
    family_id: Optional[str] = None,
) -> AuthSessionResponse:
    memberships = (
        db.query(OrganizationMembership)
        .options(
            joinedload(OrganizationMembership.organization),
            joinedload(OrganizationMembership.role),
        )
        .filter(
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.is_active.is_(True),
        )
        .all()
    )
    active_mem = None
    if active_org_id:
        active_mem = next((m for m in memberships if m.organization_id == active_org_id), None)
    if not active_mem and memberships:
        active_mem = memberships[0]

    org_outs = [
        OrganizationOut(
            id=m.organization.id,
            name=m.organization.name,
            slug=m.organization.slug,
            industry=m.organization.industry,
            country=m.organization.country,
            currency_code=m.organization.currency_code,
            role=RoleOut.model_validate(m.role) if m.role else None,
        )
        for m in memberships
        if m.organization and m.organization.is_active
    ]

    active_org_out = (
        OrganizationOut(
            id=active_mem.organization.id,
            name=active_mem.organization.name,
            slug=active_mem.organization.slug,
            industry=active_mem.organization.industry,
            country=active_mem.organization.country,
            currency_code=active_mem.organization.currency_code,
            role=RoleOut.model_validate(active_mem.role) if active_mem.role else None,
        )
        if active_mem
        else None
    )

    access_token = create_access_token(
        user.id,
        org_id=active_mem.organization_id if active_mem else None,
        role=active_mem.role.name if (active_mem and active_mem.role) else None,
    )

    raw_refresh = generate_opaque_token(48)
    fam = family_id or uuid.uuid4().hex
    forwarded = request.headers.get("x-forwarded-for", "") if request else ""
    ip_addr = forwarded.split(",")[0].strip() if forwarded else (
        request.client.host if (request and request.client) else None
    )
    db.add(
        RefreshToken(
            user_id=user.id,
            organization_id=active_mem.organization_id if active_mem else None,
            token_hash=hash_token(raw_refresh),
            family_id=fam,
            expires_at=datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
            user_agent=(request.headers.get("user-agent", "")[:250] if request else None),
            ip_address=ip_addr,
        )
    )
    if active_mem:
        user.default_organization_id = active_mem.organization_id
    db.commit()

    _set_refresh_cookie(response, raw_refresh)
    return AuthSessionResponse(
        access_token=access_token,
        refresh_token=raw_refresh,
        user=UserOut.model_validate(user),
        active_organization=active_org_out,
        organizations=org_outs,
    )


def _create_org_with_owner(
    db: Session,
    *,
    owner: User,
    name: str,
    industry: Optional[str] = None,
    country: Optional[str] = None,
    currency_code: str = "USD",
) -> Organization:
    admin_role = db.query(Role).filter(Role.name == ROLE_SUPER_ADMIN).first()
    if not admin_role:
        raise HTTPException(status_code=500, detail="System roles are not initialized.")
    org = Organization(
        name=name.strip(),
        slug=_slugify(name, db),
        industry=industry,
        country=country,
        currency_code=(currency_code or "USD").upper()[:10],
        created_by=owner.id,
    )
    db.add(org)
    db.flush()
    db.add(
        OrganizationMembership(
            organization_id=org.id,
            user_id=owner.id,
            role_id=admin_role.id,
            is_active=True,
        )
    )
    ensure_org_settings(db, org.id, currency_code=org.currency_code)
    db.flush()
    return org


@router.get("/status")
def auth_service_status():
    return {
        "multi_tenant": True,
        "registration_open": True,
        "email_configured": settings.smtp_configured,
    }


@router.post("/register", response_model=AuthSessionResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    """
    Public self-registration. Optionally creates the user's first isolated Organisation
    where they become Organisation Admin (super_admin scoped strictly to that org).
    """
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=400, detail="An account with this email already exists.")

    try:
        user = User(
            email=email,
            full_name=payload.full_name.strip(),
            password_hash=hash_password(payload.password),
            is_active=True,
            last_login_at=datetime.now(timezone.utc),
        )
        db.add(user)
        db.flush()

        active_org_id: Optional[int] = None
        if payload.organization_name and payload.organization_name.strip():
            org = _create_org_with_owner(
                db,
                owner=user,
                name=payload.organization_name,
                industry=payload.industry,
                currency_code=payload.currency_code,
            )
            active_org_id = org.id
            log_audit(
                db,
                organization_id=org.id,
                user_id=user.id,
                action="organization_created",
                entity_type="organization",
                entity_id=org.id,
                details={"name": org.name},
                request=request,
            )

        log_audit(
            db,
            organization_id=active_org_id,
            user_id=user.id,
            action="user_registered",
            entity_type="user",
            entity_id=user.id,
            details={"email": email},
            request=request,
        )
        return _issue_session(db, response, user, active_org_id, request=request)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account or organisation with those details already exists. Please sign in or try a different name.",
        )


@router.post("/login", response_model=AuthSessionResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Your account is deactivated.")

    user.last_login_at = datetime.now(timezone.utc)
    log_audit(
        db,
        organization_id=user.default_organization_id,
        user_id=user.id,
        action="user_login",
        entity_type="user",
        entity_id=user.id,
        request=request,
    )
    return _issue_session(db, response, user, user.default_organization_id, request=request)


@router.post("/refresh", response_model=AuthSessionResponse)
def refresh_session(
    payload: RefreshRequest,
    request: Request,
    response: Response,
    sw_refresh_token: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    """Implements refresh-token rotation with reuse detection and revocation."""
    raw = payload.refresh_token or sw_refresh_token
    if not raw:
        raise HTTPException(status_code=401, detail="Refresh token missing.")

    t_hash = hash_token(raw)
    stored = db.query(RefreshToken).filter(RefreshToken.token_hash == t_hash).first()
    if not stored:
        raise HTTPException(status_code=401, detail="Invalid refresh token.")

    now = datetime.now(timezone.utc)
    if stored.revoked_at is not None:
        # Reuse detected: revoke entire token family immediately!
        db.query(RefreshToken).filter(
            RefreshToken.family_id == stored.family_id, RefreshToken.revoked_at.is_(None)
        ).update({"revoked_at": now})
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Refresh token revoked due to reuse detection. Please sign in again.")

    exp = stored.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= now:
        stored.revoked_at = now
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Refresh token expired. Please sign in again.")

    user = db.query(User).filter(User.id == stored.user_id).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Account inactive or not found.")

    stored.revoked_at = now
    session = _issue_session(
        db,
        response,
        user,
        stored.organization_id or user.default_organization_id,
        request=request,
        family_id=stored.family_id,
    )
    if session.refresh_token:
        stored.replaced_by_hash = hash_token(session.refresh_token)
        db.commit()
    return session


@router.post("/logout")
def logout(
    payload: LogoutRequest,
    response: Response,
    sw_refresh_token: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    raw = payload.refresh_token or sw_refresh_token
    if raw:
        stored = db.query(RefreshToken).filter(RefreshToken.token_hash == hash_token(raw)).first()
        if stored:
            db.query(RefreshToken).filter(
                RefreshToken.family_id == stored.family_id, RefreshToken.revoked_at.is_(None)
            ).update({"revoked_at": datetime.now(timezone.utc)})
            db.commit()
    _clear_refresh_cookie(response)
    return {"status": "logged_out"}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    """Always returns a generic response to prevent account enumeration."""
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if user and user.is_active:
        raw_token = generate_opaque_token(32)
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=hash_token(raw_token),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
            )
        )
        db.commit()
        # Only send via configured SMTP. Never leak tokens publicly in production!
        if settings.smtp_configured:
            import smtplib
            from email.message import EmailMessage

            reset_url = f"{settings.FRONTEND_URL.rstrip('/')}/reset-password?token={raw_token}"
            msg = EmailMessage()
            msg["Subject"] = "Reset your INVENTRA AI password"
            msg["From"] = settings.SMTP_FROM_EMAIL
            msg["To"] = email
            msg.set_content(f"Hello,\n\nReset your INVENTRA AI password using this link (expires in {settings.PASSWORD_RESET_EXPIRE_MINUTES} min):\n{reset_url}\n\nIf you did not request this, you can safely ignore this email.")
            try:
                with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as s:
                    if settings.SMTP_USE_TLS:
                        s.starttls()
                    if settings.SMTP_USER and settings.SMTP_PASSWORD:
                        s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                    s.send_message(msg)
            except Exception:
                pass
    return {
        "status": "ok",
        "email_delivery_configured": settings.smtp_configured,
        "message": (
            "If an account exists for that email, a password reset link has been sent."
            if settings.smtp_configured
            else "Password reset token flow is active, but SMTP email delivery is not configured on this server."
        ),
    }


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    t_hash = hash_token(payload.token)
    row = db.query(PasswordResetToken).filter(PasswordResetToken.token_hash == t_hash).first()
    now = datetime.now(timezone.utc)
    if not row or row.used_at is not None:
        raise HTTPException(status_code=400, detail="Invalid or already-used reset token.")
    exp = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)
    if exp <= now:
        raise HTTPException(status_code=400, detail="Password reset token has expired.")
    user = db.query(User).filter(User.id == row.user_id).first()
    if not user:
        raise HTTPException(status_code=400, detail="Account not found.")
    user.password_hash = hash_password(payload.new_password)
    row.used_at = now
    # Revoke all existing refresh sessions on password change
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update(
        {"revoked_at": now}
    )
    db.commit()
    return {"status": "password_updated", "message": "Password reset successfully. Please sign in."}


@router.get("/me")
def get_me(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    memberships = (
        db.query(OrganizationMembership)
        .options(
            joinedload(OrganizationMembership.organization),
            joinedload(OrganizationMembership.role),
        )
        .filter(OrganizationMembership.user_id == user.id, OrganizationMembership.is_active.is_(True))
        .all()
    )
    orgs = [
        {
            "id": m.organization.id,
            "name": m.organization.name,
            "slug": m.organization.slug,
            "industry": m.organization.industry,
            "country": m.organization.country,
            "currency_code": m.organization.currency_code,
            "role": RoleOut.model_validate(m.role).model_dump() if m.role else None,
        }
        for m in memberships
        if m.organization and m.organization.is_active
    ]
    return {
        "user": UserOut.model_validate(user).model_dump(),
        "default_organization_id": user.default_organization_id,
        "organizations": orgs,
    }


@router.patch("/me", response_model=UserOut)
def update_profile(
    payload: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


# ---------------- ORGANISATIONS ----------------
@router.post("/organizations", response_model=AuthSessionResponse, status_code=status.HTTP_201_CREATED)
def create_organization(
    payload: CreateOrganizationRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        org = _create_org_with_owner(
            db,
            owner=user,
            name=payload.name,
            industry=payload.industry,
            country=payload.country,
            currency_code=payload.currency_code,
        )
        log_audit(
            db,
            organization_id=org.id,
            user_id=user.id,
            action="organization_created",
            entity_type="organization",
            entity_id=org.id,
            details={"name": org.name},
            request=request,
        )
        return _issue_session(db, response, user, org.id, request=request)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not create organisation due to a naming conflict. Please try again.",
        )


@router.post("/switch-organization", response_model=AuthSessionResponse)
def switch_organization(
    payload: SwitchOrganizationRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Strictly verifies active membership before issuing a new org-scoped JWT."""
    mem = (
        db.query(OrganizationMembership)
        .filter(
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.organization_id == payload.organization_id,
            OrganizationMembership.is_active.is_(True),
        )
        .first()
    )
    if not mem:
        raise HTTPException(status_code=403, detail="You are not an active member of this organisation.")
    return _issue_session(db, response, user, mem.organization_id, request=request)


@router.get("/organization")
def get_active_organization(ctx: AuthContext = Depends(get_auth_context)):
    return {
        "id": ctx.organization.id,
        "name": ctx.organization.name,
        "slug": ctx.organization.slug,
        "industry": ctx.organization.industry,
        "country": ctx.organization.country,
        "currency_code": ctx.organization.currency_code,
        "role": ctx.role_name,
    }


@router.patch("/organization")
def update_active_organization(
    payload: UpdateOrganizationRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(ctx.organization, k, v.strip() if isinstance(v, str) else v)
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="organization_updated",
        entity_type="organization",
        entity_id=ctx.org_id,
        details=payload.model_dump(exclude_none=True),
        request=request,
    )
    db.commit()
    db.refresh(ctx.organization)
    return {
        "id": ctx.organization.id,
        "name": ctx.organization.name,
        "slug": ctx.organization.slug,
        "industry": ctx.organization.industry,
        "country": ctx.organization.country,
        "currency_code": ctx.organization.currency_code,
    }


@router.get("/roles")
def list_roles(db: Session = Depends(get_db), _: User = Depends(get_current_user)):
    roles = db.query(Role).order_by(Role.id.asc()).all()
    return [
        {"id": r.id, "name": r.name, "display_name": r.display_name, "description": r.description}
        for r in roles
    ]


# ---------------- ORG MEMBERS & INVITATIONS ----------------
@router.get("/users")
def list_org_members(
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    rows = (
        db.query(OrganizationMembership)
        .options(joinedload(OrganizationMembership.user), joinedload(OrganizationMembership.role))
        .filter(OrganizationMembership.organization_id == ctx.org_id)
        .order_by(OrganizationMembership.created_at.desc())
        .all()
    )
    return [
        {
            "membership_id": m.id,
            "id": m.user.id,
            "email": m.user.email,
            "full_name": m.user.full_name,
            "is_active": m.is_active and m.user.is_active,
            "role": RoleOut.model_validate(m.role).model_dump() if m.role else None,
            "last_login_at": m.user.last_login_at.isoformat() if m.user.last_login_at else None,
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m in rows
        if m.user
    ]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def admin_add_org_member(
    payload: AdminCreateUserRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    email = payload.email.lower().strip()
    role = db.query(Role).filter(Role.name == payload.role_name).first()
    if not role:
        raise HTTPException(status_code=400, detail="Invalid role specified.")
    user = db.query(User).filter(User.email == email).first()
    if not user:
        user = User(
            email=email,
            full_name=payload.full_name.strip(),
            password_hash=hash_password(payload.password),
            is_active=True,
            default_organization_id=ctx.org_id,
        )
        db.add(user)
        db.flush()
    existing_mem = (
        db.query(OrganizationMembership)
        .filter(
            OrganizationMembership.organization_id == ctx.org_id,
            OrganizationMembership.user_id == user.id,
        )
        .first()
    )
    if existing_mem:
        raise HTTPException(status_code=400, detail="User is already a member of this organisation.")
    mem = OrganizationMembership(
        organization_id=ctx.org_id,
        user_id=user.id,
        role_id=role.id,
        is_active=True,
    )
    db.add(mem)
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="member_added",
        entity_type="user",
        entity_id=user.id,
        details={"email": email, "role": role.name},
        request=request,
    )
    db.commit()
    return {
        "membership_id": mem.id,
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": RoleOut.model_validate(role).model_dump(),
        "is_active": True,
    }


@router.patch("/memberships/{membership_id}")
def update_org_membership(
    membership_id: int,
    payload: UpdateMembershipRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    mem = (
        db.query(OrganizationMembership)
        .filter(
            OrganizationMembership.id == membership_id,
            OrganizationMembership.organization_id == ctx.org_id,
        )
        .first()
    )
    if not mem:
        raise HTTPException(status_code=404, detail="Membership not found in this organisation.")
    if payload.role_name is not None:
        role = db.query(Role).filter(Role.name == payload.role_name).first()
        if not role:
            raise HTTPException(status_code=400, detail="Invalid role name.")
        mem.role_id = role.id
    if payload.is_active is not None:
        if mem.user_id == ctx.user_id and not payload.is_active:
            raise HTTPException(status_code=400, detail="Cannot deactivate your own membership.")
        mem.is_active = payload.is_active
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="membership_updated",
        entity_type="organization_membership",
        entity_id=mem.id,
        details=payload.model_dump(exclude_none=True),
        request=request,
    )
    db.commit()
    return {"membership_id": mem.id, "is_active": mem.is_active}


@router.post("/invitations", status_code=status.HTTP_201_CREATED)
def invite_member(
    payload: InviteMemberRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    role = db.query(Role).filter(Role.name == payload.role_name).first()
    if not role:
        raise HTTPException(status_code=400, detail="Invalid role name.")
    raw_token = generate_opaque_token(32)
    inv = Invitation(
        organization_id=ctx.org_id,
        email=payload.email.lower().strip(),
        role_id=role.id,
        token_hash=hash_token(raw_token),
        invited_by=ctx.user_id,
        expires_at=datetime.now(timezone.utc) + timedelta(days=settings.INVITATION_EXPIRE_DAYS),
    )
    db.add(inv)
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="member_invited",
        entity_type="invitation",
        details={"email": inv.email, "role": role.name},
        request=request,
    )
    db.commit()
    return {
        "id": inv.id,
        "email": inv.email,
        "role": role.name,
        "expires_at": inv.expires_at.isoformat(),
        "email_sent": False,
        "invite_note": "Share the invitation link securely with the teammate (SMTP not configured on server)."
        if not settings.smtp_configured
        else "Invitation created.",
        "invite_url": f"{settings.FRONTEND_URL.rstrip('/')}/register?invite={raw_token}",
    }


@router.post("/invitations/accept", response_model=AuthSessionResponse)
def accept_invitation(
    payload: AcceptInvitationRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    inv = db.query(Invitation).filter(Invitation.token_hash == hash_token(payload.token)).first()
    now = datetime.now(timezone.utc)
    if not inv or inv.accepted_at is not None:
        raise HTTPException(status_code=400, detail="Invalid or already accepted invitation.")
    exp = inv.expires_at if inv.expires_at.tzinfo else inv.expires_at.replace(tzinfo=timezone.utc)
    if exp <= now:
        raise HTTPException(status_code=400, detail="Invitation has expired.")
    if inv.email.lower() != user.email.lower():
        raise HTTPException(status_code=403, detail="This invitation was issued to a different email address.")

    existing = (
        db.query(OrganizationMembership)
        .filter(
            OrganizationMembership.organization_id == inv.organization_id,
            OrganizationMembership.user_id == user.id,
        )
        .first()
    )
    if not existing:
        db.add(
            OrganizationMembership(
                organization_id=inv.organization_id,
                user_id=user.id,
                role_id=inv.role_id,
                is_active=True,
            )
        )
    inv.accepted_at = now
    db.flush()
    return _issue_session(db, response, user, inv.organization_id, request=request)


@router.get("/audit-logs")
def get_audit_logs(
    limit: int = 100,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, "inventory_manager")),
):
    rows = (
        db.query(AuditLog)
        .options(joinedload(AuditLog.user))
        .filter(AuditLog.organization_id == ctx.org_id)
        .order_by(AuditLog.created_at.desc())
        .limit(min(limit, 500))
        .all()
    )
    return [
        {
            "id": r.id,
            "action": r.action,
            "entity_type": r.entity_type,
            "entity_id": r.entity_id,
            "details_json": r.details_json,
            "ip_address": r.ip_address,
            "user_email": r.user.email if r.user else None,
            "user_name": r.user.full_name if r.user else None,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]
