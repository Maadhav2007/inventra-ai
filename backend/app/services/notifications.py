from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Optional

from sqlalchemy.orm import Session

from app.database.bootstrap import get_setting_int
from app.models.entities import Inventory, Notification, Product, ProductBatch


def create_notification(
    db: Session,
    *,
    organization_id: int,
    category: str,
    severity: str,
    title: str,
    message: str,
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    dedup_key: Optional[str] = None,
    user_id: Optional[int] = None,
) -> Optional[Notification]:
    """Creates a notification strictly scoped to organization_id with deduplication."""
    if dedup_key:
        existing = (
            db.query(Notification)
            .filter(
                Notification.organization_id == organization_id,
                Notification.dedup_key == dedup_key,
            )
            .first()
        )
        if existing:
            if not existing.is_read:
                existing.message = message
                existing.severity = severity
                existing.title = title
                return existing
            return None

    notif = Notification(
        organization_id=organization_id,
        dedup_key=dedup_key,
        category=category,
        severity=severity,
        title=title,
        message=message,
        entity_type=entity_type,
        entity_id=entity_id,
        user_id=user_id,
    )
    db.add(notif)
    return notif


def evaluate_stock_alerts_for_product(
    db: Session, product: Product, inv: Inventory
) -> list[Notification]:
    org_id = product.organization_id
    created: list[Notification] = []
    available = inv.available_stock
    current = inv.current_stock or Decimal("0")
    min_level = product.min_stock_level or Decimal("0")
    reorder_thresh = product.reorder_threshold or Decimal("0")

    if current <= Decimal("0"):
        n = create_notification(
            db,
            organization_id=org_id,
            category="out_of_stock",
            severity="critical",
            title=f"Out of stock: {product.name}",
            message=f"{product.name} (SKU: {product.sku}) has 0 units in stock (available: {available}).",
            entity_type="product",
            entity_id=product.id,
            dedup_key=f"out_of_stock:product:{product.id}",
        )
        if n:
            created.append(n)
    else:
        old_oos = (
            db.query(Notification)
            .filter(
                Notification.organization_id == org_id,
                Notification.dedup_key == f"out_of_stock:product:{product.id}",
                Notification.is_read.is_(False),
            )
            .first()
        )
        if old_oos:
            old_oos.is_read = True
            old_oos.read_at = datetime.now(timezone.utc)

        if (min_level > 0 and available <= min_level) or (
            reorder_thresh > 0 and available <= reorder_thresh
        ):
            threshold = max(min_level, reorder_thresh)
            n = create_notification(
                db,
                organization_id=org_id,
                category="low_stock",
                severity="warning",
                title=f"Low stock: {product.name}",
                message=(
                    f"{product.name} (SKU: {product.sku}) has {available} available units, "
                    f"at or below threshold ({threshold})."
                ),
                entity_type="product",
                entity_id=product.id,
                dedup_key=f"low_stock:product:{product.id}",
            )
            if n:
                created.append(n)
        else:
            old_low = (
                db.query(Notification)
                .filter(
                    Notification.organization_id == org_id,
                    Notification.dedup_key == f"low_stock:product:{product.id}",
                    Notification.is_read.is_(False),
                )
                .first()
            )
            if old_low:
                old_low.is_read = True
                old_low.read_at = datetime.now(timezone.utc)

    return created


def evaluate_expiry_alerts(db: Session, organization_id: int) -> int:
    warning_days = get_setting_int(db, organization_id, "expiry_warning_days", 30)
    critical_days = get_setting_int(db, organization_id, "expiry_critical_days", 7)
    today = date.today()
    batches = (
        db.query(ProductBatch)
        .filter(
            ProductBatch.organization_id == organization_id,
            ProductBatch.is_active.is_(True),
            ProductBatch.quantity > 0,
            ProductBatch.expiry_date.isnot(None),
        )
        .all()
    )
    count = 0
    for b in batches:
        days_left = (b.expiry_date - today).days  # type: ignore[operator]
        product_name = b.product.name if b.product else f"Product #{b.product_id}"
        if days_left < 0:
            n = create_notification(
                db,
                organization_id=organization_id,
                category="expiry",
                severity="critical",
                title=f"Expired batch: {product_name}",
                message=f"Batch {b.batch_number} ({b.quantity} units) expired on {b.expiry_date.isoformat()}.",
                entity_type="product_batch",
                entity_id=b.id,
                dedup_key=f"expiry:expired:batch:{b.id}",
            )
            if n:
                count += 1
        elif days_left <= critical_days:
            n = create_notification(
                db,
                organization_id=organization_id,
                category="expiry",
                severity="critical",
                title=f"Expiring critically soon: {product_name}",
                message=f"Batch {b.batch_number} ({b.quantity} units) expires in {days_left} day(s) ({b.expiry_date.isoformat()}).",
                entity_type="product_batch",
                entity_id=b.id,
                dedup_key=f"expiry:critical:batch:{b.id}",
            )
            if n:
                count += 1
        elif days_left <= warning_days:
            n = create_notification(
                db,
                organization_id=organization_id,
                category="expiry",
                severity="warning",
                title=f"Expiring soon: {product_name}",
                message=f"Batch {b.batch_number} ({b.quantity} units) expires in {days_left} day(s) ({b.expiry_date.isoformat()}).",
                entity_type="product_batch",
                entity_id=b.id,
                dedup_key=f"expiry:warning:batch:{b.id}",
            )
            if n:
                count += 1
    db.commit()
    return count
