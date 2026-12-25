"""Add extended supplier fields (alt phone, website, PAN, credit limit, registration, status)

Revision ID: 0004_supplier_extended
Revises: 0003_inv_sup_wh_enhance
Create Date: 2026-12-25
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_supplier_extended"
down_revision: Union[str, None] = "0003_inv_sup_wh_enhance"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _add_column_if_missing(insp, table: str, column: sa.Column) -> None:
    existing = {c["name"] for c in insp.get_columns(table)}
    if column.name not in existing:
        op.add_column(table, column)


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "suppliers" in set(insp.get_table_names()):
        for col in [
            sa.Column("alternate_phone", sa.String(length=60), nullable=True),
            sa.Column("website", sa.String(length=255), nullable=True),
            sa.Column("pan_number", sa.String(length=30), nullable=True),
            sa.Column("business_registration", sa.String(length=120), nullable=True),
            sa.Column(
                "credit_limit",
                sa.Numeric(precision=14, scale=2),
                nullable=False,
                server_default="0.00",
            ),
            sa.Column("status", sa.String(length=30), nullable=False, server_default="active"),
        ]:
            _add_column_if_missing(insp, "suppliers", col)


def downgrade() -> None:
    for col in [
        "status",
        "credit_limit",
        "business_registration",
        "pan_number",
        "website",
        "alternate_phone",
    ]:
        op.drop_column("suppliers", col)
