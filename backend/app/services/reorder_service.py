import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.entities import (
    Forecast,
    Inventory,
    ModelVersion,
    Product,
    ReorderRecommendation,
    Sale,
    SaleItem,
    Supplier,
    SupplierProduct,
)


def _get_supplier_and_lead_time(db: Session, product: Product) -> tuple[Supplier | None, int]:
    org_id = product.organization_id
    sp = (
        db.query(SupplierProduct)
        .filter(
            SupplierProduct.organization_id == org_id,
            SupplierProduct.product_id == product.id,
        )
        .order_by(SupplierProduct.is_preferred.desc(), SupplierProduct.id.asc())
        .first()
    )
    if sp:
        sup = (
            db.query(Supplier)
            .filter(Supplier.id == sp.supplier_id, Supplier.organization_id == org_id)
            .first()
        )
        if sup:
            return sup, max(1, int(sp.lead_time_days or sup.lead_time_days or 7))
    if product.default_supplier_id:
        sup = (
            db.query(Supplier)
            .filter(Supplier.id == product.default_supplier_id, Supplier.organization_id == org_id)
            .first()
        )
        if sup:
            return sup, max(1, int(sup.lead_time_days or 7))
    return None, 7


def _get_avg_daily_demand(db: Session, product: Product, horizon_days: int = 30) -> tuple[Decimal, str, str]:
    org_id = product.organization_id
    active_mv = (
        db.query(ModelVersion)
        .filter(
            ModelVersion.organization_id == org_id,
            ModelVersion.product_id == product.id,
            ModelVersion.is_active.is_(True),
        )
        .order_by(ModelVersion.created_at.desc())
        .first()
    )
    if active_mv:
        f_rows = (
            db.query(Forecast)
            .filter(Forecast.organization_id == org_id, Forecast.model_version_id == active_mv.id)
            .all()
        )
        if f_rows:
            total_pred = sum(float(r.predicted_demand) for r in f_rows)
            avg = total_pred / len(f_rows)
            return (
                Decimal(f"{avg:.4f}"),
                "ml_forecast",
                f"Active {active_mv.model_name} ({active_mv.horizon_days}d forecast avg)",
            )

    since_30 = datetime.now(timezone.utc) - timedelta(days=30)
    sales_30 = (
        db.query(
            func.sum(SaleItem.quantity - SaleItem.returned_quantity).label("qty"),
            func.min(Sale.sale_date).label("min_date"),
        )
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(
            Sale.organization_id == org_id,
            SaleItem.product_id == product.id,
            Sale.status.in_(["completed", "partially_returned"]),
            Sale.sale_date >= since_30,
        )
        .first()
    )
    qty_30 = float(sales_30.qty or 0) if sales_30 else 0.0
    if qty_30 > 0:
        min_d = sales_30.min_date
        if min_d:
            if min_d.tzinfo is None:
                min_d = min_d.replace(tzinfo=timezone.utc)
            span_days = max(1, min(30, (datetime.now(timezone.utc) - min_d).days + 1))
        else:
            span_days = 30
        avg = qty_30 / span_days
        return (
            Decimal(f"{avg:.4f}"),
            "historical_average",
            f"{qty_30:g} unit(s) sold over {span_days} day(s)",
        )

    return (
        Decimal("0.0000"),
        "threshold_rule",
        "No recent sales history or ML forecast; evaluated against configured stock thresholds.",
    )


def generate_reorder_recommendations(
    db: Session, *, organization_id: int, review_horizon_days: int = 30
) -> list[ReorderRecommendation]:
    products = (
        db.query(Product)
        .filter(Product.organization_id == organization_id, Product.is_active.is_(True))
        .all()
    )
    results: list[ReorderRecommendation] = []

    for product in products:
        inv = (
            db.query(Inventory)
            .filter(Inventory.organization_id == organization_id, Inventory.product_id == product.id)
            .first()
        )
        current_stock = Decimal(inv.current_stock or 0) if inv else Decimal("0.000")
        reserved_stock = Decimal(inv.reserved_stock or 0) if inv else Decimal("0.000")
        incoming_stock = Decimal(inv.incoming_stock or 0) if inv else Decimal("0.000")
        available_stock = inv.available_stock if inv else Decimal("0.000")

        supplier, lead_time_days = _get_supplier_and_lead_time(db, product)
        avg_daily, source, source_desc = _get_avg_daily_demand(db, product, review_horizon_days)

        safety_stock = Decimal(product.safety_stock or 0)
        if safety_stock == 0 and product.min_stock_level:
            safety_stock = Decimal(product.min_stock_level)

        if avg_daily > 0:
            rop = (avg_daily * Decimal(lead_time_days)) + safety_stock
        else:
            rop = max(Decimal(product.reorder_threshold or 0), Decimal(product.min_stock_level or 0))

        inventory_position = available_stock + incoming_stock
        expected_horizon = avg_daily * Decimal(review_horizon_days)

        needs_reorder = (rop > 0 and inventory_position <= rop) or (
            current_stock <= 0 and (avg_daily > 0 or Decimal(product.min_stock_level or 0) > 0)
        )

        existing_pending = (
            db.query(ReorderRecommendation)
            .filter(
                ReorderRecommendation.organization_id == organization_id,
                ReorderRecommendation.product_id == product.id,
                ReorderRecommendation.status == "pending",
            )
            .first()
        )

        if not needs_reorder:
            if existing_pending:
                db.delete(existing_pending)
            continue

        if avg_daily > 0:
            target = (avg_daily * Decimal(lead_time_days + review_horizon_days)) + safety_stock
            raw_qty = max(Decimal("1"), target - inventory_position)
        else:
            target = max(rop * Decimal("2"), Decimal(product.min_stock_level or 1))
            raw_qty = max(Decimal("1"), target - inventory_position)

        rec_qty = Decimal(str(math.ceil(float(raw_qty))))
        reason = (
            f"Inventory position ({inventory_position:g} = {available_stock:g} available + {incoming_stock:g} incoming) "
            f"is at or below Reorder Point ({rop:.2f}). "
            f"Formula: ({avg_daily:.2f} avg/day × {lead_time_days}d lead time) + {safety_stock:g} safety stock. "
            f"Demand source: {source_desc}."
        )

        if existing_pending:
            existing_pending.supplier_id = supplier.id if supplier else None
            existing_pending.current_stock = current_stock
            existing_pending.available_stock = available_stock
            existing_pending.reserved_stock = reserved_stock
            existing_pending.incoming_stock = incoming_stock
            existing_pending.avg_daily_demand = avg_daily
            existing_pending.lead_time_days = lead_time_days
            existing_pending.safety_stock = safety_stock
            existing_pending.reorder_point = rop
            existing_pending.expected_demand_horizon = expected_horizon
            existing_pending.recommended_quantity = rec_qty
            existing_pending.demand_source = source
            existing_pending.reason = reason
            results.append(existing_pending)
        else:
            rec = ReorderRecommendation(
                organization_id=organization_id,
                product_id=product.id,
                supplier_id=supplier.id if supplier else None,
                current_stock=current_stock,
                available_stock=available_stock,
                reserved_stock=reserved_stock,
                incoming_stock=incoming_stock,
                avg_daily_demand=avg_daily,
                lead_time_days=lead_time_days,
                safety_stock=safety_stock,
                reorder_point=rop,
                expected_demand_horizon=expected_horizon,
                recommended_quantity=rec_qty,
                demand_source=source,
                reason=reason,
                status="pending",
            )
            db.add(rec)
            results.append(rec)

    db.commit()
    for r in results:
        db.refresh(r)
    return results
