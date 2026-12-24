import json
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.entities import Role, SystemSetting

SYSTEM_ROLES = [
    {
        "name": "super_admin",
        "display_name": "Organisation Admin",
        "description": "Full organisation administration, member management, settings, and all inventory operations.",
        "permissions": ["*"],
    },
    {
        "name": "inventory_manager",
        "display_name": "Inventory Manager",
        "description": "Manage products, suppliers, inventory, purchase orders, imports, forecasting, and reorders.",
        "permissions": [
            "products:write",
            "suppliers:write",
            "inventory:write",
            "sales:read",
            "sales:write",
            "po:write",
            "po:approve",
            "imports:write",
            "ml:run",
            "reorder:manage",
            "anomaly:review",
            "analytics:read",
        ],
    },
    {
        "name": "sales_staff",
        "display_name": "Sales Staff",
        "description": "Create sales transactions, view products, stock availability, and process returns.",
        "permissions": ["products:read", "inventory:read", "sales:write", "sales:read"],
    },
    {
        "name": "viewer",
        "display_name": "Viewer",
        "description": "Read-only access to dashboard, inventory, products, and analytics.",
        "permissions": ["read"],
    },
]

DEFAULT_ORG_SETTINGS = [
    {
        "key": "currency_code",
        "value": "USD",
        "value_type": "string",
        "description": "Display currency code used for formatting prices and financial metrics.",
    },
    {
        "key": "expiry_warning_days",
        "value": str(settings.DEFAULT_EXPIRY_WARNING_DAYS),
        "value_type": "int",
        "description": "Number of days before expiry to flag a batch as Expiring Soon.",
    },
    {
        "key": "expiry_critical_days",
        "value": str(settings.DEFAULT_EXPIRY_CRITICAL_DAYS),
        "value_type": "int",
        "description": "Number of days before expiry to flag a batch as Critical Expiry Warning.",
    },
    {
        "key": "default_tax_rate",
        "value": "0",
        "value_type": "float",
        "description": "Default tax percentage applied to newly created products when not specified.",
    },
    {
        "key": "anomaly_adjustment_pct_threshold",
        "value": "30",
        "value_type": "float",
        "description": "Percentage stock reduction threshold for rule-based anomaly detection.",
    },
    {
        "key": "anomaly_frequent_adj_count",
        "value": "5",
        "value_type": "int",
        "description": "Number of adjustments within 24 hours for one product before raising a warning.",
    },
]


def ensure_system_metadata(db: Session) -> None:
    """
    Idempotently initializes ONLY global RBAC role definitions.
    NEVER creates users, organisations, products, suppliers, or any business data.
    """
    existing_roles = {r.name for r in db.query(Role).all()}
    for role_def in SYSTEM_ROLES:
        if role_def["name"] not in existing_roles:
            db.add(
                Role(
                    name=role_def["name"],
                    display_name=role_def["display_name"],
                    description=role_def["description"],
                    permissions_json=json.dumps(role_def["permissions"]),
                )
            )
    db.commit()


def ensure_org_settings(db: Session, organization_id: int, currency_code: str = "USD") -> None:
    """Initializes default configuration keys scoped exclusively to one organisation."""
    existing_keys = {
        s.key
        for s in db.query(SystemSetting)
        .filter(SystemSetting.organization_id == organization_id)
        .all()
    }
    for s in DEFAULT_ORG_SETTINGS:
        if s["key"] not in existing_keys:
            val = currency_code if s["key"] == "currency_code" else s["value"]
            db.add(
                SystemSetting(
                    organization_id=organization_id,
                    key=s["key"],
                    value=val,
                    value_type=s["value_type"],
                    description=s["description"],
                )
            )
    db.flush()


def get_setting_int(db: Session, organization_id: int, key: str, default: int) -> int:
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.organization_id == organization_id, SystemSetting.key == key)
        .first()
    )
    if row and row.value is not None:
        try:
            return int(float(row.value))
        except ValueError:
            return default
    return default


def get_setting_float(db: Session, organization_id: int, key: str, default: float) -> float:
    row = (
        db.query(SystemSetting)
        .filter(SystemSetting.organization_id == organization_id, SystemSetting.key == key)
        .first()
    )
    if row and row.value is not None:
        try:
            return float(row.value)
        except ValueError:
            return default
    return default
