import json
from dataclasses import dataclass
from typing import Callable, Optional

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session, joinedload

from app.core.security import decode_token
from app.database.session import get_db
from app.models.entities import AuditLog, Organization, OrganizationMembership, User

bearer_scheme = HTTPBearer(auto_error=False)

ROLE_SUPER_ADMIN = "super_admin"
ROLE_INVENTORY_MANAGER = "inventory_manager"
ROLE_SALES_STAFF = "sales_staff"
ROLE_VIEWER = "viewer"

ALL_ROLES = [
    ROLE_SUPER_ADMIN,
    ROLE_INVENTORY_MANAGER,
    ROLE_SALES_STAFF,
    ROLE_VIEWER,
]


@dataclass
class AuthContext:
    """Verified server-side identity + active organisation tenant context."""
    user: User
    organization: Organization
    membership: OrganizationMembership
    role_name: str

    @property
    def user_id(self) -> int:
        return self.user.id

    @property
    def org_id(self) -> int:
        return self.organization.id


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    sub = payload.get("sub")
    if not sub:
        raise HTTPException(status_code=401, detail="Invalid authentication token payload.")
    user = db.query(User).filter(User.id == int(sub)).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User account not found or inactive.")
    return user


def get_auth_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> AuthContext:
    """
    Resolves the authenticated user AND strictly verifies their active membership
    in the organisation encoded in their signed JWT (NEVER trusts client-supplied org_id).
    """
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    if not payload or payload.get("type") != "access":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    sub = payload.get("sub")
    org_id = payload.get("org_id")
    if not sub:
        raise HTTPException(status_code=401, detail="Invalid token payload.")

    user = db.query(User).filter(User.id == int(sub)).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="User account not found or inactive.")

    if not org_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No active organisation selected. Complete organisation onboarding first.",
        )

    membership = (
        db.query(OrganizationMembership)
        .options(
            joinedload(OrganizationMembership.organization),
            joinedload(OrganizationMembership.role),
        )
        .filter(
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.organization_id == int(org_id),
            OrganizationMembership.is_active.is_(True),
        )
        .first()
    )
    if not membership or not membership.organization or not membership.organization.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not an active member of this organisation.",
        )

    return AuthContext(
        user=user,
        organization=membership.organization,
        membership=membership,
        role_name=membership.role.name if membership.role else "",
    )


def require_roles(*allowed_roles: str) -> Callable:
    def _dependency(ctx: AuthContext = Depends(get_auth_context)) -> AuthContext:
        if ctx.role_name not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission denied. Required role: {', '.join(allowed_roles)}.",
            )
        return ctx

    return _dependency


def log_audit(
    db: Session,
    *,
    organization_id: Optional[int],
    user_id: Optional[int],
    action: str,
    entity_type: str,
    entity_id: str | int | None = None,
    details: dict | None = None,
    request: Request | None = None,
) -> None:
    forwarded = request.headers.get("x-forwarded-for", "") if request else ""
    ip_address = (
        forwarded.split(",")[0].strip()
        if forwarded
        else (request.client.host if (request and request.client) else None)
    )
    entry = AuditLog(
        organization_id=organization_id,
        user_id=user_id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details_json=json.dumps(details) if details else None,
        ip_address=ip_address,
    )
    db.add(entry)
