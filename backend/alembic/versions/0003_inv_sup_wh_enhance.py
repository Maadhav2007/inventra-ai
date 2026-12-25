"""Add product brand, supplier details, warehouse metadata, and PO payment tracking

Revision ID: 0003_inv_sup_wh_enhance
Revises: 0002_add_contact_messages
Create Date: 2026-12-25
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_inv_sup_wh_enhance"
down_revision: Union[str, None] = "0002_add_contact_messages"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _add_column_if_missing(insp, table: str, column: sa.Column) -> None:
    existing = {c["name"] for c in insp.get_columns(table)}
    if column.name not in existing:
        op.add_column(table, column)


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    if "products" in tables:
        _add_column_if_missing(insp, "products", sa.Column("brand", sa.String(length=120), nullable=True))

    if "suppliers" in tables:
        for col in [
            sa.Column("business_name", sa.String(length=200), nullable=True),
            sa.Column("gst_number", sa.String(length=50), nullable=True),
            sa.Column("city", sa.String(length=100), nullable=True),
            sa.Column("state", sa.String(length=100), nullable=True),
            sa.Column("pin_code", sa.String(length=20), nullable=True),
            sa.Column("country", sa.String(length=100), nullable=True),
            sa.Column("supplier_category", sa.String(length=120), nullable=True),
            sa.Column("notes", sa.Text(), nullable=True),
        ]:
            _add_column_if_missing(insp, "suppliers", col)

    if "warehouses" in tables:
        for col in [
            sa.Column(
                "warehouse_type",
                sa.String(length=80),
                nullable=False,
                server_default="Main Warehouse",
            ),
            sa.Column("manager_name", sa.String(length=150), nullable=True),
            sa.Column("contact_number", sa.String(length=60), nullable=True),
            sa.Column("email", sa.String(length=255), nullable=True),
            sa.Column("city", sa.String(length=100), nullable=True),
            sa.Column("state", sa.String(length=100), nullable=True),
            sa.Column("pin_code", sa.String(length=20), nullable=True),
            sa.Column(
                "storage_capacity",
                sa.Numeric(precision=14, scale=3),
                nullable=False,
                server_default="0.000",
            ),
            sa.Column("status", sa.String(length=30), nullable=False, server_default="active"),
        ]:
            _add_column_if_missing(insp, "warehouses", col)

    if "purchase_orders" in tables:
        _add_column_if_missing(
            insp,
            "purchase_orders",
            sa.Column(
                "amount_paid",
                sa.Numeric(precision=14, scale=2),
                nullable=False,
                server_default="0.00",
            ),
        )
        _add_column_if_missing(
            insp,
            "purchase_orders",
            sa.Column(
                "payment_status",
                sa.String(length=30),
                nullable=False,
                server_default="unpaid",
            ),
        )


def downgrade() -> None:
    for table, cols in [
        ("purchase_orders", ["payment_status", "amount_paid"]),
        (
            "warehouses",
            [
                "status",
                "storage_capacity",
                "pin_code",
                "state",
                "city",
                "email",
                "contact_number",
                "manager_name",
                "warehouse_type",
            ],
        ),
        (
            "suppliers",
            [
                "notes",
                "supplier_category",
                "country",
                "pin_code",
                "state",
                "city",
                "gst_number",
                "business_name",
            ],
        ),
        ("products", ["brand"]),
    ]:
        for col in cols:
            op.drop_column(table, col)
