"""Initial multi-tenant StockWise AI schema

Revision ID: 0001_initial_multi_tenant
Revises: 
Create Date: 2026-12-23
"""
from typing import Sequence, Union

from alembic import op
from app.database.session import Base
import app.models  # noqa: F401 - register all ORM tables

revision: str = "0001_initial_multi_tenant"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind, checkfirst=True)


def downgrade() -> None:
    # Destructive downgrade intentionally guarded: drop manually only after verified backup.
    raise RuntimeError(
        "Automatic destructive downgrade is disabled to protect production data. "
        "Restore from a verified MySQL backup or execute manual DDL after explicit approval."
    )
